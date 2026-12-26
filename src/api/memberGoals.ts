// Client side of a member's goals, measurements and training log
// (supabase/migrations/20270101090000_member_goals.sql and the member_fitness /
// member_workout_* functions of 20261213090000_fitness_tracking.sql).
//
// The business's own record (goal, weigh-ins, sessions it ran) is written only
// through the member_* functions, which need the trainer tier plus
// members.manage and an active plan. The customer's own log, profile and goal
// come back from member_fitness only while they share it with this membership.
// Progress (on track, behind, ...) is worked out by the database; this file only
// calls it and reads what comes back.

import { isTimed } from "../utils/exerciseMeasure";
import { supabase } from "../supabaseClient";

import { isMemberGoalType, type MemberGoalType } from "../utils/memberGoalTypes";
import { parseLoggedSport, sportArgs, type LoggedSport, type SportInput } from "../utils/sports";
import { parseWatchWorkouts, type WatchWorkout } from "../utils/watchWorkouts";

export { MEMBER_GOAL_TYPES, WEIGHT_GOALS, isMemberGoalType, type MemberGoalType } from "../utils/memberGoalTypes";

export type GoalStatus = "reached" | "on_track" | "behind" | "moving_away" | "not_enough_data";
const GOAL_STATUSES: readonly string[] = ["reached", "on_track", "behind", "moving_away", "not_enough_data"];

export class MemberGoalsError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "MemberGoalsError";
    this.code = code;
  }
}

type DbError = { message: string; code?: string } | null;
const client = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError }>;
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

async function call(fn: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new MemberGoalsError(error.message, error.code);
  return data;
}

// --- The business's goal and measurements --------------------------------------

export interface GoalProgress {
  kind: "weight" | "sessions" | "none";
  status: GoalStatus | null;
  startKg: number | null;
  currentKg: number | null;
  currentOn: string | null;
  targetKg: number | null;
  changeKg: number | null;
  remainingKg: number | null;
  percent: number | null;
  expectedPercent: number | null;
  rateKgWeek: number | null;
  projectedDate: string | null;
  averageSessions: number | null;
  weeksCounted: number;
}

export interface MemberGoal {
  id: string;
  goalType: MemberGoalType;
  startWeightKg: number | null;
  targetWeightKg: number | null;
  targetDate: string | null;
  weeklySessionsTarget: number | null;
  notes: string;
  status: "active" | "achieved" | "abandoned" | "replaced";
  startedOn: string;
  endedOn: string | null;
  progress: GoalProgress | null;
}

export interface MemberMeasurement {
  id: string;
  day: string;
  weightKg: number | null;
  bodyFatPct: number | null;
  muscleMassKg: number | null;
  waistCm: number | null;
  source: "manual" | "inbody";
  note: string;
}

export interface MemberProgress {
  memberId: string;
  linked: boolean;
  shared: boolean;
  today: string;
  goal: MemberGoal | null;
  history: MemberGoal[];
  measurements: MemberMeasurement[];
  week: { start: string; sessions: number; target: number | null };
  weeks: Array<{ start: string; sessions: number }>;
}

export function parseGoalProgress(v: unknown): GoalProgress | null {
  if (!isRecord(v)) return null;
  const kind = v.kind === "weight" || v.kind === "sessions" ? v.kind : "none";
  return {
    kind,
    status: typeof v.status === "string" && GOAL_STATUSES.includes(v.status) ? (v.status as GoalStatus) : null,
    startKg: num(v.start_kg),
    currentKg: num(v.current_kg),
    currentOn: str(v.current_on),
    targetKg: num(v.target_kg),
    changeKg: num(v.change_kg),
    remainingKg: num(v.remaining_kg),
    percent: num(v.percent),
    expectedPercent: num(v.expected_percent),
    rateKgWeek: num(v.rate_kg_week),
    projectedDate: str(v.projected_date),
    averageSessions: num(v.average_sessions),
    weeksCounted: num(v.weeks_counted) ?? 0,
  };
}

