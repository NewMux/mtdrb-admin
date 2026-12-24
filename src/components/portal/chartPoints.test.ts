import { describe, expect, it } from "vitest";
import { chartPoints, weightAxis } from "./chartPoints";

describe("chartPoints", () => {
  const data = {
    trendKg: 79.5, latest: null,
    weighIns: [{ day: "2026-06-03", weightKg: 79, trendKg: 79.5, fromHealth: false }],
    trend: [{ day: "2026-06-01", trendKg: 80 }, { day: "2026-06-02", trendKg: 79.75 }],
  };

  it("keeps every day in order, with a gap where nothing was weighed", () => {
    expect(chartPoints(data, "metric").map((p) => [p.day, p.weighIn, p.trend])).toEqual([
      ["2026-06-01", null, 80], ["2026-06-02", null, 79.75], ["2026-06-03", 79, null],
    ]);
  });

  it("draws pounds for someone who uses them", () => {
    expect(chartPoints(data, "imperial")[2].weighIn).toBeCloseTo(174.2, 1);
  });

  it("steps the axis evenly and keeps every figure inside", () => {
    expect(weightAxis([73.7, 77.1])).toEqual({ low: 73, high: 78, ticks: [73, 74, 75, 76, 77, 78] });
    const wide = weightAxis([60, 101]);
    expect(wide.high).toBeGreaterThanOrEqual(101.5);
    expect(new Set(wide.ticks.slice(1).map((t, i) => t - wide.ticks[i])).size).toBe(1);
  });
});
