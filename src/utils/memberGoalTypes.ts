// The goal types a business can set for a member (member_main_goals.goal_type). Stored
// in English; the screens translate them (memberGoals.types.* in src/i18n.ts).

export const MEMBER_GOAL_TYPES = [
  "lose_weight",
  "gain_muscle",
  "maintain",
  "get_stronger",
  "endurance",
  "flexibility",
  "general_fitness",
  "rehab",
  "sport",
] as const;
export type MemberGoalType = (typeof MEMBER_GOAL_TYPES)[number];

export const isMemberGoalType = (v: unknown): v is MemberGoalType =>
  typeof v === "string" && (MEMBER_GOAL_TYPES as readonly string[]).includes(v);

/** Goals measured by body weight: a target weight applies, and progress reads from weigh-ins. */
export const WEIGHT_GOALS: readonly MemberGoalType[] = ["lose_weight", "gain_muscle", "maintain"];
