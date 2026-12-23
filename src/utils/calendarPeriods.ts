import { shiftDay } from "./memberActivity";
import type { DayRange } from "./invoiceDays";

// Whole months, quarters and years as plain dates on the business's calendar. They run to
// their last day even when that is still to come, as a tax period does.

export const CALENDAR_PERIODS = ["thisMonth", "lastMonth", "thisQuarter", "lastQuarter", "thisYear"] as const;
export type CalendarPeriod = (typeof CALENDAR_PERIODS)[number];

const firstOf = (year: number, month: number) => new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);

/** `today` is YYYY-MM-DD in the business's own calendar. */
export function calendarPeriod(period: CalendarPeriod, today: string): DayRange {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  const quarter = Math.floor(month / 3) * 3;
  const months = (from: number, count: number): DayRange => ({ from: firstOf(year, from), to: shiftDay(firstOf(year, from + count), -1) });
  switch (period) {
    case "thisMonth":
      return months(month, 1);
    case "lastMonth":
      return months(month - 1, 1);
    case "thisQuarter":
      return months(quarter, 3);
    case "lastQuarter":
      return months(quarter - 3, 3);
    case "thisYear":
      return months(0, 12);
  }
}

/** How many months of it have begun by `today`. */
export function monthsBegun({ from, to }: DayRange, today: string): number {
  const end = to < today ? to : today;
  const count = (Number(end.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
  return Math.max(1, count);
}
