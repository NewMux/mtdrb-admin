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
}

const STATUS: Record<string, "active" | "inactive" | "busy" | "available"> = {
  active: "active",
  inactive: "inactive",
  on_leave: "busy",
};

/** A trainers row in the Trainers page's shape. `upcoming` is their classes still to come, by trainer id. */
export function trainerRowToUI(row: TrainerRow, upcoming: ReadonlyMap<string, number>) {
  return {
    id: row.id,
    name: `${row.first_name} ${row.last_name}`,
    email: row.email,
    phone: row.phone ?? "",
    specialty: (Array.isArray(row.specialties) ? (row.specialties[0] as string | undefined) : undefined) ?? "General",
    rating: Number(row.rating) || 4.5,
    status: STATUS[row.status] ?? "active",
    classes: upcoming.get(row.id) ?? 0,
    experience: "3+ years",
    avatar: "",
  };
}

/** How many of these classes each trainer has. */
export function classesByTrainer(rows: readonly { trainer_id?: string | null }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { trainer_id: id } of rows) if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}
