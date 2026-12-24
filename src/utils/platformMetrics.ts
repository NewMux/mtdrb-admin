import {
  GYM_PLAN_PRICE,
  GYM_PLAN_YEARLY_PRICE,
  TRACKER_PRICE,
  TRACKER_YEARLY_PRICE,
  TRAINER_PRO_PRICE,
  TRAINER_PRO_YEARLY_PRICE,
} from "../config/runtimeConfig";
import type {
  BusinessPlanKey,
  MovementCounts,
  PlanCounts,
  PlanKey,
  PlanMovement,
  PlatformCost,
  RangeDays,
  RecentMovements,
} from "../types/platformAdmin";

/**
 * Money and series maths for the owner console's Dashboard, Money and Growth
 * pages. The database returns counts; every dollar figure built from counts is
 * worked out here from the list prices in runtimeConfig.ts, so prices live in one
 * place. Figures are US dollars before Apple's commission.
 */

export const PLAN_KEYS: readonly PlanKey[] = ["gym_month", "gym_year", "trainer_month", "trainer_year", "tracker_month", "tracker"];
export const BUSINESS_PLAN_KEYS: readonly BusinessPlanKey[] = ["gym_month", "gym_year", "trainer_month", "trainer_year"];

export const PLAN_LABEL: Readonly<Record<PlanKey, string>> = {
  gym_month: "MTDRB Gym · monthly",
  gym_year: "MTDRB Gym · yearly",
  trainer_month: "MTDRB Go Pro · monthly",
  trainer_year: "MTDRB Go Pro · yearly",
  tracker_month: "Personal tracker · monthly",
  tracker: "Personal tracker · yearly",
};

export interface PlanPrice {
  /** The list price for one billing period. */
  price: number;
  period: "month" | "year";
}

const DAY_MS = 86_400_000;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** List price of each plan for its billing period. */
export const PRICES: Readonly<Record<PlanKey, PlanPrice>> = {
  gym_month: { price: GYM_PLAN_PRICE, period: "month" },
  gym_year: { price: GYM_PLAN_YEARLY_PRICE, period: "year" },
  trainer_month: { price: TRAINER_PRO_PRICE, period: "month" },
  trainer_year: { price: TRAINER_PRO_YEARLY_PRICE, period: "year" },
  tracker_month: { price: TRACKER_PRICE, period: "month" },
  tracker: { price: TRACKER_YEARLY_PRICE, period: "year" },
};

/** What one subscription to the plan is worth a month: a yearly plan counts a twelfth. Not rounded. */
export function monthlyValue(plan: PlanKey): number {
  const { price, period } = PRICES[plan];
  return period === "year" ? price / 12 : price;
}

/** Monthly recurring revenue of these live subscriptions, rounded to the cent. */
export function mrr(counts: Partial<PlanCounts>): number {
  return round2(PLAN_KEYS.reduce((sum, plan) => sum + (counts[plan] ?? 0) * monthlyValue(plan), 0));
}

/** Annual run rate: MRR × 12. */
export function arr(monthly: number): number {
  return round2(monthly * 12);
}

/** Each plan's MRR (dollars), rounded to the cent. */
export function mrrByPlan(counts: Partial<PlanCounts>): PlanCounts {
  const out = {} as PlanCounts;
  for (const plan of PLAN_KEYS) out[plan] = round2((counts[plan] ?? 0) * monthlyValue(plan));
  return out;
}

/** yyyy-mm-dd of a moment, in UTC (the snapshots' and the database's days). */
export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The UTC day `days` before now, e.g. the start of "MRR this month". */
export function utcDayAgo(days: number, now: Date = new Date()): string {
  return utcDay(new Date(now.getTime() - days * DAY_MS));
}

/** The Monday (yyyy-mm-dd) of the ISO week a day falls in, as Postgres's date_trunc('week') gives it. */
export function weekStartOf(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return utcDay(new Date(d.getTime() - sinceMonday * DAY_MS));
}

type SnapshotLike = { day: string } & Partial<PlanCounts>;

export interface WeeklyMrrPoint {
  /** The Monday of the week. */
  weekStart: string;
  /** The snapshot used: the week's last one. */
  day: string;
  mrr: number;
  /** MRR of each plan, in dollars. */
  byPlan: PlanCounts;
}

/** MRR by ISO week from daily snapshots, using the last snapshot of each week; oldest first. */
export function weeklyMrr(snapshots: readonly SnapshotLike[]): WeeklyMrrPoint[] {
  const lastOfWeek = new Map<string, SnapshotLike>();
  for (const s of [...snapshots].sort((a, b) => a.day.localeCompare(b.day))) {
    lastOfWeek.set(weekStartOf(s.day), s);
  }
  return [...lastOfWeek.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([weekStart, s]) => ({ weekStart, day: s.day, mrr: mrr(s), byPlan: mrrByPlan(s) }));
}

/**
 * MRR `days` ago: the snapshot of that UTC day, or the latest one before it.
 * Null when the history doesn't reach back that far.
 */
export function mrrAgo(snapshots: readonly SnapshotLike[], days: number, now: Date = new Date()): number | null {
  const target = utcDayAgo(days, now);
  let best: SnapshotLike | null = null;
  for (const s of snapshots) {
    if (s.day <= target && (!best || s.day > best.day)) best = s;
  }
  return best ? mrr(best) : null;
}

