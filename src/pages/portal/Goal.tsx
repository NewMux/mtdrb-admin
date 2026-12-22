import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import {
  fetchGoalHistory, previewGoal, saveProfile, setGoal, setWeeklyWorkouts, type FitnessProfile, type GoalPreview, type OwnNumbers,
} from "../../api/portal";
import { useRemoteData } from "../../hooks/useRemoteData";
import { goalProblem, hasTarget, inLimits, LIMITS, maintenanceReason } from "../../utils/customerPlan";
import Loadable from "../../components/portal/Loadable";
import { Card, GoalProgressView } from "../../components/portal/cards";
import { ChoiceCards, NumberField } from "../../components/portal/fields";
import { HealthDisclaimer, PlanBreakdown, TargetFigures } from "../../components/portal/PlanBreakdown";
import { AboutFields, ActivityFields, GoalPicker, PaceFields, TrainingFields } from "../../components/portal/ProfileFields";
import { aboutProblems, goalInput, type GoalDraft } from "../../components/portal/setupDraft";
import { useBodyFormat, usePortal, usePortalError } from "../../components/portal/portalContext";
import { cardClass, errorClass, inputClass, labelClass, linkButton, mutedClass, noteClass, primaryButton, secondaryButton } from "../../components/portal/styles";

type Editing = "goal" | "profile" | null;

/** Goal, daily targets and profile (/me/goal). Changing a goal keeps the old one in the history. */
export default function Goal() {
  const { t } = useTranslation();
  const { plan } = usePortal();
  const [editing, setEditing] = useState<Editing>(null);
  // Every save makes a new plan object, which is when there may be a new version.
  const history = useRemoteData(fetchGoalHistory, [plan]);
  const { goal, targets, progress, profile } = plan;
  const units = profile.units;
  const format = useBodyFormat(units);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold text-gray-900 dark:text-white">{t("portal.nav.goal")}</h1>

      {editing === "goal" ? (
        <GoalEditor onDone={() => setEditing(null)} />
      ) : (
        <Card
          title={t("portal.goal.current")}
          action={<button type="button" className={secondaryButton} onClick={() => setEditing("goal")}>{goal?.goalType ? t("portal.goal.change") : t("portal.goal.set")}</button>}
        >
          {goal?.goalType && progress ? <GoalProgressView progress={progress} units={units} /> : <p className={mutedClass}>{t("portal.goal.none")}</p>}
        </Card>
      )}

      {editing !== "goal" && goal?.goalType && (
        <Card title={t("portal.goal.targets")}>
          <div className="space-y-4">
            <p className={mutedClass}>{goal.mode === "auto" ? t("portal.goal.autoOn") : t("portal.goal.manualOn")}</p>
            <TargetFigures calories={goal.calories} proteinG={goal.proteinG} carbsG={goal.carbsG} fatG={goal.fatG} waterMl={goal.waterMl} units={units} />
            {goal.steps !== null && <p className={mutedClass}>{t("portal.goal.stepsTarget", { count: goal.steps, value: format.number(goal.steps) })}</p>}
            {goal.mode === "auto" && targets?.allowed && <PlanBreakdown targets={targets} units={units} />}
            <HealthDisclaimer />
          </div>
        </Card>
      )}

      <WeeklyWorkouts />

      {editing === "profile" ? (
        <ProfileEditor onDone={() => setEditing(null)} />
      ) : (
        <Card
          title={t("portal.profile.title")}
          action={<button type="button" className={secondaryButton} onClick={() => setEditing("profile")}>{t("portal.profile.edit")}</button>}
        >
          <ProfileSummary profile={profile} />
        </Card>
      )}

      <Card title={t("portal.history.title")}>
        <Loadable state={history}>
          {(versions) =>
            versions.length === 0 ? (
              <p className={mutedClass}>{t("portal.history.empty")}</p>
            ) : (
              <ol className="divide-y divide-gray-200 dark:divide-gray-700">
                {versions.map((v, i) => (
                  <li key={`${v.setAt}-${i}`} className="py-2 text-sm">
                    <p className="font-medium text-gray-900 dark:text-white">
                      {v.goalType ? t(`memberGoals.customerTypes.${v.goalType}`) : t("portal.history.targetsOnly")}
                      {v.targetWeightKg !== null && ` · ${t("portal.progress.target")} ${format.weight(v.targetWeightKg)}`}
                    </p>
                    <p className={mutedClass}>
                      {[
                        v.endedOn ? t("portal.history.between", { from: (v.setAt ? format.dayOf(v.setAt) : format.day(v.startedOn)), to: format.day(v.endedOn) }) : t("portal.history.since", { from: (v.setAt ? format.dayOf(v.setAt) : format.day(v.startedOn)) }),
                        v.calories === null ? null : format.calories(v.calories),
                        v.endReason ? t(`portal.history.reasons.${v.endReason}`) : null,
                      ].filter(Boolean).join(" · ")}
                    </p>
                  </li>
                ))}
              </ol>
            )
          }
        </Loadable>
      </Card>
    </div>
  );
}

