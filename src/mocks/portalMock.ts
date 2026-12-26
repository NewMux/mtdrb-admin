/**
 * Dev-only stand-in for the customer's own functions (portal_*), used by the mock
 * Supabase client so the customer area at /me can be clicked through and tested
 * without a database. sessionStorage["mtdrb.demoAccount"] picks who is signed in
 * (oauthMock.ts): "customer" has a plan, eight weeks of log and a gym membership;
 * "free" is the same person after personal tracking ended (new entries are refused
 * with the real gate's hint); "new_customer" has not been through first-run set-up
 * and belongs to no gym yet.
 *
 * The calculator, the weight trend and the goal's status follow fitness_targets(),
 * fitness_weight_days() and fitness_goal_progress() so the demo reads the way the
 * real thing does; the real rules are in supabase/migrations/20261229090000_* to
 * 20261231090000_*. Production builds never include this file (IS_MOCK_MODE is a
 * build-time constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { addDays, isoDay, weekStart } from "./memberGoalsMock";
import { DEMO_ACCOUNT_KEY } from "./oauthMock";
import { demoSport, demoSportTotals } from "./sportsMock";

type Row = Record<string, unknown>;
type MockError = { message: string; code?: string; hint?: string };
type MockResult = { data: unknown; error: MockError | null };

class Refusal extends Error {
  constructor(message: string, readonly code: string, readonly hint?: string) {
    super(message);
  }
}

interface DemoProfile {
  sex: string | null; birth_date: string | null; height_cm: number | null; weight_kg: number | null; activity_level: string | null;
  experience: string | null; training_days: number | null; session_minutes: number | null; equipment: string[]; location: string | null;
  units: string; pregnant_or_nursing: boolean;
}
interface DemoGoal {
  goal_type: string; target_weight_kg: number | null; weekly_rate_kg: number | null; start_weight_kg: number | null; started_on: string;
  targets_mode: "auto" | "manual"; calorie_target: number | null; protein_target_g: number | null; carbs_target_g: number | null;
  fat_target_g: number | null; water_target_ml: number | null; steps_target: number | null;
}
interface DemoFood {
  id: string; day: string; meal: string; name: string; calories: number; protein_g: number | null; carbs_g: number | null; fat_g: number | null;
}
interface DemoHealth {
  connected: boolean;
  synced_at: string;
  days: Record<string, { steps: number; active_kcal: number }>;
  workouts: DemoWatchWorkout[];
}
interface DemoWatchWorkout {
  id: string; day: string; kind: string; source: string; duration_min: number; calories: number | null; distance_m: number | null; removed?: boolean;
}
interface DemoState {
  profile: DemoProfile | null;
  goal: DemoGoal | null;
  weeklyWorkouts: number | null;
  history: Array<DemoGoal & { ended_on: string | null; end_reason: string | null; set_at: string }>;
  /** `source` is "health" for one a scale recorded (Apple Health), else typed. */
  weights: Record<string, { weight_kg: number; body_fat_pct: number | null; source?: "health" }>;
  food: DemoFood[];
  water: Record<string, number>;
  measurements: Record<string, Record<string, number | null>>;
  checkins: string[];
  workouts: string[];
  /** Sports they logged, as fitness_workout_json() sends them. */
  sports: Row[];
  /** What came from Apple Health, or null for somebody who never connected it in the app. */
  health: DemoHealth | null;
  decisions: Record<string, { accepted: boolean; suggested: number; previous: number | null; tdee: number }>;
  connected: boolean;
  shared: boolean;
  bookings: string[];
  waiting: string[];
  /** Late cancellations made in the demo. */
  strikes: number;
  /** Whether the gym may send reminders, and whether its message was read. */
  reminders?: boolean;
  inboxRead?: boolean;
  requests: Row[];
  /** Asked the gym through its link and waits for it. */
  askedGym?: boolean;
  /** Free days from inviting friends: saved up, running until, and whether a friend's invite was used. */
  friends: { saved: number[]; until: string | null; used: boolean };
}

const MEMBER_ID = "demo-portal-member";
const GYM = "Pulse Fitness Club";
/** The demo customer's gym and their membership there, for invitesMock.ts. */
export { GYM as DEMO_BUSINESS, MEMBER_ID as DEMO_MEMBER_ID };

function account(): string {
  try {
    return window.sessionStorage.getItem(DEMO_ACCOUNT_KEY) ?? "customer";
  } catch {
    return "customer";
  }
}
const isNew = (who: string) => who !== "customer" && who !== "free";
const today = () => isoDay(new Date());
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const numberOr = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const textOr = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

// --- The calculator (fitness_targets) --------------------------------------------------

const FACTORS: Record<string, number> = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9 };
const PER_KG: Record<string, number> = { lose_weight: 2, recomp: 2.2, gain_muscle: 1.8, get_stronger: 1.8, endurance: 1.4 };

const missingFrom = (p: DemoProfile | null): string[] =>
  (["sex", "birth_date", "height_cm", "weight_kg", "activity_level"] as const).filter((f) => !p || p[f] === null);

function ageFrom(birth: string): number {
  const now = today();
  return Number(now.slice(0, 4)) - Number(birth.slice(0, 4)) - (now.slice(5) < birth.slice(5) ? 1 : 0);
}

