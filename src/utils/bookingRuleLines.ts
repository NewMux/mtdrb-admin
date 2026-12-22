import type { TFunction } from "i18next";
import type { BookingRules } from "../utils/bookingRules";

/** The rules that are in force, one sentence each; nothing for a rule that is off. */
export function bookingRuleLines(rules: BookingRules, t: TFunction): string[] {
  return [
    rules.openDays > 0 && t("bookingRules.lines.openDays", { count: rules.openDays }),
    rules.closeHours > 0 && t("bookingRules.lines.closeHours", { count: rules.closeHours }),
    rules.cancelHours > 0 && t("bookingRules.lines.cancelHours", { count: rules.cancelHours }),
    rules.perDay > 0 && t("bookingRules.lines.perDay", { count: rules.perDay }),
    rules.strikeLimit > 0 &&
      t("bookingRules.lines.strikes", { limit: rules.strikeLimit, days: rules.strikeDays, pause: rules.blockDays }),
  ].filter((line): line is string => typeof line === "string");
}
