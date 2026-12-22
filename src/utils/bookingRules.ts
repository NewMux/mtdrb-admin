// The business's booking rules, gym_settings.metadata.booking, and a class's own on top of
// them, classes.metadata.booking (20270111090000_booking_rules_and_waitlist.sql). The
// database applies them to people booking for themselves; the front desk is never held to
// them. Reading and saving them is src/api/bookingRules.ts.

export interface BookingRules {
  /** Booking opens this many days before a class; 0 for no limit. */
  openDays: number;
  /** Booking closes this many hours before the start. */
  closeHours: number;
  /** Cancelling later than this many hours before counts as late; 0 for never. */
  cancelHours: number;
  /** Most classes one person may book on one day; 0 for no limit. */
  perDay: number;
  /** Customers may join the waitlist of a full class. */
  waitlist: boolean;
  /** 0 for no limit. */
  waitlistMax: number;
  /** Nobody is moved up from the waitlist later than this many hours before the start. */
  promoteHours: number;
  /** Late cancellations and missed classes, within strikeDays, that pause booking; 0 for off. */
  strikeLimit: number;
  strikeDays: number;
  blockDays: number;
}

export type NumberRule = Exclude<keyof BookingRules, "waitlist">;

/** The column names and limits of booking_rules_of(); keep the two in step. */
export const RULE_FIELDS: Record<NumberRule, { key: string; min: number; max: number; fallback: number }> = {
  openDays: { key: "open_days", min: 0, max: 365, fallback: 0 },
  closeHours: { key: "close_hours", min: 0, max: 168, fallback: 0 },
  cancelHours: { key: "cancel_hours", min: 0, max: 168, fallback: 0 },
  perDay: { key: "per_day", min: 0, max: 20, fallback: 0 },
  waitlistMax: { key: "waitlist_max", min: 0, max: 200, fallback: 0 },
  promoteHours: { key: "promote_hours", min: 0, max: 72, fallback: 0 },
  strikeLimit: { key: "strike_limit", min: 0, max: 20, fallback: 0 },
  strikeDays: { key: "strike_days", min: 1, max: 365, fallback: 30 },
  blockDays: { key: "block_days", min: 1, max: 90, fallback: 7 },
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What is saved, read the way the database reads it: anything unusable is no rule. */
export function parseBookingRules(saved: unknown): BookingRules {
  const row = isRecord(saved) ? saved : {};
  const number = (rule: NumberRule): number => {
    const { key, min, max, fallback } = RULE_FIELDS[rule];
    const v = row[key];
    return typeof v === "number" && Number.isFinite(v) ? Math.min(Math.max(Math.trunc(v), min), max) : fallback;
  };
  return {
    openDays: number("openDays"),
    closeHours: number("closeHours"),
    cancelHours: number("cancelHours"),
    perDay: number("perDay"),
    waitlist: typeof row.waitlist === "boolean" ? row.waitlist : true,
    waitlistMax: number("waitlistMax"),
    promoteHours: number("promoteHours"),
    strikeLimit: number("strikeLimit"),
    strikeDays: number("strikeDays"),
    blockDays: number("blockDays"),
  };
}

/** A whole number within the rule's limits, or null for anything else typed. */
export function parseRuleNumber(rule: NumberRule, typed: string): number | null {
  if (!/^\d+$/.test(typed.trim())) return null;
  const value = Number(typed);
  const { min, max } = RULE_FIELDS[rule];
  return value >= min && value <= max ? value : null;
}

// --- One class's own rules ---------------------------------------------------------

export const CLASS_RULES = ["openDays", "closeHours", "cancelHours", "waitlistMax"] as const;
export type ClassRule = (typeof CLASS_RULES)[number];

/** As the form holds them: "" follows the business's rule. */
export type ClassBookingRules = Record<ClassRule, string> & { waitlist: "" | "on" | "off" };

export function readClassRules(saved: unknown): ClassBookingRules {
  const row = isRecord(saved) ? saved : {};
  const text = (rule: ClassRule): string => {
    const v = row[RULE_FIELDS[rule].key];
    return typeof v === "number" ? String(v) : "";
  };
  return {
    openDays: text("openDays"), closeHours: text("closeHours"), cancelHours: text("cancelHours"), waitlistMax: text("waitlistMax"),
    waitlist: row.waitlist === true ? "on" : row.waitlist === false ? "off" : "",
  };
}

/** The fields that are neither empty nor a number the rule allows. */
export const invalidClassRules = (rules: ClassBookingRules): ClassRule[] =>
  CLASS_RULES.filter((rule) => rules[rule].trim() !== "" && parseRuleNumber(rule, rules[rule]) === null);

/** What to keep with the class: only the rules it changes, or null when it changes none. */
export function writeClassRules(rules: ClassBookingRules): Record<string, number | boolean> | null {
  const row: Record<string, number | boolean> = {};
  for (const rule of CLASS_RULES) {
    const value = parseRuleNumber(rule, rules[rule]);
    if (value !== null) row[RULE_FIELDS[rule].key] = value;
  }
  if (rules.waitlist) row.waitlist = rules.waitlist === "on";
  return Object.keys(row).length > 0 ? row : null;
}