/** `tdeeOverride` is the weekly check-in's estimate, which replaces the formula's. */
export function demoTargets(p: DemoProfile | null, goal: string, rateAsked: number | null, target: number | null, tdeeOverride?: number): Row | null {
  if (!p || p.height_cm === null || p.weight_kg === null || !p.birth_date || !p.sex || !p.activity_level) return null;
  const { weight_kg: w, height_cm: h } = p;
  const age = ageFrom(p.birth_date);
  const metres = h / 100;
  const bmi = w / metres ** 2;
  const bmr = 10 * w + 6.25 * h - 5 * age + (p.sex === "male" ? 5 : -161);
  const factor = FACTORS[p.activity_level] ?? 1.2;
  const tdee = tdeeOverride ?? bmr * factor;
  const floor = Math.min(p.sex === "male" ? 1500 : 1200, tdee);
  const maintenance = age < 18 ? "under_18" : p.sex === "female" && p.pregnant_or_nursing ? "pregnant_or_nursing" : null;

  let reason: string | null = null;
  if (goal === "lose_weight") {
    if (bmi < 18.5) reason = "underweight";
    else if (target !== null && target >= w) reason = "target_not_below";
    else if (target !== null && target / metres ** 2 < 18.5) reason = "target_below_healthy_bmi";
  } else if (goal === "gain_muscle" && target !== null && target <= w) reason = "target_not_above";

  let adjust = 0;
  let rateCapped = false;
  let deficitCapped = false;
  let surplusCapped = false;
  let floorApplied = false;
  if (!reason && !maintenance) {
    if (goal === "lose_weight") {
      const max = Math.min(1, w / 100);
      const rate = Math.min(rateAsked ?? 0.5, max);
      rateCapped = (rateAsked ?? 0.5) > max;
      adjust = -rate * 1100;
      deficitCapped = -adjust > 0.25 * tdee;
      if (deficitCapped) adjust = -0.25 * tdee;
    } else if (goal === "gain_muscle") {
      const asked = rateAsked ?? 0.0025 * w;
      const rate = Math.min(0.005 * w, Math.max(0.0025 * w, asked));
      rateCapped = rate !== asked;
      adjust = Math.min(500, rate * 1100);
      surplusCapped = rate * 1100 > 500;
    } else if (goal === "recomp") adjust = -0.1 * tdee;
  }
  let calories = tdee + adjust;
  if (adjust < 0 && calories < floor) {
    calories = floor;
    floorApplied = true;
  }
  calories = Math.min(6000, Math.max(800, Math.round(calories / 10) * 10));
  const moving = !reason && !maintenance && (goal === "lose_weight" || goal === "gain_muscle");
  const rate = moving ? r2(Math.abs(calories - tdee) / 1100) : 0;
  const basis = bmi > 30 ? (target !== null && target < w ? target : r1(25 * metres ** 2)) : w;
  const protein = Math.min(500, Math.round((PER_KG[goal] ?? 1.6) * basis));
  const fat = Math.round(Math.max(0.8 * basis, (0.2 * calories) / 9));
  return {
    allowed: !reason, reason, maintenance_only: maintenance !== null, maintenance_reason: maintenance,
    bmi: r1(bmi), bmr: Math.round(bmr), activity_factor: factor, tdee: Math.round(tdee),
    adjustment: adjust === 0 ? 0 : calories - Math.round(tdee), requested_rate_kg: rateAsked, weekly_rate_kg: rate,
    rate_capped: rateCapped, deficit_capped: deficitCapped, surplus_capped: surplusCapped, floor_applied: floorApplied,
    calories, protein_g: protein, carbs_g: Math.max(0, Math.round((calories - 4 * protein - 9 * fat) / 4)), fat_g: fat,
    protein_per_kg: PER_KG[goal] ?? 1.6, protein_basis_kg: basis,
    water_ml: Math.min(6000, Math.max(1000, Math.round((35 * w) / 50) * 50)),
    weeks_to_target: target !== null && rate > 0 ? Math.ceil(Math.abs(w - target) / rate) : null,
  };
}

const REFUSALS: Record<string, string> = {
  underweight: "With a BMI under 18.5, losing weight is not offered; pick another goal",
  target_below_healthy_bmi: "Pick a target weight with a BMI of at least 18.5",
  target_not_below: "To lose weight, pick a target below your current weight",
  target_not_above: "To gain muscle, pick a target above your current weight",
};

// --- The demo person's log -----------------------------------------------------------------

function seed(who: string): DemoState {
  const empty: DemoState = {
    profile: null, goal: null, weeklyWorkouts: null, history: [], weights: {}, food: [], water: {}, measurements: {}, checkins: [],
    workouts: [], sports: [], health: null, decisions: {}, connected: false, shared: false, bookings: [], waiting: [], strikes: 0, requests: [],
    // One friend has done their days: 30 are waiting for whoever has no subscription.
    friends: { saved: who === "free" ? [30] : [], until: null, used: false },
  };
  if (isNew(who)) return empty;

  const now = today();
  const start = addDays(now, -56);
  const profile: DemoProfile = {
    sex: "female", birth_date: "1994-03-12", height_cm: 168, weight_kg: 74, activity_level: "moderate", experience: "intermediate",
    training_days: 4, session_minutes: 60, equipment: ["full_gym", "dumbbells"], location: "gym", units: "metric", pregnant_or_nursing: false,
  };
  const state: DemoState = { ...empty, profile, weeklyWorkouts: 3, connected: true };
  for (let i = 0; i <= 56; i += i % 2 === 0 ? 3 : 2) {
    const day = addDays(start, i);
    state.weights[day] = { weight_kg: r1(77 - i * 0.055 + ((i * 7) % 5) * 0.14 - 0.28), body_fat_pct: null };
  }
  const meals: Array<[string, string, number, number, number, number]> = [
    ["breakfast", "Oats with banana and yoghurt", 380, 22, 58, 8],
    ["lunch", "Chicken machboos", 560, 42, 62, 15],
    ["dinner", "Grilled hammour and salad", 460, 44, 28, 18],
    ["snack", "Dates and almonds", 210, 5, 30, 9],
  ];
  // Four weeks of days, all but one a week; today has breakfast and lunch so far.
  for (let back = 34; back >= 0; back -= 1) {
    if (back % 7 === 3) continue;
    const day = addDays(now, -back);
    meals.slice(0, back === 0 ? 2 : 4).forEach(([meal, name, calories, protein_g, carbs_g, fat_g], i) => {
      state.food.push({ id: `demo-food-${back}-${i}`, day, meal, name, calories: calories + ((back * 13) % 7) * 10, protein_g, carbs_g, fat_g });
    });
    state.water[day] = back === 0 ? 1000 : 1750 + ((back * 5) % 4) * 250;
    if (back > 0 && [0, 2, 5].includes(back % 7)) state.workouts.push(day);
  }
  // Padel after the gym once a week, and one swim.
  for (const [back, sport] of [
    [7, { p_sport: "padel", p_minutes: 90, p_effort: 7, p_score: "6-4 6-3" }],
    [9, { p_sport: "swim", p_minutes: 40, p_distance_m: 1500, p_effort: 5 }],
    [14, { p_sport: "padel", p_minutes: 60, p_effort: 5, p_score: "4-6 6-7" }],
  ] as const) {
    const made = demoSport(sport);
    if (typeof made !== "string") state.sports.push({ id: `demo-sport-${back}`, day: addDays(today(), -back), source: "", notes: "", calories_burned: null, ...made });
  }
  state.health = { connected: true, synced_at: new Date().toISOString(), days: {}, workouts: [] };
  for (let back = 27; back >= 0; back -= 1) {
    const day = addDays(now, -back);
    const steps = 5200 + ((back * 1373) % 5400);
    state.health.days[day] = { steps, active_kcal: Math.round(steps * 0.045) };
    const watch = (kind: string, duration_min: number, calories: number, distance_m: number | null) =>
      state.health!.workouts.push({ id: `demo-watch-${back}-${kind}`, day, kind, source: "Apple Watch", duration_min, calories, distance_m });
    // The watch was on for the sessions they logged, for a run on Fridays' stand-in, and a stroll today.
    if (state.workouts.includes(day)) watch("strength", 52, 298, null);
    else if (back % 7 === 4) watch("run", 31, 342, 5200);
    if (back === 0) watch("walk", 14, 56, 1100);
  }
  const scale = Object.keys(state.weights).sort().at(-2);
  if (scale) state.weights[scale].source = "health";
  state.measurements[addDays(now, -49)] = { waist_cm: 84, hips_cm: 104, chest_cm: 95, neck_cm: 34, arm_cm: 30, thigh_cm: 60, body_fat_pct: null };
  state.measurements[addDays(now, -7)] = { waist_cm: 81.5, hips_cm: 102, chest_cm: 94, neck_cm: 33.5, arm_cm: 30, thigh_cm: 59, body_fat_pct: null };
  profile.weight_kg = r2(trendAt(state, now) ?? 74);
  const t = demoTargets(profile, "lose_weight", 0.5, 68) as Record<string, number>;
  state.goal = {
    goal_type: "lose_weight", target_weight_kg: 68, weekly_rate_kg: 0.5, start_weight_kg: 77, started_on: start, targets_mode: "auto",
    calorie_target: t.calories, protein_target_g: t.protein_g, carbs_target_g: t.carbs_g, fat_target_g: t.fat_g, water_target_ml: t.water_ml, steps_target: 8000,
  };
  state.history = [
    { ...state.goal, ended_on: null, end_reason: null, set_at: `${start}T09:00:00Z` },
    { ...state.goal, goal_type: "general_fitness", target_weight_kg: null, weekly_rate_kg: null, start_weight_kg: 76.4, started_on: addDays(start, -60),
      calorie_target: 2120, protein_target_g: 122, ended_on: start, end_reason: "changed", set_at: `${addDays(start, -60)}T09:00:00Z` },
  ];
  state.bookings = [classes()[2].class_id, classes()[0].class_id];
  state.requests = [{
    id: "demo-request-1", member_id: MEMBER_ID, tenant_name: GYM, kind: "freeze", status: "approved", note: "Travelling for a week",
    response_note: "Done, see you when you're back.", freeze_from: addDays(now, -18), freeze_until: addDays(now, -12), created_at: `${addDays(now, -20)}T10:00:00Z`, resolved_at: `${addDays(now, -19)}T10:00:00Z`, plan_name: null,
  }];
  return state;
}

