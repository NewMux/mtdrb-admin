/**
 * Dev-only stand-in for a member's goals, measurements and training log
 * (member_progress, member_main_goal_save / _import / _close, member_body_check_save / _delete,
 * member_main_goal_summary, member_fitness, member_workout_save / _delete), used by the
 * mock Supabase client so Members -> profile -> Goals & progress can be clicked
 * through without a database. Rows live in the mock table store. The real rules
 * (permissions, the plan, the safe paces, how progress reads) are in
 * supabase/migrations/20270101090000_member_goals.sql; the progress rules here
 * follow member_goals_progress() so the demo reads the same way.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { demoSport } from "./sportsMock";
import type { MockTables } from "./posMock";

type Row = Record<string, unknown>;
type MockResult = { data: unknown; error: { message: string; code?: string } | null };

const ok = (data: unknown): MockResult => ({ data, error: null });
const fail = (message: string, code: string): MockResult => ({ data: null, error: { message, code } });

const GOAL_TYPES = [
  "lose_weight", "gain_muscle", "maintain", "get_stronger", "endurance",
  "flexibility", "general_fitness", "rehab", "sport",
];

const IMPORT_WORDS: Record<string, string> = {
  weightloss: "lose_weight", loseweight: "lose_weight", musclegain: "gain_muscle", gainmuscle: "gain_muscle",
  strength: "get_stronger", endurance: "endurance", flexibility: "flexibility", generalfitness: "general_fitness",
};

/** The demo member who connected MTDRB Go and shares his own log (Khalid). */
export const DEMO_SHARED_MEMBER_ID = "30000000-0000-0000-0000-000000000004";

// --- Dates (calendar days as YYYY-MM-DD, in the browser's zone) ---------------------
const pad = (n: number) => String(n).padStart(2, "0");
export const isoDay = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const parseDay = (day: string): Date => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (day: string, n: number): string => {
  const date = parseDay(day);
  date.setDate(date.getDate() + n);
  return isoDay(date);
};
const daysBetween = (from: string, to: string): number => Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000);
/** Monday of the week the day is in. */
export const weekStart = (day: string): string => addDays(day, -((parseDay(day).getDay() + 6) % 7));

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const optNum = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : num(Number(v)));

// --- Progress, as member_goals_progress() works it out -------------------------------

/** Days a member trained between two dates: coached sessions, door check-ins and (shared) own workouts. */
export function sessionDays(tables: MockTables, memberId: string, from: string, to: string): Set<string> {
  const days = new Set<string>();
  for (const w of tables.rows("fitness_workouts")) {
    const day = String(w.performed_on ?? "");
    if (w.member_id === memberId && day >= from && day <= to) days.add(day);
  }
  for (const a of tables.rows("attendance_events")) {
    if (a.member_id !== memberId || a.status !== "accepted" || !["check_in", "access"].includes(String(a.direction))) continue;
    const day = isoDay(new Date(String(a.occurred_at)));
    if (day >= from && day <= to) days.add(day);
  }
  if (memberId === DEMO_SHARED_MEMBER_ID) {
    for (const w of sharedOwnWorkouts(to)) if (w.day >= from && w.day <= to) days.add(w.day);
  }
  return days;
}

