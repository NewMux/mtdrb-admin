/** The trainers columns the Trainers page reads. */
export interface TrainerRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone?: string | null;
  specialties?: unknown;
  rating?: number | string | null;
  status: string;
  metadata?: unknown;
}

export type TrainerStatus = "active" | "available" | "busy" | "on_leave" | "inactive";

/** A trainer as the Trainers page and its windows show them. */
export interface TrainerUI {
  id: string;
  name: string;
  email: string;
  phone: string;
  specialty: string;
  /** Null when nobody has given one: never a made-up figure. */
  rating: number | null;
  status: TrainerStatus;
  /** Their classes still to come. */
  classes: number;
  /** A level (EXPERIENCE_LEVELS), what someone typed before there were levels, or "". */
  experience: string;
  /** Their initials, for the picture's place. */
  avatar: string;
}

export const EXPERIENCE_LEVELS = ["beginner", "intermediate", "advanced", "expert"] as const;
export const isExperienceLevel = (value: string) => (EXPERIENCE_LEVELS as readonly string[]).includes(value);

/** The table knows only active, inactive and on_leave; "available" and "busy" are kept beside it. */
export const dbTrainerStatus = (status: TrainerStatus) => (status === "available" ? "active" : status === "busy" ? "on_leave" : status);

function uiStatus(status: string, label: unknown): TrainerStatus {
  if (status === "inactive") return "inactive";
  if (status === "on_leave") return label === "busy" ? "busy" : "on_leave";
  return label === "available" ? "available" : "active";
}

/** The words for a status, for `t()`. */
export const TRAINER_STATUS_KEYS: Record<TrainerStatus, string> = {
  active: "trainers.active",
  available: "trainers.available",
  busy: "trainers.busy",
  on_leave: "trainers.addForm.statuses.onLeave",
  inactive: "trainers.inactive",
};

export const TRAINER_STATUS_COLORS: Record<TrainerStatus, string> = {
  active: "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-400",
  available: "bg-sky-100 dark:bg-sky-900/30 text-sky-800 dark:text-sky-400",
  busy: "bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-400",
  on_leave: "bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-400",
  inactive: "bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-300",
};

/** A trainers row in the Trainers page's shape. `upcoming` is their classes still to come, by trainer id. */
export function trainerRowToUI(row: TrainerRow, upcoming: ReadonlyMap<string, number>): TrainerUI {
  const extra = row.metadata && typeof row.metadata === "object" ? (row.metadata as Record<string, unknown>) : {};
  const names = [row.first_name, row.last_name].map((part) => part?.trim()).filter(Boolean);
  return {
    id: row.id,
    name: names.join(" ") || row.email,
    email: row.email,
    phone: row.phone ?? "",
    specialty: (Array.isArray(row.specialties) ? (row.specialties[0] as string | undefined) : undefined) ?? "",
    rating: Number(row.rating) || null,
    status: uiStatus(row.status, extra.status_label),
    classes: upcoming.get(row.id) ?? 0,
    experience: typeof extra.experience_level === "string" ? extra.experience_level : "",
    avatar: names.map((part) => Array.from(part)[0]).join("").toUpperCase(),
  };
}

/** How many of these classes each trainer has. */
export function classesByTrainer(rows: readonly { trainer_id?: string | null }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { trainer_id: id } of rows) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}
