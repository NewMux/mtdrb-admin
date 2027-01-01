/** A calendar day ("2026-12-23") in words. It has no time zone of its own, so none may move it. */
export const showDay = (day: string, language: string, dateStyle: "full" | "medium" = "medium"): string => {
  const date = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(language, { dateStyle, timeZone: "UTC" }).format(date);
};

/** When something happened, in words, on the business's clock. */
export const showInstant = (instant: string | number, language: string, timeZone: string, timeStyle?: "short"): string => {
  const date = new Date(instant);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle, timeZone }).format(date);
};

/** The time something starts, on the business's clock. */
export const showTime = (instant: string, language: string, timeZone: string): string => {
  const date = new Date(instant);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(language, { timeStyle: "short", timeZone }).format(date);
};

/**
 * A phone number or an email address inside a sentence: on an Arabic line the plus would jump to
 * its other end, and a date after an address would be pulled apart.
 */
export const ltr = (text: string): string => `\u2066${text}\u2069`;
