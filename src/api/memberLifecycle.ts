// Freezing a membership, and ending one now or when its paid period runs out
// (supabase/migrations/20270110090000_member_freeze_and_cancellation.sql).
//
// The dates, the class places given back and the history are all the database's work, in
// one step: these functions ask for it and read the answer.

import { planNameOf } from "../utils/memberDetails";
import { supabase } from "../supabaseClient";
import { toZonedDateString } from "../utils/periodBoundaries";

export type CancellationType = "immediate" | "end_of_period";

export const CANCELLATION_REASONS = [
  "member_request", "relocation", "financial", "health", "dissatisfied", "inactivity", "violation", "other",
] as const;
export type CancellationReason = (typeof CANCELLATION_REASONS)[number];

export const FREEZE_REASONS = ["travel", "health", "work", "financial", "other"] as const;
export type FreezeReason = (typeof FREEZE_REASONS)[number];

/** Why something was refused, as a key under members.lifecycle.errors. */
export const LIFECYCLE_ERRORS = [
  "dates", "already_frozen", "not_active", "ends_first", "not_frozen", "already_ended", "no_period",
  "not_cancelled", "member_frozen", "answered", "not_allowed", "failed",
] as const;
export type LifecycleErrorKey = (typeof LIFECYCLE_ERRORS)[number];

export class LifecycleError extends Error {
  constructor(readonly key: LifecycleErrorKey, message: string) {
    super(message);
    this.name = "LifecycleError";
  }
}

type DbError = { message: string; code?: string; hint?: string | null };
const client = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError | null }>;
};

export function lifecycleErrorKey(error: DbError): LifecycleErrorKey {
  const known = LIFECYCLE_ERRORS.find((k) => k === error.hint);
  if (known) return known;
  if (error.code === "42501") return "not_allowed";
  return error.code === "P0002" && /request/i.test(error.message) ? "answered" : "failed";
}