export function goalProgress(tables: MockTables, goal: Row, asOf: string): Row {
  // An ended goal is read as of the day it ended.
  const today = goal.ended_on && String(goal.ended_on) < asOf ? String(goal.ended_on) : asOf;
  const target = optNum(goal.target_weight_kg);
  const kind = ["lose_weight", "gain_muscle"].includes(String(goal.goal_type)) && target !== null
    ? "weight"
    : goal.weekly_sessions_target != null ? "sessions" : "none";
  const startedOn = String(goal.started_on);
  let status: string | null = goal.status === "achieved" ? "reached" : null;
  const out: Row = {
    kind, start_kg: null, current_kg: null, current_on: null, target_kg: target, change_kg: null, remaining_kg: null,
    percent: null, expected_percent: null, rate_kg_week: null, projected_date: null, average_sessions: null, weeks_counted: 0,
  };

  if (kind === "weight" && target !== null) {
    const weighIns = tables
      .rows("member_body_checks")
      .filter((m) => m.member_id === goal.member_id && optNum(m.weight_kg) !== null
        && String(m.measured_on) >= startedOn && String(m.measured_on) <= today)
      .sort((a, b) => String(a.measured_on).localeCompare(String(b.measured_on)));
    const last = weighIns[weighIns.length - 1];
    const start = optNum(goal.start_weight_kg) ?? optNum(weighIns[0]?.weight_kg);
    const startOn = goal.start_weight_kg != null ? startedOn : weighIns[0] ? String(weighIns[0].measured_on) : null;
    const current = last ? optNum(last.weight_kg) : null;
    const currentOn = last ? String(last.measured_on) : null;
    const lose = goal.goal_type === "lose_weight";
    let change: number | null = null;
    let remaining: number | null = null;
    let percent: number | null = null;
    if (current !== null && start !== null) {
      change = Math.round((current - start) * 100) / 100;
      remaining = Math.round((target - current) * 100) / 100;
      if (start !== target) percent = Math.min(100, Math.max(0, Math.round((100 * (start - current)) / (start - target))));
      if (currentOn && startOn && daysBetween(startOn, currentOn) >= 14) {
        const rate = Math.round((change / (daysBetween(startOn, currentOn) / 7)) * 100) / 100;
        out.rate_kg_week = rate;
        if (rate !== 0 && Math.sign(rate) === Math.sign(remaining)) {
          const projected = addDays(currentOn, Math.ceil((Math.abs(remaining) / Math.abs(rate)) * 7));
          out.projected_date = projected > today && daysBetween(today, projected) <= 1826 ? projected : null;
        }
      }
    }
    const targetDate = goal.target_date ? String(goal.target_date) : null;
    const expected = targetDate && targetDate > startedOn
      ? Math.min(100, Math.max(0, Math.round((100 * daysBetween(startedOn, today)) / daysBetween(startedOn, targetDate))))
      : null;
    const toward = change === null ? 0 : lose ? -change : change;
    const late = targetDate !== null && today > targetDate;
    if (status === null) {
      if (current !== null && (lose ? current <= target : current >= target)) status = "reached";
      else if (current === null || start === null || (currentOn !== null && startOn !== null && currentOn <= startOn)) status = late ? "behind" : "not_enough_data";
      else if (toward <= -0.5) status = "moving_away";
      else if (late) status = "behind";
      else if (expected !== null) status = (percent ?? 0) >= expected - 10 ? "on_track" : "behind";
      else if (toward >= 0.1) status = "on_track";
      else status = daysBetween(startedOn, today) >= 28 ? "behind" : "not_enough_data";
    }
    Object.assign(out, { start_kg: start, current_kg: current, current_on: currentOn, change_kg: change, remaining_kg: remaining, percent, expected_percent: expected });
  } else if (kind === "sessions") {
    let first = weekStart(startedOn);
    if (first < startedOn) first = addDays(first, 7);
    const lastWeek = addDays(weekStart(today), -7);
    if (first < addDays(lastWeek, -21)) first = addDays(lastWeek, -21);
    const weeks = lastWeek >= first ? daysBetween(first, lastWeek) / 7 + 1 : 0;
    let avg: number | null = null;
    if (weeks > 0) avg = Math.round((sessionDays(tables, String(goal.member_id), first, addDays(lastWeek, 6)).size / weeks) * 10) / 10;
    if (status === null) status = weeks === 0 ? "not_enough_data" : (avg ?? 0) >= 0.75 * Number(goal.weekly_sessions_target) ? "on_track" : "behind";
    Object.assign(out, { average_sessions: avg, weeks_counted: weeks });
  }
  out.status = kind === "none" && goal.status !== "achieved" ? null : status;
  return out;
}

