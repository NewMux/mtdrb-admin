// Formatting shared by the member's Goals & progress and Training log sections.
import type { TFunction } from "i18next";
import { refusalKey } from "../../api/memberGoals";

/** A calendar day (YYYY-MM-DD) as a local date, so it never shifts a day in another zone. */
export function dayToDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function formatDay(day: string | null | undefined, language: string): string {
  if (!day) return "";
  return new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(dayToDate(day));
}

export function formatNumber(value: number | null | undefined, language: string, digits = 1): string {
  if (value === null || value === undefined) return "";
  return new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value);
}

/** Today in the browser's calendar, as YYYY-MM-DD. */
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function shiftDay(day: string, days: number): string {
  const d = dayToDate(day);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "" -> null, otherwise the number typed (or null when it is not one). */
export function parseOptionalNumber(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** The reader's language for a refusal the database words in English; the message itself otherwise. */
export function describeError(error: unknown, t: TFunction): string {
  const known = refusalKey(error);
  if (known) return t(known.key, known.values);
  return error instanceof Error && error.message ? error.message : t("toasts.unknownError");
}

export const STATUS_STYLES: Record<string, string> = {
  on_track: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
  ahead: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
  reached: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
  steady: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
  behind: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  drifting: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  moving_away: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  not_enough_data: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
};

export const inputClass =
  "w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500";
export const labelClass = "block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1";
export const primaryButton =
  "rounded-xl bg-sky-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-800 disabled:opacity-50";
export const secondaryButton =
  "rounded-xl border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-white disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700";
