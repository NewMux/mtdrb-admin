// Client side of the customer area at /me (MTDRB Go on the web).
//
// Everything here is a portal_* function: SECURITY DEFINER, answering only for
// auth.uid(). Never read a tenant table from this file or the /me screens - a
// customer has no staff membership, and RLS would (rightly) return nothing. The
// rules (targets, safe limits, the personal tracking gate, booking) are all the
// database's; this file calls them and reads what comes back.

import { supabase } from "../supabaseClient";
import {
  isCustomerGoalType, type ActivityLevel, type CustomerGoalType, type Equipment, type ExperienceLevel, type TrainingLocation,
  ACTIVITY_LEVELS, EQUIPMENT, EXPERIENCE_LEVELS, TRAINING_LOCATIONS,
} from "../utils/customerPlan";
import type { Units } from "../utils/bodyUnits";
import { parseBookingRules, type BookingRules } from "../utils/bookingRules";
import { parseLoggedSport, parseSportTotals, sportArgs, type LoggedSport, type SportInput, type SportTotals } from "../utils/sports";
import { parseWatchWorkouts, type WatchWorkout } from "../utils/watchWorkouts";

export class PortalError extends Error {
  code?: string;
  hint?: string;
  constructor(message: string, code?: string, hint?: string) {
    super(message);
    this.name = "PortalError";
    this.code = code;
    this.hint = hint;
  }
  /** The entry needs personal tracking (the fitness_tracking_gate trigger). */
  get trackingLocked(): boolean {
    return this.hint === "tracking_locked";
  }
}

type DbError = { message: string; code?: string; hint?: string | null } | null;
const client = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError }>;
};

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const rec = (v: unknown): Rec => (isRecord(v) ? v : {});
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const count = (v: unknown): number => num(v) ?? 0;
const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | null =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : null;

async function call(fn: string, args?: Rec): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new PortalError(error.message, error.code, error.hint ?? undefined);
  return data;
}

// --- Profile, goal and targets ---------------------------------------------------

export interface FitnessProfile {
  sex: "female" | "male" | null;
  birthDate: string | null;
  heightCm: number | null;
  weightKg: number | null;
  activityLevel: ActivityLevel | null;
  experience: ExperienceLevel | null;
  trainingDays: number | null;
  sessionMinutes: number | null;
  equipment: Equipment[];
  location: TrainingLocation | null;
  units: Units;
  pregnantOrNursing: boolean;
}

export const EMPTY_PROFILE: FitnessProfile = {
  sex: null, birthDate: null, heightCm: null, weightKg: null, activityLevel: null, experience: null, trainingDays: null,
  sessionMinutes: null, equipment: [], location: null, units: "metric", pregnantOrNursing: false,
};

export interface CustomerGoal {
  goalType: CustomerGoalType | null;
  targetWeightKg: number | null;
  weeklyRateKg: number | null;
  startWeightKg: number | null;
  startedOn: string | null;
  mode: "auto" | "manual";
  calories: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
  waterMl: number | null;
  steps: number | null;
  weeklyWorkouts: number | null;
}

/** The calculator's working (fitness_targets). */
export interface Targets {
  allowed: boolean;
  reason: string | null;
  maintenanceReason: string | null;
  bmr: number;
  activityFactor: number;
  tdee: number;
  adjustment: number;
  weeklyRateKg: number;
  rateCapped: boolean;
  deficitCapped: boolean;
  surplusCapped: boolean;
  floorApplied: boolean;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  waterMl: number;
  weeksToTarget: number | null;
}

export type GoalStatus =
  | "reached" | "on_track" | "ahead" | "behind" | "moving_away" | "steady" | "drifting" | "not_enough_data";
const GOAL_STATUSES: readonly GoalStatus[] =
  ["reached", "on_track", "ahead", "behind", "moving_away", "steady", "drifting", "not_enough_data"];

export interface GoalProgress {
  goalType: CustomerGoalType;
  startedOn: string | null;
  startKg: number | null;
  currentKg: number | null;
  fromWeighIns: boolean;
  targetKg: number | null;
  changeKg: number | null;
  remainingKg: number | null;
  percent: number | null;
  actualRateKg: number | null;
  projectedDate: string | null;
  status: GoalStatus | null;
}

export interface CustomerPlan {
  onboarded: boolean;
  profile: FitnessProfile;
  missing: string[];
  goal: CustomerGoal | null;
  targets: Targets | null;
  progress: GoalProgress | null;
}

export function parseTargets(v: unknown): Targets | null {
  if (!isRecord(v) || num(v.calories) === null) return null;
  return {
    allowed: v.allowed !== false,
    reason: str(v.reason),
    maintenanceReason: str(v.maintenance_reason),
    bmr: count(v.bmr),
    activityFactor: count(v.activity_factor),
    tdee: count(v.tdee),
    adjustment: count(v.adjustment),
    weeklyRateKg: count(v.weekly_rate_kg),
    rateCapped: v.rate_capped === true,
    deficitCapped: v.deficit_capped === true,
    surplusCapped: v.surplus_capped === true,
    floorApplied: v.floor_applied === true,
    calories: count(v.calories),
    proteinG: count(v.protein_g),
    carbsG: count(v.carbs_g),
    fatG: count(v.fat_g),
    waterMl: count(v.water_ml),
    weeksToTarget: num(v.weeks_to_target),
  };
}

export function parseProgress(v: unknown): GoalProgress | null {
  if (!isRecord(v) || !isCustomerGoalType(v.goal_type)) return null;
  return {
    goalType: v.goal_type,
    startedOn: str(v.started_on),
    startKg: num(v.start_weight_kg),
    currentKg: num(v.current_kg),
    fromWeighIns: v.current_source === "trend",
    targetKg: num(v.target_weight_kg),
    changeKg: num(v.change_kg),
    remainingKg: num(v.remaining_kg),
    percent: num(v.percent),
    actualRateKg: num(v.actual_rate_kg),
    projectedDate: str(v.projected_date),
    status: oneOf(v.status, GOAL_STATUSES),
  };
}