const keyFor = (who: string) => `mtdrb.demoPortal.${who}`;
let memory: { who: string; state: DemoState } | null = null;

function load(): DemoState {
  const who = account();
  if (memory?.who === who) return memory.state;
  let state: DemoState | null = null;
  try {
    const saved = window.sessionStorage.getItem(keyFor(who));
    if (saved) state = JSON.parse(saved) as DemoState;
  } catch {
    // Storage blocked or unreadable: start from the seed.
  }
  memory = { who, state: state ?? seed(who) };
  return memory.state;
}

function save(state: DemoState): void {
  try {
    window.sessionStorage.setItem(keyFor(account()), JSON.stringify(state));
  } catch {
    // Storage blocked: the change lasts until the page is reloaded.
  }
}

/** Reads or changes the signed-in demo customer from another stand-in. */
export function demoCustomer<T>(work: (state: DemoState) => T): T {
  const state = load();
  const result = work(state);
  save(state);
  return result;
}

/** Test hook: forget everything, saved or not. */
export function resetDemoPortal(): void {
  memory = null;
  try {
    for (const who of ["customer", "free", "new_customer", "no_business"]) window.sessionStorage.removeItem(keyFor(who));
  } catch {
    // Nothing was saved either.
  }
}

// --- Weight trend and goal progress ----------------------------------------------------------

/** Every day from the first weigh-in to the last, days between filled in, smoothed by 0.1 a day. */
function trendDays(state: DemoState): Array<{ day: string; trend_kg: number }> {
  const days = Object.keys(state.weights).sort();
  if (days.length === 0) return [];
  const out: Array<{ day: string; trend_kg: number }> = [];
  let trend = state.weights[days[0]].weight_kg;
  let next = 1;
  let from = days[0];
  for (let day = days[0]; day <= days[days.length - 1]; day = addDays(day, 1)) {
    while (next < days.length && days[next] <= day) {
      from = days[next];
      next += 1;
    }
    const to = days[next];
    let value = state.weights[from].weight_kg;
    if (to && day !== from) {
      const span = daysApart(from, to);
      value += ((state.weights[to].weight_kg - value) * daysApart(from, day)) / span;
    }
    trend += 0.1 * (value - trend);
    out.push({ day, trend_kg: r2(trend) });
  }
  return out;
}

const daysApart = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const trendAt = (state: DemoState, day: string): number | null => trendDays(state).filter((d) => d.day <= day).at(-1)?.trend_kg ?? null;

function rateOver(state: DemoState, days: number): number | null {
  const trend = trendDays(state);
  const last = trend.at(-1);
  if (!last) return null;
  const first = trend.find((d) => d.day === addDays(last.day, -days));
  return first ? r2(((last.trend_kg - first.trend_kg) / days) * 7) : null;
}

function goalProgress(state: DemoState): Row | null {
  const { goal, profile } = state;
  if (!goal) return null;
  const trend = trendDays(state).at(-1)?.trend_kg ?? null;
  const current = trend ?? profile?.weight_kg ?? null;
  const actual = rateOver(state, 28) ?? rateOver(state, 14);
  const lose = goal.goal_type === "lose_weight";
  const towardsTarget = lose || goal.goal_type === "gain_muscle";
  const t = demoTargets(profile, goal.goal_type, goal.weekly_rate_kg, goal.target_weight_kg);
  const planned = towardsTarget ? Number(t?.weekly_rate_kg ?? goal.weekly_rate_kg ?? 0.5) * (lose ? -1 : 1) : 0;
  const remaining = goal.target_weight_kg !== null && current !== null ? r2(goal.target_weight_kg - current) : null;
  const start = goal.start_weight_kg;
  const percent = remaining !== null && start !== null && current !== null && start !== goal.target_weight_kg
    ? Math.min(100, Math.max(0, Math.round((100 * (start - current)) / (start - (goal.target_weight_kg as number))))) : null;
  const weeks = remaining !== null && actual !== null && Math.abs(actual) >= 0.05 && Math.sign(actual) === Math.sign(remaining) ? remaining / actual : null;
  let status: string | null = null;
  if (towardsTarget) {
    if (remaining !== null && (lose ? remaining >= 0 : remaining <= 0)) status = "reached";
    else if (actual === null) status = "not_enough_data";
    else if (lose ? actual >= 0.05 : actual <= -0.05) status = "moving_away";
    else if (planned === 0) status = Math.abs(actual) <= 0.25 ? "steady" : "drifting";
    else if (Math.abs(actual) > 1.25 * Math.abs(planned)) status = "ahead";
    else status = Math.abs(actual) >= 0.75 * Math.abs(planned) ? "on_track" : "behind";
  } else if (["maintain", "recomp"].includes(goal.goal_type)) {
    status = actual === null ? "not_enough_data" : Math.abs(actual) <= 0.25 ? "steady" : "drifting";
  }
  return {
    goal_type: goal.goal_type, started_on: goal.started_on, start_weight_kg: start, current_kg: current,
    current_source: trend !== null ? "trend" : current !== null ? "profile" : null, target_weight_kg: goal.target_weight_kg,
    change_kg: start !== null && current !== null ? r2(current - start) : null, remaining_kg: remaining, percent,
    planned_rate_kg: planned, actual_rate_kg: actual,
    projected_date: weeks !== null && weeks <= 260 ? addDays(today(), Math.ceil(weeks * 7)) : null, status,
  };
}

