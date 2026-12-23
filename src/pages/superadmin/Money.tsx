import React, { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-hot-toast";
import { FiEdit2, FiPlus, FiTrash2 } from "react-icons/fi";
import i18n from "../../i18n";
import { deleteCost, fetchMoney } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import Card from "../../components/superadmin/Card";
import CostForm from "../../components/superadmin/CostForm";
import RangePicker from "../../components/superadmin/RangePicker";
import StatTile from "../../components/superadmin/StatTile";
import { GainLossBars, StackedPlanArea } from "../../components/superadmin/MetricCharts";
import { SmartButton, UnifiedModal } from "../../components/ui";
import type {
  BillingEventSummary,
  DailySnapshot,
  PlanCounts,
  PlanKey,
  PlanMovement,
  PlatformCost,
  PlatformMoney,
  RangeDays,
} from "../../types/platformAdmin";
import { countryName as regionName } from "../../utils/platformAdmin";
import {
  DEFAULT_RANGE,
  PLAN_KEYS,
  PLAN_LABEL,
  PRICES,
  arr,
  costsMonthly,
  formatMoney,
  monthlyValue,
  movementTotals,
  mrr,
  mrrAgo,
  mrrByPlan,
  percentChange,
  rangeLabel,
  utcDay,
  utcDayAgo,
  weekStartOf,
  weeklyMrr,
} from "../../utils/platformMetrics";

/**
 * The owner console's Money page: everything sold in MTDRB Go through the App
 * Store, what Apple keeps, what reaches the owner, and what the business costs.
 * One call (platform_money) feeds it. MRR, ARR and every other dollar figure
 * built from counts is worked out here at list prices (src/utils/platformMetrics.ts);
 * billed, proceeds and refunds are RevenueCat's figures from the stored events.
 */

const DAY_MS = 86_400_000;
const NUMBER = new Intl.NumberFormat("en-US");
const count = (n: number) => NUMBER.format(n);
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const round2 = (n: number) => Math.round(n * 100) / 100;
const WHOLE_DOLLARS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
/** ARR in whole dollars: cents on a year's run rate are noise. */
const formatWholeMoney = (n: number) => WHOLE_DOLLARS.format(n);
/** "$19.99", or "−$19.99" with a real minus sign. */
const money = (n: number) => (n < 0 ? `−${formatMoney(-n)}` : formatMoney(n));
/** An amount taken off: "−$332.19" (or "+$4.00" when, after refunds, it comes back). */
const deduction = (n: number) => (n > 0 ? `−${formatMoney(n)}` : n < 0 ? `+${formatMoney(-n)}` : formatMoney(0));
/** "+4", "−3", "0". */
const signedCount = (n: number) => (n > 0 ? `+${count(n)}` : n < 0 ? `−${count(-n)}` : "0");

/** Plan colours, as the charts draw them (both gym periods are one band, and both tracker periods). */
const PLAN_COLOR: Readonly<Record<PlanKey, string>> = {
  gym_month: "#257de0",
  gym_year: "#257de0",
  trainer_month: "#f47230",
  trainer_year: "#00b894",
  tracker_month: "#f2a600",
  tracker: "#f2a600",
};

/** The plan as the activity list names it: "Go Pro yearly · new". */
const PLAN_SHORT: Readonly<Record<PlanKey, string>> = {
  gym_month: "MTDRB Gym monthly",
  gym_year: "MTDRB Gym yearly",
  trainer_month: "Go Pro monthly",
  trainer_year: "Go Pro yearly",
  tracker_month: "Tracker monthly",
  tracker: "Tracker yearly",
};

/** The six Gulf countries the app is sold in, named as the owner reads them. */
const COUNTRY_NAMES: Readonly<Record<string, string>> = {
  SA: "Saudi Arabia",
  AE: "United Arab Emirates",
  KW: "Kuwait",
  BH: "Bahrain",
  QA: "Qatar",
  OM: "Oman",
};

function countryName(code: string): string {
  if (!code || code === "unknown") return "Not known yet";
  return COUNTRY_NAMES[code.toUpperCase()] ?? regionName(code.toUpperCase());
}

/** "Dec 14" for a yyyy-mm-dd (UTC) day. */
function shortDay(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** "Dec 19, 08:12", in the owner's time zone. */
function eventTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

const sumCounts = (counts: Partial<PlanCounts>) => PLAN_KEYS.reduce((sum, plan) => sum + (counts[plan] ?? 0), 0);

/** The snapshot `days` ago (that UTC day's, or the latest before it); null when the history doesn't reach back. */
function snapshotAgo(snapshots: readonly DailySnapshot[], days: number): DailySnapshot | null {
  const target = utcDayAgo(days);
  let best: DailySnapshot | null = null;
  for (const s of snapshots) if (s.day <= target && (!best || s.day > best.day)) best = s;
  return best;
}

interface GainLossWeek {
  weekStart: string;
  gained: number;
  lost: number;
}

/**
 * MRR gained (new and returning subscriptions) and lost (expiries) per week,
 * valued at each plan's monthly list price, for every week of the window, so a
 * quiet week shows as a gap rather than disappearing.
 */
function gainLossWeeks(movements: readonly PlanMovement[], days: number): GainLossWeek[] {
  const byWeek = new Map<string, { gained: number; lost: number }>();
  for (const m of movements) {
    if (!PLAN_KEYS.includes(m.plan_key)) continue;
    const value = monthlyValue(m.plan_key);
    const week = byWeek.get(m.week_start) ?? { gained: 0, lost: 0 };
    week.gained += (m.gained + m.came_back) * value;
    week.lost += m.lost * value;
    byWeek.set(m.week_start, week);
  }
  const starts = new Set(byWeek.keys());
  const last = weekStartOf(utcDayAgo(0));
  for (let week = weekStartOf(utcDayAgo(days)); week <= last; week = utcDay(new Date(Date.parse(week) + 7 * DAY_MS))) {
    starts.add(week);
  }
  return [...starts].sort().map((weekStart) => ({
    weekStart,
    gained: round2(byWeek.get(weekStart)?.gained ?? 0),
    lost: round2(byWeek.get(weekStart)?.lost ?? 0),
  }));
}

/** What happened, in words: "new", "renewed", "refunded", "billing issue". */
function whatHappened(event: BillingEventSummary): string {
  switch (event.type) {
    case "INITIAL_PURCHASE":
      return event.trial ? "free trial started" : "new";
    case "RENEWAL":
      return "renewed";
    case "NON_RENEWING_PURCHASE":
      return "one-off purchase";
    case "CANCELLATION":
      switch (event.cancel_reason) {
        case "CUSTOMER_SUPPORT":
          return "refunded";
        case "UNSUBSCRIBE":
          return event.trial ? "free trial, set not to renew" : "set not to renew";
        case "PRICE_INCREASE":
          return "set not to renew (price rise)";
        case "BILLING_ERROR":
          return "cancelled: payment failed";
        default:
          return "cancelled";
      }
    case "UNCANCELLATION":
      return "set to renew again";
    case "BILLING_ISSUE":
      return "billing issue";
    case "EXPIRATION":
      return event.trial ? "free trial ended" : "expired";
    case "PRODUCT_CHANGE":
      return "changed plan";
    case "REFUND_REVERSED":
      return "refund reversed";
    case "SUBSCRIPTION_PAUSED":
      return "paused";
    case "SUBSCRIPTION_EXTENDED":
      return "extended";
    case "TRANSFER":
      return "moved to another account";
    case "TEMPORARY_ENTITLEMENT_GRANT":
      return "temporary access";
    default:
      return event.type.toLowerCase().replace(/_/g, " ");
  }
}

function eventLabel(event: BillingEventSummary): string {
  const plan = event.plan_key && event.plan_key in PLAN_SHORT ? PLAN_SHORT[event.plan_key] : "Unknown product";
  return `${plan} · ${whatHappened(event)}`;
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong.";
}

// ---------------------------------------------------------------------------
// Pieces

const cellMuted = "text-gray-700 dark:text-gray-300";
const headCell = "px-2 py-2 text-xs font-medium text-gray-600 dark:text-gray-400";
const bodyCell = "px-2 py-2";
const rowBorder = "border-t border-gray-100 dark:border-gray-700";
const linkClass = "text-sky-700 hover:underline dark:text-sky-400";

function LoadError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-start dark:border-red-800 dark:bg-red-900/20">
      <p className="text-sm text-red-700 dark:text-red-300" role="alert">
        Couldn’t load money: {error}
      </p>
      <SmartButton className="mt-3" size="sm" variant="secondary" onClick={onRetry}>
        Try again
      </SmartButton>
    </div>
  );
}

