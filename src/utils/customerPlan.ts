// The rules the set-up steps and the goal editor need before the database is asked:
// which steps there are, what a field may hold, and which paces are on offer. The
// targets themselves are worked out only by fitness_targets() in the database
// (portal_goal_preview); the limits here mirror fitness_check_profile() and
// fitness_targets() (20261229090000_fitness_profile_and_goals.sql), so a person sees
// a friendly explanation while choosing instead of a refusal after saving.

export const CUSTOMER_GOAL_TYPES = [
  "lose_weight", "gain_muscle", "maintain", "recomp", "get_stronger", "endurance", "general_fitness",
] as const;
export type CustomerGoalType = (typeof CUSTOMER_GOAL_TYPES)[number];
export const isCustomerGoalType = (v: unknown): v is CustomerGoalType =>
  typeof v === "string" && (CUSTOMER_GOAL_TYPES as readonly string[]).includes(v);

export const ACTIVITY_LEVELS = ["sedentary", "light", "moderate", "active", "very_active"] as const;
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number];
export const EXPERIENCE_LEVELS = ["beginner", "intermediate", "advanced"] as const;
export type ExperienceLevel = (typeof EXPERIENCE_LEVELS)[number];
export const EQUIPMENT = ["full_gym", "dumbbells", "barbell", "machines", "bands", "bodyweight"] as const;
export type Equipment = (typeof EQUIPMENT)[number];
export const TRAINING_LOCATIONS = ["gym", "home", "outdoors", "mixed"] as const;
export type TrainingLocation = (typeof TRAINING_LOCATIONS)[number];

export const LIMITS = {
  heightCm: [100, 250],
  weightKg: [30, 300],
  bodyFatPct: [3, 70],
  age: [13, 100],
  sessionMinutes: [15, 180],
} as const;

/** null (left empty) is always fine here; NaN stands for text that is not a number. */
export function inLimits(value: number | null, [min, max]: readonly [number, number]): boolean {
  return value === null || (value >= min && value <= max);
}

/** Only these two goals have a target weight and a pace. */
export const hasTarget = (goal: CustomerGoalType | null): boolean => goal === "lose_weight" || goal === "gain_muscle";

/** Age in whole years on `today`, both YYYY-MM-DD; null without a complete date. */
export function ageOn(birthDate: string | null, today: string): number | null {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return null;
  const years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return today.slice(5) < birthDate.slice(5) ? years - 1 : years;
}

export interface BodyFacts {
  sex: "female" | "male" | null;
  birthDate: string | null;
  heightCm: number | null;
  weightKg: number | null;
  pregnantOrNursing: boolean;
}

/** Why someone's targets stay at maintenance, whatever the goal; null for most people. */
export function maintenanceReason(body: BodyFacts, today: string): "under_18" | "pregnant_or_nursing" | null {
  const age = ageOn(body.birthDate, today);
  if (age !== null && age < 18) return "under_18";
  if (body.sex === "female" && body.pregnantOrNursing) return "pregnant_or_nursing";
  return null;
}

export const MIN_HEALTHY_BMI = 18.5;

export function bmi(body: Pick<BodyFacts, "heightCm" | "weightKg">): number | null {
  if (!body.heightCm || !body.weightKg) return null;
  return body.weightKg / (body.heightCm / 100) ** 2;
}

/** The lowest target weight the calculator accepts for a height, rounded up to 0.1 kg. */
export function lowestHealthyKg(heightCm: number | null): number | null {
  if (!heightCm) return null;
  return Math.ceil(MIN_HEALTHY_BMI * (heightCm / 100) ** 2 * 10) / 10;
}

export type GoalProblem = "underweight" | "target_below_healthy_bmi" | "target_not_below" | "target_not_above";

/** The refusal fitness_targets() would give for this goal and target, or null. */
export function goalProblem(goal: CustomerGoalType | null, targetKg: number | null, body: BodyFacts): GoalProblem | null {
  const { weightKg, heightCm } = body;
  if (goal === "lose_weight") {
    const now = bmi(body);
    if (now !== null && now < MIN_HEALTHY_BMI) return "underweight";
    if (targetKg !== null && weightKg !== null && targetKg >= weightKg) return "target_not_below";
    if (targetKg !== null && heightCm && targetKg / (heightCm / 100) ** 2 < MIN_HEALTHY_BMI) return "target_below_healthy_bmi";
  }
  if (goal === "gain_muscle" && targetKg !== null && weightKg !== null && targetKg <= weightKg) return "target_not_above";
  return null;
}

export interface PaceOption {
  key: "gentle" | "steady" | "faster" | "current";
  rateKg: number;
  recommended: boolean;
}

/** The fastest safe weekly loss: 1 kg, and never more than 1% of body weight. */
export const fastestLossKg = (weightKg: number): number => Math.min(1, Math.floor(weightKg) / 100);

/**
 * The paces to offer, all inside the safe range, so none is silently slowed down
 * afterwards: 0.25 kg a week up to the fastest safe loss, or 0.25% to 0.5% of body
 * weight a week when gaining. `current` keeps a saved pace that is none of these.
 */
export function paceOptions(goal: CustomerGoalType | null, weightKg: number | null, current: number | null = null): PaceOption[] {
  if (!hasTarget(goal) || weightKg === null || !(weightKg > 0)) return [];
  const two = (n: number) => Math.round(n * 100) / 100;
  let options: PaceOption[];
  if (goal === "lose_weight") {
    const max = fastestLossKg(weightKg);
    const steady = Math.min(0.5, max);
    options = [
      { key: "gentle", rateKg: 0.25, recommended: false },
      { key: "steady", rateKg: steady, recommended: true },
    ];
    const faster = Math.min(0.75, max);
    if (faster > steady) options.push({ key: "faster", rateKg: faster, recommended: false });
  } else {
    options = [
      // Rounded up: 0.25% is the least the calculator plans a gain at.
      { key: "gentle", rateKg: Math.ceil(weightKg * 0.25) / 100, recommended: true },
      { key: "steady", rateKg: two(weightKg * 0.00375), recommended: false },
      { key: "faster", rateKg: Math.floor(weightKg * 0.5) / 100, recommended: false },
    ];
  }
  if (current !== null && !options.some((o) => Math.abs(o.rateKg - current) < 0.005)) {
    options.push({ key: "current", rateKg: current, recommended: false });
  }
  return options;
}

export const SETUP_STEPS = ["welcome", "about", "activity", "goal", "pace", "training", "plan"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** The steps this person goes through: the target and pace step only for a goal that has one. */
export function setupSteps(goal: CustomerGoalType | null): SetupStep[] {
  return SETUP_STEPS.filter((step) => step !== "pace" || hasTarget(goal));
}
