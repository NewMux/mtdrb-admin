import React, { useId } from "react";
import { useTranslation } from "react-i18next";
import { FiActivity, FiAward, FiHeart, FiMinusCircle, FiRefreshCw, FiTrendingDown, FiTrendingUp } from "react-icons/fi";
import type { FitnessProfile } from "../../api/portal";
import type { Units } from "../../utils/bodyUnits";
import {
  ACTIVITY_LEVELS, CUSTOMER_GOAL_TYPES, EQUIPMENT, EXPERIENCE_LEVELS, LIMITS, TRAINING_LOCATIONS,
  goalProblem, inLimits, lowestHealthyKg, maintenanceReason, paceOptions, type CustomerGoalType,
} from "../../utils/customerPlan";
import { ChoiceCards, CheckCards, HeightField, NumberField, WeightField } from "./fields";
import { useBodyFormat } from "./portalContext";
import { aboutProblems, type GoalDraft } from "./setupDraft";
import { errorClass, inputClass, labelClass, noteClass } from "./styles";

// The questions of first-run set-up, shared with the goal and profile editor
// (/me/goal), so both ask the same things with the same limits.

interface ProfileProps {
  profile: FitnessProfile;
  onChange: (change: Partial<FitnessProfile>) => void;
  today: string;
}

export function AboutFields({ profile, onChange, today }: ProfileProps) {
  const { t } = useTranslation();
  const birthId = useId();
  const problems = aboutProblems(profile, today);
  return (
    <div className="space-y-4">
      <ChoiceCards<Units>
        legend={t("portal.about.units")}
        columns={2}
        value={profile.units}
        onChange={(units) => onChange({ units })}
        choices={[
          { value: "metric", label: t("portal.about.metric") },
          { value: "imperial", label: t("portal.about.imperial") },
        ]}
      />
      <ChoiceCards<"female" | "male">
        legend={t("portal.about.sex")}
        columns={2}
        hint={t("portal.about.sexHint")}
        value={profile.sex}
        onChange={(sex) => onChange(sex === "male" ? { sex, pregnantOrNursing: false } : { sex })}
        choices={[
          { value: "female", label: t("portal.about.female") },
          { value: "male", label: t("portal.about.male") },
        ]}
      />
      {profile.sex === "female" && (
        <label className="flex items-start gap-3 text-start text-sm text-gray-800 dark:text-gray-200">
          <input
            type="checkbox"
            checked={profile.pregnantOrNursing}
            onChange={(e) => onChange({ pregnantOrNursing: e.target.checked })}
            className="mt-0.5 h-5 w-5 shrink-0 rounded text-blue-600 focus:ring-blue-500"
          />
          {t("portal.about.pregnant")}
        </label>
      )}
      <div>
        <label htmlFor={birthId} className={labelClass}>{t("portal.about.birthDate")}</label>
        <input
          id={birthId}
          type="date"
          autoComplete="bday"
          max={today}
          className={inputClass}
          value={profile.birthDate ?? ""}
          onChange={(e) => onChange({ birthDate: e.target.value || null })}
          aria-invalid={problems.birthDate ? true : undefined}
          aria-describedby={problems.birthDate ? `${birthId}-error` : undefined}
        />
        {problems.birthDate && <p id={`${birthId}-error`} className={`mt-1 ${errorClass}`}>{t(problems.birthDate)}</p>}
      </div>
      <HeightField
        label={t("portal.about.height")}
        units={profile.units}
        value={profile.heightCm}
        onChange={(heightCm) => onChange({ heightCm })}
        error={problems.heightCm ? t(problems.heightCm) : null}
      />
      <WeightField
        label={t("portal.about.weight")}
        units={profile.units}
        value={profile.weightKg}
        onChange={(weightKg) => onChange({ weightKg })}
        error={problems.weightKg ? t(problems.weightKg) : null}
      />
    </div>
  );
}

export function ActivityFields({ profile, onChange, hideLegend }: Omit<ProfileProps, "today"> & { hideLegend?: boolean }) {
  const { t } = useTranslation();
  return (
    <ChoiceCards
      legend={t("portal.activity.title")}
      hideLegend={hideLegend}
      value={profile.activityLevel}
      onChange={(activityLevel) => onChange({ activityLevel })}
      choices={ACTIVITY_LEVELS.map((value) => ({
        value, label: t(`portal.activity.levels.${value}`), hint: t(`portal.activity.hints.${value}`),
      }))}
    />
  );
}