function Pending() {
  return (
    <div aria-busy="true" className="space-y-6">
      <span className="sr-only">Loading money…</span>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-700/50" />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-700/50" />
    </div>
  );
}

function EmptyNote({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[10rem] flex-col items-center justify-center rounded-lg bg-gray-50 p-6 text-center dark:bg-gray-900/40">
      {title ? <p className="text-sm font-medium text-gray-900 dark:text-white">{title}</p> : null}
      <p className={`max-w-sm text-xs text-gray-600 dark:text-gray-400 ${title ? "mt-1" : ""}`}>{children}</p>
    </div>
  );
}

function Line({
  label,
  hint,
  value,
  strong = false,
}: {
  label: string;
  hint?: string;
  value: React.ReactNode;
  strong?: boolean;
}) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-2 ${strong ? "font-semibold" : ""}`}>
      <div className="min-w-0 text-start">
        <p className={`text-sm ${strong ? "text-gray-900 dark:text-white" : "text-gray-700 dark:text-gray-300"}`}>{label}</p>
        {hint ? <p className="text-xs font-normal text-gray-500 dark:text-gray-400">{hint}</p> : null}
      </div>
      <p className="shrink-0 text-end text-sm tabular-nums text-gray-900 dark:text-white">{value}</p>
    </div>
  );
}

function Swatch({ color }: { color: string }) {
  return <span aria-hidden="true" className="me-2 inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: color }} />;
}

// ---------------------------------------------------------------------------
// Sections

function MrrByPlan({ money: m }: { money: PlatformMoney }) {
  const weeks = weeklyMrr(m.snapshots).map((w) => ({ label: shortDay(w.weekStart), byPlan: w.byPlan, mrr: w.mrr }));
  if (weeks.length === 0) {
    return (
      <EmptyNote title="No history yet">
        A snapshot of every live subscription is taken each day from the day this went live. The chart starts with the
        first one.
      </EmptyNote>
    );
  }
  const first = weeks[0];
  const last = weeks[weeks.length - 1];
  const summary =
    weeks.length === 1
      ? `MRR by plan in the week of ${last.label}: ${formatMoney(last.mrr)} in all. The By plan table gives each plan’s figures.`
      : `MRR by plan, stacked by week, from ${formatMoney(first.mrr)} in the week of ${first.label} to ` +
        `${formatMoney(last.mrr)} in the week of ${last.label}. The By plan table gives each plan’s figures.`;
  return <StackedPlanArea weeks={weeks} ariaLabel={summary} />;
}

function WhereTheMoneyWent({
  money: m,
  costsWindow,
  profit,
}: {
  money: PlatformMoney;
  costsWindow: number;
  profit: number;
}) {
  const { totals } = m;
  return (
    <div>
      <div className="divide-y divide-gray-100 dark:divide-gray-700">
        <Line label="Billed to customers" value={formatMoney(totals.billed)} strong />
        {totals.refunds_count > 0 || totals.refunds_amount !== 0 ? (
          // Net of reversed refunds: a reversal of an earlier refund brings money back (+).
          <Line
            label="Refunds"
            hint={totals.refunds_count > 0 ? plural(totals.refunds_count, "refund") : "Refunds reversed"}
            value={deduction(-totals.refunds_amount)}
          />
        ) : null}
        <Line label="Apple’s commission" value={deduction(totals.commission)} />
        <Line label="VAT, by country" value={deduction(totals.tax)} />
        <Line label="Proceeds to you" value={money(totals.proceeds)} strong />
        <Line label="Running costs" hint={`${formatMoney(costsMonthly(m.costs))} a month`} value={deduction(costsWindow)} />
        <Line label="Profit" value={money(profit)} strong />
      </div>
      <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
        Apple pays each of its fiscal months within about 45 days of the month’s end, once your proceeds pass its payment
        threshold.
      </p>
    </div>
  );
}

function GainedAndLost({ money: m }: { money: PlatformMoney }) {
  const weeks = gainLossWeeks(m.movements, m.days);
  const totals = movementTotals(m.movements);
  const windowLabel = rangeLabel(m.days);
  if (totals.counts.gained + totals.counts.cameBack + totals.counts.lost === 0) {
    return <EmptyNote>No subscriptions started, came back or ended in the last {windowLabel}.</EmptyNote>;
  }
  const gained = round2(totals.gained + totals.cameBack);
  const summary =
    `MRR gained and lost by week over the last ${windowLabel}: ${formatMoney(gained)} gained from new and returning ` +
    `subscriptions, ${formatMoney(totals.lost)} lost to cancelled or lapsed ones, net ${money(round2(gained - totals.lost))}.`;
  return (
    <GainLossBars
      weeks={weeks.map((w) => ({ label: shortDay(w.weekStart), gained: w.gained, lost: w.lost }))}
      ariaLabel={summary}
    />
  );
}

function ComingUp({ money: m }: { money: PlatformMoney }) {
  const { renewals, free_ending: freeEnding } = m.coming_up;
  const renewing = sumCounts(renewals);
  // Each renewal bills its plan's price for one period: a yearly plan its yearly price.
  const renewalValue = round2(PLAN_KEYS.reduce((sum, plan) => sum + (renewals[plan] ?? 0) * PRICES[plan].price, 0));
  const turningOff = sumCounts(m.turning_off);
  const pastDue = sumCounts(m.past_due);
  const trials = sumCounts(m.trials);
  const figure = (n: number, rest: string) => (
    <>
      <span className="font-semibold">{count(n)}</span>
      {rest ? <span className="text-gray-700 dark:text-gray-300"> · {rest}</span> : null}
    </>
  );
  return (
    <div className="divide-y divide-gray-100 dark:divide-gray-700">
      <Line label="Renewals due" hint="At list price for each billing period" value={figure(renewing, formatMoney(renewalValue))} />
      <Line
        label="On a free trial"
        hint={
          m.trials_turning_off > 0
            ? `Not in MRR. ${count(m.trials_turning_off)} turned renewal off.`
            : "Not in MRR until the first payment"
        }
        value={figure(trials, `${formatMoney(mrr(m.trials))} a month if paid`)}
      />
      <Line label="Set not to renew" value={figure(turningOff, `${formatMoney(mrr(m.turning_off))} a month`)} />
      <Line label="Billing issues (grace period)" value={figure(pastDue, `${formatMoney(mrr(m.past_due))} a month`)} />
      <Line
        label="Free access ending"
        value={
          <>
            <span className="font-semibold">{count(freeEnding)}</span>
            <span className="text-gray-700 dark:text-gray-300"> {freeEnding === 1 ? "business" : "businesses"}</span>
          </>
        }
      />
      <Line
        label={`Refunds, last ${rangeLabel(m.days)}`}
        value={figure(
          m.totals.refunds_count,
          m.totals.refunds_amount > 0
            ? `${formatMoney(m.totals.refunds_amount)} back from reversed refunds`
            : formatMoney(Math.abs(m.totals.refunds_amount)),
        )}
      />
    </div>
  );
}

function ChangeCell({ change }: { change: number | null }) {
  if (change === null) return <span className={cellMuted}>—</span>;
  const tone =
    change > 0 ? "text-emerald-700 dark:text-emerald-400" : change < 0 ? "text-red-700 dark:text-red-400" : cellMuted;
  return <span className={tone}>{signedCount(change)}</span>;
}

function ByPlan({ money: m }: { money: PlatformMoney }) {
  const before = snapshotAgo(m.snapshots, m.days);
  const values = mrrByPlan(m.plans);
  const total = mrr(m.plans);
  const share = (value: number) => (total > 0 ? `${Math.round((value / total) * 100)}%` : "—");
  const change = (plan: PlanKey) => (before ? m.plans[plan] - before[plan] : null);
  const paying = PLAN_KEYS.reduce((sum, plan) => sum + m.plans[plan], 0);
  const totalChange = before ? PLAN_KEYS.reduce((sum, plan) => sum + (change(plan) ?? 0), 0) : null;
  return (
    <div className="relative overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr>
            <th scope="col" className={`${headCell} text-start`}>Plan</th>
            <th scope="col" className={`${headCell} text-start`}>Price</th>
            <th scope="col" className={`${headCell} text-end`}>Paying</th>
            <th scope="col" className={`${headCell} text-end`}>MRR</th>
            <th scope="col" className={`${headCell} text-end`}>Share</th>
            <th scope="col" className={`${headCell} whitespace-nowrap text-end`}>Change, {rangeLabel(m.days)}</th>
          </tr>
        </thead>
        <tbody>
          {PLAN_KEYS.map((plan) => (
            <tr key={plan} className={rowBorder}>
              <th scope="row" className={`${bodyCell} whitespace-nowrap text-start font-medium text-gray-900 dark:text-white`}>
                <span className="inline-flex items-center">
                  <Swatch color={PLAN_COLOR[plan]} />
                  {PLAN_LABEL[plan]}
                </span>
              </th>
              <td className={`${bodyCell} whitespace-nowrap ${cellMuted}`}>
                {formatMoney(PRICES[plan].price)} a {PRICES[plan].period}
              </td>
              <td className={`${bodyCell} text-end tabular-nums ${cellMuted}`}>{count(m.plans[plan])}</td>
              <td className={`${bodyCell} text-end tabular-nums ${cellMuted}`}>{formatMoney(values[plan])}</td>
              <td className={`${bodyCell} text-end tabular-nums ${cellMuted}`}>{share(values[plan])}</td>
              <td className={`${bodyCell} text-end tabular-nums`}>
                <ChangeCell change={change(plan)} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-gray-200 font-semibold dark:border-gray-600">
            <th scope="row" className={`${bodyCell} text-start text-gray-900 dark:text-white`}>Total</th>
            <td className={bodyCell} />
            <td className={`${bodyCell} text-end tabular-nums text-gray-900 dark:text-white`}>{count(paying)}</td>
            <td className={`${bodyCell} text-end tabular-nums text-gray-900 dark:text-white`}>{formatMoney(total)}</td>
            <td className={`${bodyCell} text-end tabular-nums text-gray-900 dark:text-white`}>{total > 0 ? "100%" : "—"}</td>
            <td className={`${bodyCell} text-end tabular-nums`}>
              <ChangeCell change={totalChange} />
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function ByCountry({ money: m }: { money: PlatformMoney }) {
  const rows = m.by_country.map((row) => ({ code: row.country_code, paying: sumCounts(row), mrr: mrr(row) }));
  if (rows.length === 0) {
    return <EmptyNote>No one is paying through the App Store yet.</EmptyNote>;
  }
  const total = rows.reduce((sum, row) => sum + row.mrr, 0);
  return (
    <div className="relative overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr>
            <th scope="col" className={`${headCell} text-start`}>Country</th>
            <th scope="col" className={`${headCell} text-end`}>Paying</th>
            <th scope="col" className={`${headCell} text-end`}>MRR</th>
            <th scope="col" className={`${headCell} text-end`}>Share</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.code} className={rowBorder}>
              <th scope="row" className={`${bodyCell} text-start font-medium text-gray-900 dark:text-white`}>
                {countryName(row.code)}
              </th>
              <td className={`${bodyCell} text-end tabular-nums ${cellMuted}`}>{count(row.paying)}</td>
              <td className={`${bodyCell} text-end tabular-nums ${cellMuted}`}>{formatMoney(row.mrr)}</td>
              <td className={`${bodyCell} text-end tabular-nums ${cellMuted}`}>
                {total > 0 ? `${Math.round((row.mrr / total) * 100)}%` : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Who({ event }: { event: BillingEventSummary }) {
  if (event.who_kind === "customer") return <>A customer</>;
  const trainer = event.who_kind === "trainer";
  const name = event.who_name ?? (trainer ? "A personal trainer" : "A gym");
  return (
    <>
      {event.tenant_id ? (
        <Link to={`/superadmin/tenants/${event.tenant_id}`} className={linkClass}>
          {name}
        </Link>
      ) : (
        name
      )}
      {trainer && event.who_name ? <span className="font-normal text-gray-600 dark:text-gray-400"> · trainer</span> : null}
    </>
  );
}

function TestBadge() {
  return (
    <span className="ms-2 inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200">
      Test
    </span>
  );
}

function Activity({ money: m }: { money: PlatformMoney }) {
  if (m.recent_events.length === 0) {
    return <EmptyNote>No App Store activity yet. Purchases show here as RevenueCat reports them.</EmptyNote>;
  }
  const amount = (n: number | null) => (n === null ? "—" : money(n));
  return (
    <div className="relative overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr>
            <th scope="col" className={`${headCell} text-start`}>Time</th>
            <th scope="col" className={`${headCell} text-start`}>Who</th>
            <th scope="col" className={`${headCell} text-start`}>What</th>
            <th scope="col" className={`${headCell} text-start`}>Country</th>
            <th scope="col" className={`${headCell} text-end`}>Billed</th>
            <th scope="col" className={`${headCell} whitespace-nowrap text-end`}>To you</th>
          </tr>
        </thead>
        <tbody>
          {m.recent_events.map((event) => {
            const test = event.environment === "SANDBOX";
            return (
              <tr key={event.event_id} className={rowBorder}>
                <td className={`${bodyCell} whitespace-nowrap ${cellMuted}`}>
                  <time dateTime={event.event_at}>{eventTime(event.event_at)}</time>
                </td>
                <th scope="row" className={`${bodyCell} text-start font-medium text-gray-900 dark:text-white`}>
                  <Who event={event} />
                </th>
                <td className={`${bodyCell} ${cellMuted}`}>
                  {eventLabel(event)}
                  {test ? <TestBadge /> : null}
                </td>
                <td className={`${bodyCell} ${cellMuted}`}>{event.country_code ?? "—"}</td>
                <td className={`${bodyCell} whitespace-nowrap text-end tabular-nums ${cellMuted}`}>{amount(event.price)}</td>
                <td className={`${bodyCell} whitespace-nowrap text-end tabular-nums ${cellMuted}`}>{amount(event.proceeds)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RunningCosts({
  costs,
  onEdit,
  onDelete,
}: {
  costs: PlatformCost[];
  onEdit: (cost: PlatformCost) => void;
  onDelete: (cost: PlatformCost) => void;
}) {
  if (costs.length === 0) {
    return (
      <EmptyNote>
        No running costs yet. Add what the business pays for, such as hosting or the Apple Developer Program, and profit
        takes them into account.
      </EmptyNote>
    );
  }
  const actionClass =
    "inline-flex min-h-[28px] min-w-[28px] items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500";
  return (
    <div className="relative overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr>
            <th scope="col" className={`${headCell} text-start`}>Cost</th>
            <th scope="col" className={`${headCell} text-start`}>Billed</th>
            <th scope="col" className={`${headCell} whitespace-nowrap text-end`}>A month</th>
            <th scope="col" className={headCell}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {costs.map((cost) => (
            <tr key={cost.id} className={rowBorder}>
              <th scope="row" className={`${bodyCell} text-start font-medium text-gray-900 dark:text-white`}>
                {cost.name}
              </th>
              <td className={`${bodyCell} whitespace-nowrap ${cellMuted}`}>
                {formatMoney(cost.amount)} a {cost.period}
              </td>
              <td className={`${bodyCell} text-end tabular-nums ${cellMuted}`}>{formatMoney(costsMonthly([cost]))}</td>
              <td className={`${bodyCell} whitespace-nowrap text-end`}>
                <button
                  type="button"
                  onClick={() => onEdit(cost)}
                  aria-label={`Edit ${cost.name}`}
                  className={`${actionClass} text-sky-700 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-900/30`}
                >
                  <FiEdit2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(cost)}
                  aria-label={`Delete ${cost.name}`}
                  className={`${actionClass} ms-1 text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/30`}
                >
                  <FiTrash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-gray-200 font-semibold dark:border-gray-600">
            <th scope="row" className={`${bodyCell} text-start text-gray-900 dark:text-white`}>Total</th>
            <td className={bodyCell} />
            <td className={`${bodyCell} text-end tabular-nums text-gray-900 dark:text-white`}>{formatMoney(costsMonthly(costs))}</td>
            <td className={bodyCell} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function DeleteCostDialog({
  cost,
  onClose,
  onDeleted,
}: {
  cost: PlatformCost | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const confirm = async () => {
    if (!cost || deleting) return;
    setDeleting(true);
    try {
      await deleteCost(cost.id);
      toast.success(i18n.t("toasts.ownerCostDeleted"));
      onDeleted();
    } catch (err) {
      toast.error(i18n.t("toasts.ownerActionFailed", { message: errorMessage(err) }));
    } finally {
      setDeleting(false);
    }
  };
  return (
    <UnifiedModal
      isOpen={cost !== null}
      onClose={onClose}
      title="Delete this cost?"
      subtitle={cost?.name}
      slideFrom="center"
      maxWidth="md"
      footer={
        <div className="flex justify-end gap-3">
          <SmartButton type="button" variant="ghost" onClick={onClose} disabled={deleting}>
            Cancel
          </SmartButton>
          <SmartButton type="button" variant="danger" onClick={confirm} loading={deleting}>
            Delete cost
          </SmartButton>
        </div>
      }
    >
      {cost ? (
        <p className="text-start text-sm text-gray-700 dark:text-gray-300">
          {cost.name}, {formatMoney(cost.amount)} a {cost.period}, comes off your running costs, so profit goes up by{" "}
          {formatMoney(costsMonthly([cost]))} a month. This can’t be undone; you can add it again later.
        </p>
      ) : null}
    </UnifiedModal>
  );
}

// ---------------------------------------------------------------------------

type CostEditor = { cost: PlatformCost | null } | null;

export default function Money() {
  const [range, setRange] = useState<RangeDays>(DEFAULT_RANGE);
  const remote = useRemoteData(() => fetchMoney(range), [range]);
  const [editor, setEditor] = useState<CostEditor>(null);
  const [deleting, setDeleting] = useState<PlatformCost | null>(null);

  const m = remote.error ? null : remote.data;
  const refreshing = remote.data && remote.loading ? "opacity-60 transition-opacity" : "";

  let content: React.ReactNode;
  if (remote.error) {
    content = <LoadError error={remote.error} onRetry={remote.refresh} />;
  } else if (!m) {
    content = <Pending />;
  } else {
    const days = m.days;
    const windowLabel = rangeLabel(days);
    // The MRR change looks back 30 days, or 7 on the 7-day range (whose snapshots don't reach further).
    const compareDays = Math.min(days, 30);
    const mrrNow = mrr(m.plans);
    const mrrBefore = mrrAgo(m.snapshots, compareDays);

    const costsMonth = costsMonthly(m.costs);
    const costsWindow = round2((costsMonth * days) / 30);
    const profit = round2(m.totals.proceeds - costsWindow);

    const businessMrr = mrr({ ...m.plans, tracker_month: 0, tracker: 0 });
    const perBusiness = m.paying.businesses > 0 ? round2(businessMrr / m.paying.businesses) : null;

    const lost = movementTotals(m.movements).lost;
    const mrrStart = mrrAgo(m.snapshots, days);
    const lostShare = mrrStart !== null && mrrStart > 0 ? Math.round((lost / mrrStart) * 1000) / 10 : null;
    const lostHint =
      mrrStart === null
        ? `No MRR history from ${windowLabel} ago yet`
        : mrrStart > 0
          ? `${formatMoney(lost)} of ${formatMoney(mrrStart)}`
          : `No MRR ${windowLabel} ago`;

    content = (
      <div className={`space-y-6 ${refreshing}`}>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
          <StatTile
            label="MRR"
            value={formatMoney(mrrNow)}
            delta={{ percent: percentChange(mrrNow, mrrBefore), label: `vs ${compareDays} days ago` }}
            hint="Live App Store plans at list prices"
          />
          <StatTile label="ARR" value={formatWholeMoney(arr(mrrNow))} hint="MRR × 12, at list prices" />
          <StatTile
            label={`Proceeds, ${windowLabel}`}
            value={money(m.totals.proceeds)}
            hint={`of ${formatMoney(m.totals.billed)} billed`}
          />
          <StatTile
            label={`Profit, ${windowLabel}`}
            value={money(profit)}
            hint={`after ${formatMoney(costsWindow)} of running costs`}
          />
          <StatTile
            label="Revenue per business"
            value={perBusiness === null ? "—" : formatMoney(perBusiness)}
            hint={
              perBusiness === null
                ? "No paying businesses yet"
                : `a month, across ${plural(m.paying.businesses, "business", "businesses")}`
            }
          />
          <StatTile label={`MRR lost, ${windowLabel}`} value={lostShare === null ? "—" : `${lostShare.toFixed(1)}%`} hint={lostHint} />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card
            className="lg:col-span-2"
            title="MRR by plan"
            hint={`By week, last ${windowLabel}. Hover a week for each plan’s figure.`}
          >
            <MrrByPlan money={m} />
          </Card>
          <Card title="Where the money went" hint={`Last ${windowLabel}`}>
            <WhereTheMoneyWent money={m} costsWindow={costsWindow} profit={profit} />
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card
            className="lg:col-span-2"
            title="MRR gained and lost"
            hint="By week. New and returning subscriptions above the line, cancelled or lapsed below."
          >
            <GainedAndLost money={m} />
          </Card>
          <Card title="Coming up" hint="Next 30 days">
            <ComingUp money={m} />
          </Card>
        </div>

        {/* The tables take the page's whole width: side by side, the console's column is too narrow for them. */}
        <Card title="By plan" hint="Live App Store subscriptions now, at list prices">
          <ByPlan money={m} />
        </Card>
        <Card title="By country" hint="By the country of each subscriber’s latest purchase">
          <ByCountry money={m} />
        </Card>
        <Card
          title="Latest App Store activity"
          hint="Every purchase, renewal, cancellation and refund, as RevenueCat reports it. Test purchases are marked Test and don’t count."
        >
          <Activity money={m} />
        </Card>
        <Card
          title="Running costs"
          hint="What you enter here. A yearly cost counts as a twelfth a month."
          action={
            <SmartButton
              size="sm"
              variant="secondary"
              icon={<FiPlus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => setEditor({ cost: null })}
            >
              Add a cost
            </SmartButton>
          }
        >
          <RunningCosts costs={m.costs} onEdit={(cost) => setEditor({ cost })} onDelete={setDeleting} />
        </Card>

        <p className="text-start text-sm text-gray-600 dark:text-gray-400">
          Where these come from: MRR, ARR and paying counts from your database, at list prices. Billed, proceeds, refunds
          and activity from RevenueCat’s events, kept from the first sale. Costs are what you enter. Proceeds, tax and
          commission are RevenueCat’s estimates; Apple’s payout is the final figure.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="text-start">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Money</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Everything sold in MTDRB Go through the App Store, what Apple keeps, what reaches you, and what the business
            costs.
          </p>
        </div>
        <RangePicker value={range} onChange={setRange} />
      </div>

      {content}

      <CostForm
        isOpen={editor !== null}
        cost={editor?.cost ?? null}
        onClose={() => setEditor(null)}
        onSaved={() => {
          setEditor(null);
          remote.refresh();
        }}
      />
      <DeleteCostDialog
        cost={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          setDeleting(null);
          remote.refresh();
        }}
      />
    </div>
  );
}
