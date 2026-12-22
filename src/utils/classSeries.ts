// The sessions of a repeating class: which days it falls on, and when each one starts and
// ends in the gym's time zone. Days are YYYY-MM-DD strings, worked on as calendar days, so
// neither the browser's time zone nor a clock change moves a session.

import { zonedTimeToUtc } from "date-fns-tz";

export const RECURRENCES = ["daily", "weekly", "biweekly", "monthly"] as const;
export type Recurrence = (typeof RECURRENCES)[number];

export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** A year of daily classes: the most one series creates. */
export const MAX_SESSIONS = 366;

const DAY = 86_400_000;
const parse = (day: string): number => {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const format = (time: number): string => new Date(time).toISOString().slice(0, 10);

export const weekdayOf = (day: string): Weekday => WEEKDAYS[new Date(parse(day)).getUTCDay()];

export interface SeriesRule {
  start: string;
  /** The last day a session may fall on. */
  until: string;
  recurrence: Recurrence;
  /** For weekly and every two weeks: the days it runs on. */
  weekdays: Weekday[];
  /** At most this many sessions; 0 or nothing for no limit but MAX_SESSIONS. */
  max?: number;
}

/**
 * Every day the class runs. Every two weeks counts from the start date, so each chosen day
 * comes round 14 days after its first one; monthly keeps the start's day of the month, and
 * uses the last day of a month that is too short for it.
 */
export function seriesDays({ start, until, recurrence, weekdays, max }: SeriesRule): string[] {
  if (!start || !until || until < start) return [];
  const limit = max && max > 0 ? Math.min(max, MAX_SESSIONS) : MAX_SESSIONS;
  const days: string[] = [];
  const first = parse(start);
  const last = parse(until);

  if (recurrence === "monthly") {
    const from = new Date(first);
    for (let i = 0; days.length < limit; i += 1) {
      const lastOfMonth = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i + 1, 0)).getUTCDate();
      const time = Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, Math.min(from.getUTCDate(), lastOfMonth));
      if (time > last) break;
      days.push(format(time));
    }
    return days;
  }

  for (let time = first; time <= last && days.length < limit; time += DAY) {
    const day = format(time);
    if (recurrence !== "daily") {
      if (!weekdays.includes(weekdayOf(day))) continue;
      if (recurrence === "biweekly" && Math.floor((time - first) / (7 * DAY)) % 2 === 1) continue;
    }
    days.push(day);
  }
  return days;
}

export interface Session {
  start_time: string;
  end_time: string;
}

/** One session's instants, from the gym's wall clock ("18:30" on that day there). */
export function sessionTimes(day: string, start: string, end: string, timezone: string): Session {
  return {
    start_time: zonedTimeToUtc(`${day}T${start}:00`, timezone).toISOString(),
    end_time: zonedTimeToUtc(`${day}T${end}:00`, timezone).toISOString(),
  };
}

/** The classes that share any time with one of the sessions. Back to back is not sharing. */
export function overlapping<T extends Session>(sessions: Session[], classes: T[]): T[] {
  return classes.filter((c) =>
    sessions.some((s) => new Date(s.start_time) < new Date(c.end_time) && new Date(s.end_time) > new Date(c.start_time)),
  );
}
