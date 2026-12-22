import type { Database } from "../types/supabase";
import { parseCsv } from "./csv";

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

/** A line that can't be imported, and why. */
export interface ImportProblem {
  line: number;
  reason: "missing" | "email";
}

const list = (cell: string): string[] => cell.split(";").map((v) => v.trim()).filter(Boolean);

/** The members in a CSV file (the template's columns, in any order), and the lines that had to be left out. */
export function readMembersFile(text: string): { members: ImportedMember[]; problems: ImportProblem[] } {
  const [header, ...rows] = parseCsv(text);
  const columns = (header?.cells ?? []).map((h) => h.toLowerCase().replace(/\s+/g, "_"));
  const members: ImportedMember[] = [];
  const problems: ImportProblem[] = [];
  for (const { line, cells } of rows) {
    const cell = (...names: string[]) => names.map((name) => cells[columns.indexOf(name)]).find(Boolean) ?? "";
    const name = cell("name") || [cell("first_name"), cell("last_name")].filter(Boolean).join(" ");
    const email = cell("email");
    if (!name || !email) problems.push({ line, reason: "missing" });
    else if (!/^\S+@\S+\.\S+$/.test(email)) problems.push({ line, reason: "email" });
    else {
      members.push({
        name,
        email,
        phone: cell("phone"),
        status: cell("status") || "active",
        membershipType: cell("membership_type", "membershiptype") || "Standard",
        gender: cell("gender") || "other",
        address: cell("address"),
        emergency_contact: cell("emergency_contact"),
        fitness_level: cell("fitness_level") || "beginner",
        goals: list(cell("goals")),
        health_conditions: list(cell("health_conditions")),
        notes: cell("notes"),
      });
    }
  }
  return { members, problems };
}

const STATUSES = ["active", "inactive", "pending", "suspended"] as const;

/**
 * The members row for an imported line. The return type keeps it to real columns:
 * the table has no "name", and needs a join date (the file has none, so the day of
 * the import, as Add Member does); an insert without either rule fails for the whole
 * batch. Goals stay as the file's words here; member_main_goal_import reads them.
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
      // They did not just join: the welcome message is not for them.
      imported: true,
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