const goalJson = (tables: MockTables, goal: Row, today: string): Row => ({
  id: goal.id,
  goal_type: goal.goal_type,
  start_weight_kg: goal.start_weight_kg ?? null,
  target_weight_kg: goal.target_weight_kg ?? null,
  target_date: goal.target_date ?? null,
  weekly_sessions_target: goal.weekly_sessions_target ?? null,
  notes: goal.notes ?? "",
  status: goal.status,
  started_on: goal.started_on,
  ended_on: goal.ended_on ?? null,
  updated_at: goal.updated_at ?? null,
  progress: goal.status === "active" || goal.status === "achieved" ? goalProgress(tables, goal, today) : null,
});

const measurementJson = (m: Row): Row => ({
  id: m.id, day: m.measured_on, weight_kg: m.weight_kg ?? null, body_fat_pct: m.body_fat_pct ?? null,
  muscle_mass_kg: m.muscle_mass_kg ?? null, waist_cm: m.waist_cm ?? null, source: m.source ?? "manual", note: m.note ?? "",
});

function progressView(tables: MockTables, member: Row, today: string): Row {
  const goals = tables.rows("member_main_goals").filter((g) => g.member_id === member.id);
  const active = goals.find((g) => g.status === "active");
  const week = weekStart(today);
  return {
    member_id: member.id,
    linked: typeof member.user_id === "string" && member.user_id.length > 0,
    shared: member.id === DEMO_SHARED_MEMBER_ID,
    today,
    goal: active ? goalJson(tables, active, today) : null,
    history: goals
      .filter((g) => g.status !== "active")
      .sort((a, b) => String(b.ended_on).localeCompare(String(a.ended_on)))
      .map((g) => goalJson(tables, g, today)),
    measurements: tables
      .rows("member_body_checks")
      .filter((m) => m.member_id === member.id)
      .sort((a, b) => String(b.measured_on).localeCompare(String(a.measured_on)))
      .slice(0, 80)
      .map(measurementJson),
    week: { start: week, sessions: sessionDays(tables, String(member.id), week, today).size, target: active?.weekly_sessions_target ?? null },
    weeks: [7, 6, 5, 4, 3, 2, 1, 0].map((n) => {
      const start = addDays(week, -7 * n);
      const end = addDays(start, 6) < today ? addDays(start, 6) : today;
      return { start, sessions: sessionDays(tables, String(member.id), start, end).size };
    }),
  };
}

// --- The shared customer's own log (Khalid), made up from the date -------------------

function sharedOwnWorkouts(today: string): Array<{ id: string; day: string; title: string; sets: Row[] }> {
  return [2, 5, 9, 12, 16, 19, 23, 26].map((n) => ({
    id: `own-${n}`,
    day: addDays(today, -n),
    title: n % 2 === 0 ? "Upper body" : "Run",
    sets: n % 2 === 0
      ? [{ exercise: "Bench press", reps: 5, weight_kg: 70 }, { exercise: "Pull-up", reps: 8, weight_kg: null }]
      : [{ exercise: "Run 5 km", reps: 1, weight_kg: null, seconds: 1650, distance_m: 5000 }],
  }));
}

function sharedWeights(today: string, from: string, to: string): Row[] {
  const out: Row[] = [];
  for (let n = 60; n >= 0; n -= 3) {
    const day = addDays(today, -n);
    if (day < from || day > to) continue;
    const kg = Math.round((86 - (60 - n) * 0.03 + (n % 2 ? 0.3 : -0.2)) * 10) / 10;
    out.push({ day, weight_kg: kg, body_fat_pct: null, trend_kg: Math.round((86 - (60 - n) * 0.03) * 10) / 10 });
  }
  return out;
}

/** What the sharing member's watch recorded: with a session they logged, and on a day of its own. */
function sharedWatchWorkouts(today: string): Row[] {
  return [2, 7, 9, 14, 21].map((n) => {
    const logged = n === 2 || n === 9;
    return {
      id: `watch-${n}`, day: addDays(today, -n), kind: logged ? "strength" : "cycle", source: n === 14 ? "Garmin Connect" : "Apple Watch",
      started_at: `${addDays(today, -n)}T16:00:00Z`, duration_min: logged ? 48 : 42, calories: logged ? 310 : 385, distance_m: logged ? null : 14200,
      same_session: logged, counts: true,
    };
  });
}

