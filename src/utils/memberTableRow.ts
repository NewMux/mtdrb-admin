import type { Database } from "../types/supabase";
import type { Member } from "../types/member";
import { toLocalDateString } from "./analyticsRange";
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

// Shape of the application-specific data stored in members.metadata (jsonb)
export interface MemberRowMetadata {
  gender?: string;
  age?: number;
  membership_price?: number | string;
  tags?: string[];
  membership_type?: string;
  address?: string | null;
  date_of_birth?: string | null;
  language?: string | null;
  emergency_contact?: string | null;
  injuries?: string[] | null;
  staff_notes?: string | null;
  notes?: string | null;
  health_conditions?: string[] | null;
  medical_conditions?: string[] | null;
}

const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v !== "") : [];

// The shape the members table renders.
export type TableMember = Member & {
  id: string;
  name: string;
  phone: string;
  age?: number;
  gender: "Male" | "Female" | "Other";
  joinDate: string;
  /** "" = no expiry date recorded. */
  planEnd: string;
  status: "active" | "inactive" | "suspended" | "expired" | "trial";
  membershipPrice?: number;
  tags: string[];
  assignedTrainerId?: string;
  /** The last day of a membership cancelled at the end of its period; gone once it is renewed. */
  endsOn?: string;
  /** The freeze they have, planned or running, both days included. */
  freeze?: { from: string; until: string };
  /** The active goal's type (member_main_goals), e.g. "lose_weight". */
  fitnessGoal?: MemberGoalType;
};

/** A members row as the table shows it. Missing data stays missing: nothing is invented. */
export function toTableMember(m: MemberRow): TableMember {
  const metadata = (m.metadata as MemberRowMetadata | null | undefined) ?? {};
  const rawStatus = String(m.status);
  const status: TableMember["status"] =
    rawStatus === "active"
      ? "active"
      : rawStatus === "inactive"
        ? "inactive"
        : rawStatus === "suspended"
          ? "suspended"
          : rawStatus === "trial"
            ? "trial"
            : rawStatus === "expired"
              ? "expired"
              : "inactive";
  return {
    id: m.id,
    name: `${m.first_name || ""} ${m.last_name || ""}`.trim() || m.email,
    email: m.email,
    phone: m.phone || "",
    age: metadata.age,
    gender: (["Male", "Female", "Other"].includes(metadata.gender ?? "")
      ? metadata.gender
      : "Other") as "Male" | "Female" | "Other",
    joinDate:
      m.join_date ||
      (m.created_at ? toLocalDateString(new Date(m.created_at)) : "") ||
      toLocalDateString(new Date()),
    planEnd: m.expiry_date || "", // "" = no expiry date recorded
    status,
    membershipPrice: parseFloat(String(metadata.membership_price ?? "")) || undefined,
    tags: metadata.tags || [],
    assignedTrainerId: m.trainer_id || undefined,
    endsOn: m.cancel_at ?? undefined,
    freeze: m.freeze_from && m.freeze_until ? { from: m.freeze_from, until: m.freeze_until } : undefined,
    // For the profile and the edit form, which start from this row: anything missing here
    // looks unset there, and saving the form would then clear what was on record.
    address: metadata.address || undefined,
    date_of_birth: metadata.date_of_birth || undefined,
    language: metadata.language === "Arabic" || metadata.language === "English" ? metadata.language : undefined,
    reminders_ok: m.reminders_ok ?? true,
    reminders_off_by: m.reminders_off_by ?? null,
    emergency_contact: metadata.emergency_contact || undefined,
    injuries: texts(metadata.injuries),
    staffNotes: metadata.staff_notes || undefined,
    notes: metadata.notes || undefined,
    health_conditions: [...new Set([...texts(metadata.health_conditions), ...texts(metadata.medical_conditions)])],
    fitnessGoal: activeGoalType(m),
    membership_type: m.membership_type || metadata.membership_type,
    membership_status: m.membership_status as Member["membership_status"],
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