function parseGoal(v: unknown): CustomerGoal | null {
  if (!isRecord(v)) return null;
  return {
    goalType: isCustomerGoalType(v.goal_type) ? v.goal_type : null,
    targetWeightKg: num(v.target_weight_kg),
    weeklyRateKg: num(v.weekly_rate_kg),
    startWeightKg: num(v.start_weight_kg),
    startedOn: str(v.started_on),
    mode: v.targets_mode === "auto" ? "auto" : "manual",
    calories: num(v.calorie_target),
    proteinG: num(v.protein_target_g),
    carbsG: num(v.carbs_target_g),
    fatG: num(v.fat_target_g),
    waterMl: num(v.water_target_ml),
    steps: num(v.steps_target),
    weeklyWorkouts: num(v.weekly_workouts),
  };
}

export function parsePlan(v: unknown): CustomerPlan {
  const r = rec(v);
  const p = rec(r.profile);
  return {
    onboarded: r.onboarded === true,
    profile: {
      sex: oneOf(p.sex, ["female", "male"] as const),
      birthDate: str(p.birth_date),
      heightCm: num(p.height_cm),
      weightKg: num(p.weight_kg),
      activityLevel: oneOf(p.activity_level, ACTIVITY_LEVELS),
      experience: oneOf(p.experience, EXPERIENCE_LEVELS),
      trainingDays: num(p.training_days),
      sessionMinutes: num(p.session_minutes),
      equipment: strings(p.equipment).filter((e): e is Equipment => (EQUIPMENT as readonly string[]).includes(e)),
      location: oneOf(p.location, TRAINING_LOCATIONS),
      units: p.units === "imperial" ? "imperial" : "metric",
      pregnantOrNursing: p.pregnant_or_nursing === true,
    },
    missing: strings(r.missing),
    goal: parseGoal(r.goal),
    targets: parseTargets(r.targets),
    progress: parseProgress(r.progress),
  };
}

export const fetchPlan = async (): Promise<CustomerPlan> => parsePlan(await call("portal_fitness_profile"));

/** Saves the whole profile: an empty field is cleared. The first save ends first-run set-up. */
export async function saveProfile(profile: FitnessProfile): Promise<CustomerPlan> {
  return parsePlan(await call("portal_fitness_profile_save", {
    p_sex: profile.sex,
    p_birth_date: profile.birthDate,
    p_height_cm: profile.heightCm,
    p_weight_kg: profile.weightKg,
    p_activity_level: profile.activityLevel,
    p_experience: profile.experience,
    p_training_days: profile.trainingDays,
    p_session_minutes: profile.sessionMinutes,
    p_equipment: profile.equipment,
    p_location: profile.location,
    p_units: profile.units,
    p_pregnant_or_nursing: profile.pregnantOrNursing,
  }));
}

export interface GoalInput {
  goalType: CustomerGoalType;
  targetWeightKg: number | null;
  weeklyRateKg: number | null;
}

export interface GoalPreview {
  complete: boolean;
  missing: string[];
  targets: Targets | null;
  projectedDate: string | null;
}

/** What the calculator needs, in the order fitness_profile_missing() names it. */
function missingAnswers(profile: FitnessProfile): string[] {
  const needed = [
    ["sex", profile.sex], ["birth_date", profile.birthDate], ["height_cm", profile.heightCm], ["weight_kg", profile.weightKg],
    ["activity_level", profile.activityLevel],
  ] as const;
  return needed.flatMap(([field, value]) => (value === null ? [field] : []));
}

/** What a goal would give, with the profile values typed so far; writes nothing. */
export async function previewGoal(goal: GoalInput, profile: FitnessProfile): Promise<GoalPreview> {
  // Not asked: the function reads an empty answer as "use the saved one", but saving
  // this profile clears it, so the plan shown would not be the plan saved.
  const missing = missingAnswers(profile);
  if (missing.length > 0) return { complete: false, missing, targets: null, projectedDate: null };
  const v = rec(await call("portal_goal_preview", {
    p_goal_type: goal.goalType,
    p_target_weight_kg: goal.targetWeightKg,
    p_weekly_rate_kg: goal.weeklyRateKg,
    p_sex: profile.sex,
    p_birth_date: profile.birthDate,
    p_height_cm: profile.heightCm,
    p_weight_kg: profile.weightKg,
    p_activity_level: profile.activityLevel,
    p_pregnant_or_nursing: profile.pregnantOrNursing,
  }));
  return {
    complete: v.complete === true,
    missing: strings(v.missing),
    targets: v.complete === true ? parseTargets(v) : null,
    projectedDate: str(v.projected_date),
  };
}

export interface OwnNumbers {
  calories: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
}

/**
 * Sets the goal. With `own` the person keeps their own numbers ("manual"), otherwise
 * the database works them out. Water left empty is the calculator's (or none with own
 * numbers), and steps left empty clears the steps target, so pass what should stay.
 */
export async function setGoal(
  goal: GoalInput,
  options: { own?: OwnNumbers | null; waterMl?: number | null; steps?: number | null } = {},
): Promise<CustomerPlan> {
  const own = options.own ?? null;
  return parsePlan(await call("portal_goal_set", {
    p_goal_type: goal.goalType,
    p_target_weight_kg: goal.targetWeightKg,
    p_weekly_rate_kg: goal.weeklyRateKg,
    p_mode: own ? "manual" : "auto",
    p_calorie_target: own?.calories ?? null,
    p_protein_target_g: own?.proteinG ?? null,
    p_carbs_target_g: own?.carbsG ?? null,
    p_fat_target_g: own?.fatG ?? null,
    p_water_target_ml: options.waterMl ?? null,
    p_steps_target: options.steps ?? null,
  }));
}