function planView(state: DemoState): Row {
  const { profile, goal } = state;
  return {
    onboarded: profile !== null,
    profile: profile ? { ...profile, age: profile.birth_date ? ageFrom(profile.birth_date) : null } : null,
    latest_weight_kg: profile?.weight_kg ?? null,
    missing: missingFrom(profile),
    goal: goal || state.weeklyWorkouts !== null ? { ...goal, weekly_workouts: state.weeklyWorkouts } : null,
    targets: goal ? demoTargets(profile, goal.goal_type, goal.weekly_rate_kg, goal.target_weight_kg) : null,
    progress: goalProgress(state),
  };
}

function writeGoal(state: DemoState, goal: DemoGoal, reason: string): void {
  const same = state.goal && JSON.stringify(state.goal) === JSON.stringify(goal);
  state.goal = goal;
  if (same) return;
  for (const h of state.history) if (h.ended_on === null) Object.assign(h, { ended_on: today(), end_reason: reason });
  state.history.unshift({ ...goal, ended_on: null, end_reason: null, set_at: new Date().toISOString() });
}

/** 'auto' targets follow the profile and the weight, as fitness_goal_refresh() has them. */
function refreshTargets(state: DemoState): void {
  const { goal } = state;
  if (!goal || goal.targets_mode !== "auto") return;
  const t = demoTargets(state.profile, goal.goal_type, goal.weekly_rate_kg, goal.target_weight_kg) as Record<string, number> | null;
  if (!t || !t.allowed) return;
  writeGoal(state, { ...goal, calorie_target: t.calories, protein_target_g: t.protein_g, carbs_target_g: t.carbs_g, fat_target_g: t.fat_g, water_target_ml: t.water_ml }, "recomputed");
}

/** A new personal entry needs personal tracking; correcting one that exists does not. */
function gate(isNewEntry: boolean): void {
  if (isNewEntry && account() === "free") {
    throw new Refusal("Logging your own workouts and food is part of MTDRB Go's personal tracker subscription", "42501", "tracking_locked");
  }
}

// --- Weeks ------------------------------------------------------------------------------------

/** From 10 minutes, a walk from 30 (fitness_health_counts). */
const longEnough = (w: DemoWatchWorkout): boolean => w.duration_min >= (w.kind === "walk" ? 30 : 10);
/** The session that was logged as well (fitness_health_same); the demo only logs strength. */
const sameSession = (state: DemoState, w: DemoWatchWorkout): boolean => ["strength", "core", "hiit", "cross", "other"].includes(w.kind) && state.workouts.includes(w.day);
const watched = (state: DemoState): DemoWatchWorkout[] => (state.health?.workouts ?? []).filter((w) => !w.removed);

function watchJson(state: DemoState, day: string): Row[] {
  return watched(state).filter((w) => w.day === day).map((w) => ({
    id: w.id, day: w.day, kind: w.kind, source: w.source, started_at: `${w.day}T15:00:00Z`, duration_min: w.duration_min, calories: w.calories,
    distance_m: w.distance_m, same_session: sameSession(state, w), counts: longEnough(w),
  }));
}

/** Every day somebody trained: logged, checked in, or recorded by their watch. */
const trainedDays = (state: DemoState): string[] =>
  [...new Set([...state.workouts, ...state.sports.map((w) => String(w.day)), ...state.checkins, ...watched(state).filter((w) => longEnough(w) && !sameSession(state, w)).map((w) => w.day)])];

function activeDays(state: DemoState, from: string, to: string): number {
  return trainedDays(state).filter((d) => d >= from && d <= to).length;
}

function healthStatus(state: DemoState): Row {
  return {
    connected: state.health?.connected ?? false, connected_at: state.health?.synced_at ?? null, synced_at: state.health?.synced_at ?? null,
    days: Object.keys(state.health?.days ?? {}).length, workouts: watched(state).length,
    weigh_ins: Object.values(state.weights).filter((w) => w.source === "health").length, weights_locked: account() === "free",
  };
}

function foodDays(state: DemoState, from: string, to: string): Array<{ day: string; calories: number; protein: number }> {
  const days = new Map<string, { calories: number; protein: number }>();
  for (const f of state.food) {
    if (f.day < from || f.day > to) continue;
    const sum = days.get(f.day) ?? { calories: 0, protein: 0 };
    days.set(f.day, { calories: sum.calories + f.calories, protein: sum.protein + (f.protein_g ?? 0) });
  }
  return [...days].map(([day, sum]) => ({ day, ...sum }));
}

const average = (values: number[]): number | null => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);

function weekCheckin(state: DemoState, start: string): Row {
  const done = state.decisions[start];
  if (done) {
    return { week_start: start, available: true, decided: true, accepted: done.accepted, estimated_tdee: done.tdee, suggested_calories: done.suggested, current_calories: done.previous };
  }
  const no = (reason: string) => ({ week_start: start, available: false, decided: false, reason });
  if (!state.goal) return no("no_goal");
  if (missingFrom(state.profile).length > 0) return no("profile_incomplete");
  const end = addDays(start, 6);
  const from = addDays(end, -27);
  const eaten = foodDays(state, from, end);
  if (eaten.length < 20) return no("not_enough_food_days");
  const t0 = trendAt(state, from);
  const t1 = trendAt(state, end);
  if (t0 === null || t1 === null) return no("not_enough_weigh_ins");
  const tdee = Math.round((Number(average(eaten.map((d) => d.calories))) - ((t1 - t0) * 7700) / 27) / 10) * 10;
  const t = demoTargets(state.profile, state.goal.goal_type, state.goal.weekly_rate_kg, state.goal.target_weight_kg, tdee) as Record<string, number>;
  const current = state.goal.calorie_target;
  return {
    week_start: start, available: true, decided: false, estimated_tdee: tdee, suggested_calories: t.calories, current_calories: current,
    change: current === null ? null : t.calories - current, suggest_change: current === null || Math.abs(t.calories - current) >= 50,
    protein_g: t.protein_g, carbs_g: t.carbs_g, fat_g: t.fat_g,
  };
}

