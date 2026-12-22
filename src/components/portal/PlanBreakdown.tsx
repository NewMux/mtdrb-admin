import React from "react";
import { useTranslation } from "react-i18next";
import type { Targets } from "../../api/portal";
import type { Units } from "../../utils/bodyUnits";
import { useBodyFormat } from "./portalContext";
import { mutedClass, noteClass } from "./styles";

/** Shown wherever calorie or macro targets are, in both apps. */
export function HealthDisclaimer() {
  const { t } = useTranslation();
  return <p className="text-xs text-gray-600 dark:text-gray-400">{t("portal.disclaimer")}</p>;
}

/** Calories first, then the macros and water beside each other. */
export function TargetFigures({ calories, proteinG, carbsG, fatG, waterMl, units }: {
  calories: number | null; proteinG: number | null; carbsG: number | null; fatG: number | null; waterMl: number | null; units: Units;
}) {
  const { t } = useTranslation();
  const format = useBodyFormat(units);
  const none = t("portal.notSet");
  const figures = [
    { label: t("portal.food.protein"), value: proteinG === null ? none : format.grams(proteinG) },
    { label: t("portal.food.carbs"), value: carbsG === null ? none : format.grams(carbsG) },
    { label: t("portal.food.fat"), value: fatG === null ? none : format.grams(fatG) },
    { label: t("portal.water.title"), value: waterMl === null ? none : format.litres(waterMl) },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div className="col-span-2 sm:col-span-4">
        <dt className={mutedClass}>{t("portal.plan.dailyCalories")}</dt>
        <dd className="text-3xl font-semibold text-gray-900 dark:text-white">{calories === null ? none : format.calories(calories)}</dd>
      </div>
      {figures.map((f) => (
        <div key={f.label}>
          <dt className={mutedClass}>{f.label}</dt>
          <dd className="text-lg font-semibold text-gray-900 dark:text-white">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** How the calculator got there, in plain words, with the safe limits it applied. */
export function PlanBreakdown({ targets, projectedDate, units, open }: {
  targets: Targets; projectedDate?: string | null; units: Units; open?: boolean;
}) {
  const { t } = useTranslation();
  const format = useBodyFormat(units);
  const notes: string[] = [];
  if (targets.maintenanceReason) notes.push(targets.maintenanceReason === "under_18" ? t("portal.goal.under18") : t("portal.goal.pregnant"));
  if (targets.rateCapped || targets.deficitCapped || targets.surplusCapped) notes.push(t("portal.plan.paceCapped"));
  if (targets.floorApplied) notes.push(t("portal.plan.floorApplied"));

  return (
    <div className="space-y-3">
      {notes.map((note) => <p key={note} className={noteClass}>{note}</p>)}
      {projectedDate && targets.weeksToTarget !== null && (
        <p className="text-sm text-gray-800 dark:text-gray-200">
          {t("portal.plan.projected", { count: targets.weeksToTarget, date: format.day(projectedDate), rate: format.weight(targets.weeklyRateKg, 2) })}
        </p>
      )}
      <details open={open} className="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
        <summary className="cursor-pointer text-sm font-medium text-gray-900 dark:text-white">{t("portal.plan.how")}</summary>
        <ol className="mt-3 space-y-2 text-sm text-gray-700 dark:text-gray-300">
          <li>{t("portal.plan.bmr", { value: format.calories(targets.bmr) })}</li>
          <li>{t("portal.plan.tdee", { value: format.calories(targets.tdee) })}</li>
          <li>
            {targets.adjustment < 0
              ? t("portal.plan.deficit", { value: format.calories(-targets.adjustment) })
              : targets.adjustment > 0
                ? t("portal.plan.surplus", { value: format.calories(targets.adjustment) })
                : t("portal.plan.maintenance")}
          </li>
          <li>{t("portal.plan.macros")}</li>
        </ol>
      </details>
    </div>
  );
}