export interface GoalVersion {
  goalType: CustomerGoalType | null;
  targetWeightKg: number | null;
  startWeightKg: number | null;
  mode: "auto" | "manual";
  calories: number | null;
  proteinG: number | null;
  startedOn: string | null;
  endedOn: string | null;
  endReason: "changed" | "recomputed" | "checkin" | null;
  setAt: string | null;
}

export async function fetchGoalHistory(): Promise<GoalVersion[]> {
  return list(await call("portal_goal_history")).map((h) => ({
    goalType: isCustomerGoalType(h.goal_type) ? h.goal_type : null,
    targetWeightKg: num(h.target_weight_kg),
    startWeightKg: num(h.start_weight_kg),
    mode: h.targets_mode === "auto" ? "auto" : "manual",
    calories: num(h.calorie_target),
    proteinG: num(h.protein_target_g),
    startedOn: str(h.started_on),
    endedOn: str(h.ended_on),
    endReason: oneOf(h.end_reason, ["changed", "recomputed", "checkin"] as const),
    setAt: str(h.set_at),
  }));
}

export const setWeeklyWorkouts = async (workouts: number): Promise<void> => {
  await call("portal_weekly_goal_set", { p_workouts: workouts });
};

// --- Personal tracking -------------------------------------------------------------

export interface TrackingStatus {
  unlocked: boolean;
  via: "purchase" | "business" | null;
  freeAccess: boolean;
  freeAccessUntil: string | null;
  /** Who gave the free access: MTDRB, or days from inviting friends. */
  freeFrom: "mtdrb" | "friends" | null;
  /** Free days waiting to be started. */
  savedDays: number;
  checkedInToday: boolean;
  checkedInYesterday: boolean;
}

export async function fetchTracking(today: string): Promise<TrackingStatus> {
  const v = rec(await call("portal_tracking_status", { p_today: today }));
  return {
    unlocked: v.unlocked === true,
    via: oneOf(v.via, ["purchase", "business"] as const),
    freeAccess: v.free_access === true,
    freeAccessUntil: str(v.free_access_until),
    freeFrom: oneOf(v.free_from, ["mtdrb", "friends"] as const),
    savedDays: count(v.saved_days),
    checkedInToday: v.checked_in_today === true,
    checkedInYesterday: v.checked_in_yesterday === true,
  };
}

export const checkIn = async (day: string): Promise<void> => { await call("portal_checkin", { p_day: day }); };
export const undoCheckIn = async (day: string): Promise<void> => { await call("portal_checkin_undo", { p_day: day }); };

// --- A day's log ---------------------------------------------------------------------

export const MEALS = ["breakfast", "lunch", "dinner", "snack"] as const;
export type Meal = (typeof MEALS)[number];

export interface FoodEntry {
  id: string;
  meal: Meal;
  name: string;
  calories: number;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
}

export interface DayLog {
  day: string;
  calorieTarget: number | null;
  proteinTargetG: number | null;
  carbsTargetG: number | null;
  fatTargetG: number | null;
  waterTargetMl: number | null;
  stepsTarget: number | null;
  waterMl: number;
  /** The part of it logged as food, which the water buttons cannot take back. */
  waterFoodMl: number;
  weightKg: number | null;
  bodyFatPct: number | null;
  food: FoodEntry[];
  /** The person's own, and the sessions a gym or trainer logged for them (`source` names it). */
  workouts: Array<{ id: string; title: string; sets: number; minutes: number | null; source: string | null; sport: LoggedSport | null }>;
  /** What came from Apple Health; empty for somebody who never connected it in the app. */
  health: { steps: number | null; activeKcal: number | null; workouts: WatchWorkout[] };
  sharedMemberIds: string[];
  eaten: { calories: number; proteinG: number; carbsG: number; fatG: number };
}

export function parseDay(v: unknown, day: string): DayLog {
  const r = rec(v);
  const food = list(r.food).filter((f) => str(f.id)).map((f): FoodEntry => ({
    id: String(f.id),
    meal: oneOf(f.meal, MEALS) ?? "snack",
    name: str(f.name) ?? "",
    calories: count(f.calories),
    proteinG: num(f.protein_g),
    carbsG: num(f.carbs_g),
    fatG: num(f.fat_g),
  }));
  const sum = (pick: (f: FoodEntry) => number | null) => food.reduce((total, f) => total + (pick(f) ?? 0), 0);
  const weight = rec(r.weight);
  const health = rec(r.health);
  return {
    day: str(r.day) ?? day,
    calorieTarget: num(r.calorie_target),
    proteinTargetG: num(r.protein_target_g),
    carbsTargetG: num(r.carbs_target_g),
    fatTargetG: num(r.fat_target_g),
    waterTargetMl: num(r.water_target_ml),
    stepsTarget: num(r.steps_target),
    waterMl: count(r.water_ml),
    waterFoodMl: count(r.water_food_ml),
    weightKg: num(weight.weight_kg),
    bodyFatPct: num(weight.body_fat_pct),
    food,
    workouts: list(r.workouts).map((w) => ({
      id: String(w.id ?? ""), title: str(w.title) ?? "", sets: Array.isArray(w.sets) ? w.sets.length : count(w.sets),
      minutes: num(w.duration_min),
      source: str(w.source),
      sport: parseLoggedSport(w),
    })),
    health: { steps: num(health.steps), activeKcal: num(health.active_kcal), workouts: parseWatchWorkouts(health.workouts) },
    sharedMemberIds: strings(r.shared_member_ids),
    eaten: {
      calories: sum((f) => f.calories),
      proteinG: sum((f) => f.proteinG),
      carbsG: sum((f) => f.carbsG),
      fatG: sum((f) => f.fatG),
    },
  };
}