function weekSummary(state: DemoState, day: string): Row {
  const start = weekStart(day);
  const end = addDays(start, 6);
  const eaten = foodDays(state, start, end);
  const weighIns = Object.keys(state.weights).filter((d) => d >= start && d <= end).length;
  const before = trendAt(state, addDays(start, -1));
  const after = trendAt(state, end);
  const water = Object.entries(state.water).filter(([d, ml]) => d >= start && d <= end && ml > 0).map(([, ml]) => ml);
  const steps = Object.entries(state.health?.days ?? {}).filter(([d]) => d >= start && d <= end).map(([, d]) => d.steps);
  const stepsTarget = state.goal?.steps_target ?? null;
  const calories = average(eaten.map((d) => d.calories));
  const protein = average(eaten.map((d) => d.protein));
  return {
    week_start: start, week_end: end, complete: end < today(),
    food: { days_logged: eaten.length, avg_calories: calories === null ? null : Math.round(calories), avg_protein_g: protein === null ? null : r1(protein) },
    workouts: { logged: state.workouts.filter((d) => d >= start && d <= end).length, active_days: activeDays(state, start, end), weekly_goal: state.weeklyWorkouts },
    weight: { weigh_ins: weighIns, change_kg: before !== null && after !== null ? r2(after - before) : null },
    water: { days_logged: water.length, avg_ml: water.length === 0 ? null : Math.round(average(water) as number) },
    steps: steps.length === 0 ? null : {
      days: steps.length, avg: Math.round(average(steps) as number), target: stepsTarget,
      days_at_target: stepsTarget === null ? null : steps.filter((n) => n >= stepsTarget).length,
    },
    prs: state.workouts.length > 0 && end < today() ? [{ exercise: "Goblet squat", day: start, weight_kg: 24, reps: 10 }] : [],
    checkin: end < today() ? weekCheckin(state, start) : null,
  };
}

// --- Memberships ----------------------------------------------------------------------------------

function classes(): Array<{ class_id: string; name: string; start_time: string; end_time: string; room: string; trainer_name: string; capacity: number; spots_left: number }> {
  const slots: Array<[number, number, string, string, string, number]> = [
    [1, 18, "Reformer Pilates", "Studio 2", "Layla Mansoor", 4], [2, 7, "Morning mobility", "Studio 1", "Omar Saleh", 9],
    [3, 19, "Strength circuit", "Main floor", "Omar Saleh", 0], [5, 18, "Reformer Pilates", "Studio 2", "Layla Mansoor", 6],
    [10, 18, "Reformer Pilates", "Studio 2", "Layla Mansoor", 12],
  ];
  // Always three to four hours away, so cancelling it is always late in the demo.
  const soon = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 4 * 3_600_000;
  return [{
    class_id: "demo-class-soon", name: "Evening stretch", start_time: new Date(soon).toISOString(), end_time: new Date(soon + 3_600_000).toISOString(),
    room: "Studio 1", trainer_name: "Omar Saleh", capacity: 12, spots_left: 5,
  }, ...slots.map(([ahead, hour, name, room, trainer, spots]) => {
    const day = addDays(today(), ahead);
    const at = (h: number) => new Date(`${day}T${String(h).padStart(2, "0")}:00:00`).toISOString();
    return { class_id: `demo-class-${day}-${hour}`, name, start_time: at(hour), end_time: at(hour + 1), room, trainer_name: trainer, capacity: 12, spots_left: spots };
  })];
}

/** The demo gym's rules: a week ahead, free to cancel until 12 hours before, three strikes. */
const RULES = {
  open_days: 7, close_hours: 0, cancel_hours: 12, per_day: 2, waitlist: true, waitlist_max: 10, promote_hours: 2, strike_limit: 3, strike_days: 30, block_days: 7,
};
const hoursBefore = (iso: string, hours: number): string => new Date(Date.parse(iso) - hours * 3_600_000).toISOString();
/** Two people are ahead of whoever joins in the demo. */
const WAITING_AHEAD = 2;

function overview(state: DemoState): Row {
  if (!state.connected) return { memberships: [], upcoming: [], waitlists: [], cancelled: [], invoices: [], requests: state.requests, join_requests: [] };
  const now = today();
  const pending = state.requests.filter((r) => r.status === "pending").map((r) => r.kind);
  return {
    memberships: [{
      member_id: MEMBER_ID, tenant_id: "demo-portal-gym", tenant_name: GYM, tenant_kind: "gym", currency: "BHD", first_name: "Sara", last_name: "Haddad",
      status: "active", membership_status: "active", plan_id: "demo-plan-month", plan_name: "Monthly", expiry_date: addDays(now, 12), days_left: 12,
      can_book: true, trainer_name: "Layla Mansoor", amount_due: 25,
      plans: [{ id: "demo-plan-month", name: "Monthly", price: 25, duration_days: 30 }, { id: "demo-plan-quarter", name: "Quarterly", price: 66, duration_days: 90 }],
      pending_requests: pending, tenant_active: true, freeze: null, cancel_at: null, booking_rules: RULES, strikes: state.strikes, booking_blocked_until: null,
    }],
    upcoming: classes().filter((c) => state.bookings.includes(c.class_id)).map((c) => ({
      booking_id: `booking-${c.class_id}`, status: "booked", member_id: MEMBER_ID, ...c, tenant_name: GYM, tenant_kind: "gym",
      from_waitlist: c.name === "Morning mobility", promoted_at: null, cancel_free_until: hoursBefore(c.start_time, RULES.cancel_hours),
    })),
    waitlists: classes().filter((c) => state.waiting.includes(c.class_id)).map((c) => ({
      member_id: MEMBER_ID, ...c, tenant_name: GYM, tenant_kind: "gym", position: WAITING_AHEAD + 1,
    })),
    cancelled: [],
    invoices: [
      { id: "demo-inv-2", tenant_name: GYM, type: "membership", status: "pending", issued: addDays(now, -3), due_date: addDays(now, 11), total: 25, paid_amount: 0, currency: "BHD", invoice_number: "INV-1042" },
      { id: "demo-inv-1", tenant_name: GYM, type: "membership", status: "paid", issued: addDays(now, -33), due_date: addDays(now, -19), total: 25, paid_amount: 25, currency: "BHD", invoice_number: "INV-0987" },
    ],
    requests: state.requests,
    join_requests: [],
  };
}

