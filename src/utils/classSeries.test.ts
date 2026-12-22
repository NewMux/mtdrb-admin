import { describe, expect, it } from "vitest";
import { MAX_SESSIONS, overlapping, seriesDays, sessionTimes, weekdayOf } from "./classSeries";

// 1 June 2026 is a Monday.
const rule = { start: "2026-06-01", until: "2026-06-30", weekdays: [] as never[] };

describe("seriesDays", () => {
  it("weekly runs on the chosen days, the last day included", () => {
    expect(weekdayOf("2026-06-01")).toBe("monday");
    expect(seriesDays({ ...rule, recurrence: "weekly", weekdays: ["monday", "tuesday"] })).toEqual([
      "2026-06-01", "2026-06-02", "2026-06-08", "2026-06-09", "2026-06-15", "2026-06-16", "2026-06-22", "2026-06-23", "2026-06-29", "2026-06-30",
    ]);
    expect(seriesDays({ ...rule, recurrence: "weekly" })).toEqual([]);
  });

  it("every two weeks skips the week between", () => {
    expect(seriesDays({ ...rule, recurrence: "biweekly", weekdays: ["monday", "wednesday"] })).toEqual([
      "2026-06-01", "2026-06-03", "2026-06-15", "2026-06-17", "2026-06-29",
    ]);
    // Starting mid-week, each day still comes round every 14 days.
    expect(seriesDays({ ...rule, start: "2026-06-03", recurrence: "biweekly", weekdays: ["monday", "wednesday"] })).toEqual([
      "2026-06-03", "2026-06-08", "2026-06-17", "2026-06-22",
    ]);
  });

  it("daily needs no days picked", () => {
    expect(seriesDays({ ...rule, until: "2026-06-04", recurrence: "daily" })).toEqual(["2026-06-01", "2026-06-02", "2026-06-03", "2026-06-04"]);
  });

  it("monthly keeps the day of the month, or the last day of a shorter one", () => {
    expect(seriesDays({ ...rule, start: "2026-01-31", until: "2026-05-30", recurrence: "monthly" })).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  });

  it("stops at the most asked for, and never makes more than a year of days", () => {
    expect(seriesDays({ ...rule, recurrence: "daily", max: 3 })).toHaveLength(3);
    expect(seriesDays({ ...rule, until: "2030-01-01", recurrence: "daily" })).toHaveLength(MAX_SESSIONS);
    expect(seriesDays({ ...rule, until: "2026-05-01", recurrence: "daily" })).toEqual([]);
  });
});

describe("sessionTimes", () => {
  it("reads the times on the gym's clock, whatever the browser's is", () => {
    expect(sessionTimes("2026-06-01", "01:30", "02:15", "Asia/Bahrain")).toEqual({ start_time: "2026-05-31T22:30:00.000Z", end_time: "2026-05-31T23:15:00.000Z" });
    // Across a clock change the class stays at 18:00.
    expect(sessionTimes("2026-03-28", "18:00", "19:00", "Europe/London").start_time).toBe("2026-03-28T18:00:00.000Z");
    expect(sessionTimes("2026-03-30", "18:00", "19:00", "Europe/London").start_time).toBe("2026-03-30T17:00:00.000Z");
  });
});

describe("overlapping", () => {
  it("finds shared time, not back to back classes", () => {
    const at = (h: number, e: number) => ({ id: h, start_time: `2026-06-01T${String(h).padStart(2, "0")}:00:00Z`, end_time: `2026-06-01T${String(e).padStart(2, "0")}:00:00Z` });
    expect(overlapping([at(10, 11)], [at(9, 10), at(11, 12), at(9, 12), at(10, 11)]).map((c) => c.id)).toEqual([9, 10]);
  });
});
