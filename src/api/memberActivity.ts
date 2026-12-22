// Who is really coming, and who has gone quiet
// (supabase/migrations/20270103090000_member_activity.sql).
//
// The database works every figure out from the visits the business records: check-ins,
// classes attended and sessions its coaches logged. The counts on the dashboard, the lists
// behind them and the tags on each row come from the same place, so nothing here
// recalculates them. All of it needs members.manage.

import { supabase } from "../supabaseClient";

export const MEMBER_SEGMENTS = ["at_risk", "no_visit", "expiring", "lapsed", "overdue", "regulars"] as const;
export type MemberSegment = (typeof MEMBER_SEGMENTS)[number];
export const isMemberSegment = (v: unknown): v is MemberSegment => (MEMBER_SEGMENTS as readonly unknown[]).includes(v);

/** The lengths of time a list can be asked for; the first is what it means without one. */
export const SEGMENT_DAYS: Partial<Record<MemberSegment, readonly number[]>> = {
  no_visit: [14, 30, 60, 90],
  expiring: [30, 7],
};

/** The days to ask for: what was given when the list knows it, else the list's default, else none. */
export function segmentDays(segment: MemberSegment, days?: number | null): number | null {
  const known = SEGMENT_DAYS[segment];
  if (!known) return null;
  return days != null && Number.isInteger(days) && days >= 1 && days <= 365 ? days : known[0];
}

/** The members page showing this list. */
export function segmentPath(segment: MemberSegment, days?: number): string {
  const q = new URLSearchParams({ segment });
  if (days !== undefined) q.set("days", String(days));
  return `/dashboard/members?${q.toString()}`;
}

export const RISK_REASONS = ["no_visit", "visits_down", "new_quiet", "expiring", "overdue_invoice"] as const;
export type RiskReason = (typeof RISK_REASONS)[number];

export class MemberActivityError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "MemberActivityError";
    this.code = code;
  }
}

type DbError = { message: string; code?: string } | null;
const client = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError }>;
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (v !== null && v !== "" && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);
const reasonsOf = (v: unknown): RiskReason[] =>
  Array.isArray(v) ? RISK_REASONS.filter((r) => v.includes(r)) : [];

async function call(fn: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new MemberActivityError(error.message, error.code);
  return data;
}

export interface MemberActivity {
  /** The gym's calendar day of the last visit; null when none was ever recorded. */
  lastVisitOn: string | null;
  /** Days with a visit in the last 30, and in the 30 before those. */
  visits30: number;
  visitsPrev30: number;
  /** Null while the business records no visits, so silence means nothing. */
  quietDays: number | null;
  daysToExpiry: number | null;
  nextClassAt: string | null;
  nextClassName: string;
  /** Null without billing access. */
  overdueCount: number | null;
  overdueAmount: number | null;
  lapsed: boolean;
  /** Why this member needs attention; empty for everyone else. */
  reasons: RiskReason[];
}

/** The function answers for 200 members at a time. */
const MAX_IDS = 200;

export async function fetchMemberActivity(memberIds: string[]): Promise<Map<string, MemberActivity>> {
  const ids = memberIds.slice(0, MAX_IDS);
  const byMember = new Map<string, MemberActivity>();
  if (ids.length === 0) return byMember;
  const data = await call("member_activity", { p_member_ids: ids });
  for (const row of Array.isArray(data) ? data.filter(isRecord) : []) {
    byMember.set(str(row.member_id), {
      lastVisitOn: str(row.last_visit_on) || null,
      visits30: num(row.visits_30) ?? 0,
      visitsPrev30: num(row.visits_prev_30) ?? 0,
      quietDays: num(row.quiet_days),
      daysToExpiry: num(row.days_to_expiry),
      nextClassAt: str(row.next_class_at) || null,
      nextClassName: str(row.next_class_name),
      overdueCount: num(row.overdue_count),
      overdueAmount: num(row.overdue_amount),
      lapsed: row.lapsed === true,
      reasons: reasonsOf(row.reasons),
    });
  }
  return byMember;
}

export interface AttentionPerson {
  memberId: string;
  name: string;
  quietDays: number | null;
  daysToExpiry: number | null;
  reasons: RiskReason[];
}

export interface MemberAttention {
  /** False while the business records no visits: visit figures mean nothing then. */
  tracking: boolean;
  current: number;
  atRisk: number;
  noVisit14: number;
  expiring7: number;
  expiring30: number;
  lapsed: number;
  regulars: number;
  /** Null without billing access. */
  overdue: number | null;
  /** The few who need it most. */
  people: AttentionPerson[];
}

export async function fetchMemberAttention(): Promise<MemberAttention> {
  const data = await call("member_attention");
  if (!isRecord(data)) throw new MemberActivityError("Unexpected answer");
  return {
    tracking: data.tracking === true,
    current: num(data.current) ?? 0,
    atRisk: num(data.at_risk) ?? 0,
    noVisit14: num(data.no_visit_14) ?? 0,
    expiring7: num(data.expiring_7) ?? 0,
    expiring30: num(data.expiring_30) ?? 0,
    lapsed: num(data.lapsed) ?? 0,
    regulars: num(data.regulars) ?? 0,
    overdue: num(data.overdue),
    people: (Array.isArray(data.people) ? data.people.filter(isRecord) : []).map((p) => ({
      memberId: str(p.member_id),
      name: `${str(p.first_name)} ${str(p.last_name)}`.trim(),
      quietDays: num(p.quiet_days),
      daysToExpiry: num(p.days_to_expiry),
      reasons: reasonsOf(p.reasons),
    })),
  };
}
