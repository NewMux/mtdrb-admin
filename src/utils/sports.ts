// The sports people can log. The same list, in the same order, as fitness_sports() in the database
// (20270129090000_sports.sql), mtdrb-go/lib/sports.ts and the AI connector's: sports.test.ts.
// A sport is stored by its key, with its English name as the exercise of its one set.

/** What the form asks for besides the time: a match a score, a distance sport a distance. */
export type SportShape = "match" | "distance" | "time" | "any";

export const SPORTS = [
  { key: "football", name: "Football", shape: "match" },
  { key: "padel", name: "Padel", shape: "match" },
  { key: "tennis", name: "Tennis", shape: "match" },
  { key: "basketball", name: "Basketball", shape: "match" },
  { key: "volleyball", name: "Volleyball", shape: "match" },
  { key: "handball", name: "Handball", shape: "match" },
  { key: "badminton", name: "Badminton", shape: "match" },
  { key: "table_tennis", name: "Table tennis", shape: "match" },
  { key: "squash", name: "Squash", shape: "match" },
  { key: "pickleball", name: "Pickleball", shape: "match" },
  { key: "cricket", name: "Cricket", shape: "match" },
  { key: "golf", name: "Golf", shape: "match" },
  { key: "swim", name: "Swimming", shape: "distance", fastest: 1000 },
  { key: "run", name: "Running", shape: "distance", fastest: 5000 },
  { key: "cycle", name: "Cycling", shape: "distance", fastest: 20000 },
  { key: "row", name: "Rowing", shape: "distance", fastest: 2000 },
  { key: "kayak", name: "Kayaking", shape: "distance", fastest: 5000 },
  { key: "paddleboard", name: "Paddleboarding", shape: "distance" },
  { key: "hike", name: "Hiking", shape: "distance" },
  { key: "walk", name: "Walking", shape: "distance" },
  { key: "boxing", name: "Boxing", shape: "time" },
  { key: "martial", name: "Martial arts", shape: "time" },
  { key: "climbing", name: "Climbing", shape: "time" },
  { key: "riding", name: "Horse riding", shape: "time" },
  { key: "yoga", name: "Yoga", shape: "time" },
  { key: "pilates", name: "Pilates", shape: "time" },
  { key: "dance", name: "Dancing", shape: "time" },
  { key: "skating", name: "Skating", shape: "time" },
  { key: "surfing", name: "Surfing", shape: "time" },
  { key: "sailing", name: "Sailing", shape: "time" },
  { key: "diving", name: "Diving", shape: "time" },
  { key: "other", name: "", shape: "any" },
] as const satisfies readonly { key: string; name: string; shape: SportShape; fastest?: number }[];
export type SportKey = (typeof SPORTS)[number]["key"];

export const sportOf = (key: string | null | undefined) => SPORTS.find((s) => s.key === key);
export const hasDistance = (shape: SportShape): boolean => shape === "distance" || shape === "any";
export const hasScore = (shape: SportShape): boolean => shape === "match" || shape === "any";

/** How hard it was, kept as effort out of ten. */
export const EFFORTS = { easy: 3, moderate: 5, hard: 7, all_out: 9 } as const;
export type Effort = keyof typeof EFFORTS;

/** The word nearest to an effort out of ten. */
export function effortOf(rpe: number | null | undefined): Effort | null {
  if (!rpe) return null;
  return rpe < 4 ? "easy" : rpe < 6 ? "moderate" : rpe < 8 ? "hard" : "all_out";
}

/** What the sport form saves: portal_sport_save() and member_sport_save(). */
export interface SportInput {
  id?: string | null;
  day: string;
  sport: SportKey;
  /** What it is called, for one that is not in the list. */
  name: string;
  minutes: number;
  metres: number | null;
  rpe: number | null;
  score: string;
  notes: string;
  caloriesBurned: number | null;
}

/** A sport as it was logged: one set, of a time and maybe a distance. */
export interface LoggedSport {
  id: string;
  day: string;
  sport: string;
  /** Its English name, or the person's own for `other`. */
  name: string;
  seconds: number;
  metres: number | null;
  rpe: number | null;
  score: string;
  notes: string;
  caloriesBurned: number | null;
}

/** The arguments the two save functions share. */
export const sportArgs = (input: SportInput): Record<string, unknown> => ({
  p_id: input.id ?? null,
  p_day: input.day,
  p_sport: input.sport,
  p_minutes: input.minutes,
  p_name: input.sport === "other" ? input.name.trim() : null,
  p_distance_m: input.metres,
  p_effort: input.rpe,
  p_score: input.score.trim() || null,
  p_notes: input.notes.trim() || null,
  p_calories_burned: input.caloriesBurned,
});

const isRow = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const figure = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const words = (v: unknown): string => (typeof v === "string" ? v : "");

/** A workout from fitness_workout_json() that is a sport; null for a gym session. */
export function parseLoggedSport(v: unknown): LoggedSport | null {
  if (!isRow(v) || !words(v.id) || !words(v.sport)) return null;
  const set: unknown = Array.isArray(v.sets) ? v.sets[0] : null;
  if (!isRow(set)) return null;
  return {
    id: words(v.id), day: words(v.day), sport: words(v.sport), name: words(set.exercise), seconds: figure(set.seconds) ?? 0,
    metres: figure(set.distance_m), rpe: figure(set.rpe), score: words(v.score), notes: words(v.notes), caloriesBurned: figure(v.calories_burned),
  };
}

/** What one sport adds up to (portal_sports). */
export interface SportTotals {
  sport: string;
  name: string;
  lastDay: string;
  month: { sessions: number; minutes: number; metres: number };
  longestMinutes: number;
  longestMetres: number | null;
  fastest: { metres: number; seconds: number } | null;
}

export function parseSportTotals(v: unknown): SportTotals[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isRow).flatMap((r) => {
    if (!words(r.sport) || !words(r.last_day)) return [];
    const metres = figure(r.fastest_m);
    const seconds = figure(r.fastest_seconds);
    return [{
      sport: words(r.sport), name: words(r.name), lastDay: words(r.last_day),
      month: { sessions: figure(r.month_sessions) ?? 0, minutes: figure(r.month_minutes) ?? 0, metres: figure(r.month_distance_m) ?? 0 },
      longestMinutes: figure(r.longest_minutes) ?? 0, longestMetres: figure(r.longest_m), fastest: metres && seconds ? { metres, seconds } : null,
    }];
  });
}