function memberFitness(tables: MockTables, member: Row, from: string, to: string, today: string): Row {
  const shared = member.id === DEMO_SHARED_MEMBER_ID;
  const coached = tables
    .rows("fitness_workouts")
    .filter((w) => w.member_id === member.id && String(w.performed_on) >= from && String(w.performed_on) <= to)
    .map((w) => ({
      id: w.id, day: w.performed_on, title: w.title ?? "", notes: w.notes ?? "", duration_min: w.duration_min ?? null,
      calories_burned: w.calories_burned ?? null, source: "MTDRB Fitness", editable: true, sets: w.sets ?? [], sport: w.sport ?? null, score: w.score ?? "", created_at: w.created_at ?? "",
    }));
  const own = shared
    ? sharedOwnWorkouts(today)
        .filter((w) => w.day >= from && w.day <= to)
        .map((w) => ({ ...w, notes: "", duration_min: null, calories_burned: null, source: "", editable: false, created_at: "" }))
    : [];
  const workouts = [...coached, ...own].sort((a, b) => String(b.day).localeCompare(String(a.day)) || String(b.created_at).localeCompare(String(a.created_at)));
  const days: Row[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const eaten = shared && day < today ? 2300 + (daysBetween(from, day) % 5) * 60 : 0;
    days.push({
      day,
      calories: eaten,
      protein_g: shared && eaten ? 150 : 0,
      carbs_g: shared && eaten ? 240 : 0,
      fat_g: shared && eaten ? 75 : 0,
      food_entries: shared && eaten ? 4 : 0,
      workouts: workouts.filter((w) => w.day === day).length,
      sets: 0,
      burned: 0,
      steps: shared ? 6400 + (daysBetween(from, day) % 6) * 800 : null,
      active_kcal: shared ? 320 : null,
    });
  }
  const weights = shared ? sharedWeights(today, from, to) : [];
  return {
    member_id: member.id,
    linked: typeof member.user_id === "string" && member.user_id.length > 0,
    shared,
    calorie_target: shared ? 2500 : null,
    protein_target_g: shared ? 160 : null,
    carbs_target_g: shared ? 260 : null,
    fat_target_g: shared ? 80 : null,
    profile: shared
      ? { sex: "male", age: 34, height_cm: 180, activity_level: "moderate", experience: "intermediate", training_days: 4, session_minutes: 60, equipment: ["full_gym"], location: "gym" }
      : null,
    goal: shared
      ? { goal_type: "recomp", target_weight_kg: 84, weekly_rate_kg: null, start_weight_kg: 86, calorie_target: 2500, protein_target_g: 160, carbs_target_g: 260, fat_target_g: 80, weekly_workouts: 4 }
      : null,
    goal_progress: shared
      ? { goal_type: "recomp", status: "steady", start_weight_kg: 86, current_kg: 84.2, target_weight_kg: 84, percent: 90, actual_rate_kg: -0.2, projected_date: null }
      : null,
    days,
    workouts,
    health: shared ? { steps_target: 9000, workouts: sharedWatchWorkouts(today).filter((w) => String(w.day) >= from && String(w.day) <= to) } : null,
    food: [],
    weights,
    weight: null,
    measurements: [],
    recent_exercises: [...new Set(tables.rows("fitness_workouts").flatMap((w) => ((w.sets as Row[]) ?? []).map((s) => String(s.exercise))))].slice(0, 40),
  };
}

// --- Checks the database makes ---------------------------------------------------------