export const fetchDay = async (day: string): Promise<DayLog> => parseDay(await call("portal_fitness_day", { p_day: day }), day);

export interface FoodInput {
  meal: Meal;
  name: string;
  calories: number;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
}

export const addFood = async (day: string, food: FoodInput): Promise<void> => {
  await call("portal_food_add", {
    p_day: day, p_meal: food.meal, p_name: food.name, p_calories: food.calories,
    p_protein_g: food.proteinG, p_carbs_g: food.carbsG, p_fat_g: food.fatG,
  });
};
export const deleteFood = async (id: string): Promise<void> => { await call("portal_food_delete", { p_id: id }); };
/** A match, a swim, a paddle: "Log a sport". */
export const saveSport = async (input: SportInput): Promise<void> => { await call("portal_sport_save", sportArgs(input)); };
export const deleteWorkout = async (id: string): Promise<void> => { await call("portal_workout_delete", { p_id: id }); };
/** What each sport they play adds up to: the month of `day`, and their bests. */
export const fetchSports = async (day: string): Promise<SportTotals[]> => parseSportTotals(await call("portal_sports", { p_day: day }));
export const addWater = async (day: string, ml: number): Promise<void> => {
  await call("portal_water_add", { p_day: day, p_delta_ml: ml });
};

// --- Weight and measurements -----------------------------------------------------------

export interface WeightTrend {
  trendKg: number | null;
  latest: { day: string; weightKg: number } | null;
  /** `fromHealth`: a scale or watch recorded it, and Apple Health passed it on. */
  weighIns: Array<{ day: string; weightKg: number; trendKg: number | null; fromHealth: boolean }>;
  trend: Array<{ day: string; trendKg: number }>;
}

export async function fetchWeightTrend(from: string, to: string): Promise<WeightTrend> {
  const v = rec(await call("portal_weight_trend", { p_from: from, p_to: to }));
  const latest = rec(v.latest);
  const latestKg = num(latest.weight_kg);
  return {
    trendKg: num(v.trend_kg),
    latest: str(latest.day) && latestKg !== null ? { day: String(latest.day), weightKg: latestKg } : null,
    weighIns: list(v.entries).flatMap((e) => {
      const weightKg = num(e.weight_kg);
      return str(e.day) && weightKg !== null ? [{ day: String(e.day), weightKg, trendKg: num(e.trend_kg), fromHealth: e.source === "health" }] : [];
    }),
    trend: list(v.trend).flatMap((e) => {
      const trendKg = num(e.trend_kg);
      return str(e.day) && trendKg !== null ? [{ day: String(e.day), trendKg }] : [];
    }),
  };
}

/** Saves the day's weigh-in; an existing one on that day is corrected. */
export const logWeight = async (day: string, weightKg: number, bodyFatPct: number | null): Promise<void> => {
  await call("portal_weight_log", { p_day: day, p_weight_kg: weightKg, p_body_fat_pct: bodyFatPct });
};
export const deleteWeight = async (day: string): Promise<void> => { await call("portal_weight_delete", { p_day: day }); };

// --- Apple Health ----------------------------------------------------------------
// Only MTDRB Go on an iPhone can read it (portal_health_sync). Here somebody can see that it
// is connected, stop it, and take out what came in, also without the phone.

export interface HealthStatus {
  connected: boolean;
  syncedAt: string | null;
  days: number;
  workouts: number;
  weighIns: number;
}

export function parseHealthStatus(v: unknown): HealthStatus {
  const r = rec(v);
  return { connected: r.connected === true, syncedAt: str(r.synced_at), days: count(r.days), workouts: count(r.workouts), weighIns: count(r.weigh_ins) };
}

export const fetchHealthStatus = async (): Promise<HealthStatus> => parseHealthStatus(await call("portal_health_status"));
/** Nothing new is taken in. `forget` also deletes the steps, energy, workouts and weigh-ins that came. */
export const stopHealth = async (forget: boolean): Promise<HealthStatus> => parseHealthStatus(await call("portal_health_disconnect", { p_forget: forget }));
/** Takes one of the watch's workouts out for good; Apple Health keeps its own. */
export const removeWatchWorkout = async (id: string): Promise<void> => { await call("portal_health_workout_remove", { p_id: id }); };

export const MEASUREMENT_FIELDS = ["waist_cm", "hips_cm", "chest_cm", "neck_cm", "arm_cm", "thigh_cm"] as const;
export type MeasurementField = (typeof MEASUREMENT_FIELDS)[number];
/** What portal_measurements_save() accepts, in cm. */
export const MEASUREMENT_LIMITS: Record<MeasurementField, readonly [number, number]> = {
  waist_cm: [40, 250], hips_cm: [50, 250], chest_cm: [50, 250], neck_cm: [20, 80], arm_cm: [15, 80], thigh_cm: [25, 120],
};

export type MeasurementValues = Record<MeasurementField, number | null>;
export interface MeasurementDay {
  day: string;
  values: MeasurementValues;
  bodyFatPct: number | null;
}

const EMPTY_VALUES: MeasurementValues = {
  waist_cm: null, hips_cm: null, chest_cm: null, neck_cm: null, arm_cm: null, thigh_cm: null,
};

export async function fetchMeasurements(from: string, to: string): Promise<{ entries: MeasurementDay[]; changes: Partial<MeasurementValues> }> {
  const v = rec(await call("portal_measurements_list", { p_from: from, p_to: to }));
  const changes = rec(v.changes);
  return {
    entries: list(v.entries).filter((e) => str(e.day)).map((e) => ({
      day: String(e.day),
      values: MEASUREMENT_FIELDS.reduce((all, f) => ({ ...all, [f]: num(e[f]) }), { ...EMPTY_VALUES }),
      bodyFatPct: num(e.body_fat_pct),
    })),
    changes: Object.fromEntries(MEASUREMENT_FIELDS.flatMap((f) => (num(changes[f]) === null ? [] : [[f, num(changes[f])]]))),
  };
}

