import { supabase } from "../supabaseClient";
import { classPeriodStats, type ActivityBooking, type ActivityClass } from "../utils/classStats";
import type { getDateRange } from "../utils/dashboardRange";
import { fetchAllRows } from "../utils/fetchAllRows";
import { daysOf } from "../utils/invoiceDays";
import { isMemberActive, MEMBER_ACTIVITY_COLUMNS, retentionRate, wasMemberActiveOn, type MemberActivityRow } from "../utils/memberActivity";
import { toZonedDateString } from "../utils/periodBoundaries";
import { fetchClassActivity } from "./classActivity";
import { fetchRevenue } from "./periodInvoices";

export interface DashboardTargets {
  /** For a month. */
  revenue?: number;
  activeMembers?: number;
  classAttendance?: number;
  /** The trainers' average rating. */
  memberSatisfaction?: number;
}

/** A figure for the period and for the one before; null when there is nothing to measure. */
interface Compared {
  now: number | null;
  before: number | null;
}
export interface BusinessFigures {
  /** Null for staff who may not see the business's money. */
  revenue: Compared | null;
  active: Compared;
  joined: Compared;
  showUp: Compared;
  retention: number | null;
  trainerRating: number | null;
  targets: DashboardTargets;
}

const showUpIn = (classes: ActivityClass[], bookings: ActivityBooking[], from: Date, to: Date, now: Date) => {
  const stats = classPeriodStats(classes.filter((c) => new Date(c.start_time) >= from && new Date(c.start_time) <= to), bookings, now);
  return stats.places > 0 ? stats.showUpRate : null;
};

/** The dashboard's figures for a period and the one before it, on the business's calendar. */
export async function fetchBusinessFigures(tenantId: string, range: ReturnType<typeof getDateRange>, timeZone: string, money: boolean, now = new Date()): Promise<BusinessFigures> {
  const { currentStart, currentEnd, previousStart, previousEnd } = range;
  const revenueIn = (start: Date, end: Date) => fetchRevenue(tenantId, { startISO: start.toISOString(), endExclusiveISO: new Date(end.getTime() + 1).toISOString() }, timeZone);
  const [revenue, revenueBefore, members, activity, trainers, settings] = await Promise.all([
    money ? revenueIn(currentStart, currentEnd) : null,
    money ? revenueIn(previousStart, previousEnd) : null,
    fetchAllRows<MemberActivityRow>((from, to) =>
      supabase.from("members").select(MEMBER_ACTIVITY_COLUMNS).eq("tenant_id", tenantId).order("id", { ascending: true }).range(from, to),
    ),
    fetchClassActivity(tenantId, previousStart, now),
    supabase.from("trainers").select("rating").eq("tenant_id", tenantId).gt("rating", 0),
    supabase.from("gym_settings").select("metadata").eq("tenant_id", tenantId).maybeSingle(),
  ]);
  if (trainers.error || settings.error) throw trainers.error ?? settings.error;

  const today = toZonedDateString(now, timeZone);
  const period = daysOf(currentStart, currentEnd, timeZone);
  const before = daysOf(previousStart, previousEnd, timeZone);
  const joinedIn = ({ from, to }: typeof period) => members.filter((m) => m.join_date >= from && m.join_date <= to).length;
  const ratings = (trainers.data ?? []).map((trainer) => Number(trainer.rating));

  return {
    revenue: money ? { now: revenue, before: revenueBefore } : null,
    active: { now: members.filter((m) => isMemberActive(m, today)).length, before: members.filter((m) => wasMemberActiveOn(m, before.to)).length },
    joined: { now: joinedIn(period), before: joinedIn(before) },
    showUp: {
      now: showUpIn(activity.classes, activity.bookings, currentStart, currentEnd, now),
      before: showUpIn(activity.classes, activity.bookings, previousStart, previousEnd, now),
    },
    retention: retentionRate(members, today),
    trainerRating: ratings.length > 0 ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : null,
    targets: (settings.data?.metadata as { dashboardTargets?: DashboardTargets } | null)?.dashboardTargets ?? {},
  };
}
