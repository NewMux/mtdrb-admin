import React, { Suspense, lazy, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiCheckCircle } from "react-icons/fi";
import {
  checkIn, decideCheckin, fetchDay, fetchProgress, fetchWeek, fetchWeightTrend, levelFor, undoCheckIn, type WeekCheckin, type WeekSummary,
} from "../../api/portal";
import { useRemoteData } from "../../hooks/useRemoteData";
import { shiftDay } from "../../components/members/goalFormat";
import Loadable from "../../components/portal/Loadable";
import LogWeightForm from "../../components/portal/LogWeightForm";
import WaterButtons from "../../components/portal/WaterButtons";
import { Card, GoalProgressView, LockedNote, TargetBar } from "../../components/portal/cards";
import { HealthDisclaimer } from "../../components/portal/PlanBreakdown";
import { mondayOf, useBodyFormat, usePortal, usePortalError } from "../../components/portal/portalContext";
import { linkButton, mutedClass, noteClass, primaryButton, secondaryButton } from "../../components/portal/styles";

// The charting library arrives with the first chart, not with the page.
const WeightChart = lazy(() => import("../../components/portal/WeightChart"));

/** Home of the customer area (/me): today, the goal, the weight trend, the week and progress. */
export default function Home() {
  const { t } = useTranslation();
  const { plan, refreshPlan, tracking, today } = usePortal();
  const units = plan.profile.units;
  const format = useBodyFormat(units);

  const day = useRemoteData(() => fetchDay(today), [today]);
  const trend = useRemoteData(() => fetchWeightTrend(shiftDay(today, -89), today), [today]);
  const thisWeek = useRemoteData(() => fetchWeek(mondayOf(today)), [today]);
  const lastWeek = useRemoteData(() => fetchWeek(shiftDay(mondayOf(today), -7)), [today]);

  const weighed = () => {
    day.refresh();
    trend.refresh();
    thisWeek.refresh();
    refreshPlan(); // the goal's progress and any targets worked out again for the new weight
  };

  const needsPlan = !plan.goal?.goalType || plan.missing.length > 0;
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold text-gray-900 dark:text-white">{t("portal.nav.home")}</h1>
      {!tracking.unlocked && <LockedNote />}

      {needsPlan && (
        <Card title={t("portal.home.finishTitle")}>
          <p className={`mb-3 ${mutedClass}`}>{t("portal.home.finishBody")}</p>
          <Link to="/me/setup" className={primaryButton}>{t("portal.home.finishButton")}</Link>
        </Card>
      )}

      <Card title={t("portal.today.title")} action={<Link to="/me/log" className={linkButton}>{t("portal.today.openLog")}</Link>}>
        <Loadable state={day}>
          {(d) => (
            <div className="space-y-4">
              <TargetBar label={t("portal.food.calories")} value={d.eaten.calories} target={d.calorieTarget} format={format.calories} />
              <div className="grid gap-4 sm:grid-cols-3">
                <TargetBar label={t("portal.food.protein")} value={d.eaten.proteinG} target={d.proteinTargetG} format={format.grams} />
                <TargetBar label={t("portal.food.carbs")} value={d.eaten.carbsG} target={d.carbsTargetG} format={format.grams} />
                <TargetBar label={t("portal.food.fat")} value={d.eaten.fatG} target={d.fatTargetG} format={format.grams} />
              </div>
              <TargetBar label={t("portal.water.title")} value={d.waterMl} target={d.waterTargetMl} format={format.litres} />
              {tracking.unlocked && <WaterButtons day={today} ownMl={d.waterMl - d.waterFoodMl} onSaved={() => { day.refresh(); thisWeek.refresh(); }} />}
              {d.health.steps !== null && <TargetBar label={t("watch.steps")} value={d.health.steps} target={d.stepsTarget} format={format.number} />}
              {d.calorieTarget !== null && <HealthDisclaimer />}
            </div>
          )}
        </Loadable>
      </Card>

      {plan.progress && (
        <Card title={t("portal.progress.title")} action={<Link to="/me/goal" className={linkButton}>{t("portal.progress.edit")}</Link>}>
          <GoalProgressView progress={plan.progress} units={units} />
        </Card>
      )}

      <Card title={t("portal.weight.title")}>
        <div className="space-y-4">
          <Loadable state={trend}>
            {(w) =>
              w.trend.length > 1 ? (
                <Suspense fallback={<div className="h-56" />}>
                  <WeightChart data={w} units={units} targetKg={plan.goal?.targetWeightKg ?? null} />
                </Suspense>
              ) : (
                <p className={mutedClass}>{t("portal.weight.empty")}</p>
              )
            }
          </Loadable>
          {tracking.unlocked && day.data && (
            <LogWeightForm
              key={`${day.data.day}-${day.data.weightKg}-${day.data.bodyFatPct}-${units}`}
              day={today} weightKg={day.data.weightKg} bodyFatPct={day.data.bodyFatPct} units={units} onSaved={weighed}
            />
          )}
        </div>
      </Card>

      {lastWeek.data?.checkin && (
        <WeekCheckinCard
          checkin={lastWeek.data.checkin}
          onAnswered={() => {
            lastWeek.refresh();
            day.refresh();
            refreshPlan();
          }}
        />
      )}

      <Card title={t("portal.week.title")}>
        <Loadable state={thisWeek}>{(w) => <WeekFigures week={w} />}</Loadable>
      </Card>

      <ProgressCard onChanged={thisWeek.refresh} />
    </div>
  );
}

