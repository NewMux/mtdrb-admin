// Client side of the class roster (supabase/migrations/20270102090000_class_roster.sql).
//
// Every change goes through a function that checks the caller, holds the class and
// enforces its capacity, and answers with the roster as it is afterwards. When a place
// comes free the database gives it to the next person waiting; this file never decides that.

import { planNameOf } from "../utils/memberDetails";
import { supabase } from "../supabaseClient";
import { parseBookingRules, type BookingRules } from "../utils/bookingRules";
import { memberSearchClauses } from "./memberList";

export type BookingStatus = "booked" | "checked_in" | "completed" | "cancelled" | "no_show";
const BOOKING_STATUSES: readonly string[] = ["booked", "checked_in", "completed", "cancelled", "no_show"];

/** The refusals the screen explains in its own words (the function's HINT). */
export const ROSTER_ERRORS = [
  "class_full", "class_cancelled", "class_ended", "class_started", "already_booked", "already_waiting",
  "has_places", "too_early", "not_started", "nobody_waiting", "not_allowed", "failed",
] as const;
export type RosterErrorKey = (typeof ROSTER_ERRORS)[number];

export class RosterError extends Error {
  readonly key: RosterErrorKey;
  constructor(message: string, key: RosterErrorKey) {
    super(message);
    this.name = "RosterError";
    this.key = key;
  }
}

type DbError = { message: string; code?: string; hint?: string | null } | null;
const client = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError }>;
};

export function rosterErrorKey(error: { code?: string; hint?: string | null }): RosterErrorKey {
  if (error.hint && (ROSTER_ERRORS as readonly string[]).includes(error.hint)) return error.hint as RosterErrorKey;
  return error.code === "42501" ? "not_allowed" : "failed";
}

export interface RosterPerson {
  memberId: string;
  name: string;
  phone: string;
  plan: string;
  expiryDate: string | null;
  /** Their membership is current; the front desk may book them either way. */
  canBook: boolean;
}

export interface RosterBooking extends RosterPerson {
  id: string;
  status: BookingStatus;
  checkInTime: string | null;
  fromWaitlist: boolean;
  /** They cancelled after the free-cancellation time. */
  lateCancel: boolean;
  /** The desk decided this late cancellation or no-show should not count. */
  excused: boolean;
  /** Late cancellations and no-shows that still count; 0 when no limit is set. */
  strikes: number;
  /** They cannot book for themselves until then. */
  blockedUntil: string | null;
}

export interface RosterWaiting extends RosterPerson {
  id: string;
  joinedAt: string | null;
}

export interface ClassRoster {
  id: string;
  name: string;
  status: string;
  startTime: string;
  endTime: string;
  capacity: number;
  taken: number;
  spotsLeft: number;
  /** What customers booking for themselves are held to in this class. */
  rules: BookingRules;
  bookings: RosterBooking[];
  waitlist: RosterWaiting[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const count = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const records = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter(isRecord) : []);

const person = (v: Record<string, unknown>): RosterPerson => ({
  memberId: str(v.member_id),
  name: `${str(v.first_name)} ${str(v.last_name)}`.trim(),
  phone: str(v.phone),
  plan: str(v.plan),
  expiryDate: str(v.expiry_date) || null,
  canBook: v.can_book === true,
});

export function parseRoster(data: unknown): ClassRoster {
  if (!isRecord(data) || !isRecord(data.class)) throw new RosterError("Unexpected answer", "failed");
  const c = data.class;
  return {
    id: str(c.id),
    name: str(c.name),
    status: str(c.status),
    startTime: str(c.start_time),
    endTime: str(c.end_time),
    capacity: count(c.capacity),
    taken: count(c.taken),
    spotsLeft: count(c.spots_left),
    rules: parseBookingRules(c.rules),
    bookings: records(data.bookings)
      .filter((b) => BOOKING_STATUSES.includes(str(b.status)))
      .map((b) => ({
        ...person(b),
        id: str(b.id),
        status: b.status as BookingStatus,
        checkInTime: str(b.check_in_time) || null,
        fromWaitlist: b.from_waitlist === true,
        lateCancel: b.late_cancel === true,
        excused: b.excused === true,
        strikes: count(b.strikes),
        blockedUntil: str(b.blocked_until) || null,
      })),
    waitlist: records(data.waitlist).map((w) => ({ ...person(w), id: str(w.id), joinedAt: str(w.joined_at) || null })),
  };
}

async function call(fn: string, args: Record<string, unknown>): Promise<ClassRoster> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new RosterError(error.message, rosterErrorKey(error));
  return parseRoster(data);
}

