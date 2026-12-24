import { useOutletContext } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { CustomerPlan, TrackingStatus } from "../../api/portal";
import { PortalError, portalErrorKey } from "../../api/portal";
import { lengthInUnits, weightInUnits, type Units } from "../../utils/bodyUnits";
import { problemText } from "../../utils/problem";
import { isRefusal } from "../../utils/problemReport";
import { dayToDate, formatDay, formatNumber, shiftDay } from "../members/goalFormat";

/** What PortalLayout loads once for every screen under /me. */
export interface PortalContextValue {
  plan: CustomerPlan;
  /** Shows a plan a save just returned, without asking again. */
  setPlan: (plan: CustomerPlan) => void;
  refreshPlan: () => void;
  tracking: TrackingStatus;
  refreshTracking: () => void;
  /** Today in the browser's calendar (YYYY-MM-DD). */
  today: string;
}

export const usePortal = (): PortalContextValue => useOutletContext<PortalContextValue>();

/** Figures in the reader's language and the person's own units. */
export function useBodyFormat(units: Units) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const imperial = units === "imperial";
  const signed = (value: number, text: string) => (value > 0 ? `+${text}` : text);
  const weight = (kg: number, digits = 1) => {
    const value = formatNumber(weightInUnits(kg, units, digits), language, digits);
    return imperial ? t("portal.units.lbValue", { value }) : t("portal.units.kgValue", { value });
  };
  const length = (cm: number) => {
    const value = formatNumber(lengthInUnits(cm, units), language);
    return imperial ? t("portal.units.inValue", { value }) : t("portal.units.cmValue", { value });
  };
  return {
    language,
    number: (value: number, digits = 0) => formatNumber(value, language, digits),
    calories: (value: number) => t("portal.units.kcalValue", { value: formatNumber(value, language, 0) }),
    grams: (value: number) => t("portal.units.gValue", { value: formatNumber(value, language, 0) }),
    litres: (ml: number) => t("portal.units.litresValue", { value: formatNumber(ml / 1000, language, 2) }),
    weight,
    weightChange: (kg: number, digits = 1) => signed(weightInUnits(kg, units, digits), weight(kg, digits)),
    length,
    lengthChange: (cm: number) => signed(lengthInUnits(cm, units), length(cm)),
    day: (day: string | null) => formatDay(day, language),
    /** The reader's own calendar day of a moment (the database's timestamps are in UTC). */
    dayOf: (iso: string) => new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(new Date(iso)),
    time: (iso: string) =>
      new Intl.DateTimeFormat(language, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso)),
  };
}

/** The Monday of a day's week, as the database counts weeks. */
export const mondayOf = (day: string): string => shiftDay(day, -((dayToDate(day).getDay() + 6) % 7));

/** A failed call in the reader's language (see KNOWN_REFUSALS). */
export function usePortalError(): (error: unknown) => string {
  const { t, i18n } = useTranslation();
  return (error) => {
    const key = portalErrorKey(error);
    if (key) return t(key);
    // A refusal that has no words here is in English: only an English reader is shown it.
    if (error instanceof PortalError && isRefusal(error.code ?? "", error.message) && i18n.language !== "ar") return error.message;
    return problemText(error, t("portal.errors.generic"));
  };
}