function WeekFigures({ week }: { week: WeekSummary }) {
  const { t } = useTranslation();
  const { plan } = usePortal();
  const format = useBodyFormat(plan.profile.units);
  const none = t("portal.notYet");
  const figures = [
    { label: t("portal.week.active"), value: format.number(week.workouts.activeDays) },
    { label: t("portal.week.foodDays"), value: format.number(week.food.daysLogged) },
    { label: t("portal.week.avgCalories"), value: week.food.avgCalories === null ? none : format.calories(week.food.avgCalories) },
    { label: t("portal.week.avgProtein"), value: week.food.avgProteinG === null ? none : format.grams(week.food.avgProteinG) },
    { label: t("portal.week.weightChange"), value: week.weight.changeKg === null ? none : format.weightChange(week.weight.changeKg, 2) },
    { label: t("portal.week.avgWater"), value: week.water.avgMl === null ? none : format.litres(week.water.avgMl) },
    // Only for somebody whose watch or iPhone counts them.
    ...(week.avgSteps === null ? [] : [{ label: t("portal.week.avgSteps"), value: format.number(week.avgSteps) }]),
  ];
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {figures.map((f) => (
          <div key={f.label}>
            <dt className={mutedClass}>{f.label}</dt>
            <dd className="text-lg font-semibold text-gray-900 dark:text-white">{f.value}</dd>
          </div>
        ))}
      </dl>
      {week.records.length > 0 && (
        <p className={mutedClass}>{t("portal.week.records", { names: week.records.map((r) => r.exercise).join(t("portal.listSeparator")) })}</p>
      )}
    </div>
  );
}

