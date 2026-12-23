// What a business writes about running a class (Class Settings, Advanced), kept in
// `classes.metadata.advanced` and shown in the class's details.

/** Stored in English; shown in the reader's language. */
export const REQUIREMENT_KEYS: Record<string, string> = {
  "Yoga certification": "yogaCertification",
  "First aid certified": "firstAid",
  "Experience with beginners": "beginners",
};
export const EQUIPMENT_KEYS: Record<string, string> = {
  "Yoga mats": "yogaMats",
  "Resistance bands": "resistanceBands",
  "Water bottles": "waterBottles",
};
/** Why a class was cancelled, in `metadata.cancellation_reason`; anything else was typed in. */
export const CANCEL_REASONS = ["trainer-unavailable", "low-attendance", "facility-issue", "schedule-conflict", "weather", "maintenance"];
/** What a class can be (`metadata.type`). */
export const CLASS_TYPES = ["yoga", "pilates", "hiit", "strength", "cardio", "spinning", "zumba", "boxing", "martial-arts", "dance", "personal-training"];
export const CLASS_LEVELS = ["beginner", "intermediate", "advanced"] as const;
export type ClassLevel = (typeof CLASS_LEVELS)[number];

export interface ClassNotes {
  /** Null until somebody chose one. */
  difficulty: ClassLevel | null;
  /** The fewest people worth running it for; 0 for none. */
  minimum: number;
  requirements: string[];
  equipment: string[];
  instructions: string;
}

const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

export function classNotes(metadata: Record<string, unknown> | null | undefined): ClassNotes {
  const stored = (metadata?.advanced ?? {}) as Record<string, unknown>;
  const minimum = Number(stored.min_attendance);
  return {
    difficulty: CLASS_LEVELS.find((level) => level === stored.difficulty) ?? null,
    minimum: Number.isInteger(minimum) && minimum > 0 ? minimum : 0,
    requirements: words(stored.trainer_requirements),
    equipment: words(stored.equipment_needed),
    instructions: typeof stored.special_instructions === "string" ? stored.special_instructions.trim() : "",
  };
}

export const storedClassNotes = (notes: ClassNotes) => ({
  difficulty: notes.difficulty,
  min_attendance: notes.minimum,
  trainer_requirements: notes.requirements,
  equipment_needed: notes.equipment,
  special_instructions: notes.instructions,
});
