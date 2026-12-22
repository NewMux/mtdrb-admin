/**
 * Dev-only stand-in for the class roster (class_roster, class_staff_book,
 * class_booking_set_status, class_booking_excuse, class_waitlist_add / _remove / _promote), used by the mock
 * Supabase client so Classes -> Roster can be clicked through without a database. Rows
 * live in the mock table store. The real rules (permissions, the plan, row locks) are in
 * supabase/migrations/20270102090000_class_roster.sql; the refusals and the automatic
 * promotion here follow them so the demo behaves the same way.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { parseBookingRules } from "../utils/bookingRules";
import { isoDay } from "./memberGoalsMock";
import type { MockTables } from "./posMock";

type Row = Record<string, unknown>;
type MockResult = { data: unknown; error: { message: string; code?: string; hint?: string } | null };

const refuse = (message: string, hint: string): MockResult => ({ data: null, error: { message, code: "55000", hint } });
const missing = (what: string): MockResult => ({ data: null, error: { message: `${what} not found`, code: "P0002" } });

const HAS_PLACE = ["booked", "checked_in", "completed"];
const HERE = ["checked_in", "completed"];
const at = (v: unknown): number => new Date(String(v)).getTime();
const now = (): string => new Date().toISOString();

/** The same rule as portal_member_can_book(). */
const canBook = (m: Row): boolean =>
  !(m.freeze_from && m.freeze_until && String(m.freeze_from) <= isoDay(new Date()) && isoDay(new Date()) <= String(m.freeze_until)) &&
  m.status === "active" &&
  ["active", "trial"].includes(String(m.membership_status ?? "active")) &&
  (m.expiry_date == null || String(m.expiry_date) >= isoDay(new Date()));