export const fetchRoster = (classId: string) => call("class_roster", { p_class_id: classId });

/** Books a member; with `checkIn` they are checked in as well (a walk-in). */
export const bookMember = (classId: string, memberId: string, checkIn = false) =>
  call("class_staff_book", { p_class_id: classId, p_member_id: memberId, p_check_in: checkIn });

export const setBookingStatus = (bookingId: string, status: BookingStatus) =>
  call("class_booking_set_status", { p_booking_id: bookingId, p_status: status });

/** Stops a late cancellation or a no-show from counting against someone, or counts it again. */
export const excuseBooking = (bookingId: string, excused: boolean) =>
  call("class_booking_excuse", { p_booking_id: bookingId, p_excused: excused });

export const addToWaitlist = (classId: string, memberId: string) =>
  call("class_waitlist_add", { p_class_id: classId, p_member_id: memberId });

export const removeFromWaitlist = (entryId: string) => call("class_waitlist_remove", { p_entry_id: entryId });

/** Gives a free place to the next person waiting, or to the one named. */
export const promoteFromWaitlist = (classId: string, entryId?: string) =>
  call("class_waitlist_promote", { p_class_id: classId, p_entry_id: entryId ?? null });

export interface MemberOption {
  id: string;
  name: string;
  phone: string;
  plan: string;
  /** Null when they may book; otherwise why the front desk should think twice. */
  warning: "expired" | "not_active" | "frozen" | null;
}

/** Why booking this member deserves a second look; the same rule as portal_member_can_book(). */
export function memberWarning(
  m: { status?: string | null; membership_status?: string | null; expiry_date?: string | null; freeze_from?: string | null; freeze_until?: string | null },
  today: string,
): MemberOption["warning"] {
  if (m.freeze_from && m.freeze_until && m.freeze_from <= today && today <= m.freeze_until) return "frozen";
  if (m.membership_status === "expired" || (m.expiry_date != null && m.expiry_date < today)) return "expired";
  if (m.status !== "active" || !["active", "trial"].includes(m.membership_status ?? "active")) return "not_active";
  return null;
}

export const PICKER_LIMIT = 8;

/**
 * Members matching what was typed (name, email or phone), for the "add a member" box.
 * `notInApp` leaves out those whose app account is connected already.
 */
export async function searchMembers(tenantId: string, term: string, today: string, { notInApp = false } = {}): Promise<MemberOption[]> {
  let query = supabase
    .from("members")
    .select("id, first_name, last_name, phone, status, membership_status, plan_id, membership_type, expiry_date, freeze_from, freeze_until")
    .eq("tenant_id", tenantId);
  if (notInApp) query = query.is("user_id", null);
  for (const clause of memberSearchClauses(term)) query = query.or(clause);
  const { data, error } = await query
    .order("first_name", { ascending: true })
    .order("last_name", { ascending: true })
    .order("id", { ascending: true })
    .limit(PICKER_LIMIT);
  if (error) throw new RosterError(error.message, "failed");
  return (data ?? []).map((m) => ({
    id: m.id,
    name: `${m.first_name ?? ""} ${m.last_name ?? ""}`.trim(),
    phone: m.phone ?? "",
    plan: planNameOf(m),
    warning: memberWarning(m, today),
  }));
}
