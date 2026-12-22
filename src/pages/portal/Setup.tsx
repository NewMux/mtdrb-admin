import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { previewGoal, saveProfile, setGoal, type FitnessProfile, type GoalPreview } from "../../api/portal";
import { goalProblem, inLimits, LIMITS, maintenanceReason, setupSteps, type SetupStep } from "../../utils/customerPlan";
import { AboutFields, ActivityFields, GoalPicker, PaceFields, TrainingFields } from "../../components/portal/ProfileFields";
import { aboutProblems, goalInput, type GoalDraft } from "../../components/portal/setupDraft";
import { HealthDisclaimer, PlanBreakdown, TargetFigures } from "../../components/portal/PlanBreakdown";
import { usePortal, usePortalError } from "../../components/portal/portalContext";
import { cardClass, errorClass, linkButton, mutedClass, noteClass, primaryButton, secondaryButton } from "../../components/portal/styles";

/**
 * First-run set-up at /me/setup: about you, activity, goal, target and pace,
 * training, then the plan the database works out (portal_goal_preview, which writes
 * nothing). Nothing is saved until the end, and every question can be left empty:
 * the plan step then says what is missing for calorie targets instead of guessing.
 * It can be opened again later from the home screen's "finish your plan".
 */
export default function Setup() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { plan, setPlan, today } = usePortal();
  const describe = usePortalError();

  const [profile, setProfile] = useState<FitnessProfile>(plan.profile);
  const [goal, setGoalDraft] = useState<GoalDraft>({
    goalType: plan.goal?.goalType ?? null,
    targetWeightKg: plan.goal?.targetWeightKg ?? null,
    weeklyRateKg: plan.goal?.weeklyRateKg ?? null,
  });
  const [step, setStep] = useState<SetupStep>("welcome");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<GoalPreview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [attempt, setAttempt] = useState(0);

  const steps = setupSteps(goal.goalType);
  const index = steps.indexOf(step);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstStep = useRef(true);

  // A screen reader hears the new step, and a phone starts it from the top.
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    heading.current?.focus();
    window.scrollTo?.({ top: 0 });
  }, [step]);

  const input = goalInput(goal, profile, today, plan.goal);
  const latest = useRef({ input, profile });
  latest.current = { input, profile };
  useEffect(() => {
    if (step !== "plan") return;
    let stale = false;
    setPreview(null);
    setPreviewError("");
    const { input: asked, profile: about } = latest.current;
    if (!asked) return;
    previewGoal(asked, about)
      .then((result) => {
        if (!stale) setPreview(result);
      })
      .catch((err: unknown) => {
        if (!stale) setPreviewError(describe(err));
      });
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked once each time the step opens or is retried
  }, [step, attempt]);

  const held = maintenanceReason(profile, today) !== null;
  const blocked: Partial<Record<SetupStep, boolean>> = {
    about: Object.keys(aboutProblems(profile, today)).length > 0,
    goal: goalProblem(goal.goalType, null, profile) === "underweight",
    pace: !held && (!inLimits(goal.targetWeightKg, LIMITS.weightKg) || goalProblem(goal.goalType, goal.targetWeightKg, profile) !== null),
    training: !inLimits(profile.sessionMinutes, LIMITS.sessionMinutes),
  };

  const move = (by: 1 | -1) => {
    setError("");
    setStep(steps[Math.min(steps.length - 1, Math.max(0, index + by))]);
  };

  /** `withGoal` false: "skip for now" and finishing without a goal save only the profile. */
  const finish = async (withGoal: boolean) => {
    setSaving(true);
    setError("");
    try {
      let result = await saveProfile(profile);
      if (withGoal && input) {
        // Set-up can be run again later: what it does not ask about is kept.
        const before = plan.goal;
        const ownWater = before?.waterMl != null && before.waterMl !== plan.targets?.waterMl ? before.waterMl : null;
        const ownNumbers = before?.mode === "manual" ? before : { calories: null, proteinG: null, carbsG: null, fatG: null };
        result = await setGoal(input, {
          // Without the five figures the calculator needs, the goal is kept with no numbers of ours.
          own: result.missing.length > 0
            ? { calories: ownNumbers.calories, proteinG: ownNumbers.proteinG, carbsG: ownNumbers.carbsG, fatG: ownNumbers.fatG }
            : null,
          waterMl: ownWater,
          steps: before?.steps ?? null,
        });
      }
      setPlan(result);
      toast.success(withGoal && input ? t("toasts.portalPlanSaved") : t("toasts.portalProfileSaved"));
      navigate("/me", { replace: true });
    } catch (err) {
      setError(describe(err));
      setSaving(false);
    }
  };

  const change = (part: Partial<FitnessProfile>) => setProfile((p) => ({ ...p, ...part }));
  const changeGoal = (part: Partial<GoalDraft>) => setGoalDraft((g) => ({ ...g, ...part }));

  let title: string;
  let hint: string | null = null;
  let body: React.ReactNode;
  switch (step) {
    case "welcome":
      title = t("portal.setup.welcomeTitle");
      hint = t("portal.setup.welcomeBody");
      body = (
        <ul className="list-disc space-y-1 ps-5 text-sm text-gray-700 dark:text-gray-300">
          <li>{t("portal.setup.welcomeTime")}</li>
          <li>{t("portal.setup.welcomeSkip")}</li>
          <li>{t("portal.setup.welcomePrivate")}</li>
        </ul>
      );
      break;
    case "about":
      title = t("portal.about.title");
      hint = t("portal.about.hint");
      body = <AboutFields profile={profile} onChange={change} today={today} />;
      break;
    case "activity":
      title = t("portal.activity.title");
      hint = t("portal.activity.hint");
      body = <ActivityFields profile={profile} onChange={change} hideLegend />;
      break;
    case "goal":
      title = t("portal.goal.title");
      hint = t("portal.goal.hint");
      body = <GoalPicker draft={goal} profile={profile} onChange={changeGoal} hideLegend />;
      break;
    case "pace":
      title = t("portal.goal.paceTitle");
      body = (
        <PaceFields
          draft={goal} profile={profile} today={today} onChange={changeGoal}
          savedRateKg={goal.goalType === plan.goal?.goalType ? (plan.goal?.weeklyRateKg ?? null) : null}
        />
      );
      break;
    case "training":
      title = t("portal.training.title");
      hint = t("portal.training.hint");
      body = <TrainingFields profile={profile} onChange={change} />;
      break;
    case "plan":
      title = t("portal.plan.title");
      if (!input) {
        body = <p className={noteClass}>{t("portal.plan.noGoal")}</p>;
      } else if (previewError) {
        body = (
          <div className="space-y-3">
            <p role="alert" className={errorClass}>{previewError}</p>
            <button type="button" className={secondaryButton} onClick={() => setAttempt((n) => n + 1)}>{t("portal.retry")}</button>
          </div>
        );
      } else if (!preview) {
        body = <p role="status" className={mutedClass}>{t("portal.plan.working")}</p>;
      } else if (!preview.targets) {
        body = (
          <div className="space-y-2">
            <p className={noteClass}>
              {t("portal.plan.missing", { fields: preview.missing.map((m) => t(`portal.missing.${m}`)).join(t("portal.listSeparator")) })}
            </p>
            <button type="button" className={linkButton} onClick={() => setStep(preview.missing.every((m) => m === "activity_level") ? "activity" : "about")}>
              {t("portal.plan.addMissing")}
            </button>
          </div>
        );
      } else if (!preview.targets.allowed) {
        body = (
          <div className="space-y-2">
            <p className={noteClass}>{t(`portal.errors.${preview.targets.reason ?? "generic"}`)}</p>
            <button type="button" className={linkButton} onClick={() => setStep("goal")}>{t("portal.plan.changeGoal")}</button>
          </div>
        );
      } else {
        const { targets } = preview;
        body = (
          <div className="space-y-4">
            <p className={mutedClass}>{t("portal.plan.forGoal", { goal: t(`memberGoals.customerTypes.${input.goalType}`) })}</p>
            <TargetFigures {...targets} units={profile.units} />
            <PlanBreakdown targets={targets} projectedDate={preview.projectedDate} units={profile.units} open />
            <HealthDisclaimer />
          </div>
        );
      }
      break;
  }

  const last = step === "plan";
  const refused = last && preview?.targets?.allowed === false;
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <div
          role="progressbar"
          aria-label={t("portal.setup.progress")}
          aria-valuemin={1}
          aria-valuemax={steps.length}
          aria-valuenow={index + 1}
          aria-valuetext={t("portal.setup.stepOf", { step: index + 1, total: steps.length })}
          className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700"
        >
          <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
        </div>
        <p className="mt-2 text-xs text-gray-600 dark:text-gray-400" aria-hidden="true">
          {t("portal.setup.stepOf", { step: index + 1, total: steps.length })}
        </p>
      </div>

      <form
        className={`${cardClass} space-y-5`}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (blocked[step] || saving) return;
          if (last) void finish(true);
          else move(1);
        }}
      >
        <div>
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold text-gray-900 focus:outline-none dark:text-white">{title}</h1>
          {hint && <p className={`mt-1 ${mutedClass}`}>{hint}</p>}
        </div>
        {body}
        {error && <p role="alert" className={errorClass}>{error}</p>}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {index > 0 && (
            <button type="button" className={secondaryButton} onClick={() => move(-1)} disabled={saving}>{t("portal.setup.back")}</button>
          )}
          <button
            type="submit"
            className={`${primaryButton} ms-auto`}
            disabled={saving || blocked[step] === true || refused || (last && input !== null && !preview)}
          >
            {saving ? t("portal.saving") : last ? t("portal.setup.finish") : step === "welcome" ? t("portal.setup.start") : t("portal.setup.next")}
          </button>
        </div>
      </form>

      {/* On the last step only when the plan can't be saved as it is. */}
      {!blocked[step] && (!last || previewError !== "" || refused) && (
        <p className="text-center">
          <button type="button" className={linkButton} disabled={saving} onClick={() => void finish(false)}>{t("portal.setup.skip")}</button>
        </p>
      )}
    </div>
  );
}
