import type { Database } from "../types/supabase";
import { parseCsv } from "./csv";
import { planNameOf, readMemberDetails, splitName, writeMemberDetails, genderOf } from "./memberDetails";
import type { MemberRow } from "./memberTableRow";

// The members file: what Export writes, the template shows and Import reads, in either language.

export const MEMBER_COLUMNS = {
  name: { en: "Name", ar: "الاسم" },
  email: { en: "Email", ar: "البريد الإلكتروني" },
  phone: { en: "Phone", ar: "الهاتف" },
  status: { en: "Status", ar: "الحالة" },
  plan: { en: "Plan", ar: "الخطة" },
  joined: { en: "Join Date", ar: "تاريخ الانضمام" },
  ends: { en: "Expiry Date", ar: "تاريخ الانتهاء" },
  gender: { en: "Gender", ar: "الجنس" },
  born: { en: "Date of Birth", ar: "تاريخ الميلاد" },
  address: { en: "Address", ar: "العنوان" },
  emergency: { en: "Emergency Contact", ar: "جهة اتصال الطوارئ" },
  goals: { en: "Goals", ar: "الأهداف" },
  conditions: { en: "Health Conditions", ar: "الحالات الصحية" },
  notes: { en: "Notes", ar: "ملاحظات" },
} as const;
export type MemberColumn = keyof typeof MEMBER_COLUMNS;
const KEYS = Object.keys(MEMBER_COLUMNS) as MemberColumn[];

const heading = (text: string) => text.trim().toLowerCase().replace(/[\s_]+/g, "_");
const HEADINGS = new Map<string, MemberColumn | "first" | "last">([
  ...KEYS.flatMap((key) => [[heading(MEMBER_COLUMNS[key].en), key], [heading(MEMBER_COLUMNS[key].ar), key]] as Array<[string, MemberColumn]>),
  // As older templates and other systems call them.
  ["full_name", "name"], ["first_name", "first"], ["last_name", "last"], ["mobile", "phone"], ["membership_type", "plan"], ["membershiptype", "plan"], ["goal", "goals"],
]);

/** One row of a members file. */
export interface ImportedMember {
  name: string;
  email: string;
  phone: string;
  status: string;
  /** The plan as the file calls it; "" when it says none. */
  plan: string;
  /** YYYY-MM-DD, or "" when the file does not say. */
  joined: string;
  ends: string;
  born: string;
  gender: string;
  address: string;
  emergency: string;
  goals: string[];
  conditions: string[];
  notes: string;
}

/** A line that can't be imported, and why. */
export interface ImportProblem {
  line: number;
  reason: "missing" | "email" | "date" | "exists";
}
/** Somebody the business already has. */
export type KnownMember = Pick<MemberRow, "first_name" | "last_name" | "email" | "phone">;

const list = (cell: string): string[] => cell.split(";").map((v) => v.trim()).filter(Boolean);

