import type { WeightTrend } from "../../api/portal";
import { weightInUnits, type Units } from "../../utils/bodyUnits";
import { dayToDate } from "../members/goalFormat";

export interface Point {
  day: string;
  time: number;
  weighIn: number | null;
  trend: number | null;
}

/** One row a day: the smoothed trend every day, and a weigh-in on the days that have one. */
export function chartPoints(data: WeightTrend, units: Units): Point[] {
  const weighIns = new Map(data.weighIns.map((w) => [w.day, w.weightKg]));
  const days = new Map<string, number | null>(data.trend.map((d) => [d.day, d.trendKg]));
  for (const day of weighIns.keys()) if (!days.has(day)) days.set(day, null);
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, trendKg]) => {
      const kg = weighIns.get(day);
      return {
        day,
        time: dayToDate(day).getTime(),
        weighIn: kg === undefined ? null : weightInUnits(kg, units),
        trend: trendKg === null ? null : weightInUnits(trendKg, units, 2),
      };
    });
}

/** A whole-number axis around the figures, with four or five even steps. */
export function weightAxis(values: number[]): { low: number; high: number; ticks: number[] } {
  const low = Math.floor(Math.min(...values) - 0.5);
  const step = Math.max(1, Math.ceil((Math.max(...values) + 0.5 - low) / 5));
  const count = Math.max(2, Math.ceil((Math.max(...values) + 0.5 - low) / step));
  const ticks = Array.from({ length: count + 1 }, (_, i) => low + i * step);
  return { low, high: ticks[count], ticks };
}