export function parseMemberGoal(v: unknown): MemberGoal | null {
  if (!isRecord(v) || !isMemberGoalType(v.goal_type) || !str(v.id)) return null;
  const status = v.status === "achieved" || v.status === "abandoned" || v.status === "replaced" ? v.status : "active";
  return {
    id: String(v.id),
    goalType: v.goal_type,
    startWeightKg: num(v.start_weight_kg),
    targetWeightKg: num(v.target_weight_kg),
    targetDate: str(v.target_date),
    weeklySessionsTarget: num(v.weekly_sessions_target),
    notes: typeof v.notes === "string" ? v.notes : "",
    status,
    startedOn: str(v.started_on) ?? "",
    endedOn: str(v.ended_on),
    progress: parseGoalProgress(v.progress),
  };
}

export function parseMeasurement(v: unknown): MemberMeasurement | null {
  if (!isRecord(v) || !str(v.id) || !str(v.day)) return null;
  return {
    id: String(v.id),
    day: String(v.day),
    weightKg: num(v.weight_kg),
    bodyFatPct: num(v.body_fat_pct),
    muscleMassKg: num(v.muscle_mass_kg),
    waistCm: num(v.waist_cm),
    source: v.source === "inbody" ? "inbody" : "manual",
    note: typeof v.note === "string" ? v.note : "",
  };
}

export function parseMemberProgress(v: unknown): MemberProgress {
  const r = isRecord(v) ? v : {};
  const week = isRecord(r.week) ? r.week : {};
  return {
    memberId: str(r.member_id) ?? "",
    linked: r.linked === true,
    shared: r.shared === true,
    today: str(r.today) ?? "",
    goal: parseMemberGoal(r.goal),
    history: list(r.history).map(parseMemberGoal).filter((g): g is MemberGoal => g !== null),
    measurements: list(r.measurements).map(parseMeasurement).filter((m): m is MemberMeasurement => m !== null),
    week: { start: str(week.start) ?? "", sessions: num(week.sessions) ?? 0, target: num(week.target) },
    weeks: list(r.weeks)
      .filter(isRecord)
      .map((w) => ({ start: str(w.start) ?? "", sessions: num(w.sessions) ?? 0 })),
  };
}

export async function fetchMemberProgress(memberId: string): Promise<MemberProgress> {
  return parseMemberProgress(await call("member_progress", { p_member_id: memberId }));
}

export interface GoalInput {
  goalType: MemberGoalType;
  targetWeightKg?: number | null;
  targetDate?: string | null;
  weeklySessionsTarget?: number | null;
  notes?: string;
  startWeightKg?: number | null;
}

export async function saveMemberGoal(memberId: string, input: GoalInput): Promise<MemberGoal> {
  const goal = parseMemberGoal(
    await call("member_main_goal_save", {
      p_member_id: memberId,
      p_goal_type: input.goalType,
      p_target_weight_kg: input.targetWeightKg ?? null,
      p_target_date: input.targetDate || null,
      p_weekly_sessions_target: input.weeklySessionsTarget ?? null,
      p_notes: input.notes?.trim() || null,
      p_start_weight_kg: input.startWeightKg ?? null,
    }),
  );
  if (!goal) throw new MemberGoalsError("The goal was not saved");
  return goal;
}

/** Turns the goal text of members just added by CSV import into their first goals; returns how many were set. */
export async function importMemberGoals(memberIds: string[]): Promise<number> {
  return num(await call("member_main_goal_import", { p_member_ids: memberIds })) ?? 0;
}

export async function closeMemberGoal(memberId: string, status: "achieved" | "abandoned"): Promise<void> {
  await call("member_main_goal_close", { p_member_id: memberId, p_status: status });
}

export interface MeasurementInput {
  day: string;
  weightKg?: number | null;
  bodyFatPct?: number | null;
  muscleMassKg?: number | null;
  waistCm?: number | null;
  source?: "manual" | "inbody";
  note?: string;
}