/** Replaces the day's measurements whole, so pass every figure that should stay. */
export const saveMeasurements = async (day: string, values: MeasurementValues, bodyFatPct: number | null): Promise<void> => {
  await call("portal_measurements_save", {
    p_day: day, p_waist_cm: values.waist_cm, p_hips_cm: values.hips_cm, p_chest_cm: values.chest_cm, p_neck_cm: values.neck_cm,
    p_arm_cm: values.arm_cm, p_thigh_cm: values.thigh_cm, p_body_fat_pct: bodyFatPct,
  });
};
export const deleteMeasurements = async (day: string): Promise<void> => { await call("portal_measurements_delete", { p_day: day }); };

// --- Weeks and progress -------------------------------------------------------------------

export interface WeekCheckin {
  weekStart: string;
  available: boolean;
  decided: boolean;
  accepted: boolean;
  reason: string | null;
  estimatedTdee: number | null;
  suggestedCalories: number | null;
  currentCalories: number | null;
  suggestChange: boolean;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
}

export interface WeekSummary {
  weekStart: string;
  weekEnd: string;
  food: { daysLogged: number; avgCalories: number | null; avgProteinG: number | null };
  workouts: { activeDays: number; weeklyGoal: number | null };
  weight: { weighIns: number; changeKg: number | null };
  water: { daysLogged: number; avgMl: number | null };
  /** The average of the days a watch or iPhone counted, or null when none did. */
  avgSteps: number | null;
  records: Array<{ exercise: string; weightKg: number | null; reps: number | null }>;
  checkin: WeekCheckin | null;
}

function parseCheckin(v: unknown): WeekCheckin | null {
  if (!isRecord(v) || !str(v.week_start)) return null;
  return {
    weekStart: String(v.week_start),
    available: v.available === true,
    decided: v.decided === true,
    accepted: v.accepted === true,
    reason: str(v.reason),
    estimatedTdee: num(v.estimated_tdee),
    suggestedCalories: num(v.suggested_calories),
    currentCalories: num(v.current_calories),
    suggestChange: v.suggest_change === true,
    proteinG: num(v.protein_g),
    carbsG: num(v.carbs_g),
    fatG: num(v.fat_g),
  };
}

export function parseWeek(v: unknown): WeekSummary {
  const r = rec(v);
  const food = rec(r.food);
  const workouts = rec(r.workouts);
  const weight = rec(r.weight);
  const water = rec(r.water);
  return {
    weekStart: str(r.week_start) ?? "",
    weekEnd: str(r.week_end) ?? "",
    food: { daysLogged: count(food.days_logged), avgCalories: num(food.avg_calories), avgProteinG: num(food.avg_protein_g) },
    workouts: { activeDays: count(workouts.active_days), weeklyGoal: num(workouts.weekly_goal) },
    weight: { weighIns: count(weight.weigh_ins), changeKg: num(weight.change_kg) },
    water: { daysLogged: count(water.days_logged), avgMl: num(water.avg_ml) },
    avgSteps: num(rec(r.steps).avg),
    records: list(r.prs).map((p) => ({ exercise: str(p.exercise) ?? "", weightKg: num(p.weight_kg), reps: num(p.reps) })),
    checkin: parseCheckin(r.checkin),
  };
}

export const fetchWeek = async (weekStart: string): Promise<WeekSummary> =>
  parseWeek(await call("portal_week_summary", { p_week_start: weekStart }));
export const decideCheckin = async (weekStart: string, accept: boolean): Promise<WeekSummary> =>
  parseWeek(await call("portal_week_checkin_decide", { p_week_start: weekStart, p_accept: accept }));

export interface Progress {
  streak: number;
  /** Workouts a week the person picked, or null when they have not. */
  weeklyGoal: number | null;
  weekWorkouts: number;
  goalMetNow: boolean;
  totalWorkouts: number;
  xpWeek: number;
  seasonXp: number;
  seasonEnds: string | null;
  badges: number;
}

export async function fetchProgress(today: string): Promise<Progress> {
  const v = rec(await call("portal_progress", { p_today: today }));
  const season = rec(v.season);
  return {
    streak: count(v.streak),
    weeklyGoal: num(v.weekly_goal),
    weekWorkouts: count(v.week_workouts),
    goalMetNow: v.goal_met_now === true,
    totalWorkouts: count(v.total_workouts),
    xpWeek: count(v.xp_week),
    seasonXp: count(season.xp),
    seasonEnds: str(season.to),
    badges: list(v.badges).length,
  };
}

/** Season levels, as MTDRB Go names them (they reset with the season). */
export const LEVELS = [
  { key: "bronze", from: 0 },
  { key: "silver", from: 300 },
  { key: "gold", from: 800 },
  { key: "platinum", from: 1600 },
  { key: "diamond", from: 2600 },
  { key: "elite", from: 4000 },
] as const;
export type LevelKey = (typeof LEVELS)[number]["key"];

export function levelFor(xp: number): { key: LevelKey; next: number | null } {
  let i = 0;
  while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1].from) i += 1;
  return { key: LEVELS[i].key, next: LEVELS[i + 1]?.from ?? null };
}

// --- Memberships, bookings, invoices and requests --------------------------------------------

export type BusinessKind = "gym" | "trainer";
const kindOf = (v: unknown): BusinessKind => (v === "trainer" ? "trainer" : "gym");

