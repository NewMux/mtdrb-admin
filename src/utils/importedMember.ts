import type { Database } from "../types/supabase";

/** One row of the members CSV file, as ImportMembersModal parses it. */
export interface ImportedMember {
  name: string;
  email: string;
  phone: string;
  status: string;
  membershipType: string;
  gender?: string;
  address?: string;
  emergency_contact?: string;
  fitness_level?: string;
  goals?: string[];
  health_conditions?: string[];
  notes?: string;
}

const STATUSES = ["active", "inactive", "pending", "suspended"] as const;

/**
 * The members row for an imported line. The return type keeps it to real columns:
 * the table has no "name", and needs a join date (the file has none, so the day of
 * the import, as Add Member does); an insert without either rule fails for the whole
 * batch. Goals stay as the file's words here; member_goal_import reads them.
 */
export function importedMemberRow(
  member: ImportedMember,
  { tenantId, coachId, today }: { tenantId: string; coachId: string | null; today: string },
): Database["public"]["Tables"]["members"]["Insert"] {
  const [firstName = "", ...rest] = (member.name || "").trim().split(/\s+/);
  const status = STATUSES.find((s) => s === member.status?.trim().toLowerCase()) ?? "active";
  return {
    tenant_id: tenantId,
    first_name: firstName,
    last_name: rest.join(" "),
    email: member.email,
    phone: member.phone || undefined,
    status,
    membership_type: member.membershipType || "Standard",
    membership_status: status === "active" ? "active" : "inactive",
    join_date: today,
    ...(coachId ? { trainer_id: coachId } : {}),
    metadata: {
      gender: member.gender || "other",
      address: member.address || "",
      emergency_contact: member.emergency_contact || "",
      fitness_level: member.fitness_level || "beginner",
      goals: member.goals || [],
      health_conditions: member.health_conditions || [],
      notes: member.notes || "",
    },
  };
}