export interface MovementTotals {
  /** MRR gained from new subscriptions. */
  gained: number;
  /** MRR from subscriptions that came back after expiring. */
  cameBack: number;
  /** MRR lost to expiries. */
  lost: number;
  /** gained + cameBack − lost, from the rounded figures so the three shown add up. */
  net: number;
  counts: { gained: number; cameBack: number; lost: number };
}

/** Values each plan's gained, came back and lost at its monthly price. */
function valueMovements(rows: Iterable<{ plan: PlanKey; counts: MovementCounts }>): MovementTotals {
  const counts = { gained: 0, cameBack: 0, lost: 0 };
  let gained = 0;
  let cameBack = 0;
  let lost = 0;
  for (const { plan, counts: m } of rows) {
    const value = PLAN_KEYS.includes(plan) ? monthlyValue(plan) : 0;
    counts.gained += m.gained;
    counts.cameBack += m.came_back;
    counts.lost += m.lost;
    gained += m.gained * value;
    cameBack += m.came_back * value;
    lost += m.lost * value;
  }
  const g = round2(gained);
  const c = round2(cameBack);
  const l = round2(lost);
  return { gained: g, cameBack: c, lost: l, net: round2(g + c - l), counts };
}

/**
 * Gained, came back and lost over the whole window, valued at each plan's
 * monthly price. For a part of the window use recentTotals: a week that
 * straddles its start can't be split.
 */
export function movementTotals(movements: readonly PlanMovement[]): MovementTotals {
  return valueMovements(movements.map((m) => ({ plan: m.plan_key, counts: m })));
}

/** platform_money's `recent` (the last 30 days at most, by event time), valued at each plan's monthly price. */
export function recentTotals(recent: RecentMovements): MovementTotals {
  return valueMovements(
    PLAN_KEYS.map((plan) => ({ plan, counts: recent.by_plan[plan] ?? { gained: 0, came_back: 0, lost: 0 } })),
  );
}

/** Running costs a month: a yearly cost counts a twelfth. */
export function costsMonthly(costs: ReadonlyArray<Pick<PlatformCost, "amount" | "period">>): number {
  return round2(costs.reduce((sum, c) => sum + (c.period === "year" ? c.amount / 12 : c.amount), 0));
}

/** Change from `before` to `now` in percent, one decimal; null without a non-zero base. */
export function percentChange(now: number | null | undefined, before: number | null | undefined): number | null {
  if (now == null || before == null || !Number.isFinite(now) || !Number.isFinite(before) || before === 0) {
    return null;
  }
  return Math.round(((now - before) / before) * 1000) / 10;
}

/** "+5.1%", "−9.6%" (a real minus sign), "0%", or "—" without a change. */
export function formatPercentChange(change: number | null | undefined): string {
  if (change == null || !Number.isFinite(change)) return "—";
  if (change === 0) return "0%";
  return `${change > 0 ? "+" : "−"}${Math.abs(change).toFixed(1)}%`;
}

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** US dollars with cents: "$1,813.95". App Store prices and RevenueCat's figures are in US dollars. */
export function formatMoney(amount: number): string {
  return USD.format(amount);
}

export const RANGE_DAYS: readonly RangeDays[] = [7, 30, 90, 365];
export const DEFAULT_RANGE: RangeDays = 30;

export function isRangeDays(value: unknown): value is RangeDays {
  return typeof value === "number" && (RANGE_DAYS as readonly number[]).includes(value);
}

/** "7 days", "30 days", "90 days", "12 months". */
export function rangeLabel(days: RangeDays): string {
  return days === 365 ? "12 months" : `${days} days`;
}

// --- Figures as the console writes them

const NUMBER = new Intl.NumberFormat("en-US");

/** "1,234" */
export const count = (n: number): string => NUMBER.format(n);

/** "1 gym", "1,234 gyms" */
export const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;

/** "Dec 14" for a yyyy-mm-dd (UTC) day. */
export function shortDay(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** `part` as a share of `whole` in percent, no more than 100; null without a whole. */
export function shareOf(part: number, whole: number): number | null {
  if (!(whole > 0)) return null;
  return Math.min(100, Math.max(0, (part / whole) * 100));
}

/** "31%", or one decimal under 10% ("7.2%"); "—" without a share. */
export function formatShare(share: number | null): string {
  if (share === null) return "—";
  if (share < 10) {
    const oneDecimal = share.toFixed(1);
    return `${oneDecimal.endsWith(".0") ? oneDecimal.slice(0, -2) : oneDecimal}%`;
  }
  return `${Math.round(share)}%`;
}

/**
 * Days as a line can show them: each day up to a month, and longer ranges as whole weeks
 * counted back from today. The odd days before the first whole week are left out, because a
 * part of a week would look like a bad one.
 */
export function chartPoints(daily: ReadonlyArray<{ day: string; views: number }>): Array<{ label: string; value: number }> {
  if (daily.length <= 31) return daily.map((d) => ({ label: shortDay(d.day), value: d.views }));
  const points: Array<{ label: string; value: number }> = [];
  for (let end = daily.length; end >= 7; end -= 7) {
    const week = daily.slice(end - 7, end);
    points.unshift({ label: `Week of ${shortDay(week[0].day)}`, value: week.reduce((sum, d) => sum + d.views, 0) });
  }
  return points;
}