export interface PortalMembership {
  memberId: string;
  tenantId: string;
  business: string;
  kind: BusinessKind;
  currency: string;
  /** The member's own status; `membershipStatus` is the plan's (a trial, say). */
  status: string;
  membershipStatus: string;
  /** The business has a plan and isn't suspended, so it can answer. */
  tenantActive: boolean;
  planId: string | null;
  planName: string | null;
  expiryDate: string | null;
  daysLeft: number | null;
  canBook: boolean;
  trainerName: string | null;
  amountDue: number;
  plans: Array<{ id: string; name: string; price: number; durationDays: number | null }>;
  pendingRequests: string[];
  /** A freeze that is running or planned; `until` is its last day. */
  freeze: { from: string; until: string; active: boolean } | null;
  /** The last day of a membership that has been cancelled. */
  cancelAt: string | null;
  rules: BookingRules;
  /** Late cancellations and missed classes that still count. */
  strikes: number;
  /** Booking is paused until then. */
  blockedUntil: string | null;
}

export type MembershipStanding = "active" | "trial" | "expired" | "frozen" | "pending" | "notStarted" | "inactive";

/** Where a membership stands today, by its dates rather than by the words on the record. The app's `membershipBadge` says the same. */
export function membershipStanding(m: PortalMembership): MembershipStanding {
  if (m.freeze?.active) return "frozen";
  if (m.status !== "active") return m.status === "pending" ? "pending" : "inactive";
  if (m.daysLeft !== null && m.daysLeft < 0) return "expired";
  if (!m.canBook) return "notStarted";
  return m.membershipStatus === "trial" ? "trial" : "active";
}

/** What there is to ask for: nothing twice, and a freeze or a cancellation only of a membership that is running. */
export function membershipRequests(m: PortalMembership): MembershipRequestKind[] {
  if (!m.tenantActive) return [];
  const standing = membershipStanding(m);
  const running = standing !== "pending" && standing !== "inactive" && !m.cancelAt;
  const open: Record<MembershipRequestKind, boolean> = { renew: true, freeze: m.canBook && running && !m.freeze, cancel: running && standing !== "expired" };
  return (["renew", "freeze", "cancel"] as const).filter((kind) => open[kind] && !m.pendingRequests.includes(kind));
}

export interface PortalBooking {
  id: string;
  status: string;
  name: string;
  start: string;
  end: string | null;
  room: string | null;
  business: string;
  trainerName: string | null;
  /** The place came from the waitlist. */
  fromWaitlist: boolean;
  /** Cancelling after this counts as late; null when it never does. */
  cancelFreeUntil: string | null;
}

export interface PortalWaiting {
  memberId: string;
  classId: string;
  name: string;
  start: string;
  room: string | null;
  business: string;
  position: number;
}

export interface PortalInvoice {
  id: string;
  number: string | null;
  business: string;
  status: string;
  issued: string | null;
  dueDate: string | null;
  total: number;
  paid: number;
  currency: string;
}

export interface PortalRequest {
  id: string;
  business: string;
  kind: "renew" | "freeze" | "cancel" | "join";
  status: string;
  responseNote: string | null;
  createdAt: string | null;
  planName: string | null;
  freezeFrom: string | null;
  freezeUntil: string | null;
}

export interface PortalOverview {
  memberships: PortalMembership[];
  upcoming: PortalBooking[];
  waitlists: PortalWaiting[];
  /** Classes they had a place in that the business cancelled. */
  cancelled: Array<{ id: string; name: string; start: string; business: string }>;
  invoices: PortalInvoice[];
  requests: PortalRequest[];
}

export function parseOverview(v: unknown): PortalOverview {
  const r = rec(v);
  const request = (q: Rec, kind: PortalRequest["kind"]): PortalRequest => ({
    id: String(q.id ?? ""),
    business: str(q.tenant_name) ?? "",
    kind,
    status: str(q.status) ?? "pending",
    responseNote: str(q.response_note),
    createdAt: str(q.created_at),
    planName: str(q.plan_name),
    freezeFrom: str(q.freeze_from),
    freezeUntil: str(q.freeze_until),
  });
  const freeze = (f: Rec): PortalMembership["freeze"] => {
    const from = str(f.from);
    const until = str(f.until);
    return from && until ? { from, until, active: f.active === true } : null;
  };
  return {
    memberships: list(r.memberships).filter((m) => str(m.member_id)).map((m) => ({
      memberId: String(m.member_id),
      tenantId: str(m.tenant_id) ?? "",
      business: str(m.tenant_name) ?? "",
      kind: kindOf(m.tenant_kind),
      currency: str(m.currency) ?? "BHD",
      status: str(m.status) ?? "",
      membershipStatus: str(m.membership_status) ?? "",
      tenantActive: m.tenant_active !== false,
      planId: str(m.plan_id),
      planName: str(m.plan_name),
      expiryDate: str(m.expiry_date),
      daysLeft: num(m.days_left),
      canBook: m.can_book === true,
      trainerName: str(m.trainer_name),
      amountDue: count(m.amount_due),
      plans: list(m.plans).filter((p) => str(p.id)).map((p) => ({
        id: String(p.id), name: str(p.name) ?? "", price: count(p.price), durationDays: num(p.duration_days),
      })),
      pendingRequests: strings(m.pending_requests),
      freeze: freeze(rec(m.freeze)),
      cancelAt: str(m.cancel_at),
      rules: parseBookingRules(m.booking_rules),
      strikes: count(m.strikes),
      blockedUntil: str(m.booking_blocked_until),
    })),
    upcoming: list(r.upcoming).filter((b) => str(b.booking_id) && str(b.start_time)).map((b) => ({
      id: String(b.booking_id),
      status: str(b.status) ?? "",
      name: str(b.name) ?? "",
      start: String(b.start_time),
      end: str(b.end_time),
      room: str(b.room),
      business: str(b.tenant_name) ?? "",
      trainerName: str(b.trainer_name),
      fromWaitlist: b.from_waitlist === true,
      cancelFreeUntil: str(b.cancel_free_until),
    })),
    waitlists: list(r.waitlists).filter((w) => str(w.member_id) && str(w.class_id) && str(w.start_time)).map((w) => ({
      memberId: String(w.member_id),
      classId: String(w.class_id),
      name: str(w.name) ?? "",
      start: String(w.start_time),
      room: str(w.room),
      business: str(w.tenant_name) ?? "",
      position: count(w.position),
    })),
    cancelled: list(r.cancelled).filter((c) => str(c.booking_id) && str(c.start_time)).map((c) => ({
      id: String(c.booking_id),
      name: str(c.name) ?? "",
      start: String(c.start_time),
      business: str(c.tenant_name) ?? "",
    })),
    invoices: list(r.invoices).map((i) => ({
      id: String(i.id ?? ""),
      number: str(i.invoice_number),
      business: str(i.tenant_name) ?? "",
      status: str(i.status) ?? "",
      issued: str(i.issued),
      dueDate: str(i.due_date),
      total: count(i.total),
      paid: count(i.paid_amount),
      currency: str(i.currency) ?? "BHD",
    })),
    requests: [
      ...list(r.requests).map((q) => request(q, oneOf(q.kind, ["renew", "freeze", "cancel"] as const) ?? "renew")),
      ...list(r.join_requests).map((q) => request(q, "join")),
    ].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")),
  };
}

