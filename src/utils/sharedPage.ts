// What share_open() returns for a page sent to a client (src/pages/SharedPage.tsx).

export interface SharedWorkout {
  day: string;
  title: string;
  duration_min: number | null;
  notes: string;
  sets: { exercise: string; reps: number; weight_kg: number | null; record: boolean; seconds?: number | null; distance_m?: number | null }[];
}
export interface SharedMonth {
  /** yyyy-mm */
  month: string;
  comment: string;
  sessions: number;
  workouts: number;
  lifts: { exercise: string; weight_kg: number; before_kg: number | null }[];
  measurements: { what: string; unit: string; value: number; before: number | null }[];
  goals: { kind: string; what: string; title: string; start: number | null; target: number | null; current: number | null; status: string }[];
}
export interface SharedInvoice {
  number: string | null;
  issue_date: string | null;
  due_date: string | null;
  paid_date: string | null;
  status: "paid" | "overdue" | "pending";
  currency: string;
  net: number;
  tax: number;
  total: number;
  paid: number;
  items: { description: string; quantity: number | null; unit_price: number | null }[];
}
interface Common {
  lang: "en" | "ar";
  business: string;
  first_name: string;
}
export type Shared =
  | (Common & { kind: "workout"; page: SharedWorkout })
  | (Common & { kind: "month"; page: SharedMonth })
  | (Common & { kind: "invoice"; page: SharedInvoice });

/** share_open() answers null for a link that is wrong, expired or closed. */
export function isShared(value: unknown): value is Shared {
  const v = value as Partial<Shared> | null;
  return (
    typeof v === "object" && v !== null &&
    (v.kind === "workout" || v.kind === "month" || v.kind === "invoice") &&
    (v.lang === "en" || v.lang === "ar") &&
    typeof v.page === "object" && v.page !== null
  );
}
