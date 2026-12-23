import { planNameOf } from "./memberDetails";
import type { AnalyticsRange } from "./analyticsRange";
import { classPeriodStats, zonedDayHour, type ActivityBooking, type ActivityClass } from "./classStats";
import { daysOf, isPaid, issuedIn, paidDay, paidIn, revenueOf } from "./invoiceDays";
import { resolveInvoiceGrossAmount } from "./invoiceMath";
import { shiftDay, standingOf } from "./memberActivity";
import type { MemberStanding } from "./memberTableRow";
import { toZonedDateString } from "./periodBoundaries";

// Every figure on the Analytics page, worked out from what the business keeps. Money goes
// by the day it was paid (invoiceDays.ts) and attendance by the class's day (classStats.ts),
// as on every other screen.

export interface AnalyticsMember {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  status: string;
  membership_status: string | null;
  plan_id?: string | null;
  membership_type: string | null;
  join_date: string;
  expiry_date: string | null;
  freeze_from: string | null;
  freeze_until: string | null;
  assigned_branch_id: string | null;
}
export interface AnalyticsInvoice {
  id: string;
  member_id: string;
  type: string | null;
  status: string;
  issue_date: string | null;
  paid_date: string | null;
  created_at: string | null;
  payment_method: string | null;
  total: number | null;
  amount: number;
  vat_total: number | null;
  line_items: unknown;
}

export interface Share {
  key: string;
  amount: number;
}
export interface Person {
  id: string;
  name: string;
  email: string;
}

const LISTED = 5;
const MONTHS = 6;

/** The last `count` months up to and including the one `day` is in, as "2026-12". */
export function lastMonths(day: string, count: number): string[] {
  const [year, month] = day.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(year, month - count + i, 1)).toISOString().slice(0, 7));
}
export const monthsShown = (end: Date, timeZone: string) => lastMonths(toZonedDateString(end, timeZone), MONTHS);

/** What was paid in each of those months. */
export function revenueByMonth(invoices: ReadonlyArray<Pick<AnalyticsInvoice, "status" | "issue_date" | "paid_date" | "created_at" | "total" | "amount">>, months: string[]) {
  const sums = new Map<string, number>();
  for (const invoice of invoices) {
    if (!isPaid(invoice)) continue;
    const month = paidDay(invoice).slice(0, 7);
    sums.set(month, (sums.get(month) ?? 0) + resolveInvoiceGrossAmount(invoice));
  }
  return months.map((month) => ({ month, revenue: sums.get(month) ?? 0 }));
}

const byAmount = (map: Map<string, number>): Share[] => [...map].map(([key, amount]) => ({ key, amount })).sort((a, b) => b.amount - a.amount);

