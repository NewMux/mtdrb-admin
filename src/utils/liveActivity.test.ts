import { describe, expect, it } from "vitest";
import { classesNow, classStatusNow, visitsToday } from "./liveActivity";

const e = (member_id: string | null, direction: string, time: string) => ({ member_id, direction, occurred_at: `2026-06-10T${time}:00Z` });

describe("visitsToday", () => {
  it("counts a member once, and as gone after a check-out", () => {
    const events = [
      e("a", "check_in", "08:00"), e("a", "check_out", "09:00"),
      e("b", "access", "08:30"), e("b", "check_in", "08:31"),
      // Out and back in, given out of order.
      e("c", "check_in", "17:00"), e("c", "check_in", "07:00"), e("c", "check_out", "08:00"),
    ];
    expect(visitsToday(events)).toEqual({ inside: 2, members: 3 });
  });

  it("does not count someone only seen leaving, or an unknown person", () => {
    expect(visitsToday([e("a", "check_out", "09:00"), e(null, "check_in", "09:00")])).toEqual({ inside: 0, members: 0 });
  });
});

describe("classesNow", () => {
  const now = new Date("2026-06-10T10:00:00Z");
  const c = (from: string, to: string, status = "scheduled") => ({ status, start_time: `2026-06-10T${from}:00Z`, end_time: `2026-06-10T${to}:00Z` });

  it("goes by the clock, not by a status nobody sets", () => {
    expect(classesNow([c("10:00", "11:00"), c("09:00", "10:00"), c("09:30", "10:30"), c("18:00", "19:00")], now)).toEqual({ running: 2, later: 1 });
  });

  it("leaves cancelled classes out", () => {
    expect(classesNow([c("09:30", "10:30", "cancelled"), c("18:00", "19:00", "cancelled")], now)).toEqual({ running: 0, later: 0 });
  });
});

describe("classStatusNow", () => {
  const now = new Date("2026-06-10T10:00:00Z");
  const c = (from: string, to: string, status: string | null = "scheduled") => ({ status, start_time: `2026-06-10T${from}:00Z`, end_time: `2026-06-10T${to}:00Z` });

  it("says a class is on, or over, by the clock", () => {
    expect([c("10:00", "11:00"), c("09:00", "10:00"), c("11:00", "12:00", null), c("11:00", "12:00", "in_progress")].map((x) => classStatusNow(x, now))).toEqual([
      "in_progress", "completed", "scheduled", "scheduled",
    ]);
  });

  it("keeps what someone decided", () => {
    expect(classStatusNow(c("09:30", "10:30", "cancelled"), now)).toBe("cancelled");
    expect(classStatusNow(c("09:30", "10:30", "completed"), now)).toBe("completed");
  });
});