function goalProblem(goalType: unknown, start: number | null, current: number | null, target: number | null, targetDate: string | null, sessions: number | null, notes: string, today: string, dateChanged: boolean): string | null {
  if (typeof goalType !== "string" || !GOAL_TYPES.includes(goalType)) return "Pick a goal";
  if ((start !== null && (start < 30 || start > 300)) || (target !== null && (target < 30 || target > 300))) return "Weight is 30 to 300 kg";
  if (sessions !== null && (sessions < 1 || sessions > 14)) return "Sessions a week is 1 to 14";
  if (notes.length > 500) return "A note is up to 500 characters";
  if (targetDate && dateChanged && (targetDate <= today || daysBetween(today, targetDate) > 1826)) return "Pick a target date within the next five years";
  if (start !== null && target !== null) {
    if (goalType === "lose_weight" && target >= start) return "A weight-loss target is below the starting weight";
    if (goalType === "gain_muscle" && target <= start) return "A muscle-gain target is above the starting weight";
  }
  const now = current ?? start;
  if (now !== null && target !== null && targetDate && dateChanged && (goalType === "lose_weight" || goalType === "gain_muscle")) {
    const lose = goalType === "lose_weight";
    const rate = (lose ? now - target : target - now) / (daysBetween(today, targetDate) / 7);
    const max = lose ? Math.min(1, 0.01 * now) : 0.005 * now;
    if (rate > max + 0.005) return `That pace is faster than is safe (at most ${max.toFixed(lose ? 1 : 2)} kg a week); pick a later target date`;
  }
  return null;
}