/** A date a spreadsheet wrote, as YYYY-MM-DD; null when it isn't one. */
function dayOf(cell: string, monthFirst: boolean): string | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(cell);
  const other = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(cell);
  if (!iso && !other) return null;
  const [year, month, day] = iso ? [iso[1], iso[2], iso[3]] : monthFirst ? [other![3], other![1], other![2]] : [other![3], other![2], other![1]];
  const text = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const at = new Date(`${text}T00:00:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(text) ? text : null;
}

const identity = (m: { name: string; email: string; phone: string }) =>
  m.email ? m.email.trim().toLowerCase() : `${m.name.trim().toLowerCase()}|${m.phone.replace(/\D/g, "").slice(-8)}`;

/** The members in a file (the columns in any order), and the lines that had to be left out. */
export function readMembersFile(text: string, known: readonly KnownMember[] = []): { members: ImportedMember[]; problems: ImportProblem[] } {
  const [header, ...rows] = parseCsv(text);
  const columns = (header?.cells ?? []).map((h) => HEADINGS.get(heading(h)));
  const read = (cells: string[], key: MemberColumn | "first" | "last") =>
    // Export puts a ' before a phone's +, so a spreadsheet does not take it for a formula.
    (cells[columns.indexOf(key)] ?? "").replace(/^'(?=[=+\-@])/, "");
  // 31/12/2026 is written day first here; only a file with 12/31/2026, and nothing like 31/12/2026, is month first.
  const dates = rows.flatMap(({ cells }) => (["joined", "ends", "born"] as const).map((k) => read(cells, k).split(/[/.-]/).map(Number)));
  const monthFirst = dates.some(([a, b]) => a <= 12 && b > 12 && b <= 31) && !dates.some(([a]) => a > 12 && a <= 31);
  const seen = new Set(known.map((m) => identity({ name: `${m.first_name} ${m.last_name}`, email: m.email, phone: m.phone ?? "" })));
  const members: ImportedMember[] = [];
  const problems: ImportProblem[] = [];
  for (const { line, cells } of rows) {
    const cell = (key: MemberColumn | "first" | "last") => read(cells, key);
    const day = (key: MemberColumn) => (cell(key) ? dayOf(cell(key), monthFirst) : "");
    const who = { name: cell("name") || [cell("first"), cell("last")].filter(Boolean).join(" "), email: cell("email"), phone: cell("phone") };
    const [joined, ends, born] = [day("joined"), day("ends"), day("born")];
    if (!who.name || !(who.email || who.phone)) problems.push({ line, reason: "missing" });
    else if (who.email && !/^\S+@\S+\.\S+$/.test(who.email)) problems.push({ line, reason: "email" });
    else if (joined === null || ends === null || born === null) problems.push({ line, reason: "date" });
    else if (seen.has(identity(who))) problems.push({ line, reason: "exists" });
    else {
      seen.add(identity(who));
      members.push({
        ...who, joined, ends, born, status: cell("status"), plan: cell("plan"), gender: cell("gender"), address: cell("address"),
        emergency: cell("emergency"), goals: list(cell("goals")), conditions: list(cell("conditions")), notes: cell("notes"),
      });
    }
  }
  return { members, problems };
}

const STATUSES = ["active", "inactive", "pending", "suspended"] as const;

/**
 * The members row for an imported line. The table needs a join date, so a line without one
 * gets the day of the import. Goals stay as the file's words; member_main_goal_import reads them.
 */
export function importedMemberRow(
  member: ImportedMember,
  { tenantId, coachId, today, plans = [] }: { tenantId: string; coachId: string | null; today: string; plans?: ReadonlyArray<{ id: string; name: string }> },
): Database["public"]["Tables"]["members"]["Insert"] {
  const status = STATUSES.find((s) => s === member.status.trim().toLowerCase()) ?? "active";
  const plan = plans.find((p) => p.name.trim().toLowerCase() === member.plan.trim().toLowerCase());
  return {
    tenant_id: tenantId,
    ...splitName(member.name),
    email: member.email.trim().toLowerCase(),
    phone: member.phone || null,
    status,
    plan_id: plan?.id ?? null,
    membership_type: plan?.name ?? (member.plan || "Standard"),
    membership_status: status === "active" ? "active" : "inactive",
    join_date: member.joined || today,
    expiry_date: member.ends || null,
    trainer_id: coachId,
    metadata: {
      ...writeMemberDetails(null, {
        ...readMemberDetails({ health_conditions: member.conditions }),
        gender: genderOf(member.gender), dateOfBirth: member.born, address: member.address, emergencyContact: member.emergency, notes: member.notes,
      }),
      goals: member.goals,
      // They did not just join: the welcome message is not for them.
      imported: true,
    },
  };
}

/** The members as rows of the file, with the headings in the reader's language. */
export function memberFileRows(members: readonly MemberRow[], language: "en" | "ar"): Array<Record<string, string>> {
  return members.map((m) => {
    const d = readMemberDetails(m.metadata);
    const values: Record<MemberColumn, string> = {
      name: `${m.first_name} ${m.last_name}`.trim(), email: m.email, phone: m.phone ?? "", status: m.status, plan: planNameOf(m), joined: m.join_date, ends: m.expiry_date ?? "",
      gender: d.gender ?? "", born: d.dateOfBirth, address: d.address, emergency: d.emergencyContact,
      goals: (m.member_main_goals ?? []).filter((g) => g.status !== "achieved" && g.status !== "abandoned").map((g) => g.goal_type ?? "").join(";"),
      conditions: d.conditions.join(";"), notes: d.notes,
    };
    return Object.fromEntries(KEYS.map((key) => [MEMBER_COLUMNS[key][language], values[key]]));
  });
}

const EXAMPLE: Record<MemberColumn, string> = {
  name: "Sara Al Hassan", email: "sara@example.com", phone: "+973 3600 0000", status: "active", plan: "Monthly", joined: "2026-01-15", ends: "2026-12-31", gender: "Female",
  born: "1995-04-20", address: "Road 12, Block 3", emergency: "+973 3600 0001", goals: "lose_weight", conditions: "asthma", notes: "",
};
export const memberFileTemplate = (language: "en" | "ar") => [Object.fromEntries(KEYS.map((key) => [MEMBER_COLUMNS[key][language], EXAMPLE[key]]))];
