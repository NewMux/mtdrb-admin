import { describe, expect, it } from "vitest";
import { attendanceTrend, classPeriodStats, classStatsBy, partOfDay, startOfZonedDay, zonedDayHour, type ActivityClass } from "./classStats";

const now = new Date("2026-12-23T12:00:00Z");
const cls = (id: string, day: string, more: Partial<ActivityClass> = {}): ActivityClass => ({
  id, name: "Yoga", trainer_id: "t1", start_time: `${day}T15:00:00Z`, end_time: `${day}T16:00:00Z`, capacity: 4, status: "scheduled", ...more,
});
const classes = [cls("a", "2026-12-20"), cls("b", "2026-12-22"), cls("off", "2026-12-21", { status: "cancelled" }), cls("next", "2026-12-24")];
const bookings = [
  { class_id: "a", member_id: "m1", status: "checked_in" },
  { class_id: "a", member_id: "m2", status: "no_show" },
  { class_id: "a", member_id: "m3", status: "cancelled" },
  { class_id: "b", member_id: "m1", status: "completed" },
  { class_id: "b", member_id: "m4", status: "checked_in" },
  { class_id: "b", member_id: "m5", status: "booked" },
  { class_id: "next", member_id: "m1", status: "booked" },
  { class_id: "gone", member_id: "m1", status: "checked_in" },
];

describe("classPeriodStats", () => {
  it("counts a class that has ended as held, though nobody marked it completed", () => {
    expect(classPeriodStats(classes, bookings, now)).toEqual({
      held: 2, cancelled: 1, attendance: 3, noShows: 1, avgAttendance: 1.5,
      fillRate: 50, // 4 places taken of 8
      showUpRate: 60, // 3 of the 5 not cancelled: next week's booking is not a missed one
      members: 2, repeat: 1, once: 1, daysBetweenVisits: 2, minutes: 60,
    });
  });

  it("says nothing is known, not zero, before there is anything to average", () => {
    expect(classPeriodStats([], [], now)).toMatchObject({ held: 0, fillRate: 0, showUpRate: 0, daysBetweenVisits: null, minutes: null });
  });
});

describe("classStatsBy", () => {
  it("groups by trainer, and leaves out a class with none", () => {
    const groups = classStatsBy([...classes, cls("x", "2026-12-19", { trainer_id: null })], bookings, now, (c) => c.trainer_id);
    expect(groups).toEqual([{ key: "t1", held: 2, attendance: 3, cancelledBookings: 1, bookings: 7, capacity: 4, over: 0 }]);
  });

  it("counts a class as overbooked against its own places, not its name's total", () => {
    const small = [cls("a", "2026-12-20", { capacity: 1 }), cls("b", "2026-12-22", { capacity: 3 })];
    const two = [...bookings, { class_id: "a", member_id: "m9", status: "checked_in" }];
    expect(classStatsBy(small, two, now, (c) => c.name)[0].over).toBe(1);
  });
});

describe("days where the business is", () => {
  it("uses the business's day and hour, not the browser's", () => {
    expect(zonedDayHour("2026-12-22T22:30:00Z", "Asia/Riyadh")).toEqual({ day: "2026-12-23", hour: 1 });
    expect(zonedDayHour("2026-12-22T21:00:00Z", "Asia/Riyadh").hour).toBe(0);
    expect(startOfZonedDay(new Date("2026-12-22T22:30:00Z"), "Asia/Riyadh").toISOString()).toBe("2026-12-22T21:00:00.000Z");
    expect(startOfZonedDay(new Date("2026-12-22T22:30:00Z"), "Asia/Riyadh", -6).toISOString()).toBe("2026-12-16T21:00:00.000Z");
    expect([4, 5, 12, 16, 17, 23].map(partOfDay)).toEqual(["evening", "morning", "afternoon", "afternoon", "evening", "evening"]);
  });

  it("puts a booking on its class's day and keeps the empty days", () => {
    const range = { from: new Date("2026-12-20T00:00:00Z"), to: now, timeZone: "Asia/Riyadh" };
    expect(attendanceTrend(classes, bookings, { ...range, by: "day" })).toEqual([
      { day: "2026-12-20", attendance: 1, noShows: 1 },
      { day: "2026-12-21", attendance: 0, noShows: 0 },
      { day: "2026-12-22", attendance: 2, noShows: 0 },
      { day: "2026-12-23", attendance: 0, noShows: 0 },
    ]);
    expect(attendanceTrend(classes, bookings, { ...range, by: "week" })).toEqual([{ day: "2026-12-20", attendance: 3, noShows: 1 }]);
    expect(attendanceTrend(classes, bookings, { ...range, by: "month" })).toEqual([{ day: "2026-12-01", attendance: 3, noShows: 1 }]);
  });
});
