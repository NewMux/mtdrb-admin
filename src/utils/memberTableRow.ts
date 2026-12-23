import type { Database } from "../types/supabase";
import { planNameOf, readMemberDetails, type MemberDetails } from "./memberDetails";
import { isMemberGoalType, type MemberGoalType } from "./memberGoalTypes";

/** The member's active goal from the embedded member_main_goals rows. (The old intake keys in metadata are no longer read.) */
function activeGoalType(m: MemberRow): MemberGoalType | undefined {
  const active = (m.member_main_goals ?? []).find((g) => g.status === "active" || g.status == null);
  return isMemberGoalType(active?.goal_type) ? active.goal_type : undefined;
}

export type MemberRow = Database["public"]["Tables"]["members"]["Row"] & {
  /** Embedded by the members list (member_main_goals, filtered to the active goal). */
  member_main_goals?: Array<{ goal_type?: string | null; status?: string | null }> | null;
};

/** The shape the members table, the profile and the member form use. */
export interface TableMember {
  id: string;
  name: string;
  email: string;
  phone: string;
  joinDate: string;
  /** "" = no expiry date recorded. */
  planEnd: string;
  status: "active" | "inactive" | "suspended" | "expired" | "trial";
  membership_status: string | null;
  plan_id: string | null;
  /** The plan's name; "" for somebody on none. */
  membership_type: string;
  tags: string[];
  assignedTrainerId?: string;
  /** The last day of a membership cancelled at the end of its period; gone once it is renewed. */
  endsOn?: string;
  /** The freeze they have, planned or running, both days included. */
  freeze?: { from: string; until: string };
  /** The active goal's type (member_main_goals), e.g. "lose_weight". */
  fitnessGoal?: MemberGoalType;
  reminders_ok: boolean;
  reminders_off_by: string | null;
  details: MemberDetails;
}

const STATUSES = ["active", "inactive", "suspended", "expired", "trial"] as const;

/** A members row as the table shows it. Missing data stays missing: nothing is invented. */
export function toTableMember(m: MemberRow): TableMember {
  const tags = (m.metadata as { tags?: unknown } | null | undefined)?.tags;
  return {
    id: m.id,
    name: `${m.first_name || ""} ${m.last_name || ""}`.trim() || m.email,
    email: m.email,
    phone: m.phone || "",
    joinDate: m.join_date,
    planEnd: m.expiry_date || "",
    status: STATUSES.find((s) => s === m.status) ?? "inactive",
    membership_status: m.membership_status,
    plan_id: m.plan_id,
    membership_type: planNameOf(m),
    tags: Array.isArray(tags) ? tags.filter((v): v is string => typeof v === "string" && v !== "") : [],
    assignedTrainerId: m.trainer_id || undefined,
    endsOn: m.cancel_at ?? undefined,
    freeze: m.freeze_from && m.freeze_until ? { from: m.freeze_from, until: m.freeze_until } : undefined,
    fitnessGoal: activeGoalType(m),
    reminders_ok: m.reminders_ok ?? true,
    reminders_off_by: m.reminders_off_by ?? null,
    details: readMemberDetails(m.metadata),
  };
}

/** Whole days from one calendar day to another (YYYY-MM-DD); null when the date is missing or unreadable. */
export function daysUntil(day: string | null | undefined, today: string): number | null {
  const ms = Date.parse(`${(day ?? "").slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : null;
}

export type MemberStanding = "active" | "trial" | "inactive" | "suspended" | "expired" | "frozen";

/** The membership as it stands on the gym's calendar day: a plan is good through its last day. */
export function memberStanding(
  m: { status: string; membership_status?: string | null; planEnd?: string | null; freeze?: { from: string; until: string } },
  today: string,
): MemberStanding {
  if (m.freeze && m.freeze.from <= today && today <= m.freeze.until) return "frozen";
  // The day after a freeze they are back, before the database has put the status right.
  const back = m.freeze !== undefined && m.freeze.until < today;
  if (!back && (m.status === "suspended" || m.membership_status === "suspended")) return "suspended";
  const left = daysUntil(m.planEnd, today);
  if (m.status === "expired" || m.membership_status === "expired" || (left !== null && left < 0)) return "expired";
  if (m.status === "inactive" || m.membership_status === "inactive" || m.membership_status === "cancelled") return "inactive";
  return m.status === "trial" || m.membership_status === "trial" ? "trial" : "active";
}