export const fetchOverview = async (): Promise<PortalOverview> => parseOverview(await call("portal_overview"));

export interface PortalClass {
  id: string;
  name: string;
  start: string;
  end: string | null;
  room: string | null;
  trainerName: string | null;
  spotsLeft: number | null;
  bookingId: string | null;
  opensAt: string | null;
  closesAt: string | null;
  cancelFreeUntil: string | null;
  waitlistOpen: boolean;
  /** Their place on the waitlist, or null when they are not on it. */
  waitlistPosition: number | null;
}

/** A booking counts while it is not cancelled (portal_classes returns cancelled ones too). */
const bookedId = (c: Rec): string | null =>
  str(c.booking_id) && c.booking_status !== "cancelled" ? String(c.booking_id) : null;

export async function fetchClasses(memberId: string, days = 14): Promise<PortalClass[]> {
  return list(await call("portal_classes", { p_member_id: memberId, p_days: days }))
    .filter((c) => str(c.class_id) && str(c.start_time))
    .map((c) => ({
      id: String(c.class_id),
      name: str(c.name) ?? "",
      start: String(c.start_time),
      end: str(c.end_time),
      room: str(c.room),
      trainerName: str(c.trainer_name),
      spotsLeft: num(c.spots_left),
      bookingId: bookedId(c),
      opensAt: str(c.opens_at),
      closesAt: str(c.closes_at),
      cancelFreeUntil: str(c.cancel_free_until),
      waitlistOpen: c.waitlist_open === true,
      waitlistPosition: num(c.waitlist_position),
    }));
}

export const bookClass = async (memberId: string, classId: string): Promise<void> => {
  await call("portal_book_class", { p_member_id: memberId, p_class_id: classId });
};

export interface CancelledBooking {
  late: boolean;
  strikes: number;
  /** 0 when late cancellations have no consequence here. */
  strikeLimit: number;
  blockedUntil: string | null;
}
export async function cancelBooking(bookingId: string): Promise<CancelledBooking> {
  const r = rec(await call("portal_cancel_booking", { p_booking_id: bookingId }));
  return { late: r.late === true, strikes: count(r.strikes), strikeLimit: count(r.strike_limit), blockedUntil: str(r.blocked_until) };
}

/** Joins the waitlist of a full class; answers with the place on it. */
export const joinWaitlist = async (memberId: string, classId: string): Promise<number> =>
  count(rec(await call("portal_waitlist_join", { p_member_id: memberId, p_class_id: classId })).position);
export const leaveWaitlist = async (memberId: string, classId: string): Promise<void> => {
  await call("portal_waitlist_leave", { p_member_id: memberId, p_class_id: classId });
};

export type MembershipRequestKind = "renew" | "freeze" | "cancel";
/** `promoCode` goes with a renewal: the business sees it when it answers. */
export const requestChange = async (memberId: string, kind: MembershipRequestKind, note: string, planId: string | null, promoCode = ""): Promise<void> => {
  await call("portal_request_change", {
    p_member_id: memberId, p_kind: kind, p_note: note.trim() || null, p_plan_id: kind === "renew" ? planId : null,
    p_promo_code: kind === "renew" ? promoCode.trim() || null : null,
  });
};

/** Why a promo code does nothing here, as a key under portal.promo.problems. */
export const PROMO_PROBLEMS = [
  "promo_unknown", "promo_early", "promo_ended", "promo_plan", "promo_used_up", "promo_used", "promo_new_only", "promo_plan_first", "promo_slow_down",
] as const;
export type PromoProblem = (typeof PROMO_PROBLEMS)[number];

/** What the business's own promo code takes off one of its plans. */
export async function quotePromo(tenantId: string, planId: string, code: string): Promise<{ problem: PromoProblem } | { price: number; off: number; final: number }> {
  const q = rec(await call("portal_promo_quote", { p_tenant_id: tenantId, p_plan_id: planId, p_code: code.trim() }));
  if (q.problem !== undefined) return { problem: PROMO_PROBLEMS.find((p) => p === q.problem) ?? "promo_unknown" };
  return { price: count(q.price), off: count(q.off), final: count(q.final) };
}
/** Asks for a freeze on these days (`until` included). The business answers it. */
export const requestFreeze = async (memberId: string, from: string, until: string, note: string): Promise<void> => {
  await call("portal_request_freeze", { p_member_id: memberId, p_from: from, p_to: until, p_note: note.trim() || null });
};
export const withdrawRequest = async (id: string): Promise<void> => { await call("portal_withdraw_request", { p_request_id: id }); };