// --- The functions --------------------------------------------------------------------------------

const MEASURES = ["waist_cm", "hips_cm", "chest_cm", "neck_cm", "arm_cm", "thigh_cm", "body_fat_pct"];

function answer(name: string, a: Record<string, unknown>, state: DemoState): unknown {
  const day = textOr(a.p_day) ?? today();
  switch (name) {
    case "portal_fitness_profile":
      return planView(state);
    case "portal_fitness_profile_save":
      state.profile = {
        sex: textOr(a.p_sex), birth_date: textOr(a.p_birth_date), height_cm: numberOr(a.p_height_cm), weight_kg: numberOr(a.p_weight_kg),
        activity_level: textOr(a.p_activity_level), experience: textOr(a.p_experience), training_days: numberOr(a.p_training_days),
        session_minutes: numberOr(a.p_session_minutes), equipment: Array.isArray(a.p_equipment) ? (a.p_equipment as string[]) : [],
        location: textOr(a.p_location), units: textOr(a.p_units) ?? "metric", pregnant_or_nursing: a.p_sex === "female" && a.p_pregnant_or_nursing === true,
      };
      if (state.profile.birth_date && ageFrom(state.profile.birth_date) < 13) throw new Refusal("MTDRB Go is for people aged 13 and over", "22023");
      refreshTargets(state);
      return planView(state);
    case "portal_goal_preview": {
      const p = state.profile;
      const draft: DemoProfile = {
        experience: null, training_days: null, session_minutes: null, equipment: [], location: null, units: "metric",
        sex: textOr(a.p_sex) ?? p?.sex ?? null, birth_date: textOr(a.p_birth_date) ?? p?.birth_date ?? null,
        height_cm: numberOr(a.p_height_cm) ?? p?.height_cm ?? null, weight_kg: numberOr(a.p_weight_kg) ?? p?.weight_kg ?? null,
        activity_level: textOr(a.p_activity_level) ?? p?.activity_level ?? null,
        pregnant_or_nursing: typeof a.p_pregnant_or_nursing === "boolean" ? a.p_pregnant_or_nursing : (p?.pregnant_or_nursing ?? false),
      };
      const target = numberOr(a.p_target_weight_kg);
      const t = demoTargets(draft, String(a.p_goal_type), numberOr(a.p_weekly_rate_kg), target);
      if (!t) return { complete: false, missing: missingFrom(draft), goal_type: a.p_goal_type };
      return {
        ...t, complete: true, missing: [], goal_type: a.p_goal_type, target_weight_kg: target,
        projected_date: t.weeks_to_target === null ? null : addDays(today(), 7 * Number(t.weeks_to_target)),
      };
    }
    case "portal_goal_set": {
      const type = String(a.p_goal_type);
      const weighted = type === "lose_weight" || type === "gain_muscle";
      const target = weighted ? numberOr(a.p_target_weight_kg) : null;
      const rate = weighted ? numberOr(a.p_weekly_rate_kg) : null;
      const auto = a.p_mode !== "manual";
      const t = demoTargets(state.profile, type, rate, target) as (Record<string, number> & { allowed: unknown; reason: unknown }) | null;
      if (auto && !t) throw new Refusal("Add your sex, birth date, height, weight and activity level first, or set your own targets", "22023");
      if (t && !t.allowed) throw new Refusal(REFUSALS[String(t.reason)], "22023");
      const restart = !state.goal || state.goal.goal_type !== type || state.goal.target_weight_kg !== target;
      writeGoal(state, {
        goal_type: type, target_weight_kg: target, weekly_rate_kg: rate, targets_mode: auto ? "auto" : "manual",
        start_weight_kg: restart ? (state.profile?.weight_kg ?? null) : (state.goal?.start_weight_kg ?? null),
        started_on: restart ? today() : (state.goal?.started_on ?? today()),
        calorie_target: auto ? t!.calories : numberOr(a.p_calorie_target), protein_target_g: auto ? t!.protein_g : numberOr(a.p_protein_target_g),
        carbs_target_g: auto ? t!.carbs_g : numberOr(a.p_carbs_target_g), fat_target_g: auto ? t!.fat_g : numberOr(a.p_fat_target_g),
        water_target_ml: numberOr(a.p_water_target_ml) ?? (auto ? t!.water_ml : null), steps_target: numberOr(a.p_steps_target),
      }, "changed");
      return planView(state);
    }
    case "portal_goal_history":
      return state.history;
    case "portal_weekly_goal_set":
      state.weeklyWorkouts = numberOr(a.p_workouts);
      return null;

    case "portal_tracking_status": {
      const friends = state.friends.until !== null && account() !== "customer";
      const bought = !friends && account() !== "free";
      return {
        unlocked: bought || friends, via: bought || friends ? "purchase" : null, free_access: friends, free_access_until: friends ? state.friends.until : null,
        free_from: friends ? "friends" : null, saved_days: state.friends.saved.reduce((sum, days) => sum + days, 0),
        checked_in_today: state.checkins.includes(today()), checked_in_yesterday: state.checkins.includes(addDays(today(), -1)),
      };
    }
    case "portal_checkin":
      if (!state.checkins.includes(day)) state.checkins.push(day);
      return null;
    case "portal_checkin_undo":
      state.checkins = state.checkins.filter((d) => d !== day);
      return null;

    case "portal_fitness_day": {
      const w = state.weights[day];
      return {
        day, calorie_target: state.goal?.calorie_target ?? null, protein_target_g: state.goal?.protein_target_g ?? null,
        carbs_target_g: state.goal?.carbs_target_g ?? null, fat_target_g: state.goal?.fat_target_g ?? null,
        water_target_ml: state.goal?.water_target_ml ?? (state.profile?.weight_kg ? Math.round((35 * state.profile.weight_kg) / 50) * 50 : null),
        steps_target: state.goal?.steps_target ?? null,
        water_ml: state.water[day] ?? 0, weight: w ? { ...w, trend_kg: trendAt(state, day) } : null,
        food: state.food.filter((f) => f.day === day),
        workouts: state.workouts.includes(day) ? [{ id: `demo-workout-${day}`, title: "Full body", duration_min: 55, source: "", sets: [{}, {}, {}, {}, {}, {}] }, ...state.sports.filter((w) => w.day === day)] : state.sports.filter((w) => w.day === day),
        health: state.health && {
          connected: state.health.connected, steps: state.health.days[day]?.steps ?? null, active_kcal: state.health.days[day]?.active_kcal ?? null,
          adds_workouts: watchJson(state, day).some((x) => x.counts && !x.same_session) ? 1 : 0, adds_kcal: 0, workouts: watchJson(state, day),
        },
        shared_member_ids: state.shared ? [MEMBER_ID] : [],
      };
    }
    case "portal_health_status":
      return healthStatus(state);
    case "portal_health_disconnect":
      if (!state.health) return healthStatus(state);
      state.health.connected = false;
      if (a.p_forget === true) {
        state.health = null;
        for (const [d, w] of Object.entries(state.weights)) if (w.source === "health") delete state.weights[d];
      }
      return healthStatus(state);
    case "portal_health_workout_remove": {
      const found = watched(state).find((w) => w.id === a.p_id);
      if (!found) throw new Refusal("Workout not found", "P0002");
      found.removed = true;
      return null;
    }
    case "portal_sports":
      return demoSportTotals(state.sports, day);
    case "portal_sport_save": {
      const kept = state.sports.find((w) => w.id === a.p_id);
      if (a.p_id && !kept) throw new Refusal("Workout not found", "P0002");
      gate(!kept);
      const made = demoSport(a);
      if (typeof made === "string") throw new Refusal(made, "22023");
      const id = kept?.id ?? `demo-sport-${Date.now()}`;
      const row = { id, day, source: "", notes: a.p_notes ?? "", calories_burned: a.p_calories_burned ?? null, ...made };
      state.sports = kept ? state.sports.map((w) => (w === kept ? row : w)) : [...state.sports, row];
      return id;
    }
    case "portal_workout_delete":
      state.sports = state.sports.filter((w) => w.id !== a.p_id);
      return null;
    case "portal_food_add": {
      gate(true);
      const id = `demo-food-${Date.now()}-${state.food.length}`;
      state.food.push({
        id, day, meal: String(a.p_meal), name: String(a.p_name).trim(), calories: Number(a.p_calories),
        protein_g: numberOr(a.p_protein_g), carbs_g: numberOr(a.p_carbs_g), fat_g: numberOr(a.p_fat_g),
      });
      return id;
    }
    case "portal_food_delete":
      state.food = state.food.filter((f) => f.id !== a.p_id);
      return null;
    case "portal_water_add":
      gate(state.water[day] === undefined);
      state.water[day] = Math.max(0, (state.water[day] ?? 0) + Number(a.p_delta_ml));
      return { day, ml: state.water[day], target_ml: state.goal?.water_target_ml ?? null };
    case "portal_weight_log": {
      gate(state.weights[day] === undefined);
      state.weights[day] = { weight_kg: r2(Number(a.p_weight_kg)), body_fat_pct: numberOr(a.p_body_fat_pct) };
      if (state.profile) state.profile.weight_kg = trendAt(state, today());
      return { goal: goalProgress(state) };
    }
    case "portal_weight_delete":
      if (!state.weights[day]) throw new Refusal("There is no weigh-in on that day", "P0002");
      delete state.weights[day];
      return { goal: goalProgress(state) };
    case "portal_weight_trend": {
      const from = String(a.p_from);
      const to = String(a.p_to);
      const all = trendDays(state);
      const last = Object.keys(state.weights).sort().at(-1);
      return {
        latest: last ? { day: last, ...state.weights[last] } : null, trend_kg: all.at(-1)?.trend_kg ?? null, from, to,
        entries: Object.keys(state.weights).sort().filter((d) => d >= from && d <= to).map((d) => ({ source: "manual", day: d, ...state.weights[d], trend_kg: trendAt(state, d) })),
        trend: all.filter((d) => d.day >= from && d.day <= to), goal: goalProgress(state),
      };
    }
    case "portal_measurements_save":
      gate(state.measurements[day] === undefined);
      state.measurements[day] = Object.fromEntries(MEASURES.map((f) => [f, numberOr(a[`p_${f}`])]));
      return null;
    case "portal_measurements_delete":
      delete state.measurements[day];
      return null;
    case "portal_measurements_list": {
      const days = Object.keys(state.measurements).filter((d) => d >= String(a.p_from) && d <= String(a.p_to)).sort();
      const changes: Row = {};
      for (const f of MEASURES) {
        const values = days.map((d) => state.measurements[d][f]).filter((v): v is number => v !== null);
        if (values.length > 1) changes[f] = r1(values[values.length - 1] - values[0]);
      }
      return { entries: [...days].reverse().map((d) => ({ day: d, ...state.measurements[d] })), changes };
    }

    case "portal_week_summary":
      return weekSummary(state, String(a.p_week_start));
    case "portal_week_checkin_decide": {
      const start = weekStart(String(a.p_week_start));
      const c = weekCheckin(state, start);
      if (c.decided) throw new Refusal("This week's check-in is already answered", "22023");
      if (!c.available || !state.goal) throw new Refusal("There is no suggestion for this week", "P0002", String(c.reason));
      state.decisions[start] = { accepted: a.p_accept === true, suggested: Number(c.suggested_calories), previous: state.goal.calorie_target, tdee: Number(c.estimated_tdee) };
      if (a.p_accept === true) {
        writeGoal(state, {
          ...state.goal, targets_mode: "manual", calorie_target: Number(c.suggested_calories), protein_target_g: Number(c.protein_g),
          carbs_target_g: Number(c.carbs_g), fat_target_g: Number(c.fat_g),
        }, "checkin");
      }
      return weekSummary(state, start);
    }
    case "portal_progress": {
      const start = weekStart(today());
      const goal = state.weeklyWorkouts;
      // Days in a row with something logged, back from today; today still counts as open.
      const logged = new Set([...trainedDays(state), ...state.food.map((f) => f.day), ...Object.keys(state.weights)]);
      let back = logged.has(today()) ? 0 : 1;
      let streak = 0;
      while (logged.has(addDays(today(), -back))) {
        streak += 1;
        back += 1;
      }
      const active = activeDays(state, start, addDays(start, 6));
      const total = trainedDays(state).length;
      const xp = total * 25 + foodDays(state, "2000-01-01", today()).length * 5;
      return {
        today: today(), streak, weekly_goal: goal, week_workouts: active, week_active_days: active, goal_met_now: goal !== null && active >= goal, total_workouts: total,
        xp, xp_week: active * 25 + foodDays(state, start, today()).length * 5, season: { from: addDays(today(), -60), to: addDays(today(), 30), xp },
        badges: total >= 10 ? [{ badge: "workouts_10", earned_at: today() }] : [], new_badges: [], recent_prs: [],
      };
    }

    case "portal_overview":
      return overview(state);
    case "portal_export": {
      const { memberships, invoices } = overview(state) as { memberships: unknown; invoices: unknown };
      return {
        exported_at: new Date().toISOString(),
        account: { email: "customer@example.com" },
        fitness: {
          profile: state.profile, goal: state.goal, goal_history: state.history, weights: state.weights, measurements: state.measurements,
          water: state.water, food: state.food, daily_check_ins: state.checkins, workouts: state.workouts,
          apple_health: state.health,
        },
        businesses: { memberships, invoices, requests: state.requests },
        community: { communities: [] },
      };
    }
    case "portal_inbox":
      return {
        unread: state.connected && !state.inboxRead ? 1 : 0,
        messages: state.connected
          ? [{
              id: "demo-message", kind: "welcome", member_id: MEMBER_ID, business: GYM, language: "en", title: "Welcome",
              body: `Welcome to ${GYM}! We're glad you joined. Ask us anything, any time.`,
              at: `${addDays(today(), -2)}T09:00:00Z`, read: state.inboxRead === true,
            }]
          : [],
        reminders: state.connected ? [{ member_id: MEMBER_ID, business: GYM, on: state.reminders !== false }] : [],
      };
    case "portal_inbox_read":
      state.inboxRead = true;
      return null;
    case "portal_reminders_set":
      state.reminders = a.p_on === true;
      return null;
    case "portal_member_goals":
      return state.connected
        ? [{ member_id: MEMBER_ID, business: GYM, business_kind: "gym", goal: { goal_type: "get_stronger", weekly_sessions_target: 3, target_weight_kg: null, target_date: null, progress: { status: "on_track" } } }]
        : [];
    case "portal_classes":
      return classes().map((c) => ({
        ...c, booking_id: state.bookings.includes(c.class_id) ? `booking-${c.class_id}` : null, booking_status: state.bookings.includes(c.class_id) ? "booked" : null,
        opens_at: new Date(`${addDays(isoDay(new Date(c.start_time)), -RULES.open_days)}T00:00:00`).toISOString(), closes_at: c.start_time,
        cancel_free_until: state.bookings.includes(c.class_id) ? hoursBefore(c.start_time, RULES.cancel_hours) : null,
        waitlist_open: true, waitlist_count: c.spots_left === 0 ? WAITING_AHEAD : 0, waitlist_position: state.waiting.includes(c.class_id) ? WAITING_AHEAD + 1 : null,
      }));
    case "portal_book_class": {
      const c = classes().find((x) => x.class_id === a.p_class_id);
      if (!c) throw new Refusal("Class not found", "P0002");
      if (c.spots_left === 0) throw new Refusal("This class is full", "55000", "class_full");
      if (!state.bookings.includes(c.class_id)) state.bookings.push(c.class_id);
      return `booking-${c.class_id}`;
    }
    case "portal_waitlist_join": {
      const c = classes().find((x) => x.class_id === a.p_class_id);
      if (!c) throw new Refusal("Class not found", "P0002");
      if (c.spots_left > 0) throw new Refusal("This class still has places: book it", "55000", "has_places");
      if (!state.waiting.includes(c.class_id)) state.waiting.push(c.class_id);
      return { position: WAITING_AHEAD + 1 };
    }
    case "portal_waitlist_leave":
      state.waiting = state.waiting.filter((id) => id !== a.p_class_id);
      return null;
    case "portal_cancel_booking": {
      const c = classes().find((x) => `booking-${x.class_id}` === a.p_booking_id && state.bookings.includes(x.class_id));
      if (!c) throw new Refusal("This booking can no longer be cancelled", "55000", "booking_gone");
      const late = Date.parse(hoursBefore(c.start_time, RULES.cancel_hours)) < Date.now();
      state.bookings = state.bookings.filter((id) => id !== c.class_id);
      if (late) state.strikes += 1;
      return { late, strikes: state.strikes, strike_limit: RULES.strike_limit, blocked_until: null };
    }
    case "portal_request_freeze": {
      if (String(a.p_from) < today() || String(a.p_to) < String(a.p_from)) throw new Refusal("A freeze starts between today and a year from now, and lasts at most a year", "22023", "dates");
      answer("portal_request_change", { ...a, p_kind: "freeze" }, state);
      Object.assign(state.requests[0], { freeze_from: a.p_from, freeze_until: a.p_to });
      return state.requests[0].id;
    }
    case "portal_request_change":
      if (state.requests.some((r) => r.status === "pending" && r.kind === a.p_kind)) throw new Refusal("You already have this request waiting", "23505");
      state.requests.unshift({
        id: `demo-request-${Date.now()}`, member_id: a.p_member_id, tenant_name: GYM, kind: a.p_kind, status: "pending", note: a.p_note, response_note: null,
        created_at: new Date().toISOString(), resolved_at: null,
        plan_name: a.p_plan_id === "demo-plan-quarter" ? "Quarterly" : a.p_plan_id === "demo-plan-month" ? "Monthly" : null,
      });
      return null;
    // The demo gym's customer code: 20% off, on every plan.
    case "portal_promo_quote": {
      const price = a.p_plan_id === "demo-plan-quarter" ? 66 : 25;
      if (String(a.p_code).trim().toUpperCase() !== "WELCOME20") return { problem: "promo_unknown" };
      return { code: "WELCOME20", price, off: price * 0.2, final: price * 0.8, currency: "BHD" };
    }
    case "portal_withdraw_request":
      for (const r of state.requests) if (r.id === a.p_request_id) r.status = "withdrawn";
      return null;
    case "portal_claim_invite":
      // Any code works in the demo except one that says it is wrong.
      if (/^wrong/i.test(String(a.p_code))) throw new Refusal("This code is not valid or has expired", "P0002");
      if (state.connected) throw new Refusal("Your account is already connected to another membership here", "23505");
      state.connected = true;
      return { member_id: MEMBER_ID, tenant_id: "demo-portal-gym", tenant_name: GYM, tenant_kind: "gym" };
    case "portal_unlink":
      state.connected = false;
      state.shared = false;
      state.bookings = [];
      state.waiting = [];
      return null;
    case "portal_fitness_share":
      state.shared = a.p_share === true;
      return state.shared;
    default:
      throw new Refusal(`The demo has no function ${name}`, "42883");
  }
}

/** Answers every portal_* function; undefined for any other name. */
export function mockPortalRpc(name: string, args: Record<string, unknown> = {}): MockResult | undefined {
  if (!name.startsWith("portal_")) return undefined;
  const state = load();
  try {
    const data = answer(name, args, state);
    save(state);
    // A copy: the screens must never hold the demo's own objects.
    return { data: data === undefined ? null : JSON.parse(JSON.stringify(data)), error: null };
  } catch (err) {
    if (err instanceof Refusal) return { data: null, error: { message: err.message, code: err.code, hint: err.hint } };
    throw err;
  }
}
