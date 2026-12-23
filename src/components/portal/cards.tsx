import React, { useId } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FiLock } from "react-icons/fi";
import type { GoalProgress } from "../../api/portal";
import type { Units } from "../../utils/bodyUnits";
import { STATUS_STYLES } from "../members/goalFormat";
import { useBodyFormat, usePortal } from "./portalContext";
import { cardClass, headingClass, mutedClass, noteClass } from "./styles";

export function Card({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cardClass}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className={headingClass}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * Why new entries can't be added. No price and no link to buy: tracking is only sold inside
 * the iPhone app. Free days somebody has earned are theirs to start, though.
 */
export function LockedNote() {
  const { t } = useTranslation();
  const { savedDays } = usePortal().tracking;
  return (
    <div className={`${noteClass} flex items-start gap-2 text-start`}>
      <FiLock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div>
        <p>{t("portal.errors.trackingLocked")}</p>
        {savedDays > 0 && (
          <p className="mt-1">
            {t("portal.friends.saved", { count: savedDays })}{" "}
            <Link to="/me/account" className="font-medium underline underline-offset-2">{t("portal.friends.useThem")}</Link>
          </p>
        )}
      </div>
    </div>
  );
}

/** How much of a target a day holds. Says the figures; going over is neither good nor bad here. */
export function TargetBar({ label, value, target, format }: {
  label: string; value: number; target: number | null; format: (value: number) => string;
}) {
  const { t } = useTranslation();
  const text = target ? t("portal.today.ofTarget", { value: format(value), target: format(target) }) : format(value);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-gray-700 dark:text-gray-300">{label}</span>
        <span className="font-medium text-gray-900 dark:text-white">{text}</span>
      </div>
      {target ? (
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" aria-hidden="true">
          <div className="h-full rounded-full bg-blue-600 dark:bg-blue-500" style={{ width: `${Math.min(100, (value / target) * 100)}%` }} />
        </div>
      ) : null}
    </div>
  );
}

/** Start, trend and target, with how it is going. The figures are shown, never cheered (App Store and health rules). */
export function GoalProgressView({ progress, units }: { progress: GoalProgress; units: Units }) {
  const { t } = useTranslation();
  const format = useBodyFormat(units);
  const figures = [
    { label: t("portal.progress.start"), value: progress.startKg },
    { label: progress.fromWeighIns ? t("portal.progress.trend") : t("portal.progress.current"), value: progress.currentKg },
    { label: t("portal.progress.target"), value: progress.targetKg },
  ].filter((f): f is { label: string; value: number } => f.value !== null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-gray-900 dark:text-white">{t(`memberGoals.customerTypes.${progress.goalType}`)}</span>
        {progress.status && (
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[progress.status]}`}>
            {t(`memberGoals.customerStatus.${progress.status}`)}
          </span>
        )}
      </div>
      {figures.length > 0 && (
        <dl className="grid grid-cols-3 gap-3">
          {figures.map((f) => (
            <div key={f.label}>
              <dt className={mutedClass}>{f.label}</dt>
              <dd className="text-lg font-semibold text-gray-900 dark:text-white">{format.weight(f.value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {progress.targetKg !== null && progress.percent !== null && (
        <div
          role="progressbar"
          aria-label={t("portal.progress.label")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.percent}
          className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700"
        >
          <div className="h-full rounded-full bg-blue-600 dark:bg-blue-500" style={{ width: `${progress.percent}%` }} />
        </div>
      )}
      <ul className={`space-y-1 ${mutedClass}`}>
        {progress.actualRateKg !== null && <li>{t("portal.progress.rate", { weight: format.weightChange(progress.actualRateKg, 2) })}</li>}
        {progress.projectedDate && <li>{t("portal.progress.projected", { date: format.day(progress.projectedDate) })}</li>}
        {progress.status === "not_enough_data" && <li>{t("portal.progress.needWeighIns")}</li>}
      </ul>
    </div>
  );
}
