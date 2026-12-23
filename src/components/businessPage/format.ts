import type { TFunction } from "i18next";
import { formatMoney } from "../../utils/formatMoney";

/** Dates and money in the reader's language, always with the digits a phone keypad has. */
export const pageLocale = (language: string): string => (language === "ar" ? "ar-BH-u-nu-latn" : "en-GB");

/** How long a plan lasts: "1 month", "3 months", "1 year", "10 days". */
export function planLength(days: number, t: TFunction): string {
  if (days <= 0) return "";
  if (days >= 365 && days <= 366) return t("businessPage.length.years", { count: 1 });
  if (days === 31 || days % 30 === 0) return t("businessPage.length.months", { count: Math.round(days / 30) });
  if (days % 7 === 0) return t("businessPage.length.weeks", { count: days / 7 });
  return t("businessPage.length.days", { count: days });
}

/** A price without needless zeros: "BHD 30", "BHD 12.500". */
export function pagePrice(amount: number, currency: string | null, language: string): string {
  if (!currency) return new Intl.NumberFormat(pageLocale(language)).format(amount);
  const whole = Number.isInteger(amount);
  try {
    return new Intl.NumberFormat(pageLocale(language), {
      style: "currency", currency, currencyDisplay: "code", ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    }).format(amount);
  } catch {
    return formatMoney(amount, currency, pageLocale(language));
  }
}

export const dayName = (instant: string | Date, language: string, timeZone: string): string =>
  new Intl.DateTimeFormat(pageLocale(language), { weekday: "long", day: "numeric", month: "long", timeZone }).format(new Date(instant));

export const clockTime = (instant: string, language: string, timeZone: string): string =>
  new Intl.DateTimeFormat(pageLocale(language), { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).format(new Date(instant));

/** "06:00" as the reader's language writes it. */
export const wallTime = (time: string, language: string): string =>
  new Intl.DateTimeFormat(pageLocale(language), { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC" }).format(new Date(`2026-01-04T${time}:00Z`));

/** The name of a day of the week, 0 for Sunday. */
export const weekDay = (index: number, language: string): string =>
  new Intl.DateTimeFormat(pageLocale(language), { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 4 + index)));
