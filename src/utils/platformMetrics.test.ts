import { describe, expect, it } from "vitest";
import {
  arr,
  costsMonthly,
  formatMoney,
  formatPercentChange,
  isRangeDays,
  monthlyValue,
  movementTotals,
  mrr,
  mrrAgo,
  percentChange,
  PRICES,
  rangeLabel,
  recentTotals,
  utcDayAgo,
  weekStartOf,
  weeklyMrr,
} from "./platformMetrics";
import type { DailySnapshot, PlanCounts, PlanMovement, RecentMovements } from "../types/platformAdmin";

const MOCKUP: PlanCounts = { gym_month: 15, gym_year: 3, trainer_month: 64, trainer_year: 41, tracker_month: 150, tracker: 80 };

const snap = (day: string, counts: Partial<PlanCounts>): DailySnapshot => ({
  day,
  gym_month: 0,
  gym_year: 0,
  trainer_month: 0,
  trainer_year: 0,
  tracker_month: 0,
  tracker: 0,
  paying_businesses: 0,
  paying_customers: 0,
  active_people_7d: 0,
  ...counts,
});

describe("prices", () => {
  it("come from runtimeConfig, and a yearly plan is worth a twelfth a month", () => {
    expect(PRICES.gym_month).toEqual({ price: 24.99, period: "month" });
    expect(PRICES.gym_year).toEqual({ price: 249.99, period: "year" });
    expect(PRICES.trainer_month).toEqual({ price: 12.99, period: "month" });
    expect(PRICES.trainer_year).toEqual({ price: 129.99, period: "year" });
    expect(PRICES.tracker_month).toEqual({ price: 4.99, period: "month" });
    expect(PRICES.tracker).toEqual({ price: 49.99, period: "year" });
    expect(monthlyValue("gym_year")).toBeCloseTo(20.8325, 6);
    expect(monthlyValue("trainer_year")).toBeCloseTo(10.8325, 6);
    expect(monthlyValue("tracker")).toBeCloseTo(49.99 / 12, 6);
    expect(monthlyValue("tracker_month")).toBe(4.99);
  });
});

describe("mrr and arr", () => {
  it("values the mockup's plans at $2,794.61 a month and $33,535.32 a year", () => {
    expect(mrr(MOCKUP)).toBe(2794.61);
    expect(arr(mrr(MOCKUP))).toBe(33535.32);
  });

  it("treats missing plans as zero", () => {
    expect(mrr({})).toBe(0);
    expect(mrr({ gym_month: 2 })).toBe(49.98);
  });
});

describe("weeklyMrr", () => {
  it("takes the last snapshot of each ISO week, oldest first", () => {
    const points = weeklyMrr([
      snap("2026-12-16", { gym_month: 3 }), // Wednesday, week of 14 Dec
      snap("2026-12-07", { gym_month: 1 }), // Monday, week of 7 Dec
      snap("2026-12-13", { gym_month: 2 }), // Sunday, still the week of 7 Dec
      snap("2026-12-14", { gym_month: 9, tracker: 12 }), // Monday, superseded by the 16th
    ]);
    expect(points.map((p) => p.weekStart)).toEqual(["2026-12-07", "2026-12-14"]);
    expect(points.map((p) => p.day)).toEqual(["2026-12-13", "2026-12-16"]);
    expect(points.map((p) => p.mrr)).toEqual([49.98, 74.97]);
    expect(points[1].byPlan).toEqual({ gym_month: 74.97, gym_year: 0, trainer_month: 0, trainer_year: 0, tracker_month: 0, tracker: 0 });
  });

  it("is empty with no history", () => {
    expect(weeklyMrr([])).toEqual([]);
  });
});

describe("mrrAgo", () => {
  const now = new Date("2026-12-19T10:00:00Z");

  it("is null with no history that far back", () => {
    expect(mrrAgo([], 30, now)).toBeNull();
    expect(mrrAgo([snap("2026-12-01", { gym_month: 1 })], 30, now)).toBeNull();
  });

  it("uses the snapshot of that day, or the latest one before it", () => {
    const history = [
      snap("2026-11-10", { gym_month: 1 }),
      snap("2026-11-18", { gym_month: 2 }),
      snap("2026-11-19", { gym_month: 4 }),
      snap("2026-11-20", { gym_month: 8 }),
    ];
    expect(mrrAgo(history, 30, now)).toBe(99.96);
    expect(mrrAgo(history.filter((s) => s.day !== "2026-11-19"), 30, now)).toBe(49.98);
  });
});