export async function saveMeasurement(memberId: string, input: MeasurementInput): Promise<MemberMeasurement> {
  const row = parseMeasurement(
    await call("member_body_check_save", {
      p_member_id: memberId,
      p_day: input.day,
      p_weight_kg: input.weightKg ?? null,
      p_body_fat_pct: input.bodyFatPct ?? null,
      p_muscle_mass_kg: input.muscleMassKg ?? null,
      p_waist_cm: input.waistCm ?? null,
      p_source: input.source ?? "manual",
      p_note: input.note?.trim() || null,
    }),
  );
  if (!row) throw new MemberGoalsError("The measurement was not saved");
  return row;
}

export async function deleteMeasurement(id: string): Promise<void> {
  await call("member_body_check_delete", { p_id: id });
}

// --- The dashboard's members by goal ---------------------------------------------

export interface GoalSummaryRow {
  goalType: MemberGoalType;
  members: number;
  onTrack: number;
  behind: number;
  reached: number;
  notEnoughData: number;
}

export interface GoalSummary {
  activeMembers: number;
  withGoal: number;
  byGoal: GoalSummaryRow[];
}

export function parseGoalSummary(v: unknown): GoalSummary {
  const r = isRecord(v) ? v : {};
  return {
    activeMembers: num(r.active_members) ?? 0,
    withGoal: num(r.with_goal) ?? 0,
    byGoal: list(r.by_goal)
      .filter(isRecord)
      .filter((x) => isMemberGoalType(x.goal_type))
      .map((x) => ({
        goalType: x.goal_type as MemberGoalType,
        members: num(x.members) ?? 0,
        onTrack: num(x.on_track) ?? 0,
        behind: num(x.behind) ?? 0,
        reached: num(x.reached) ?? 0,
        notEnoughData: num(x.not_enough_data) ?? 0,
      })),
  };
}

export async function fetchGoalSummary(): Promise<GoalSummary> {
  return parseGoalSummary(await call("member_main_goal_summary"));
}

// --- The training log (member_fitness) ---------------------------------------------

export interface WorkoutSet {
  exercise: string;
  /** 1 for a set that is counted in time or distance (utils/exerciseMeasure.ts). */
  reps: number;
  weightKg: number | null;
  seconds?: number;
  metres?: number;
}

export interface Workout {
  id: string;
  day: string;
  title: string;
  notes: string;
  durationMin: number | null;
  caloriesBurned: number | null;
  /** '' = the customer's own workout (shared); otherwise the business that logged it. */
  source: string;
  editable: boolean;
  sets: WorkoutSet[];
  /** Set when it is a sport, logged with "Log a sport", and not a gym session. */
  sport?: LoggedSport;
}

export interface FitnessDay {
  day: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  foodEntries: number;
  workouts: number;
  /** Counted by their iPhone or watch; null on a day with none, or when nothing is connected. */
  steps: number | null;
}

/** What the customer told the app about themselves (the age, never the birth date). */
export interface SharedProfile {
  sex: "female" | "male" | null;
  age: number | null;
  heightCm: number | null;
  activityLevel: string | null;
  experience: string | null;
  trainingDays: number | null;
}

export interface SharedGoal {
  goalType: string | null;
  targetWeightKg: number | null;
  weeklyRateKg: number | null;
  startWeightKg: number | null;
  calorieTarget: number | null;
  proteinTargetG: number | null;
  carbsTargetG: number | null;
  fatTargetG: number | null;
  weeklyWorkouts: number | null;
}

export interface SharedGoalProgress {
  status: string | null;
  currentKg: number | null;
  targetWeightKg: number | null;
  startWeightKg: number | null;
  percent: number | null;
  actualRateKg: number | null;
  projectedDate: string | null;
}

export interface MemberFitness {
  memberId: string;
  linked: boolean;
  shared: boolean;
  profile: SharedProfile | null;
  goal: SharedGoal | null;
  goalProgress: SharedGoalProgress | null;
  days: FitnessDay[];
  workouts: Workout[];
  /** What their watch or band recorded, only while they share their log. */
  watchWorkouts: WatchWorkout[];
  stepsTarget: number | null;
  weights: Array<{ day: string; weightKg: number; trendKg: number | null }>;
  recentExercises: string[];
}