export function businessAnalytics(input: {
  members: readonly AnalyticsMember[];
  invoices: readonly AnalyticsInvoice[];
  classes: readonly ActivityClass[];
  bookings: readonly ActivityBooking[];
  range: AnalyticsRange;
  timeZone: string;
  /** Only this branch's members, their invoices and their bookings. */
  branch?: string;
  now?: Date;
}) {
  const { range, timeZone, branch, now = new Date() } = input;
  const today = toZonedDateString(now, timeZone);
  const members = branch ? input.members.filter((m) => m.assigned_branch_id === branch) : input.members;
  const memberById = new Map(members.map((m) => [m.id, m]));
  const ours = <T extends { member_id: string }>(rows: readonly T[]) => (branch ? rows.filter((row) => memberById.has(row.member_id)) : rows);
  const invoices = ours(input.invoices);
  const bookings = ours(input.bookings);

  const days = daysOf(range.start, range.end, timeZone);
  const daysBefore = daysOf(range.previousStart, range.previousEnd, timeZone);
  const paid = paidIn(invoices, days);
  const revenue = revenueOf(paid);

  // Of the invoices sent out in the period, how many are paid. A draft was not sent and a
  // cancelled one is not owed.
  const collected = (issued: AnalyticsInvoice[]) => {
    const owed = issued.filter((i) => i.status !== "draft" && i.status !== "cancelled");
    return owed.length > 0 ? (owed.filter(isPaid).length / owed.length) * 100 : null;
  };
  const showUp = (from: Date, to: Date) => {
    const stats = classPeriodStats(input.classes.filter((c) => new Date(c.start_time) >= from && new Date(c.start_time) <= to), bookings, now);
    return stats.places > 0 ? stats.showUpRate : null;
  };

  const standing = new Map(members.map((m) => [m.id, standingOf(m, today)]));
  const statuses = new Map<MemberStanding, number>();
  for (const value of standing.values()) statuses.set(value, (statuses.get(value) ?? 0) + 1);
  const isActive = (m: AnalyticsMember) => standing.get(m.id) === "active" || standing.get(m.id) === "trial";
  const active = members.filter(isActive);
  const threeMonthsAgo = shiftDay(today, -90);

  const person = (id: string): Person => {
    const m = memberById.get(id);
    return { id, name: `${m?.first_name ?? ""} ${m?.last_name ?? ""}`.trim() || (m?.email ?? ""), email: m?.email ?? "" };
  };
  const sumBy = (keyOf: (i: AnalyticsInvoice) => string) => {
    const sums = new Map<string, number>();
    for (const invoice of paid) sums.set(keyOf(invoice), (sums.get(keyOf(invoice)) ?? 0) + resolveInvoiceGrossAmount(invoice));
    return byAmount(sums);
  };

  const missed = new Map<string, { count: number; last: string }>();
  const classDay = new Map(input.classes.map((c) => [c.id, zonedDayHour(c.start_time, timeZone).day]));
  for (const b of bookings) {
    const day = classDay.get(b.class_id);
    if (b.status !== "no_show" || !day || day < days.from || day > days.to || !memberById.has(b.member_id)) continue;
    const seen = missed.get(b.member_id);
    missed.set(b.member_id, { count: (seen?.count ?? 0) + 1, last: seen && seen.last > day ? seen.last : day });
  }

  const products = new Map<string, { amount: number; units: number }>();
  for (const invoice of paid) {
    if (!Array.isArray(invoice.line_items)) continue;
    for (const line of invoice.line_items as Array<{ description?: string; quantity?: number; unit_price?: number; total?: number }>) {
      const name = line.description?.trim();
      if (!name) continue;
      const units = Number(line.quantity) || 1;
      const amount = Number(line.total ?? Number(line.unit_price) * units) || 0;
      const was = products.get(name);
      products.set(name, { amount: (was?.amount ?? 0) + amount, units: (was?.units ?? 0) + units });
    }
  }

  return {
    revenue,
    revenueBefore: revenueOf(paidIn(invoices, daysBefore)),
    vat: paid.reduce((sum, i) => sum + Number(i.vat_total ?? 0), 0),
    collected: collected(issuedIn(invoices, days)),
    collectedBefore: collected(issuedIn(invoices, daysBefore)),
    showUp: showUp(range.start, range.end),
    showUpBefore: showUp(range.previousStart, range.previousEnd),
    members: members.length,
    active: active.length,
    joined: members.filter((m) => m.join_date >= days.from && m.join_date <= days.to).length,
    /** Active now and here for three months or more. */
    staying: active.filter((m) => m.join_date <= threeMonthsAgo).length,
    statuses: [...statuses].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count),
    topSpenders: sumBy((i) => i.member_id)
      .filter((s) => memberById.has(s.key) && s.amount > 0)
      .slice(0, LISTED)
      .map((s) => ({ ...person(s.key), amount: s.amount })),
    longest: [...active]
      .sort((a, b) => a.join_date.localeCompare(b.join_date))
      .slice(0, LISTED)
      .map((m) => ({ ...person(m.id), since: m.join_date })),
    noShows: [...missed]
      .map(([id, seen]) => ({ ...person(id), ...seen }))
      .sort((a, b) => b.count - a.count || b.last.localeCompare(a.last))
      .slice(0, LISTED),
    months: revenueByMonth(invoices, monthsShown(range.end, timeZone)),
    byPlan: sumBy((i) => planNameOf(memberById.get(i.member_id) ?? {})),
    byMethod: sumBy((i) => i.payment_method ?? ""),
    byType: sumBy((i) => i.type ?? "other"),
    products: [...products]
      .map(([name, p]) => ({ name, ...p }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, LISTED),
  };
}

export type BusinessAnalytics = ReturnType<typeof businessAnalytics>;
