/**
 * Dev-only stand-in for freezing and cancelling memberships and for the booking rules
 * (member_freeze, member_unfreeze, member_cancel, member_cancel_undo, member_history,
 * member_cancellation_summary, booking_rules_save), used by the mock Supabase client so
 * these screens can be clicked through without a database. Rows live in the mock table
 * store. The real rules, and the job that starts and ends a freeze on its day, are in
 * supabase/migrations/20270110090000_member_freeze_and_cancellation.sql and
 * 20270111090000_booking_rules_and_waitlist.sql; the refusals here follow them.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { addDays, isoDay } from "./memberGoalsMock";
import type { MockTables } from "./posMock";

type Row = Record<string, unknown>;
type MockResult = { data: unknown; error: { message: string; code?: string; hint?: string } | null };

const refuse = (message: string, hint: string, code = "55000"): MockResult => ({ data: null, error: { message, code, hint } });
const missing = (what: string): MockResult => ({ data: null, error: { message: `${what} not found`, code: "P0002" } });
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const dayOf = (v: unknown): string | null => (typeof v === "string" && v ? v.slice(0, 10) : null);

/** How many days from one to the other, both included. */
const freezeLength = (from: string, to: string): number => {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 86_400_000) + 1 : 0;
};

const NAMES = ["member_freeze", "member_unfreeze", "member_cancel", "member_cancel_undo", "member_history", "member_cancellation_summary", "booking_rules_save"];

