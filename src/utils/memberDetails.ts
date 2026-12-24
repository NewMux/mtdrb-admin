// What a business keeps about a member besides the columns of `members` (members.metadata).
// Read and written only here on the web; MTDRB Go keeps its private notes under the same key.
import { listed, splitTyped } from "./listText";

export const GENDERS = ["Male", "Female", "Other"] as const;
export type Gender = (typeof GENDERS)[number];
/** Health conditions that can be ticked. Others, typed in or imported, are kept as written. */
export const HEALTH_CONDITIONS = ["asthma", "heart_condition", "back_pain", "knee_injury", "diabetes", "hypertension"] as const;

export interface MemberDetails {
  /** Null when nobody said: never guessed. */
  gender: Gender | null;
  dateOfBirth: string;
  nationalId: string;
  emergencyContact: string;
  address: string;
  language: "English" | "Arabic";
  conditions: string[];
  injuries: string;
  medicalNotes: string;
  notes: string;
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter((v) => v && v.toLowerCase() !== "none") : text(value) ? [text(value)] : []);

export function genderOf(value: unknown): Gender | null {
  return GENDERS.find((g) => g.toLowerCase() === text(value).toLowerCase()) ?? null;
}
/** The key a chart counts someone under (`classes.genders`): nobody is "other" because nobody asked. */
export const genderKey = (metadata: unknown) => (genderOf((metadata as { gender?: unknown } | null)?.gender)?.toLowerCase() ?? "notSaid") as "male" | "female" | "other" | "notSaid";
/** "Back Pain" and "back_pain" are the same condition. */
const conditionOf = (value: string): string => {
  const key = value.toLowerCase().replace(/[\s-]+/g, "_");
  return HEALTH_CONDITIONS.find((c) => c === key) ?? value;
};

export function readMemberDetails(metadata: unknown): MemberDetails {
  const m = (typeof metadata === "object" && metadata !== null && !Array.isArray(metadata) ? metadata : {}) as Record<string, unknown>;
  return {
    gender: genderOf(m.gender),
    dateOfBirth: text(m.date_of_birth).slice(0, 10),
    nationalId: text(m.national_id),
    emergencyContact: text(m.emergency_contact),
    address: text(m.address),
    language: m.language === "Arabic" ? "Arabic" : "English",
    conditions: [...new Set([...list(m.health_conditions), ...list(m.medical_conditions)].map(conditionOf))],
    injuries: listed(list(m.injuries)),
    medicalNotes: text(m.medical_notes),
    // One note: older members have up to three, from two forms and the app.
    notes: [...new Set([text(m.staff_notes), text(m.coach_notes), text(m.notes)].filter(Boolean))].join("\n\n"),
  };
}

/** The metadata to save: everything else on it stays, and the older keys these replace go. */
export function writeMemberDetails(metadata: unknown, d: MemberDetails): Record<string, unknown> {
  const replaced = ["medical_conditions", "notes", "coach_notes"];
  return {
    ...Object.fromEntries(Object.entries(metadata ?? {}).filter(([key]) => !replaced.includes(key))),
    gender: d.gender,
    date_of_birth: d.dateOfBirth || null,
    national_id: d.nationalId.trim() || null,
    emergency_contact: d.emergencyContact.trim() || null,
    address: d.address.trim() || null,
    language: d.language,
    health_conditions: d.conditions,
    injuries: splitTyped(d.injuries),
    medical_notes: d.medicalNotes.trim() || null,
    staff_notes: d.notes.trim() || null,
  };
}

/** The plan's name, or "" for somebody on none: "Standard", "personal_training" and "New" only say that. */
export function planNameOf(m: { plan_id?: string | null; membership_type?: string | null }): string {
  const name = text(m.membership_type);
  return !m.plan_id && /^(standard|personal_training|new)$/i.test(name) ? "" : name;
}

export const splitName = (name: string): { first_name: string; last_name: string } => {
  const [first = "", ...rest] = name.trim().split(/\s+/);
  return { first_name: first, last_name: rest.join(" ") };
};
