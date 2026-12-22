/**
 * Dev-only stand-in for who is coming and who has gone quiet (member_activity,
 * member_attention and the lists of members_in_segment), used by the mock Supabase
 * client. It reads the demo's own check-ins, classes and coached sessions, with the rules
 * of member_activity_facts() in supabase/migrations/20270103090000_member_activity.sql,
 * so the demo's counts, lists and tags agree the way the real ones do.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { addDays, isoDay } from "./memberGoalsMock";
import type { MockTables } from "./posMock";

type Row = Record<string, unknown>;
type MockResult = { data: unknown; error: { message: string; code?: string } | null };

interface Facts {
  member: Row;
  current: boolean;
  lapsed: boolean;
  lastVisit: string | null;
  visits30: number;
  visitsPrev30: number;
  quiet: number | null;
  toExpiry: number | null;
  next: Row | undefined;
  overdueCount: number;
  overdueAmount: number;
  reasons: string[];
}

const days = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The days each member came, from everything the business records. */
function visitDays(tables: MockTables, today: string): Map<unknown, Set<string>> {
  const visits = new Map<unknown, Set<string>>();
  const add = (member: unknown, day: string) => {
    if (day > today) return;
    if (!visits.has(member)) visits.set(member, new Set());
    visits.get(member)?.add(day);
  };
  for (const e of tables.rows("attendance_events")) {
    if (e.status === "accepted" && ["check_in", "access"].includes(String(e.direction))) add(e.member_id, isoDay(new Date(String(e.occurred_at))));
  }
  const classes = new Map(tables.rows("classes").map((c) => [c.id, c]));
  for (const b of tables.rows("class_bookings")) {
    if (!["checked_in", "completed"].includes(String(b.status))) continue;
    add(b.member_id, isoDay(new Date(String(b.check_in_time ?? classes.get(b.class_id)?.start_time))));
  }
  for (const w of tables.rows("fitness_workouts")) if (w.member_id) add(w.member_id, String(w.performed_on));
  return visits;
}

export function memberFacts(tables: MockTables): Facts[] {
  const today = isoDay(new Date());
  const visits = visitDays(tables, today);
  const all = [...visits.values()].flatMap((v) => [...v]).sort();
  const since = all.length > 0 && all[all.length - 1] >= addDays(today, -14) ? all[0] : null;

  return tables.rows("members").map((member) => {
    const join = String(member.join_date);
    const expiry = member.expiry_date ? String(member.expiry_date) : null;
    const suspended = member.status === "suspended" || member.membership_status === "suspended";
    const current =
      member.status === "active" && ["active", "trial"].includes(String(member.membership_status ?? "active")) && (!expiry || expiry >= today);
    const mine = [...(visits.get(member.id) ?? [])].sort();
    const lastVisit = mine[mine.length - 1] ?? null;
    const visits30 = mine.filter((d) => d > addDays(today, -30)).length;
    const visitsPrev30 = mine.filter((d) => d > addDays(today, -60) && d <= addDays(today, -30)).length;
    const quiet = since ? Math.max(days(lastVisit ?? (join > since ? join : since), today), 0) : null;
    const toExpiry = expiry ? days(today, expiry) : null;
    const due = tables
      .rows("invoices")
      .filter((i) => i.member_id === member.id && (i.status === "overdue" || (i.status === "pending" && String(i.due_date) < today)));
    const next = tables
      .rows("class_bookings")
      .filter((b) => b.member_id === member.id && b.status === "booked")
      .map((b) => tables.rows("classes").find((c) => c.id === b.class_id))
      .filter((c): c is Row => c !== undefined && c.status === "scheduled" && Date.parse(String(c.start_time)) > Date.now())
      .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))[0];

    const reasons: string[] = [];
    if (current) {
      const here = quiet !== null && quiet < 14;
      const age = days(join, today);
      if (quiet !== null && quiet >= 14) reasons.push("no_visit");
      if (here && visitsPrev30 >= 4 && visits30 * 2 <= visitsPrev30) reasons.push("visits_down");
      if (here && since && join >= since && age >= 14 && age <= 30 && visits30 < 2) reasons.push("new_quiet");
      if (toExpiry !== null && toExpiry >= 0 && toExpiry <= 7) reasons.push("expiring");
      if (due.length > 0) reasons.push("overdue_invoice");
    }
    return {
      member, current, lastVisit, visits30, visitsPrev30, quiet, toExpiry, next, reasons,
      lapsed: !suspended && (member.membership_status === "expired" || (expiry !== null && expiry < today)),
      overdueCount: due.length,
      overdueAmount: due.reduce((sum, i) => sum + Math.max(Number(i.total ?? i.amount) - Number(i.paid_amount ?? 0), 0), 0),
    };
  });
}

function inSegment(f: Facts, segment: unknown, n: number): boolean {
  switch (segment) {
    case "at_risk":
      return f.reasons.length > 0;
    case "no_visit":
      return f.current && f.quiet !== null && f.quiet >= n;
    case "expiring":
      return f.current && f.toExpiry !== null && f.toExpiry >= 0 && f.toExpiry <= n;
    case "lapsed":
      return f.lapsed;
    case "overdue":
      return f.overdueCount > 0;
    case "regulars":
      return f.current && f.visits30 >= 8;
    default:
      return false;
  }
}

/** The ids of one list's members; the client then reads them like any other members. */
export function mockSegmentIds(args: Record<string, unknown> = {}, tables: MockTables): unknown[] {
  const n = Number(args.p_days ?? (args.p_segment === "expiring" ? 30 : 14));
  return memberFacts(tables).filter((f) => inSegment(f, args.p_segment, n)).map((f) => f.member.id);
}

export function mockMemberActivityRpc(name: string, args: Record<string, unknown> = {}, tables: MockTables): MockResult | undefined {
  if (name === "member_activity") {
    const ids = (args.p_member_ids ?? []) as unknown[];
    return {
      data: memberFacts(tables)
        .filter((f) => ids.includes(f.member.id))
        .map((f) => ({
          member_id: f.member.id, last_visit_on: f.lastVisit, visits_30: f.visits30, visits_prev_30: f.visitsPrev30,
          quiet_days: f.quiet, days_to_expiry: f.toExpiry, next_class_at: f.next?.start_time ?? null, next_class_name: f.next?.name ?? null,
          overdue_count: f.overdueCount, overdue_amount: f.overdueAmount, lapsed: f.lapsed, reasons: f.reasons,
        })),
      error: null,
    };
  }
  if (name !== "member_attention") return undefined;

  const facts = memberFacts(tables);
  const count = (segment: string, n = 14) => facts.filter((f) => inSegment(f, segment, n)).length;
  return {
    data: {
      tracking: facts.some((f) => f.quiet !== null),
      current: facts.filter((f) => f.current).length,
      at_risk: count("at_risk"), no_visit_14: count("no_visit", 14), expiring_7: count("expiring", 7), expiring_30: count("expiring", 30),
      lapsed: count("lapsed"), regulars: count("regulars"), overdue: count("overdue"),
      people: facts
        .filter((f) => f.reasons.length > 0)
        .sort((a, b) => b.reasons.length - a.reasons.length || (b.quiet ?? -1) - (a.quiet ?? -1))
        .slice(0, 5)
        .map((f) => ({
          member_id: f.member.id, first_name: f.member.first_name, last_name: f.member.last_name,
          quiet_days: f.quiet, days_to_expiry: f.toExpiry, reasons: f.reasons,
        })),
    },
    error: null,
  };
}