function ProfileSummary({ profile }: { profile: FitnessProfile }) {
  const { t } = useTranslation();
  const format = useBodyFormat(profile.units);
  const none = t("portal.notSet");
  const rows = [
    { label: t("portal.about.sex"), value: profile.sex ? t(`portal.about.${profile.sex}`) : none },
    { label: t("portal.about.birthDate"), value: profile.birthDate ? format.day(profile.birthDate) : none },
    { label: t("portal.about.height"), value: profile.heightCm === null ? none : format.length(profile.heightCm) },
    { label: t("portal.about.weight"), value: profile.weightKg === null ? none : format.weight(profile.weightKg) },
    { label: t("portal.activity.title"), value: profile.activityLevel ? t(`portal.activity.levels.${profile.activityLevel}`) : none },
    { label: t("portal.training.days"), value: profile.trainingDays ? t("portal.training.daysValue", { count: profile.trainingDays }) : none },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {rows.map((r) => (
        <div key={r.label}>
          <dt className={mutedClass}>{r.label}</dt>
          <dd className="text-sm font-medium text-gray-900 dark:text-white">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ProfileEditor({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const { plan, setPlan, today } = usePortal();
  const describe = usePortalError();
  const [profile, setProfile] = useState(plan.profile);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (part: Partial<FitnessProfile>) => setProfile((p) => ({ ...p, ...part }));
  const ok = Object.keys(aboutProblems(profile, today)).length === 0 && inLimits(profile.sessionMinutes, LIMITS.sessionMinutes);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ok || busy) return;
    setBusy(true);
    setError("");
    try {
      setPlan(await saveProfile(profile));
      toast.success(t("toasts.portalProfileSaved"));
      onDone();
    } catch (err) {
      setError(describe(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className={`${cardClass} space-y-5`} aria-labelledby="me-profile-edit">
      <h2 id="me-profile-edit" className="text-base font-semibold text-gray-900 dark:text-white">{t("portal.profile.edit")}</h2>
      <AboutFields profile={profile} onChange={change} today={today} />
      <ActivityFields profile={profile} onChange={change} />
      <TrainingFields profile={profile} onChange={change} />
      {plan.goal?.mode === "auto" && <p className={noteClass}>{t("portal.profile.retargets")}</p>}
      {error && <p role="alert" className={errorClass}>{error}</p>}
      <div className="flex gap-3">
        <button type="submit" className={primaryButton} disabled={!ok || busy}>{busy ? t("portal.saving") : t("portal.save")}</button>
        <button type="button" className={linkButton} onClick={onDone}>{t("portal.cancel")}</button>
      </div>
    </form>
  );
}

function GoalEditor({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const { plan, setPlan, today } = usePortal();
  const describe = usePortalError();
  const { goal, profile, targets, missing } = plan;
  const [draft, setDraft] = useState<GoalDraft>({
    goalType: goal?.goalType ?? null, targetWeightKg: goal?.targetWeightKg ?? null, weeklyRateKg: goal?.weeklyRateKg ?? null,
  });
  const complete = missing.length === 0;
  const [mode, setMode] = useState<"auto" | "manual">(goal?.goalType && goal.mode === "manual" ? "manual" : complete ? "auto" : "manual");
  const [own, setOwn] = useState<OwnNumbers>({
    calories: goal?.calories ?? null, proteinG: goal?.proteinG ?? null, carbsG: goal?.carbsG ?? null, fatG: goal?.fatG ?? null,
  });
  // A water target that is the calculator's own follows the weight, so it is not offered as a chosen one.
  const [waterMl, setWaterMl] = useState(goal?.waterMl != null && goal.waterMl !== targets?.waterMl ? goal.waterMl : null);
  const [steps, setSteps] = useState(goal?.steps ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const held = maintenanceReason(profile, today) !== null;
  const input = goalInput(draft, profile, today, goal);
  const goalOk = goalProblem(draft.goalType, null, profile) === null
    && (held || !hasTarget(draft.goalType) || (inLimits(draft.targetWeightKg, LIMITS.weightKg) && goalProblem(draft.goalType, draft.targetWeightKg, profile) === null));
  const caloriesOk = inLimits(own.calories, [800, 6000]);
  const macrosOk = inLimits(own.proteinG, [0, 500]) && inLimits(own.fatG, [0, 500]) && inLimits(own.carbsG, [0, 1500]);
  const waterOk = inLimits(waterMl, [500, 8000]);
  const stepsOk = inLimits(steps, [1000, 50000]);
  const ok = input !== null && goalOk && waterOk && stepsOk && (mode === "auto" ? complete : caloriesOk && macrosOk);

  // The plan is worked out again shortly after the last change, by the database.
  const [preview, setPreview] = useState<GoalPreview | null>(null);
  const describeRef = useRef(describe);
  describeRef.current = describe;
  const asked = input && goalOk && complete && mode === "auto" ? JSON.stringify(input) : null;
  useEffect(() => {
    setPreview(null);
    if (!asked) return;
    let stale = false;
    const timer = setTimeout(() => {
      previewGoal(JSON.parse(asked), profile)
        .then((p) => { if (!stale) { setPreview(p); setError(""); } })
        .catch((err: unknown) => { if (!stale) setError(describeRef.current(err)); });
    }, 350);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [asked, profile]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ok || !input || busy) return;
    setBusy(true);
    setError("");
    try {
      const whole = (n: number | null) => (n === null ? null : Math.round(n));
      setPlan(await setGoal(input, {
        own: mode === "manual" ? { calories: whole(own.calories), proteinG: whole(own.proteinG), carbsG: whole(own.carbsG), fatG: whole(own.fatG) } : null,
        waterMl: whole(waterMl),
        steps: whole(steps),
      }));
      toast.success(t("toasts.portalPlanSaved"));
      onDone();
    } catch (err) {
      setError(describe(err));
      setBusy(false);
    }
  };
  const refusal = preview?.targets && !preview.targets.allowed ? preview.targets.reason : null;

  return (
    <form onSubmit={save} noValidate className={`${cardClass} space-y-5`} aria-labelledby="me-goal-edit">
      <h2 id="me-goal-edit" className="text-base font-semibold text-gray-900 dark:text-white">{t("portal.goal.change")}</h2>
      <GoalPicker draft={draft} profile={profile} onChange={(part) => setDraft((d) => ({ ...d, ...part }))} />
      {hasTarget(draft.goalType) && (
        <PaceFields
          draft={draft} profile={profile} today={today} onChange={(part) => setDraft((d) => ({ ...d, ...part }))}
          savedRateKg={draft.goalType === goal?.goalType ? (goal?.weeklyRateKg ?? null) : null}
        />
      )}

      <ChoiceCards
        legend={t("portal.goal.mode")}
        columns={2}
        value={mode}
        onChange={setMode}
        choices={[
          { value: "auto", label: t("portal.goal.auto"), hint: t("portal.goal.autoHint") },
          { value: "manual", label: t("portal.goal.manual"), hint: t("portal.goal.manualHint") },
        ]}
      />
      {mode === "auto" && !complete && (
        <p role="status" className={noteClass}>
          {t("portal.plan.missing", { fields: missing.map((m) => t(`portal.missing.${m}`)).join(t("portal.listSeparator")) })}
        </p>
      )}
      {mode === "manual" && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <NumberField whole label={t("portal.food.calories")} value={own.calories} onChange={(calories) => setOwn({ ...own, calories })} error={caloriesOk ? null : t("portal.errors.calorieTarget")} />
          <NumberField whole label={t("portal.food.protein")} unit={t("portal.units.g")} value={own.proteinG} onChange={(proteinG) => setOwn({ ...own, proteinG })} error={inLimits(own.proteinG, [0, 500]) ? null : t("portal.errors.macro")} />
          <NumberField whole label={t("portal.food.carbs")} unit={t("portal.units.g")} value={own.carbsG} onChange={(carbsG) => setOwn({ ...own, carbsG })} error={inLimits(own.carbsG, [0, 1500]) ? null : t("portal.errors.carbsTarget")} />
          <NumberField whole label={t("portal.food.fat")} unit={t("portal.units.g")} value={own.fatG} onChange={(fatG) => setOwn({ ...own, fatG })} error={inLimits(own.fatG, [0, 500]) ? null : t("portal.errors.macro")} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <NumberField whole label={t("portal.goal.water")} unit={t("portal.units.ml")} value={waterMl} onChange={setWaterMl} hint={t("portal.goal.waterHint")} error={waterOk ? null : t("portal.errors.waterTarget")} />
        <NumberField whole label={t("portal.goal.steps")} value={steps} onChange={setSteps} hint={t("portal.goal.stepsHint")} error={stepsOk ? null : t("portal.errors.stepsTarget")} />
      </div>

      {refusal && <p role="status" className={noteClass}>{t(`portal.errors.${refusal}`)}</p>}
      {mode === "auto" && preview?.targets?.allowed && (
        <div role="status" className="space-y-4 border-t border-gray-200 pt-4 dark:border-gray-700">
          <TargetFigures {...preview.targets} waterMl={waterMl ?? preview.targets.waterMl} units={profile.units} />
          <PlanBreakdown targets={preview.targets} projectedDate={preview.projectedDate} units={profile.units} />
        </div>
      )}
      <HealthDisclaimer />
      {error && <p role="alert" className={errorClass}>{error}</p>}
      <div className="flex gap-3">
        <button type="submit" className={primaryButton} disabled={!ok || busy || refusal !== null}>{busy ? t("portal.saving") : t("portal.goal.save")}</button>
        <button type="button" className={linkButton} onClick={onDone}>{t("portal.cancel")}</button>
      </div>
    </form>
  );
}

/** How many days a week the person wants to train: what the weekly goal and its XP count. */
function WeeklyWorkouts() {
  const { t } = useTranslation();
  const { plan, refreshPlan } = usePortal();
  const describe = usePortalError();
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    setBusy(true);
    try {
      await setWeeklyWorkouts(Number(value));
      toast.success(t("toasts.portalSaved"));
      refreshPlan();
    } catch (err) {
      toast.error(describe(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={t("portal.weekly.title")}>
      <label>
        <span className={labelClass}>{t("portal.weekly.label")}</span>
        <select className={`${inputClass} max-w-xs`} value={plan.goal?.weeklyWorkouts ?? ""} disabled={busy} onChange={(e) => e.target.value && void save(e.target.value)}>
          {plan.goal?.weeklyWorkouts == null && <option value="">{t("portal.weekly.default")}</option>}
          {Array.from({ length: 14 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{t("portal.weekly.value", { count: n })}</option>)}
        </select>
      </label>
      <p className={`mt-2 ${mutedClass}`}>{t("portal.weekly.hint")}</p>
    </Card>
  );
}