export function mockClassRosterRpc(name: string, args: Record<string, unknown> = {}, tables: MockTables): MockResult | undefined {
  if (!["class_roster", "class_staff_book", "class_booking_set_status", "class_waitlist_add", "class_waitlist_remove", "class_waitlist_promote", "class_booking_excuse"].includes(name)) {
    return undefined;
  }
  const bookings = tables.rows("class_bookings");
  const waitlist = tables.rows("class_waitlist");
  const members = tables.rows("members");
  const events = tables.rows("attendance_events");
  const drop = (rows: Row[], match: (r: Row) => boolean) => {
    for (let i = rows.length - 1; i >= 0; i -= 1) if (match(rows[i])) rows.splice(i, 1);
  };

  const booking = name === "class_booking_set_status" || name === "class_booking_excuse" ? bookings.find((b) => b.id === args.p_booking_id) : undefined;
  if ((name === "class_booking_set_status" || name === "class_booking_excuse") && !booking) return missing("Booking");
  const entry = name === "class_waitlist_remove" || args.p_entry_id ? waitlist.find((w) => w.id === args.p_entry_id) : undefined;
  if ((name === "class_waitlist_remove" || args.p_entry_id) && !entry) return missing("Waitlist entry");
  const classId = args.p_class_id ?? booking?.class_id ?? entry?.class_id;
  const cls = tables.rows("classes").find((c) => c.id === classId);
  if (!cls) return missing("Class");

  const person = (id: unknown): Row => members.find((m) => m.id === id) ?? {};
  const taken = () => bookings.filter((b) => b.class_id === cls.id && HAS_PLACE.includes(String(b.status))).length;
  const full = () => taken() >= Number(cls.capacity);
  const queue = () =>
    waitlist.filter((w) => w.class_id === cls.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const started = at(cls.start_time) <= Date.now();
  const ended = at(cls.end_time) <= Date.now();

  const place = (memberId: unknown, source: string): Row => {
    drop(waitlist, (w) => w.class_id === cls.id && w.member_id === memberId);
    const known = bookings.find((b) => b.class_id === cls.id && b.member_id === memberId);
    if (known) return Object.assign(known, { status: "booked", check_in_time: null, metadata: { source } });
    const fresh: Row = {
      id: globalThis.crypto.randomUUID(), tenant_id: cls.tenant_id, class_id: cls.id, member_id: memberId, status: "booked",
      check_in_time: null, metadata: { source }, created_at: now(), classes: { ...cls },
    };
    bookings.push(fresh);
    return fresh;
  };

  const change = (b: Row, status: string): MockResult | null => {
    if (b.status === status) return null;
    const had = HAS_PLACE.includes(String(b.status));
    if (status !== "cancelled" && cls.status === "cancelled") return refuse("This class is cancelled", "class_cancelled");
    if (HERE.includes(status) && at(cls.start_time) - Date.now() > 12 * 3_600_000) return refuse("Check-in opens 12 hours before the class", "too_early");
    if (status === "no_show" && !started) return refuse("The class has not started yet", "not_started");
    if (!had && HAS_PLACE.includes(status) && full()) return refuse("This class is full", "class_full");
    const eventId = `class-booking-${String(b.id)}`;
    b.status = status;
    if (HERE.includes(status)) {
      const when = ended ? String(cls.start_time) : now();
      b.check_in_time = when;
      const sameDay = events.some((e) => e.member_id === b.member_id && e.status === "accepted" && isoDay(new Date(String(e.occurred_at))) === isoDay(new Date(when)));
      if (!sameDay) {
        events.push({
          id: globalThis.crypto.randomUUID(), tenant_id: cls.tenant_id, member_id: b.member_id, external_event_id: eventId,
          occurred_at: when, received_at: now(), direction: ended ? "access" : "check_in", method: "staff", source_type: "web",
          status: "accepted", metadata: { source: "class_roster", class_id: cls.id },
        });
      }
    } else {
      b.check_in_time = null;
      drop(events, (e) => e.external_event_id === eventId);
    }
    // A place came free before the class: the next person who may book gets it.
    if (had && !HAS_PLACE.includes(status) && cls.status === "scheduled" && !started && !full()) {
      const next = queue().find((w) => canBook(person(w.member_id)));
      if (next) place(next.member_id, "waitlist");
    }
    return null;
  };

  if (name === "class_staff_book") {
    if (!members.some((m) => m.id === args.p_member_id)) return missing("Member");
    if (cls.status === "cancelled") return refuse("This class is cancelled", "class_cancelled");
    if (args.p_check_in !== true && ended) return refuse("This class has ended", "class_ended");
    if (bookings.some((b) => b.class_id === cls.id && b.member_id === args.p_member_id && HAS_PLACE.includes(String(b.status)))) {
      return refuse("They are already in this class", "already_booked");
    }
    if (full()) return refuse("This class is full", "class_full");
    if (args.p_check_in === true && at(cls.start_time) - Date.now() > 12 * 3_600_000) return refuse("Check-in opens 12 hours before the class", "too_early");
    const b = place(args.p_member_id, "staff");
    if (args.p_check_in === true) change(b, "checked_in");
  }
  if (booking && name === "class_booking_excuse") {
    booking.metadata = { ...((booking.metadata as Row | undefined) ?? {}), excused: args.p_excused !== false };
  } else if (booking) {
    const refused = change(booking, String(args.p_status));
    if (refused) return refused;
  }
  if (name === "class_waitlist_add") {
    if (started) return refuse("This class has started", "class_started");
    if (bookings.some((b) => b.class_id === cls.id && b.member_id === args.p_member_id && HAS_PLACE.includes(String(b.status)))) {
      return refuse("They are already in this class", "already_booked");
    }
    if (waitlist.some((w) => w.class_id === cls.id && w.member_id === args.p_member_id)) return refuse("They are already waiting", "already_waiting");
    if (!full()) return refuse("There are places left", "has_places");
    waitlist.push({
      id: globalThis.crypto.randomUUID(), tenant_id: cls.tenant_id, class_id: cls.id, member_id: args.p_member_id, status: "waiting",
      position: queue().length + 1, created_at: now(),
    });
  }
  if (name === "class_waitlist_remove") drop(waitlist, (w) => w.id === entry?.id);
  if (name === "class_waitlist_promote") {
    if (ended) return refuse("This class has ended", "class_ended");
    if (full()) return refuse("This class is full", "class_full");
    const next = entry ?? queue().find((w) => canBook(person(w.member_id)));
    if (!next) return refuse("Nobody is waiting", "nobody_waiting");
    place(next.member_id, "waitlist");
  }

  if (name !== "class_roster") {
    cls.current_bookings = taken();
    tables.persist();
  }

  const saved = (tables.rows("gym_settings")[0]?.metadata as Row | undefined)?.booking as Row | undefined;
  const rules: Row = { ...saved, ...((cls.metadata as Row | undefined)?.booking as Row | undefined) };
  const limit = parseBookingRules(rules).strikeLimit;
  const meta = (b: Row): Row => (b.metadata as Row | undefined) ?? {};
  const strikes = (memberId: unknown): number =>
    bookings.filter((b) => b.member_id === memberId && meta(b).excused !== true && (b.status === "no_show" || (b.status === "cancelled" && meta(b).late_cancel === true))).length;

  const describe = (row: Row): Row => {
    const m = person(row.member_id);
    return {
      id: row.id, member_id: row.member_id, first_name: m.first_name, last_name: m.last_name, phone: m.phone,
      plan: m.membership_type, expiry_date: m.expiry_date ?? null, can_book: canBook(m),
    };
  };
  return {
    data: {
      class: {
        id: cls.id, name: cls.name, status: cls.status, room: cls.room, start_time: cls.start_time, end_time: cls.end_time,
        capacity: cls.capacity, rules, taken: taken(), spots_left: Math.max(Number(cls.capacity) - taken(), 0),
      },
      bookings: bookings
        .filter((b) => b.class_id === cls.id)
        .map((b) => ({
          ...describe(b), status: b.status, check_in_time: b.check_in_time ?? null, booked_at: b.created_at,
          from_waitlist: meta(b).source === "waitlist",
          late_cancel: b.status === "cancelled" && meta(b).late_cancel === true, excused: meta(b).excused === true,
          strikes: limit > 0 ? strikes(b.member_id) : null,
          blocked_until: limit > 0 && strikes(b.member_id) >= limit
            ? new Date(Date.now() + parseBookingRules(rules).blockDays * 86_400_000).toISOString() : null,
        }))
        .sort((a, b) => String((a as Row).first_name).localeCompare(String((b as Row).first_name))),
      waitlist: queue().map((w) => ({ ...describe(w), joined_at: w.created_at })),
    },
    error: null,
  };
}