function parseWorkout(v: unknown): Workout | null {
  if (!isRecord(v) || !str(v.id) || !str(v.day)) return null;
  const sport = parseLoggedSport(v);
  return {
    ...(sport ? { sport } : null),
    id: String(v.id),
    day: String(v.day),
    title: typeof v.title === "string" ? v.title : "",
    notes: typeof v.notes === "string" ? v.notes : "",
    durationMin: num(v.duration_min),
    caloriesBurned: num(v.calories_burned),
    source: typeof v.source === "string" ? v.source : "",
    editable: v.editable === true,
    sets: list(v.sets)
      .filter(isRecord)
      .map((s) => ({ exercise: typeof s.exercise === "string" ? s.exercise : "", reps: num(s.reps) ?? 0, weightKg: num(s.weight_kg), ...(num(s.seconds) ? { seconds: num(s.seconds)! } : null), ...(num(s.distance_m) ? { metres: num(s.distance_m)! } : null) })),
  };
}

export function parseMemberFitness(v: unknown): MemberFitness {
  const r = isRecord(v) ? v : {};
  const shared = r.shared === true;
  const p = isRecord(r.profile) ? r.profile : null;
  const g = isRecord(r.goal) ? r.goal : null;
  const gp = isRecord(r.goal_progress) ? r.goal_progress : null;
  const health = isRecord(r.health) ? r.health : {};
  return {
    memberId: str(r.member_id) ?? "",
    linked: r.linked === true,
    shared,
    // Whatever arrives, nothing private is shown unless the database said it is shared.
    profile: shared && p
      ? {
          sex: p.sex === "female" || p.sex === "male" ? p.sex : null,
          age: num(p.age),
          heightCm: num(p.height_cm),
          activityLevel: str(p.activity_level),
          experience: str(p.experience),
          trainingDays: num(p.training_days),
        }
      : null,
    goal: shared && g
      ? {
          goalType: str(g.goal_type),
          targetWeightKg: num(g.target_weight_kg),
          weeklyRateKg: num(g.weekly_rate_kg),
          startWeightKg: num(g.start_weight_kg),
          calorieTarget: num(g.calorie_target),
          proteinTargetG: num(g.protein_target_g),
          carbsTargetG: num(g.carbs_target_g),
          fatTargetG: num(g.fat_target_g),
          weeklyWorkouts: num(g.weekly_workouts),
        }
      : null,
    goalProgress: shared && gp
      ? {
          status: str(gp.status),
          currentKg: num(gp.current_kg),
          targetWeightKg: num(gp.target_weight_kg),
          startWeightKg: num(gp.start_weight_kg),
          percent: num(gp.percent),
          actualRateKg: num(gp.actual_rate_kg),
          projectedDate: str(gp.projected_date),
        }
      : null,
    days: list(r.days)
      .filter(isRecord)
      .map((d) => ({
        day: str(d.day) ?? "",
        calories: num(d.calories) ?? 0,
        proteinG: num(d.protein_g) ?? 0,
        carbsG: num(d.carbs_g) ?? 0,
        fatG: num(d.fat_g) ?? 0,
        foodEntries: num(d.food_entries) ?? 0,
        workouts: num(d.workouts) ?? 0,
        steps: shared ? num(d.steps) : null,
      })),
    workouts: list(r.workouts).map(parseWorkout).filter((w): w is Workout => w !== null),
    watchWorkouts: shared ? parseWatchWorkouts(health.workouts) : [],
    stepsTarget: shared ? num(health.steps_target) : null,
    weights: shared
      ? list(r.weights)
          .filter(isRecord)
          .flatMap((w) => {
            const kg = num(w.weight_kg);
            return kg === null || !str(w.day) ? [] : [{ day: String(w.day), weightKg: kg, trendKg: num(w.trend_kg) }];
          })
      : [],
    recentExercises: list(r.recent_exercises).filter((e): e is string => typeof e === "string"),
  };
}

/** The member_fitness range is at most 93 days. */
export const MAX_LOG_DAYS = 93;

