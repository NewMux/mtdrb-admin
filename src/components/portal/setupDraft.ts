import type { FitnessProfile, GoalInput } from "../../api/portal";
import { ageOn, goalProblem, hasTarget, inLimits, LIMITS, maintenanceReason, paceOptions, type CustomerGoalType } from "../../utils/customerPlan";

// The answers of set-up and of the goal editor before they are sent.

/** What is wrong with the "about you" answers, as portal.errors keys; an empty answer is fine. */
export function aboutProblems(profile: FitnessProfile, today: string): { birthDate?: string; heightCm?: string; weightKg?: string } {
  const age = ageOn(profile.birthDate, today);
  const problems: { birthDate?: string; heightCm?: string; weightKg?: string } = {};
  if (age !== null && age < LIMITS.age[0]) problems.birthDate = "portal.errors.tooYoung";
  else if (age !== null && age > LIMITS.age[1]) problems.birthDate = "portal.errors.birthDate";
  if (!inLimits(profile.heightCm, LIMITS.heightCm)) problems.heightCm = "portal.errors.height";
  if (!inLimits(profile.weightKg, LIMITS.weightKg)) problems.weightKg = "portal.errors.weight";
  return problems;
}

/** A goal being chosen: nothing yet, or a type with its target and pace. */
export interface GoalDraft {
  goalType: CustomerGoalType | null;
  targetWeightKg: number | null;
  weeklyRateKg: number | null;
}

/**
 * What the server is sent: a target and a pace only for a goal that has them. Someone
 * kept at maintenance is not asked for either, so the ones `saved` with the same goal
 * stay (the calculator ignores them until they apply again) instead of being wiped.
 */
export function goalInput(draft: GoalDraft, profile: FitnessProfile, today: string, saved: GoalDraft | null = null): GoalInput | null {
  if (!draft.goalType) return null;
  const weighted = hasTarget(draft.goalType);
  if (weighted && maintenanceReason(profile, today)) {
    const kept = saved?.goalType === draft.goalType ? saved : null;
    const target = kept?.targetWeightKg ?? null;
    return {
      goalType: draft.goalType,
      targetWeightKg: goalProblem(draft.goalType, target, profile) === null ? target : null,
      weeklyRateKg: kept?.weeklyRateKg ?? null,
    };
  }
  // The pace shown as chosen is the recommended one until another is picked.
  const recommended = paceOptions(draft.goalType, profile.weightKg).find((o) => o.recommended)?.rateKg ?? null;
  return {
    goalType: draft.goalType,
    targetWeightKg: weighted ? draft.targetWeightKg : null,
    weeklyRateKg: weighted ? (draft.weeklyRateKg ?? recommended) : null,
  };
}
