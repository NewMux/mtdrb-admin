// The members list for gyms of any size: one page at a time, searched and
// filtered in the database. (The page used to download every member and filter in
// the browser, which stops being reasonable somewhere in the tens of thousands.)

import { supabase } from "../supabaseClient";
import { fetchAllRows } from "../utils/fetchAllRows";
import { activeFilters, notActiveFilter } from "../utils/memberActivity";
import { toTableMember, type MemberRow, type TableMember } from "../utils/memberTableRow";
import type { MemberGoalType } from "../utils/memberGoalTypes";
import { segmentDays, type MemberSegment } from "./memberActivity";

export const MEMBER_PAGE_SIZES = [10, 25, 50, 100] as const;
export const MAX_SEARCH_WORDS = 5;
export const MAX_SEARCH_LENGTH = 100;

export type MemberFilter = "all" | "active" | "inactive" | "new";

export class MemberListError extends Error {}

const errorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
};

/**
 * One filter expression per word the person typed; PostgREST ANDs repeated `or`
 * parameters, so "ahmed mans" finds Ahmed Al-Mansoori, and each word may match the
 * first name, last name, email or phone.
 *
 * `,` `(` `)` `"` `\` `:` and the wildcards `%` `*` would change the meaning of the
 * expression (or let someone inject another condition), so they are removed rather
 * than escaped; names, emails and phone numbers do not need them.
 */