export const unlinkMembership = async (memberId: string): Promise<void> => { await call("portal_unlink", { p_member_id: memberId }); };
/** Everything kept about the signed-in customer, as portal_export() returns it. */
export async function exportMyData(): Promise<Rec> {
  const data = await call("portal_export");
  if (!isRecord(data) || !isRecord(data.account)) throw new PortalError("Unexpected response from the server.");
  return data;
}
export const shareLog = async (memberId: string, share: boolean): Promise<void> => {
  await call("portal_fitness_share", { p_member_id: memberId, p_share: share });
};

/** The goal a gym or trainer set for this customer (read-only here). */
export interface BusinessGoal {
  memberId: string;
  goalType: string;
  targetWeightKg: number | null;
  targetDate: string | null;
  weeklySessionsTarget: number | null;
  status: string | null;
}

export async function fetchBusinessGoals(): Promise<BusinessGoal[]> {
  return list(await call("portal_member_goals")).flatMap((m) => {
    const goal = rec(m.goal);
    const goalType = str(goal.goal_type);
    if (!str(m.member_id) || !goalType) return [];
    return [{
      memberId: String(m.member_id),
      goalType,
      targetWeightKg: num(goal.target_weight_kg),
      targetDate: str(goal.target_date),
      weeklySessionsTarget: num(goal.weekly_sessions_target),
      status: str(rec(goal.progress).status),
    }];
  });
}

// --- Refusals in the reader's language --------------------------------------------------------

// The database words its refusals in English. The ones a person can meet here are
// told in their own language (portal.errors.*); anything else shows as it came.
const KNOWN_REFUSALS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^Your membership is not active/, "notActive"],
  [/^Online booking is not available/, "bookingOff"],
  [/^This class is full/, "classFull"],
  [/^(This class can no longer be booked|Class not found)/, "classGone"],
  [/^(This booking can no longer be cancelled|Booking not found)/, "bookingGone"],
  [/^You already have this request waiting/, "requestWaiting"],
  [/^Request not found/, "requestGone"],
  [/^(Workout not found|There is no weigh-in on that day)/, "entryGone"],
  [/^Too many/, "tooMany"],
  [/^Pick a date that is not in the future/, "future"],
  [/^A day holds up to 100 entries/, "dayFull"],
  [/^This week's check-in is already answered/, "checkinAnswered"],
  [/^There is no suggestion for this week/, "checkinGone"],
  [/^With a BMI under 18\.5/, "underweight"],
  [/^Pick a target weight with a BMI/, "target_below_healthy_bmi"],
  [/^To lose weight, pick a target below/, "target_not_below"],
  [/^To gain muscle, pick a target above/, "target_not_above"],
  [/^MTDRB Go is for people aged 13/, "tooYoung"],
  [/^Check the birth date/, "birthDate"],
  [/^Height is 100/, "height"],
  [/^Weight is 30/, "weight"],
  [/^A target weight is/, "weight"],
  [/^A session is 15/, "minutes"],
  [/^(Pick a sport|Name the sport|A sport lasts|This sport has no|Keep the score)/, "sport"],
  [/^Sign in first/, "signIn"],
];

/** Refusals of the booking and freeze functions, told apart by their HINT. */
const REFUSAL_HINTS: Record<string, string | undefined> = {
  class_gone: "classGone", class_full: "classFull", booking_gone: "bookingGone", not_active: "notActive", frozen: "frozen", leaving: "leaving",
  blocked: "bookingPaused", not_open: "notOpen", closed: "bookingClosed", day_limit: "dayLimit", already_booked: "alreadyBooked",
  no_waitlist: "noWaitlist", has_places: "hasPlaces", waitlist_full: "waitlistFull", dates: "freezeDates",
};

/** The portal.errors.* key for a refusal, or null when it is not one we know. */
export function portalErrorKey(error: unknown): string | null {
  if (error instanceof PortalError && error.trackingLocked) return "portal.errors.trackingLocked";
  const hinted = error instanceof PortalError ? REFUSAL_HINTS[error.hint ?? ""] : undefined;
  if (hinted) return `portal.errors.${hinted}`;
  const message = error instanceof Error ? error.message : "";
  const known = KNOWN_REFUSALS.find(([pattern]) => pattern.test(message));
  return known ? `portal.errors.${known[1]}` : null;
}

// --- Messages from a gym or coach ------------------------------------------------

export interface InboxMessage {
  id: string;
  business: string;
  language: "en" | "ar";
  title: string;
  body: string;
  at: string;
  read: boolean;
}

export interface Inbox {
  unread: number;
  messages: InboxMessage[];
  /** Whether each business may send reminders. */
  reminders: Array<{ memberId: string; business: string; on: boolean }>;
}

export function parseInbox(v: unknown): Inbox {
  const d = rec(v);
  return {
    unread: count(d.unread),
    messages: list(d.messages).flatMap((m) => {
      const id = str(m.id);
      const at = str(m.at);
      if (!id || !at) return [];
      return [{ id, at, business: str(m.business) ?? "", language: m.language === "ar" ? "ar" : "en", title: str(m.title) ?? "", body: str(m.body) ?? "", read: m.read === true }];
    }),
    reminders: list(d.reminders).flatMap((r) => {
      const memberId = str(r.member_id);
      return memberId ? [{ memberId, business: str(r.business) ?? "", on: r.on === true }] : [];
    }),
  };
}

export const fetchInbox = async (): Promise<Inbox> => parseInbox(await call("portal_inbox", { p_limit: 20 }));
export const markInboxRead = async (ids: string[]): Promise<void> => { await call("portal_inbox_read", { p_ids: ids }); };
export const setReminders = async (memberId: string, on: boolean): Promise<void> => {
  await call("portal_reminders_set", { p_member_id: memberId, p_on: on });
};
