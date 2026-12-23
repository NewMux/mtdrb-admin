// How every screen counts classes and who came. One rule, because each screen having its
// own gave a gym a different attendance on every page.
//
// * A class was held when it has ended and was not cancelled. Nothing on the web marks one
//   "completed", so counting only those showed a busy gym "0 classes held".
// * Bookings count on the day of their class, never on the day they were made: a booking
//   made today for next month is not today's attendance.
// * Someone came when they were checked in ("checked_in" or "completed").

import { zonedTimeToUtc } from "date-fns-tz";

export interface ActivityClass {
  id: string;
  name: string | null;
  trainer_id: string | null;
  start_time: string;
  end_time: string;
  capacity: number | null;
  status: string | null;
  metadata?: unknown;
}

export interface ActivityBooking {
  class_id: string;
  member_id: string;
  status: string | null;
}

export const cameToClass = (status: string | null | undefined) => status === "checked_in" || status === "completed";
/** A place that is taken: as the database counts them (`class_places_taken`). */
export const takesPlace = (status: string | null | undefined) => status === "booked" || cameToClass(status);
export const wasHeld = (c: Pick<ActivityClass, "status" | "end_time">, now: Date) =>
  c.status === "completed" || (c.status !== "cancelled" && new Date(c.end_time) <= now);

export interface ClassPeriodStats {
  held: number;
  cancelled: number;
  attendance: number;
  noShows: number;
  avgAttendance: number;
  /** Places taken in the classes held, as a share of their capacity (0-100). */
  fillRate: number;
  /** Of the places that were not cancelled, the share where the person came (0-100). */
  showUpRate: number;
  /** Different people who came. */
  members: number;
  /** Of those, how many came more than once, and only once. */
  repeat: number;
  once: number;
  /** Average days between one person's visits; null until somebody has come twice. */
  daysBetweenVisits: number | null;
  /** Average length of a class held, in minutes; null when none was. */
  minutes: number | null;
}

const DAY = 24 * 60 * 60 * 1000;
const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);

export function classPeriodStats<C extends ActivityClass>(classes: readonly C[], bookings: readonly ActivityBooking[], now: Date): ClassPeriodStats {
  const held = new Map(classes.filter((c) => wasHeld(c, now)).map((c) => [c.id, c]));
  const visits = new Map<string, number[]>();
  let taken = 0;
  let places = 0;
  let attendance = 0;
  let noShows = 0;
  for (const b of bookings) {
    const cls = held.get(b.class_id);
    if (!cls || b.status === "cancelled") continue;
    places++;
    if (takesPlace(b.status)) taken++;
    if (b.status === "no_show") noShows++;
    if (!cameToClass(b.status)) continue;
    attendance++;
    visits.set(b.member_id, [...(visits.get(b.member_id) ?? []), new Date(cls.start_time).getTime()]);
  }

  const gaps = [...visits.values()].flatMap((times) => {
    const sorted = [...times].sort((a, b) => a - b);
    return sorted.slice(1).map((time, i) => (time - sorted[i]) / DAY);
  });
  const lengths = [...held.values()].map((c) => (new Date(c.end_time).getTime() - new Date(c.start_time).getTime()) / 60000);
  const mean = (values: number[]) => (values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : null);
  const repeat = [...visits.values()].filter((times) => times.length > 1).length;

  return {
    held: held.size,
    cancelled: classes.filter((c) => c.status === "cancelled").length,
    attendance,
    noShows,
    avgAttendance: held.size > 0 ? attendance / held.size : 0,
    fillRate: share(taken, [...held.values()].reduce((sum, c) => sum + (c.capacity ?? 0), 0)),
    showUpRate: share(attendance, places),
    members: visits.size,
    repeat,
    once: visits.size - repeat,
    daysBetweenVisits: mean(gaps),
    minutes: mean(lengths),
  };
}

export interface ClassGroupStats {
  key: string;
  held: number;
  attendance: number;
  cancelledBookings: number;
  bookings: number;
  capacity: number;
  /** Places beyond the class's capacity, over its classes. */
  over: number;
}