async function call(fn: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new LifecycleError(lifecycleErrorKey(error), error.message);
  if (!isRecord(data)) throw new LifecycleError("failed", "Unexpected answer");
  return data;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const day = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const count = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

export interface MemberFreeze {
  from: string;
  /** The last frozen day, included. */
  until: string;
  /** False while it is only planned. */
  active: boolean;
}

/** Where the membership stands, as every change answers with it. */
export interface MemberLifecycle {
  expiryDate: string | null;
  /** The last day of a membership that is cancelled but still paid for. */
  cancelAt: string | null;
  freeze: MemberFreeze | null;
  cancelledBookings: number;
}

export function parseLifecycle(data: unknown): MemberLifecycle {
  const d = isRecord(data) ? data : {};
  const f = isRecord(d.freeze) ? d.freeze : {};
  const from = day(f.from);
  const until = day(f.until);
  return {
    expiryDate: day(d.expiry_date),
    cancelAt: day(d.cancel_at),
    freeze: from && until ? { from, until, active: f.active === true } : null,
    cancelledBookings: count(d.cancelled_bookings),
  };
}

/** The request from the app this answers: it is approved in the same step. */
export interface AnsweredRequest {
  id: string;
  response?: string;
}

const answer = (request?: AnsweredRequest) => ({ p_request_id: request?.id ?? null, p_response: request?.response?.trim() || null });

export async function freezeMember(input: {
  memberId: string; from: string; until: string; reason: FreezeReason; note?: string; request?: AnsweredRequest;
}): Promise<MemberLifecycle> {
  return parseLifecycle(await call("member_freeze", {
    p_member_id: input.memberId, p_from: input.from, p_to: input.until, p_reason: input.reason,
    p_note: input.note?.trim() || null, ...answer(input.request),
  }));
}

/** Ends a running freeze today, or calls off one that has not started. */
export async function unfreezeMember(memberId: string): Promise<MemberLifecycle> {
  return parseLifecycle(await call("member_unfreeze", { p_member_id: memberId }));
}

export async function cancelMembership(input: {
  memberId: string; type: CancellationType; reason: CancellationReason; note?: string; request?: AnsweredRequest;
}): Promise<MemberLifecycle & { lastDay: string }> {
  const data = await call("member_cancel", {
    p_member_id: input.memberId, p_when: input.type, p_reason: input.reason, p_note: input.note?.trim() || null, ...answer(input.request),
  });
  return { ...parseLifecycle(data), lastDay: day(data.last_day) ?? "" };
}

/** They are staying after all. */
export async function undoCancellation(memberId: string): Promise<MemberLifecycle> {
  return parseLifecycle(await call("member_cancel_undo", { p_member_id: memberId }));
}

export const MEMBER_EVENTS = [
  "freeze_scheduled", "frozen", "unfrozen", "freeze_called_off", "cancel_scheduled", "cancelled", "cancel_called_off",
] as const;
export type MemberEventKind = (typeof MEMBER_EVENTS)[number];

export interface MemberEvent {
  id: string;
  event: MemberEventKind;
  on: string;
  until: string | null;
  days: number | null;
  reason: string | null;
  note: string | null;
}

export function parseMemberEvents(data: unknown): MemberEvent[] {
  const rows = isRecord(data) && Array.isArray(data.events) ? data.events.filter(isRecord) : [];
  return rows.flatMap((r) => {
    const event = MEMBER_EVENTS.find((e) => e === r.event);
    const on = day(r.on);
    if (!event || !on) return [];
    return [{ id: String(r.id), event, on, until: day(r.until), days: typeof r.days === "number" ? r.days : null, reason: text(r.reason), note: text(r.note) }];
  });
}

/** Where the membership stands and what happened to it, newest first. */
export async function fetchMemberHistory(memberId: string): Promise<MemberLifecycle & { events: MemberEvent[] }> {
  const data = await call("member_history", { p_member_id: memberId });
  return { ...parseLifecycle(data), events: parseMemberEvents(data) };
}

export interface CancellationSummary {
  days: number;
  total: number;
  reasons: Array<{ reason: CancellationReason; count: number }>;
  /** Cancelled, and still coming until their last day. */
  leaving: number;
  frozen: number;
}

export function parseCancellationSummary(data: unknown): CancellationSummary {
  const d = isRecord(data) ? data : {};
  return {
    days: count(d.days),
    total: count(d.total),
    reasons: (Array.isArray(d.reasons) ? d.reasons.filter(isRecord) : []).map((r) => ({
      reason: CANCELLATION_REASONS.find((k) => k === r.reason) ?? "other", count: count(r.count),
    })),
    leaving: count(d.leaving),
    frozen: count(d.frozen),
  };
}

export async function fetchCancellationSummary(days = 90): Promise<CancellationSummary> {
  return parseCancellationSummary(await call("member_cancellation_summary", { p_days: days }));
}

/** The last day already paid for, or null when there is no such period left to run out. */
export function paidUntil(expiryDate: string | null | undefined, timezone: string, now: Date): string | null {
  const expiry = day(expiryDate);
  return expiry && expiry >= toZonedDateString(now, timezone) ? expiry : null;
}

/** How many days a freeze lasts, both ends included; 0 when the dates make no sense. */
export function freezeLength(from: string, until: string): number {
  const ms = Date.parse(`${until}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 86_400_000) + 1 : 0;
}

/** A calendar day moved by some days (YYYY-MM-DD). */
export function addDays(from: string, days: number): string {
  const [y, m, d] = from.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** What the freeze and cancel screens need to know about someone. */
export interface LifecycleMember {
  id?: string;
  name: string | null;
  email?: string | null;
  membership_type?: string | null;
  /** The last paid day; "" when none is recorded. */
  planEnd?: string | null;
  endsOn?: string;
  freeze?: { from: string; until: string };
}

/** The member a request is about, for a screen that only has their id. */
export async function fetchLifecycleMember(memberId: string): Promise<LifecycleMember> {
  const { data, error } = await supabase
    .from("members")
    .select("id, first_name, last_name, email, plan_id, membership_type, expiry_date, cancel_at, freeze_from, freeze_until")
    .eq("id", memberId)
    .maybeSingle();
  if (error || !data) throw new LifecycleError("failed", error?.message ?? "Member not found");
  return {
    id: data.id,
    name: [data.first_name, data.last_name].filter(Boolean).join(" ") || data.email,
    email: data.email,
    membership_type: planNameOf(data),
    planEnd: data.expiry_date ?? null,
    endsOn: data.cancel_at ?? undefined,
    freeze: data.freeze_from && data.freeze_until ? { from: data.freeze_from, until: data.freeze_until } : undefined,
  };
}
