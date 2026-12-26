// What a watch, a band or a scale recorded, as MTDRB Go brought it in from Apple Health
// (portal_health_sync). The website only shows it, and lets a person take it out again:
// a browser cannot read Apple Health.

/** The kinds the app saves (KINDS in mtdrb-go/lib/health.ts), each with its words in watch.kinds. */
export const WATCH_KINDS = [
  "walk", "run", "cycle", "swim", "row", "elliptical", "stairs", "hike", "strength", "core", "hiit", "cross", "cardio", "yoga", "pilates",
  "barre", "stretch", "mind", "dance", "football", "basketball", "volleyball", "handball", "cricket", "tennis", "table_tennis", "badminton",
  "squash", "pickleball", "paddle", "martial", "boxing", "golf", "riding", "climbing", "wheelchair", "sport", "other",
] as const;
export type WatchKind = (typeof WATCH_KINDS)[number];

export interface WatchWorkout {
  id: string;
  day: string;
  /** A kind only a newer app knows is "other". */
  kind: WatchKind;
  /** "Apple Watch", "Garmin Connect": the app or device that recorded it. */
  source: string;
  minutes: number;
  calories: number | null;
  meters: number | null;
  /** That session was logged as well, so the two count once. */
  sameSession: boolean;
  /** Whether it is long enough to count as a workout (fitness_health_counts). */
  counts: boolean;
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const figure = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** fitness_health_json(), newest day first. */
export function parseWatchWorkouts(v: unknown): WatchWorkout[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return [];
    const w = entry as Record<string, unknown>;
    const minutes = figure(w.duration_min);
    if (!text(w.id) || !text(w.day) || minutes === null) return [];
    return [{
      id: text(w.id),
      day: text(w.day),
      kind: WATCH_KINDS.find((k) => k === w.kind) ?? "other",
      source: text(w.source),
      minutes,
      calories: figure(w.calories),
      meters: figure(w.distance_m),
      sameSession: w.same_session === true,
      counts: w.counts === true,
    }];
  });
}