/** Last week's check-in: what the person's own log suggests, and a choice. Declining changes nothing. */
function WeekCheckinCard({ checkin, onAnswered }: { checkin: WeekCheckin; onAnswered: () => void }) {
  const { t } = useTranslation();
  const { plan } = usePortal();
  const format = useBodyFormat(plan.profile.units);
  const describe = usePortalError();
  const [busy, setBusy] = useState(false);

  const answer = async (accept: boolean) => {
    setBusy(true);
    try {
      await decideCheckin(checkin.weekStart, accept);
      toast.success(accept ? t("toasts.portalTargetsUpdated") : t("toasts.portalTargetsKept"));
      onAnswered();
    } catch (err) {
      toast.error(describe(err));
    } finally {
      setBusy(false);
    }
  };

  let body: React.ReactNode;
  if (checkin.decided) {
    body = <p className={mutedClass}>{checkin.accepted ? t("portal.checkin.accepted") : t("portal.checkin.declined")}</p>;
  } else if (!checkin.available || checkin.suggestedCalories === null) {
    const known = ["no_goal", "profile_incomplete", "not_enough_food_days", "not_enough_weigh_ins", "implausible"];
    body = <p className={mutedClass}>{t(`portal.checkin.reasons.${known.includes(checkin.reason ?? "") ? checkin.reason : "implausible"}`)}</p>;
  } else if (!checkin.suggestChange) {
    body = <p className={mutedClass}>{t("portal.checkin.fits", { tdee: format.calories(checkin.estimatedTdee ?? 0) })}</p>;
  } else {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-gray-800 dark:text-gray-200">{t("portal.checkin.estimate", { tdee: format.calories(checkin.estimatedTdee ?? 0) })}</p>
        <p className={noteClass}>
          {checkin.currentCalories === null
            ? t("portal.checkin.suggestNew", { calories: format.calories(checkin.suggestedCalories) })
            : t("portal.checkin.suggest", { from: format.calories(checkin.currentCalories), to: format.calories(checkin.suggestedCalories) })}
        </p>
        {checkin.proteinG !== null && checkin.carbsG !== null && checkin.fatG !== null && (
          <p className={mutedClass}>
            {t("portal.checkin.macros", { protein: format.grams(checkin.proteinG), carbs: format.grams(checkin.carbsG), fat: format.grams(checkin.fatG) })}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <button type="button" className={primaryButton} disabled={busy} onClick={() => void answer(true)}>{t("portal.checkin.accept")}</button>
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => void answer(false)}>{t("portal.checkin.decline")}</button>
        </div>
        <HealthDisclaimer />
      </div>
    );
  }
  return <Card title={t("portal.checkin.title")}>{body}</Card>;
}

/** Streak, level and the free daily check-in: they reward showing up, never eating less or losing weight. */
function ProgressCard({ onChanged }: { onChanged: () => void }) {
  const { t } = useTranslation();
  const { tracking, refreshTracking, today } = usePortal();
  const format = useBodyFormat("metric");
  const describe = usePortalError();
  const progress = useRemoteData(() => fetchProgress(today), [today]);
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    setBusy(true);
    try {
      await (tracking.checkedInToday ? undoCheckIn(today) : checkIn(today));
      refreshTracking();
      progress.refresh();
      onChanged();
    } catch (err) {
      toast.error(describe(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t("portal.streak.title")}>
      <Loadable state={progress}>
        {(p) => {
          const level = levelFor(p.seasonXp);
          return (
            <div className="space-y-4">
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: t("portal.streak.streak"), value: t("portal.streak.days", { count: p.streak }) },
                  { label: t("portal.streak.workouts"), value: p.weeklyGoal
                    ? t("portal.today.ofTarget", { value: format.number(p.weekWorkouts), target: format.number(p.weeklyGoal) })
                    : format.number(p.weekWorkouts) },
                  { label: t("portal.streak.level"), value: t(`portal.streak.levels.${level.key}`) },
                  { label: t("portal.streak.badges"), value: format.number(p.badges) },
                ].map((f) => (
                  <div key={f.label}>
                    <dt className={mutedClass}>{f.label}</dt>
                    <dd className="text-lg font-semibold text-gray-900 dark:text-white">{f.value}</dd>
                  </div>
                ))}
              </dl>
              <p className={mutedClass}>
                {level.next === null
                  ? t("portal.streak.xp", { xp: format.number(p.seasonXp) })
                  : t("portal.streak.xpNext", { xp: format.number(p.seasonXp), left: format.number(level.next - p.seasonXp) })}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className={tracking.checkedInToday ? secondaryButton : primaryButton} disabled={busy} onClick={() => void toggle()}>
                  <FiCheckCircle className="h-4 w-4" aria-hidden="true" />
                  {tracking.checkedInToday ? t("portal.streak.undo") : t("portal.streak.checkIn")}
                </button>
                <p className={`${mutedClass} min-w-[12rem] flex-1`}>{t("portal.streak.checkInHint")}</p>
              </div>
            </div>
          );
        }}
      </Loadable>
    </Card>
  );
}