export function memberSearchClauses(term: string): string[] {
  const words = term
    .slice(0, MAX_SEARCH_LENGTH)
    .replace(/[,()"\\:%*]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_SEARCH_WORDS);
  return words.map((word) => {
    const pattern = `%${word}%`;
    return `first_name.ilike.${pattern},last_name.ilike.${pattern},email.ilike.${pattern},phone.ilike.${pattern}`;
  });
}

export interface MemberPageParams {
  tenantId: string;
  /** 1-based */
  page: number;
  pageSize: number;
  search: string;
  filter: MemberFilter;
  /** Today and the first day of this month, on the business's calendar. */
  today: string;
  monthStart: string;
  /** Only members whose active goal is this one (member_main_goals). */
  goal?: MemberGoalType | null;
  /** Only the members of an activity list (members_in_segment), with its number of days. */
  segment?: MemberSegment | null;
  days?: number | null;
  /** Only members on this plan (plans.id), or coached by this trainer (trainers.id). */
  planId?: string | null;
  trainerId?: string | null;
}

/** The part of the query builder the list uses. */
interface MemberQuery extends PromiseLike<{ data: unknown[] | null; error: unknown; count: number | null }> {
  eq: (column: string, value: unknown) => MemberQuery;
  or: (filters: string) => MemberQuery;
  gte: (column: string, value: string) => MemberQuery;
  order: (column: string, options: { ascending: boolean }) => MemberQuery;
  range: (from: number, to: number) => MemberQuery;
}

/**
 * Every member, or those of one activity list. members_in_segment() returns member rows,
 * so the same search, filters, sorting and paging run on both in the database.
 */
function memberRows(columns: string, { segment, days }: Pick<MemberPageParams, "segment" | "days">): MemberQuery {
  if (!segment) return supabase.from("members").select(columns, { count: "exact" }) as unknown as MemberQuery;
  const client = supabase as unknown as {
    rpc: (fn: string, args: Record<string, unknown>, options: { count: "exact" }) => { select: (columns: string) => MemberQuery };
  };
  return client
    .rpc("members_in_segment", { p_segment: segment, p_days: segmentDays(segment, days) }, { count: "exact" })
    .select(columns);
}

export interface MemberPage {
  rows: TableMember[];
  total: number;
}

export async function fetchMemberPage(params: MemberPageParams): Promise<MemberPage> {
  const pageSize = Math.min(Math.max(Math.floor(params.pageSize) || 10, 1), 200);
  const page = Math.max(Math.floor(params.page) || 1, 1);
  const from = (page - 1) * pageSize;

  // Each row carries its active goal (at most one: member_main_goals_one_active); with a
  // goal filter the join is inner, so only members holding that goal come back.
  const columns = params.goal ? "*, member_main_goals!inner(goal_type, status)" : "*, member_main_goals(goal_type, status)";
  let query = memberRows(columns, params).eq("tenant_id", params.tenantId);
  query = query.eq("member_main_goals.status", "active");
  if (params.goal) query = query.eq("member_main_goals.goal_type", params.goal);
  if (params.planId) query = query.eq("plan_id", params.planId);
  if (params.trainerId) query = query.eq("trainer_id", params.trainerId);
  for (const clause of memberSearchClauses(params.search)) query = query.or(clause);
  if (params.filter === "active") {
    query = query.eq("status", "active");
    for (const rule of activeFilters(params.today)) query = query.or(rule);
  }
  if (params.filter === "inactive") query = query.or(notActiveFilter(params.today));
  if (params.filter === "new") query = query.gte("join_date", params.monthStart);

  const { data, error, count } = await query
    .order("first_name", { ascending: true })
    .order("last_name", { ascending: true })
    .order("id", { ascending: true })
    .range(from, from + pageSize - 1);
  if (error) throw new MemberListError(errorMessage(error));
  return { rows: (data ?? []).map((row) => toTableMember(row as unknown as MemberRow)), total: count ?? 0 };
}

/** The newest members, for the dashboard tab. */
export async function fetchRecentMembers(tenantId: string, limit = 5): Promise<TableMember[]> {
  const { data, error } = await supabase
    .from("members")
    .select("*, member_main_goals(goal_type, status)")
    .eq("tenant_id", tenantId)
    .eq("member_main_goals.status", "active")
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(limit);
  if (error) throw new MemberListError(errorMessage(error));
  return (data ?? []).map((row) => toTableMember(row as MemberRow));
}

export interface MemberCounts {
  total: number;
  active: number;
  inactive: number;
  newThisMonth: number;
  /** Members who had joined by the end of last month. */
  previousTotal: number;
  /** ...and whose plan had not run out by then (see utils/memberActivity.ts). */
  previousActive: number;
}

export interface MemberCountParams {
  tenantId: string;
  /** Today, the first day of this month and the last of the one before, on the business's calendar. */
  today: string;
  monthStart: string;
  lastMonthEnd: string;
}

/** Head-only counts, so nothing is downloaded however many members there are. */
export async function fetchMemberCounts(params: MemberCountParams): Promise<MemberCounts> {
  const { today, monthStart, lastMonthEnd } = params;
  const base = () => supabase.from("members").select("id", { count: "exact", head: true }).eq("tenant_id", params.tenantId);
  const [status, expiry] = activeFilters(today);
  const results = await Promise.all([
    base(),
    base().eq("status", "active").or(status).or(expiry),
    base().gte("join_date", monthStart),
    base().lte("join_date", lastMonthEnd),
    base().lte("join_date", lastMonthEnd).or(`expiry_date.is.null,expiry_date.gte.${lastMonthEnd}`),
  ]);
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new MemberListError(errorMessage(failed.error));
  const [total, active, fresh, previousTotal, previousActive] = results.map((r) => r.count ?? 0);
  return { total, active, inactive: total - active, newThisMonth: fresh, previousTotal, previousActive };
}

/** Every member, for the CSV export: paged so a big gym is not cut off at 1,000 rows. */
export async function fetchAllMembersForExport(tenantId: string): Promise<MemberRow[]> {
  return fetchAllRows((from, to) =>
    supabase
      .from("members")
      .select("*, member_main_goals(goal_type, status)")
      .eq("tenant_id", tenantId)
      .eq("member_main_goals.status", "active")
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to),
  ) as Promise<MemberRow[]>;
}