/** The same counts per trainer, class name or type: `keyOf` says which. Busiest first. */
export function classStatsBy<C extends ActivityClass>(
  classes: readonly C[],
  bookings: readonly ActivityBooking[],
  now: Date,
  keyOf: (c: C) => string | null,
): ClassGroupStats[] {
  const groups = new Map<string, ClassGroupStats>();
  const byId = new Map(classes.map((c) => [c.id, c]));
  const taken = new Map<string, number>();
  const groupOf = (c: C) => {
    const key = keyOf(c);
    if (key === null) return null;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key, held: 0, attendance: 0, cancelledBookings: 0, bookings: 0, capacity: 0, over: 0 }));
    return group;
  };
  for (const c of classes) {
    const group = groupOf(c);
    if (!group) continue;
    if (wasHeld(c, now)) group.held++;
    group.capacity = Math.max(group.capacity, c.capacity ?? 0);
  }
  for (const b of bookings) {
    const cls = byId.get(b.class_id);
    const group = cls && groupOf(cls);
    if (!cls || !group) continue;
    group.bookings++;
    if (b.status === "cancelled") group.cancelledBookings++;
    if (takesPlace(b.status)) taken.set(cls.id, (taken.get(cls.id) ?? 0) + 1);
    if (cameToClass(b.status) && wasHeld(cls, now)) group.attendance++;
  }
  for (const [id, count] of taken) {
    const cls = byId.get(id);
    const group = cls && groupOf(cls);
    if (cls && group && cls.capacity) group.over += Math.max(0, count - cls.capacity);
  }
  return [...groups.values()].sort((a, b) => b.attendance - a.attendance || a.key.localeCompare(b.key));
}

/** The calendar day ("2026-12-23") and hour (0-23) of an instant where the business is. */
export function zonedDayHour(instant: Date | string, timeZone: string): { day: string; hour: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(instant))
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/** The instant a day starts where the business is; `shift` days from today's (-6: six days ago). */
export function startOfZonedDay(instant: Date, timeZone: string, shift = 0): Date {
  const day = new Date(Date.parse(`${zonedDayHour(instant, timeZone).day}T00:00:00Z`) + shift * DAY).toISOString().slice(0, 10);
  return zonedTimeToUtc(`${day}T00:00:00`, timeZone);
}

export type PartOfDay = "morning" | "afternoon" | "evening";
export const partOfDay = (hour: number): PartOfDay => (hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 17 ? "afternoon" : "evening");

export interface TrendPoint {
  /** The first day of the bucket, "2026-12-23". */
  day: string;
  attendance: number;
  noShows: number;
}

/** Who came over a period, by day, week (seven days from its start) or month of the class. */
export function attendanceTrend<C extends ActivityClass>(
  classes: readonly C[],
  bookings: readonly ActivityBooking[],
  { from, to, timeZone, by }: { from: Date; to: Date; timeZone: string; by: "day" | "week" | "month" },
): TrendPoint[] {
  const first = zonedDayHour(from, timeZone).day;
  const last = zonedDayHour(to, timeZone).day;
  const number = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY;
  const bucketOf = (day: string) => {
    if (by === "month") return `${day.slice(0, 7)}-01`;
    if (by === "day") return day;
    const start = number(first) + Math.floor((number(day) - number(first)) / 7) * 7;
    return new Date(start * DAY).toISOString().slice(0, 10);
  };
  const points = new Map<string, TrendPoint>();
  for (let n = number(first); n <= number(last); n++) {
    const day = bucketOf(new Date(n * DAY).toISOString().slice(0, 10));
    if (!points.has(day)) points.set(day, { day, attendance: 0, noShows: 0 });
  }
  const dayOf = new Map(classes.map((c) => [c.id, zonedDayHour(c.start_time, timeZone).day]));
  for (const b of bookings) {
    const day = dayOf.get(b.class_id);
    const point = day && points.get(bucketOf(day));
    if (!point) continue;
    if (cameToClass(b.status)) point.attendance++;
    if (b.status === "no_show") point.noShows++;
  }
  return [...points.values()];
}
