// "Log a sport" in the demo: what fitness_sport_set() makes of it, and portal_sports()'s totals.
// The real rules are in supabase/migrations/20270129090000_sports.sql.
import { hasDistance, hasScore, sportOf } from "../utils/sports";

type Row = Record<string, unknown>;
const number = (v: unknown): number | null => (typeof v === "number" ? v : null);

/** The workout's own fields for a sport, or why the database would refuse it. */
export function demoSport(args: Row): Row | string {
  const sport = sportOf(String(args.p_sport));
  const minutes = number(args.p_minutes) ?? 0;
  const typed = typeof args.p_name === "string" ? args.p_name.trim() : "";
  const metres = number(args.p_distance_m);
  const score = typeof args.p_score === "string" ? args.p_score.trim() : "";
  if (!sport) return "Pick a sport from the list";
  if (sport.key === "other" && !typed) return "Name the sport (up to 60 characters)";
  if (minutes < 1 || minutes > 600) return "A sport lasts 1 minute to 10 hours";
  if (metres !== null && !hasDistance(sport.shape)) return "This sport has no distance";
  if (score && !hasScore(sport.shape)) return "This sport has no score";
  const exercise = sport.name || typed;
  return {
    sport: sport.key, score, title: exercise, duration_min: minutes,
    sets: [{ exercise, reps: 1, weight_kg: null, seconds: minutes * 60, distance_m: metres, rpe: number(args.p_effort) }],
  };
}

/** What each sport adds up to, last played first. */
export function demoSportTotals(workouts: Row[], day: string): Row[] {
  const by = new Map<string, Row[]>();
  for (const w of workouts) {
    const set = (w.sets as Row[])[0]!;
    const key = `${String(w.sport)}-${String(set.exercise)}`;
    by.set(key, [...(by.get(key) ?? []), { ...set, sport: w.sport, day: w.day }]);
  }
  const sum = (rows: Row[], field: string) => rows.reduce((total, r) => total + (number(r[field]) ?? 0), 0);
  return [...by.values()]
    .map((rows) => {
      const month = rows.filter((r) => String(r.day).slice(0, 7) === day.slice(0, 7));
      const known = sportOf(String(rows[0]!.sport));
      const fastest = known && "fastest" in known ? known.fastest : null;
      const far = fastest ? rows.filter((r) => (number(r.distance_m) ?? 0) >= fastest) : [];
      const times = far.map((r) => Math.round((Number(r.seconds) * fastest!) / Number(r.distance_m)));
      const longest = Math.max(...rows.map((r) => number(r.distance_m) ?? 0));
      return {
        sport: rows[0]!.sport, name: rows[0]!.exercise, last_day: rows.map((r) => String(r.day)).sort().at(-1),
        month_sessions: month.length, month_minutes: Math.round(sum(month, "seconds") / 60), month_distance_m: sum(month, "distance_m"),
        sessions: rows.length, minutes: Math.round(sum(rows, "seconds") / 60), distance_m: sum(rows, "distance_m"),
        longest_minutes: Math.round(Math.max(...rows.map((r) => Number(r.seconds))) / 60), longest_m: longest || null,
        fastest_m: times.length ? fastest : null, fastest_seconds: times.length ? Math.min(...times) : null,
      };
    })
    .sort((a, b) => String(b.last_day).localeCompare(String(a.last_day)));
}
