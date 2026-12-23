import { describe, expect, it } from "vitest";
import { calendarPeriod, monthsBegun } from "./calendarPeriods";

describe("calendarPeriod", () => {
  it("gives whole months, quarters and years, over a new year too", () => {
    expect(calendarPeriod("thisMonth", "2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(calendarPeriod("lastMonth", "2027-01-05")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(calendarPeriod("thisQuarter", "2026-12-23")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(calendarPeriod("lastQuarter", "2027-02-01")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(calendarPeriod("thisYear", "2026-12-23")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });
  it("counts the months begun so far", () => {
    expect(monthsBegun(calendarPeriod("thisYear", "2026-03-02"), "2026-03-02")).toBe(3);
    expect(monthsBegun(calendarPeriod("lastQuarter", "2026-03-02"), "2026-03-02")).toBe(3);
    expect(monthsBegun(calendarPeriod("thisMonth", "2026-03-02"), "2026-03-02")).toBe(1);
  });
});