export function TrainingFields({ profile, onChange }: Omit<ProfileProps, "today">) {
  const { t } = useTranslation();
  const daysId = useId();
  return (
    <div className="space-y-4">
      <ChoiceCards
        legend={t("portal.training.experience")}
        value={profile.experience}
        onChange={(experience) => onChange({ experience })}
        choices={EXPERIENCE_LEVELS.map((value) => ({
          value, label: t(`portal.training.levels.${value}`), hint: t(`portal.training.levelHints.${value}`),
        }))}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={daysId} className={labelClass}>{t("portal.training.days")}</label>
          <select
            id={daysId}
            className={inputClass}
            value={profile.trainingDays ?? ""}
            onChange={(e) => onChange({ trainingDays: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">{t("portal.training.notSure")}</option>
            {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{t("portal.training.daysValue", { count: n })}</option>)}
          </select>
        </div>
        <NumberField
          whole
          label={t("portal.training.minutes")}
          value={profile.sessionMinutes}
          onChange={(sessionMinutes) => onChange({ sessionMinutes })}
          fromShown={Math.round}
          error={inLimits(profile.sessionMinutes, LIMITS.sessionMinutes) ? null : t("portal.errors.minutes")}
        />
      </div>
      <ChoiceCards
        legend={t("portal.training.location")}
        columns={2}
        value={profile.location}
        onChange={(location) => onChange({ location })}
        choices={TRAINING_LOCATIONS.map((value) => ({ value, label: t(`portal.training.locations.${value}`) }))}
      />
      <CheckCards
        legend={t("portal.training.equipment")}
        values={profile.equipment}
        onChange={(equipment) => onChange({ equipment })}
        choices={EQUIPMENT.map((value) => ({ value, label: t(`portal.training.equipmentNames.${value}`) }))}
      />
    </div>
  );
}

const GOAL_ICONS: Record<CustomerGoalType, React.ReactNode> = {
  lose_weight: <FiTrendingDown className="h-5 w-5" />,
  gain_muscle: <FiTrendingUp className="h-5 w-5" />,
  maintain: <FiMinusCircle className="h-5 w-5" />,
  recomp: <FiRefreshCw className="h-5 w-5" />,
  get_stronger: <FiAward className="h-5 w-5" />,
  endurance: <FiActivity className="h-5 w-5" />,
  general_fitness: <FiHeart className="h-5 w-5" />,
};

export function GoalPicker({ draft, profile, onChange, hideLegend }: {
  draft: GoalDraft; profile: FitnessProfile; onChange: (change: Partial<GoalDraft>) => void; hideLegend?: boolean;
}) {
  const { t } = useTranslation();
  // A target or a pace for losing means nothing for gaining, so a new type starts without them.
  const pick = (goalType: CustomerGoalType) => {
    if (goalType !== draft.goalType) onChange({ goalType, targetWeightKg: null, weeklyRateKg: null });
  };
  return (
    <div className="space-y-3">
      <ChoiceCards
        legend={t("portal.goal.type")}
        hideLegend={hideLegend}
        columns={2}
        value={draft.goalType}
        onChange={pick}
        choices={CUSTOMER_GOAL_TYPES.map((value) => ({
          value, label: t(`memberGoals.customerTypes.${value}`), hint: t(`portal.goal.hints.${value}`), icon: GOAL_ICONS[value],
        }))}
      />
      {goalProblem(draft.goalType, null, profile) === "underweight" && (
        <p role="status" className={noteClass}>{t("portal.goal.underweight")}</p>
      )}
    </div>
  );
}

/** Target weight and weekly pace, or why they do not apply to this person. */
export function PaceFields({ draft, profile, today, onChange, savedRateKg = null }: {
  draft: GoalDraft; profile: FitnessProfile; today: string; onChange: (change: Partial<GoalDraft>) => void; savedRateKg?: number | null;
}) {
  const { t } = useTranslation();
  const format = useBodyFormat(profile.units);
  const held = maintenanceReason(profile, today);
  if (held) {
    return <p role="status" className={noteClass}>{held === "under_18" ? t("portal.goal.under18") : t("portal.goal.pregnant")}</p>;
  }

  const lose = draft.goalType === "lose_weight";
  const problem = inLimits(draft.targetWeightKg, LIMITS.weightKg)
    ? goalProblem(draft.goalType, draft.targetWeightKg, profile)
    : "weight";
  const lowest = lose ? lowestHealthyKg(profile.heightCm) : null;
  const offered = paceOptions(draft.goalType, profile.weightKg, savedRateKg);
  // A pace picked before the weight was changed may be none of these: still show what will be sent.
  const options = draft.weeklyRateKg === null || offered.some((o) => Math.abs(o.rateKg - Number(draft.weeklyRateKg)) < 0.005)
    ? offered
    : paceOptions(draft.goalType, profile.weightKg, draft.weeklyRateKg);
  const chosen = draft.weeklyRateKg ?? options.find((o) => o.recommended)?.rateKg ?? null;

  return (
    <div className="space-y-4">
      <WeightField
        label={t("portal.goal.target")}
        units={profile.units}
        value={draft.targetWeightKg}
        onChange={(targetWeightKg) => onChange({ targetWeightKg })}
        hint={lowest !== null ? t("portal.goal.lowestTarget", { weight: format.weight(lowest) }) : t("portal.goal.targetHint")}
        error={problem ? t(`portal.errors.${problem}`) : null}
      />
      {options.length > 0 ? (
        <ChoiceCards
          legend={t("portal.goal.pace")}
          value={chosen === null ? null : String(options.find((o) => Math.abs(o.rateKg - chosen) < 0.005)?.rateKg ?? "")}
          onChange={(rate) => onChange({ weeklyRateKg: Number(rate) })}
          hint={lose ? t("portal.goal.paceLoseHint") : t("portal.goal.paceGainHint")}
          choices={options.map((o) => ({
            value: String(o.rateKg),
            label: o.recommended
              ? t("portal.goal.paceRecommended", { name: t(`portal.goal.paces.${o.key}`) })
              : t(`portal.goal.paces.${o.key}`),
            hint: t("portal.goal.perWeek", { weight: format.weight(o.rateKg, 2) }),
          }))}
        />
      ) : (
        <p className={noteClass}>{t("portal.goal.paceNeedsWeight")}</p>
      )}
    </div>
  );
}