export function mockMemberLifecycleRpc(name: string, args: Record<string, unknown> = {}, tables: MockTables): MockResult | undefined {
  if (!NAMES.includes(name)) return undefined;
  const today = isoDay(new Date());
  const history = tables.rows("member_status_history");
  const members = tables.rows("members");

  if (name === "booking_rules_save") {
    const settings = tables.rows("gym_settings")[0];
    if (!settings) return missing("Settings");
    const metadata = (settings.metadata as Row | undefined) ?? {};
    settings.metadata = { ...metadata, booking: args.p_rules };
    tables.persist();
    return { data: args.p_rules, error: null };
  }

  if (name === "member_cancellation_summary") {
    const days = Number(args.p_days ?? 90);
    const counts = new Map<string, number>();
    for (const h of history) {
      if (h.event === "cancelled" && String(h.on) > addDays(today, -days)) {
        const reason = String(h.reason ?? "other");
        counts.set(reason, (counts.get(reason) ?? 0) + 1);
      }
    }
    return {
      data: {
        days, total: [...counts.values()].reduce((a, b) => a + b, 0),
        reasons: [...counts].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
        leaving: members.filter((m) => m.cancel_at).length,
        frozen: members.filter((m) => m.freeze_from && m.status === "suspended").length,
      },
      error: null,
    };
  }

  const member = members.find((m) => m.id === args.p_member_id);
  if (!member) return missing("Member");
  const expiry = dayOf(member.expiry_date);
  const lifecycle = (extra: Row = {}): MockResult => ({
    data: {
      member_id: member.id, status: member.status, membership_status: member.membership_status, expiry_date: dayOf(member.expiry_date),
      cancel_at: member.cancel_at ?? null,
      freeze: member.freeze_from ? { from: member.freeze_from, until: member.freeze_until, active: member.status === "suspended" } : null,
      ...extra,
    },
    error: null,
  });
  if (name === "member_history") {
    return lifecycle({
      events: history.filter((h) => h.member_id === member.id).sort((a, b) => String(b.at).localeCompare(String(a.at))),
    });
  }

  const request = args.p_request_id ? tables.rows("membership_requests").find((r) => r.id === args.p_request_id) : undefined;
  if (args.p_request_id && request?.status !== "pending") return missing("Request");
  const record = (event: string, on: string, extra: Row = {}) => {
    history.push({
      id: globalThis.crypto.randomUUID(), member_id: member.id, event, on, until: null, days: null, reason: text(args.p_reason), note: text(args.p_note),
      automatic: false, at: new Date().toISOString(), ...extra,
    });
  };
  /** Gives back their places in classes on these days, and their waiting ones. */
  const release = (from: string, to: string | null): number => {
    const during = (classId: unknown): boolean => {
      const cls = tables.rows("classes").find((c) => c.id === classId);
      const day = cls ? isoDay(new Date(String(cls.start_time))) : "";
      return day >= from && (to === null || day <= to) && new Date(String(cls?.start_time)).getTime() > Date.now();
    };
    const booked = tables.rows("class_bookings").filter((b) => b.member_id === member.id && b.status === "booked" && during(b.class_id));
    for (const b of booked) b.status = "cancelled";
    const waiting = tables.rows("class_waitlist");
    for (let i = waiting.length - 1; i >= 0; i -= 1) if (waiting[i].member_id === member.id && during(waiting[i].class_id)) waiting.splice(i, 1);
    return booked.length;
  };
  const done = (extra: Row): MockResult => {
    if (request) Object.assign(request, { status: "approved", response_note: text(args.p_response), resolved_at: new Date().toISOString() });
    tables.persist();
    return lifecycle(extra);
  };

  switch (name) {
    case "member_freeze": {
      const from = String(args.p_from ?? "");
      const to = String(args.p_to ?? "");
      const days = freezeLength(from, to);
      if (days === 0 || days > 365 || from < today || from > addDays(today, 365)) {
        return refuse("A freeze starts between today and a year from now, and lasts at most a year", "dates", "22023");
      }
      if (member.freeze_from) return refuse("This membership already has a freeze", "already_frozen");
      if (member.status !== "active" || (expiry && expiry < today)) return refuse("Only a current membership can be frozen", "not_active");
      if ((expiry && expiry < from) || (member.cancel_at && String(member.cancel_at) < from)) {
        return refuse("The membership ends before the freeze would start", "ends_first");
      }
      Object.assign(member, { freeze_from: from, freeze_until: to });
      if (from === today) {
        member.status = "suspended";
        if (expiry) member.expiry_date = addDays(expiry, days);
        if (member.cancel_at) member.cancel_at = addDays(String(member.cancel_at), days);
      }
      record(from === today ? "frozen" : "freeze_scheduled", from, { until: to, days });
      return done({ cancelled_bookings: release(from, to) });
    }
    case "member_unfreeze": {
      if (!member.freeze_from) return refuse("This membership is not frozen", "not_frozen");
      const from = String(member.freeze_from);
      const until = String(member.freeze_until);
      const running = member.status === "suspended";
      const used = running ? Math.max(freezeLength(from, addDays(today, -1)), 0) : 0;
      if (running) {
        const unused = freezeLength(from, until) - used;
        member.status = "active";
        if (expiry) member.expiry_date = addDays(expiry, -unused);
        if (member.cancel_at) member.cancel_at = addDays(String(member.cancel_at), -unused);
      }
      Object.assign(member, { freeze_from: null, freeze_until: null });
      record(running ? "unfrozen" : "freeze_called_off", running ? today : from, running ? { days: used } : { until });
      return done({ frozen_days: used });
    }
    case "member_cancel": {
      if (member.status === "inactive") return refuse("This membership has already ended", "already_ended");
      if (args.p_when === "end_of_period") {
        if (!expiry || expiry < today) return refuse("There is no paid period left to run out", "no_period");
        member.cancel_at = expiry;
        record("cancel_scheduled", expiry);
        return done({ last_day: expiry, cancelled_bookings: release(addDays(expiry, 1), null) });
      }
      const last = expiry && expiry < today ? expiry : today;
      Object.assign(member, { status: "inactive", membership_status: "inactive", expiry_date: last, cancel_at: null, freeze_from: null, freeze_until: null });
      record("cancelled", last);
      return done({ last_day: last, cancelled_bookings: release(today, null) });
    }
    default: {
      if (!member.cancel_at) return refuse("This membership is not cancelled", "not_cancelled");
      record("cancel_called_off", today, { until: member.cancel_at });
      member.cancel_at = null;
      return done({});
    }
  }
}