export async function fetchMemberFitness(memberId: string, from: string, to: string): Promise<MemberFitness> {
  return parseMemberFitness(await call("member_fitness", { p_member_id: memberId, p_from: from, p_to: to }));
}

export interface WorkoutInput {
  id?: string | null;
  day: string;
  title: string;
  notes?: string;
  durationMin?: number | null;
  /** Saving replaces the session, so an edit passes back what the app logged. */
  caloriesBurned?: number | null;
  sets: WorkoutSet[];
}

/** The sets the database accepts: a named exercise with 1-1000 reps, or a time or a distance; blank rows are dropped. */
export function cleanSets(sets: WorkoutSet[]): Array<{ exercise: string; reps: number; weight_kg: number | null; seconds?: number; distance_m?: number }> {
  return sets
    .map((s) => ({ exercise: s.exercise.trim(), reps: isTimed(s) ? 1 : Math.round(s.reps), weight_kg: s.weightKg ?? null, ...(s.seconds ? { seconds: Math.round(s.seconds) } : null), ...(s.metres ? { distance_m: Math.round(s.metres) } : null) }))
    .filter((s) => s.exercise.length > 0 && s.reps >= 1);
}

export async function saveMemberWorkout(memberId: string, input: WorkoutInput): Promise<string> {
  const id = await call("member_workout_save", {
    p_member_id: memberId,
    p_id: input.id ?? null,
    p_day: input.day,
    p_title: input.title.trim(),
    p_sets: cleanSets(input.sets),
    p_notes: input.notes?.trim() || null,
    p_duration_min: input.durationMin ?? null,
    p_calories_burned: input.caloriesBurned ?? null,
  });
  return String(id);
}

/** A sport the member did with their coach: a match, a swim. */
export async function saveMemberSport(memberId: string, input: SportInput): Promise<string> {
  return String(await call("member_sport_save", { p_member_id: memberId, ...sportArgs(input) }));
}

export async function deleteMemberWorkout(id: string): Promise<void> {
  await call("member_workout_delete", { p_id: id });
}

// --- Refusals the screens translate -------------------------------------------------

const KNOWN_REFUSALS: Array<[RegExp, string]> = [
  [/^Pick a goal$/, "pickGoal"],
  [/^Weight is 30 to 300 kg$/, "weightRange"],
  [/^Sessions a week is 1 to 14$/, "sessionsRange"],
  [/^A note is up to \d+ characters$/, "noteLength"],
  [/^Pick a target date within the next five years$/, "targetDate"],
  [/^A weight-loss target is below the starting weight$/, "lossBelowStart"],
  [/^A muscle-gain target is above the starting weight$/, "gainAboveStart"],
  [/^That pace is faster than is safe \(at most ([\d.]+) kg a week\)/, "unsafePace"],
  [/^Enter at least one measurement$/, "emptyMeasurement"],
  [/^Body fat is 3 to 70%$/, "bodyFatRange"],
  [/^Muscle mass is 10 to 150 kg$/, "muscleRange"],
  [/^Muscle mass is less than the weight$/, "muscleOverWeight"],
  [/^Waist is 40 to 250 cm$/, "waistRange"],
  [/^Pick a date that is not in the future$/, "futureDate"],
  [/^An active subscription is required$/, "noPlan"],
  [/^Add at least one set$/, "noSets"],
  [/^Time is 1 second to 10 hours$/, "timeRange"],
  [/^Distance is 1 metre to 500 km$/, "distanceRange"],
  [/^A sport lasts 1 minute to 10 hours$/, "sportRange"],
  [/^Name the sport/, "sportName"],
  [/^Training logs require permission to manage members$/, "noPermission"],
];

/**
 * The memberGoals.errors.* key (and values) for a refusal the database words in
 * English, so an Arabic screen shows Arabic. NULL for anything else.
 */
export function refusalKey(error: unknown): { key: string; values: Record<string, string> } | null {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  for (const [pattern, key] of KNOWN_REFUSALS) {
    const match = pattern.exec(message);
    if (match) return { key: `memberGoals.errors.${key}`, values: match[1] ? { max: match[1] } : {} };
  }
  return null;
}