export function mockMemberGoalsRpc(name: string, args: Record<string, unknown> = {}, tables: MockTables): MockResult | undefined {
  const today = isoDay(new Date());
  const member = () => tables.rows("members").find((m) => m.id === args.p_member_id);

  switch (name) {
    case "member_progress": {
      const m = member();
      return m ? ok(progressView(tables, m, today)) : fail("Member not found", "P0002");
    }

    case "member_main_goal_save": {
      const m = member();
      if (!m) return fail("Member not found", "P0002");
      const goals = tables.rows("member_main_goals");
      const active = goals.find((g) => g.member_id === m.id && g.status === "active");
      const same = active?.goal_type === args.p_goal_type;
      let start = optNum(args.p_start_weight_kg) ?? (same ? optNum(active?.start_weight_kg) : null);
      if (start === null && !same) {
        const recent = tables
          .rows("member_body_checks")
          .filter((x) => x.member_id === m.id && optNum(x.weight_kg) !== null && String(x.measured_on) >= addDays(today, -30))
          .sort((a, b) => String(b.measured_on).localeCompare(String(a.measured_on)))[0];
        start = recent ? optNum(recent.weight_kg) : null;
      }
      const current = same
        ? optNum(tables
            .rows("member_body_checks")
            .filter((x) => x.member_id === m.id && optNum(x.weight_kg) !== null && String(x.measured_on) >= String(active?.started_on) && String(x.measured_on) <= today)
            .sort((a, b) => String(b.measured_on).localeCompare(String(a.measured_on)))[0]?.weight_kg)
        : null;
      const target = optNum(args.p_target_weight_kg);
      const targetDate = typeof args.p_target_date === "string" && args.p_target_date ? args.p_target_date : null;
      const sessions = optNum(args.p_weekly_sessions_target);
      const notes = typeof args.p_notes === "string" ? args.p_notes.trim() : "";
      const changed = !same || targetDate !== (active?.target_date ?? null) || target !== optNum(active?.target_weight_kg) || start !== optNum(active?.start_weight_kg);
      const problem = goalProblem(args.p_goal_type, start, current, target, targetDate, sessions, notes, today, changed);
      if (problem) return fail(problem, "22023");
      const now = new Date().toISOString();
      let row: Row;
      if (same && active) {
        Object.assign(active, { start_weight_kg: start, target_weight_kg: target, target_date: targetDate, weekly_sessions_target: sessions, notes, updated_at: now });
        row = active;
      } else {
        if (active) Object.assign(active, { status: "replaced", ended_on: today, updated_at: now });
        row = {
          id: crypto.randomUUID(), tenant_id: m.tenant_id, member_id: m.id, goal_type: args.p_goal_type, start_weight_kg: start,
          target_weight_kg: target, target_date: targetDate, weekly_sessions_target: sessions, notes, status: "active",
          started_on: today, ended_on: null, created_at: now, updated_at: now,
        };
        goals.push(row);
      }
      tables.persist();
      return ok(goalJson(tables, row, today));
    }

    // Rough: the demo maps only the commonest goal words of a CSV file.
    case "member_main_goal_import": {
      const ids = Array.isArray(args.p_member_ids) ? args.p_member_ids : [];
      const goals = tables.rows("member_main_goals");
      let count = 0;
      for (const m of tables.rows("members").filter((x) => ids.includes(x.id) && !goals.some((g) => g.member_id === x.id))) {
        const words = ((m.metadata as { goals?: unknown[] } | null)?.goals ?? []).map((g) => String(g).toLowerCase().replace(/[^a-z]/g, ""));
        const type = words.map((w) => IMPORT_WORDS[w]).find(Boolean);
        if (!type) continue;
        const now = new Date().toISOString();
        goals.push({
          id: crypto.randomUUID(), tenant_id: m.tenant_id, member_id: m.id, goal_type: type, start_weight_kg: null, target_weight_kg: null,
          target_date: null, weekly_sessions_target: null, notes: "", status: "active", started_on: today, ended_on: null, created_at: now, updated_at: now,
        });
        count += 1;
      }
      tables.persist();
      return ok(count);
    }

    case "member_main_goal_close": {
      const m = member();
      if (!m) return fail("Member not found", "P0002");
      if (args.p_status !== "achieved" && args.p_status !== "abandoned") return fail("A goal ends as achieved or abandoned", "22023");
      const active = tables.rows("member_main_goals").find((g) => g.member_id === m.id && g.status === "active");
      if (!active) return fail("This member has no active goal", "P0002");
      Object.assign(active, { status: args.p_status, ended_on: today, updated_at: new Date().toISOString() });
      tables.persist();
      return ok(goalJson(tables, active, today));
    }

    case "member_body_check_save": {
      const m = member();
      if (!m) return fail("Member not found", "P0002");
      const day = typeof args.p_day === "string" ? args.p_day : "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > addDays(today, 1)) return fail("Pick a date that is not in the future", "22023");
      const weight = optNum(args.p_weight_kg);
      const fat = optNum(args.p_body_fat_pct);
      const muscle = optNum(args.p_muscle_mass_kg);
      const waist = optNum(args.p_waist_cm);
      if ([weight, fat, muscle, waist].every((v) => v === null)) return fail("Enter at least one measurement", "22023");
      if (weight !== null && (weight < 30 || weight > 300)) return fail("Weight is 30 to 300 kg", "22023");
      if (fat !== null && (fat < 3 || fat > 70)) return fail("Body fat is 3 to 70%", "22023");
      if (muscle !== null && (muscle < 10 || muscle > 150)) return fail("Muscle mass is 10 to 150 kg", "22023");
      if (muscle !== null && weight !== null && muscle >= weight) return fail("Muscle mass is less than the weight", "22023");
      if (waist !== null && (waist < 40 || waist > 250)) return fail("Waist is 40 to 250 cm", "22023");
      const rows = tables.rows("member_body_checks");
      let row = rows.find((x) => x.member_id === m.id && x.measured_on === day);
      const values = {
        weight_kg: weight, body_fat_pct: fat, muscle_mass_kg: muscle, waist_cm: waist,
        source: args.p_source === "inbody" ? "inbody" : "manual", note: typeof args.p_note === "string" ? args.p_note.trim() : "",
      };
      if (row) Object.assign(row, values);
      else {
        row = { id: crypto.randomUUID(), tenant_id: m.tenant_id, member_id: m.id, measured_on: day, ...values, created_at: new Date().toISOString() };
        rows.push(row);
      }
      tables.persist();
      return ok(measurementJson(row));
    }

    case "member_body_check_delete": {
      const rows = tables.rows("member_body_checks");
      const index = rows.findIndex((x) => x.id === args.p_id);
      if (index < 0) return fail("Measurement not found", "P0002");
      rows.splice(index, 1);
      tables.persist();
      return ok(null);
    }

    case "member_main_goal_summary": {
      const activeMembers = tables.rows("members").filter((m) => m.status === "active");
      const ids = new Set(activeMembers.map((m) => m.id));
      const goals = tables.rows("member_main_goals").filter((g) => g.status === "active" && ids.has(g.member_id));
      const byGoal = new Map<string, Row>();
      for (const g of goals) {
        const status = goalProgress(tables, g, today).status;
        const entry = byGoal.get(String(g.goal_type)) ?? { goal_type: g.goal_type, members: 0, on_track: 0, behind: 0, reached: 0, not_enough_data: 0 };
        entry.members = Number(entry.members) + 1;
        const key = status === "on_track" ? "on_track" : status === "behind" || status === "moving_away" ? "behind" : status === "reached" ? "reached" : "not_enough_data";
        entry[key] = Number(entry[key]) + 1;
        byGoal.set(String(g.goal_type), entry);
      }
      return ok({
        active_members: activeMembers.length,
        with_goal: goals.length,
        by_goal: [...byGoal.values()].sort((a, b) => Number(b.members) - Number(a.members) || String(a.goal_type).localeCompare(String(b.goal_type))),
      });
    }

    case "member_fitness": {
      const m = member();
      if (!m) return fail("Member not found", "P0002");
      const from = String(args.p_from ?? "");
      const to = String(args.p_to ?? "");
      if (!from || !to || to < from || daysBetween(from, to) > 92) return fail("Pick a range of up to 93 days", "22023");
      return ok(memberFitness(tables, m, from, to, today));
    }

    case "member_workout_save": {
      const m = member();
      if (!m) return fail("Member not found", "P0002");
      const sets = Array.isArray(args.p_sets) ? (args.p_sets as Row[]) : [];
      if (sets.length === 0) return fail("Add at least one set", "22023");
      const title = typeof args.p_title === "string" ? args.p_title.trim() : "";
      const day = String(args.p_day ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > addDays(today, 1)) return fail("Pick a date that is not in the future", "22023");
      const rows = tables.rows("fitness_workouts");
      const values = { performed_on: day, title, notes: typeof args.p_notes === "string" ? args.p_notes : "", duration_min: args.p_duration_min ?? null, calories_burned: args.p_calories_burned ?? null, sets };
      let row = typeof args.p_id === "string" ? rows.find((w) => w.id === args.p_id && w.member_id === m.id) : undefined;
      if (typeof args.p_id === "string" && !row) return fail("Workout not found", "P0002");
      if (row) Object.assign(row, values);
      else {
        row = { id: crypto.randomUUID(), tenant_id: m.tenant_id, member_id: m.id, ...values, created_at: new Date().toISOString() };
        rows.push(row);
      }
      tables.persist();
      return ok(row.id);
    }

    case "member_sport_save": {
      const m = member();
      if (!m) return fail("Member not found", "P0002");
      const day = String(args.p_day ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > addDays(today, 1)) return fail("Pick a date that is not in the future", "22023");
      const made = demoSport(args);
      if (typeof made === "string") return fail(made, "22023");
      const rows = tables.rows("fitness_workouts");
      const values = { performed_on: day, notes: typeof args.p_notes === "string" ? args.p_notes : "", calories_burned: args.p_calories_burned ?? null, ...made };
      let row = typeof args.p_id === "string" ? rows.find((w) => w.id === args.p_id && w.member_id === m.id) : undefined;
      if (typeof args.p_id === "string" && !row) return fail("Workout not found", "P0002");
      if (row) Object.assign(row, values);
      else {
        row = { id: crypto.randomUUID(), tenant_id: m.tenant_id, member_id: m.id, ...values, created_at: new Date().toISOString() };
        rows.push(row);
      }
      tables.persist();
      return ok(row.id);
    }

    case "member_workout_delete": {
      const rows = tables.rows("fitness_workouts");
      const index = rows.findIndex((w) => w.id === args.p_id && w.tenant_id);
      if (index < 0) return fail("Workout not found", "P0002");
      rows.splice(index, 1);
      tables.persist();
      return ok(null);
    }

    default:
      return undefined;
  }
}