describe("movementTotals", () => {
  const moves: PlanMovement[] = [
    { week_start: "2026-11-09", plan_key: "gym_month", gained: 5, came_back: 0, lost: 0 },
    { week_start: "2026-12-07", plan_key: "gym_month", gained: 2, came_back: 1, lost: 1 },
    { week_start: "2026-12-14", plan_key: "tracker", gained: 12, came_back: 0, lost: 6 },
  ];

  it("values gained, came back and lost at each plan's monthly price, with the net", () => {
    const t = movementTotals(moves);
    expect(t.counts).toEqual({ gained: 19, cameBack: 1, lost: 7 });
    expect(t.gained).toBe(round2(7 * 24.99 + 12 * (49.99 / 12)));
    expect(t.cameBack).toBe(24.99);
    expect(t.lost).toBe(round2(24.99 + 6 * (49.99 / 12)));
    expect(t.net).toBe(round2(t.gained + t.cameBack - t.lost));
  });

  it("is all zeros with no movements", () => {
    expect(movementTotals([])).toEqual({ gained: 0, cameBack: 0, lost: 0, net: 0, counts: { gained: 0, cameBack: 0, lost: 0 } });
  });
});

describe("recentTotals", () => {
  const zero = { gained: 0, came_back: 0, lost: 0 };
  const recent = (by_plan: Partial<RecentMovements["by_plan"]>): RecentMovements => ({
    days: 30,
    by_plan: { gym_month: zero, gym_year: zero, trainer_month: zero, trainer_year: zero, tracker_month: zero, tracker: zero, ...by_plan },
  });

  it("values the last 30 days' gained, came back and lost at each plan's monthly price, with the net", () => {
    const t = recentTotals(
      recent({
        gym_month: { gained: 2, came_back: 1, lost: 1 },
        trainer_year: { gained: 1, came_back: 0, lost: 0 },
        tracker: { gained: 12, came_back: 0, lost: 6 },
      }),
    );
    expect(t.counts).toEqual({ gained: 15, cameBack: 1, lost: 7 });
    expect(t.gained).toBe(round2(2 * 24.99 + 129.99 / 12 + 12 * (49.99 / 12)));
    expect(t.cameBack).toBe(24.99);
    expect(t.lost).toBe(round2(24.99 + 6 * (49.99 / 12)));
    // The net is worked out from the rounded figures, so the three shown add up.
    expect(t.net).toBe(round2(t.gained + t.cameBack - t.lost));
  });

  it("is all zeros when nothing happened, and treats a missing plan as zero", () => {
    expect(recentTotals(recent({}))).toEqual(movementTotals([]));
    const partial = { days: 7, by_plan: { gym_month: { gained: 1, came_back: 0, lost: 0 } } } as unknown as RecentMovements;
    expect(recentTotals(partial)).toEqual({ gained: 24.99, cameBack: 0, lost: 0, net: 24.99, counts: { gained: 1, cameBack: 0, lost: 0 } });
  });
});

describe("costsMonthly", () => {
  it("counts a yearly cost as a twelfth a month", () => {
    expect(costsMonthly([{ amount: 99, period: "year" }])).toBe(8.25);
    expect(
      costsMonthly([
        { amount: 99, period: "year" },
        { amount: 25, period: "month" },
        { amount: 20, period: "month" },
        { amount: 0, period: "month" },
        { amount: 15, period: "year" },
      ]),
    ).toBe(54.5);
    expect(costsMonthly([])).toBe(0);
  });
});

describe("percentChange and formatting", () => {
  it("gives the change to one decimal, or null without a base", () => {
    expect(percentChange(47, 52)).toBe(-9.6);
    expect(percentChange(2940, 2797)).toBe(5.1);
    expect(percentChange(5, 0)).toBeNull();
    expect(percentChange(5, null)).toBeNull();
    expect(percentChange(null, 5)).toBeNull();
  });

  it("formats a change with a real minus sign", () => {
    expect(formatPercentChange(-9.6)).toBe("−9.6%");
    expect(formatPercentChange(5.1)).toBe("+5.1%");
    expect(formatPercentChange(0)).toBe("0%");
    expect(formatPercentChange(null)).toBe("—");
  });

  it("formats US dollars", () => {
    expect(formatMoney(1813.95)).toBe("$1,813.95");
    expect(formatMoney(21767.4)).toBe("$21,767.40");
    expect(formatMoney(-34.98)).toBe("-$34.98");
  });
});

describe("dates and ranges", () => {
  it("finds the Monday of a day's ISO week", () => {
    expect(weekStartOf("2026-12-19")).toBe("2026-12-14"); // Saturday
    expect(weekStartOf("2026-12-20")).toBe("2026-12-14"); // Sunday
    expect(weekStartOf("2026-12-14")).toBe("2026-12-14"); // Monday
    expect(weekStartOf("2027-01-01")).toBe("2026-12-28");
  });

  it("gives the UTC day some days ago", () => {
    expect(utcDayAgo(30, new Date("2026-12-19T23:30:00Z"))).toBe("2026-11-19");
    expect(utcDayAgo(0, new Date("2026-12-19T00:00:00Z"))).toBe("2026-12-19");
  });

  it("accepts only the four ranges, and names them", () => {
    expect([7, 30, 90, 365].every(isRangeDays)).toBe(true);
    expect([0, 14, "30", null].some(isRangeDays)).toBe(false);
    expect([7, 30, 90, 365].map((d) => rangeLabel(d as 7 | 30 | 90 | 365))).toEqual([
      "7 days",
      "30 days",
      "90 days",
      "12 months",
    ]);
  });
});

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
