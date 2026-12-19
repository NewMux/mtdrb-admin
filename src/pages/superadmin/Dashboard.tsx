import React, { useState } from "react";
import { Link } from "react-router-dom";
import { FiAlertTriangle, FiClock } from "react-icons/fi";
import { fetchGrowth, fetchMoney, fetchToday } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import Card from "../../components/superadmin/Card";
import RangePicker from "../../components/superadmin/RangePicker";
import StatTile from "../../components/superadmin/StatTile";
import StatusIcon, { type HealthStatus } from "../../components/superadmin/StatusIcon";
import { DailyStackedBars, MrrLine } from "../../components/superadmin/MetricCharts";
import { SmartButton } from "../../components/ui/DesignSystem";
import type {
  BusinessPlanCounts,
  PlatformGrowth,
  PlatformMoney,
  PlatformToday,
  RangeDays,
  TodayItem,
} from "../../types/platformAdmin";
import {
  DEFAULT_RANGE,
  arr,
  formatMoney,
  formatPercentChange,
  mrr,
  mrrAgo,
  percentChange,
  rangeLabel,
  recentTotals,
  utcDayAgo,
  weeklyMrr,
} from "../../utils/platformMetrics";

/**
 * The owner console's first page: money, growth, usage and health at a glance,
 * with what needs the owner on top. Money, growth and Needs you load separately,
 * so one failing shows its own error (with Try again) while the rest still show.
 * Dollar figures are worked out here from counts at list prices
 * (src/utils/platformMetrics.ts).
 */

const NUMBER = new Intl.NumberFormat("en-US");
const count = (n: number) => NUMBER.format(n);
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const WHOLE_DOLLARS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
/** ARR in whole dollars: cents on a year's run rate are noise, and the tile stays narrow enough for a phone. */
const formatWholeMoney = (n: number) => WHOLE_DOLLARS.format(n);
const signedMoney = (n: number) => (n > 0 ? `+${formatMoney(n)}` : n < 0 ? `−${formatMoney(-n)}` : formatMoney(0));

/** "Dec 14" for a yyyy-mm-dd (UTC) day. */
function shortDay(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** "just now", "6 min ago", "3 h ago", "2 days ago". */
function ago(iso: string | null, now: number): string {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const minutes = Math.max(0, Math.round((now - t) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

const businessCount = (counts: BusinessPlanCounts) =>
  counts.gym_month + counts.gym_year + counts.trainer_month + counts.trainer_year;

/** Paying businesses and trackers on the snapshot `days` ago (that day's, or the latest before it); null without one. */
function payingAgo(snapshots: PlatformMoney["snapshots"], days: number): number | null {
  const target = utcDayAgo(days);
  let best: PlatformMoney["snapshots"][number] | null = null;
  for (const s of snapshots) if (s.day <= target && (!best || s.day > best.day)) best = s;
  return best ? best.paying_businesses + best.paying_customers : null;
}

// ---------------------------------------------------------------------------
// Loading and errors, per section

function LoadError({
  what,
  error,
  onRetry,
  announce = true,
}: {
  what: string;
  error: string;
  onRetry: () => void;
  /** Only the first place a failed load shows is announced to screen readers. */
  announce?: boolean;
}) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-start dark:border-red-800 dark:bg-red-900/20">
      <p className="text-sm text-red-700 dark:text-red-300" role={announce ? "alert" : undefined}>
        Couldn’t load {what}: {error}
      </p>
      <SmartButton className="mt-3" size="sm" variant="secondary" onClick={onRetry}>
        Try again
      </SmartButton>
    </div>
  );
}

function Pending({ label, className = "h-56" }: { label: string; className?: string }) {
  return (
    <div aria-busy="true" className={`animate-pulse rounded-lg bg-gray-100 dark:bg-gray-700/50 ${className}`}>
      <span className="sr-only">{label}</span>
    </div>
  );
}

/** A tile's value while its data loads or after it failed (the cards below carry the error). */
function TileValue({ loading }: { loading: boolean }) {
  return loading ? (
    <span aria-busy="true" className="inline-block h-7 w-24 animate-pulse rounded bg-gray-200 align-middle dark:bg-gray-700">
      <span className="sr-only">Loading</span>
    </span>
  ) : (
    <span>—</span>
  );
}

interface Remote<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
}

/** Renders a section from its data, or its loading state, or its error with Try again. */
function Section<T>({
  remote,
  what,
  announce,
  pendingClass,
  children,
}: {
  remote: Remote<T>;
  what: string;
  announce?: boolean;
  pendingClass?: string;
  children: (data: T) => React.ReactNode;
}) {
  if (remote.error) return <LoadError what={what} error={remote.error} onRetry={remote.refresh} announce={announce} />;
  if (!remote.data) return <Pending label={`Loading ${what}…`} className={pendingClass} />;
  return <>{children(remote.data)}</>;
}

const cardLink = "text-sm text-sky-700 hover:underline dark:text-sky-400";

// ---------------------------------------------------------------------------
// Needs you

function UrgencyChip({ urgency }: { urgency: TodayItem["urgency"] }) {
  return urgency === "urgent" ? (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300">
      <FiAlertTriangle className="h-3 w-3" aria-hidden="true" />
      Urgent
    </span>
  ) : (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
      <FiClock className="h-3 w-3" aria-hidden="true" />
      Today
    </span>
  );
}

function NeedsYouStrip({ today }: { today: PlatformToday }) {
  const items = today.items;
  if (items.length === 0) {
    return <StatusIcon status="good" label="Nothing needs you" />;
  }
  const urgent = items.filter((i) => i.urgency === "urgent").length;
  return (
    <div className="text-start">
      <p className="text-sm text-gray-700 dark:text-gray-300">
        <span className="font-semibold text-gray-900 dark:text-white">{count(items.length)} open</span>
        {urgent > 0 ? <span> · {count(urgent)} urgent</span> : null}
      </p>
      <ul className="mt-2 divide-y divide-gray-100 dark:divide-gray-700">
        {items.slice(0, 3).map((item) => (
          <li key={item.key} className="flex items-start gap-3 py-2">
            <UrgencyChip urgency={item.urgency} />
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-900 dark:text-white">{item.title}</p>
              {item.detail ? <p className="truncate text-xs text-gray-600 dark:text-gray-400">{item.detail}</p> : null}
            </div>
          </li>
        ))}
      </ul>
      {items.length > 3 ? (
        <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">and {plural(items.length - 3, "more item")}</p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Money

/** A small trend line under the MRR tile; the tile's own figures carry the information. */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(2)},${(22 - ((v - min) / span) * 20).toFixed(2)}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="mt-2 h-6 w-full" aria-hidden="true" focusable="false">
      <polyline points={points} fill="none" stroke="#257de0" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function MoneyLine({ label, hint, value, strong = false }: { label: string; hint?: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-2 ${strong ? "font-semibold" : ""}`}>
      <div className="min-w-0 text-start">
        <p className={`text-sm ${strong ? "text-gray-900 dark:text-white" : "text-gray-700 dark:text-gray-300"}`}>{label}</p>
        {hint ? <p className="text-xs text-gray-500 dark:text-gray-400">{hint}</p> : null}
      </div>
      <p className="shrink-0 text-sm tabular-nums text-gray-900 dark:text-white">{value}</p>
    </div>
  );
}

function MrrTrend({ money, windowDays }: { money: PlatformMoney; windowDays: number }) {
  const weeks = weeklyMrr(money.snapshots);
  if (weeks.length === 0) {
    return (
      <div className="flex h-56 flex-col items-center justify-center rounded-lg bg-gray-50 p-6 text-center dark:bg-gray-900/40">
        <p className="text-sm font-medium text-gray-900 dark:text-white">No history yet</p>
        <p className="mt-1 max-w-sm text-xs text-gray-600 dark:text-gray-400">
          A snapshot of every live subscription is taken each day from the day this went live. The trend starts with the
          first one.
        </p>
      </div>
    );
  }
  const points = weeks.map((w) => ({ label: shortDay(w.weekStart), value: w.mrr }));
  const first = points[0];
  const last = points[points.length - 1];
  const summary =
    points.length === 1
      ? `MRR in the week of ${last.label}: ${formatMoney(last.value)}.`
      : `MRR by week, from ${formatMoney(first.value)} in the week of ${first.label} to ${formatMoney(last.value)} in the week of ${last.label}.`;
  const now = mrr(money.plans);
  const before = mrrAgo(money.snapshots, windowDays);
  const figures = [
    { label: `${windowDays} days ago`, value: before === null ? "—" : formatMoney(before) },
    { label: "Now", value: formatMoney(now) },
    {
      label: "Change",
      value:
        before === null
          ? "—"
          : `${signedMoney(Math.round((now - before) * 100) / 100)} (${formatPercentChange(percentChange(now, before))})`,
    },
  ];
  return (
    <>
      <MrrLine points={points} formatValue={formatMoney} ariaLabel={summary} />
      <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-gray-100 pt-3 text-start dark:border-gray-700">
        {figures.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="text-xs text-gray-600 dark:text-gray-400">{f.label}</dt>
            <dd className="text-sm font-semibold tabular-nums text-gray-900 dark:text-white">{f.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/**
 * Gained, came back and lost over the last 30 days (7 on the 7-day range), from
 * the events' own times (`recent`): the weekly movements can't give this, as the
 * week the period starts in also holds days before it.
 */
function MrrThisMonth({ money }: { money: PlatformMoney }) {
  const moves = recentTotals(money.recent);
  const turningOff = businessCount(money.turning_off);
  const pastDue = businessCount(money.past_due);
  return (
    <div>
      <div className="divide-y divide-gray-100 dark:divide-gray-700">
        <MoneyLine label="New subscriptions" hint={plural(moves.counts.gained, "subscription")} value={signedMoney(moves.gained)} />
        <MoneyLine label="Came back" hint={plural(moves.counts.cameBack, "subscription")} value={signedMoney(moves.cameBack)} />
        <MoneyLine
          label="Cancelled or lapsed"
          hint={plural(moves.counts.lost, "subscription")}
          value={signedMoney(-moves.lost)}
        />
        <MoneyLine label="Net change" value={signedMoney(moves.net)} strong />
      </div>
      <ul className="mt-3 space-y-1.5 rounded-lg bg-gray-50 p-3 text-start text-sm text-gray-700 dark:bg-gray-900/40 dark:text-gray-300">
        <li>
          <span className="font-medium text-gray-900 dark:text-white">At risk:</span> {count(turningOff)} set not to renew,{" "}
          {formatMoney(mrr(money.turning_off))} a month
        </li>
        <li>
          <span className="font-medium text-gray-900 dark:text-white">Billing issues:</span> {count(pastDue)},{" "}
          {formatMoney(mrr(money.past_due))} a month
        </li>
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Growth

const KIND_SERIES = [
  { key: "customers", label: "Customers", color: "#257de0" },
  { key: "trainers", label: "Trainers", color: "#f47230" },
  { key: "gyms", label: "Gyms", color: "#00b894" },
];

function signupTotals(growth: PlatformGrowth) {
  const totals = { customers: 0, trainers: 0, gyms: 0 };
  for (const d of growth.signups_daily) {
    totals.customers += d.customers;
    totals.trainers += d.trainers;
    totals.gyms += d.gyms;
  }
  return { ...totals, all: totals.customers + totals.trainers + totals.gyms };
}

function NewAccounts({ growth }: { growth: PlatformGrowth }) {
  const totals = signupTotals(growth);
  const days = growth.signups_daily.map((d) => ({
    label: shortDay(d.day),
    values: { customers: d.customers, trainers: d.trainers, gyms: d.gyms },
  }));
  const summary =
    `New accounts per day over the last ${rangeLabel(growth.days)}: ${count(totals.all)} in all, ` +
    `${plural(totals.customers, "customer")}, ${plural(totals.trainers, "trainer")} and ${plural(totals.gyms, "gym")}.`;
  return <DailyStackedBars days={days} series={KIND_SERIES} ariaLabel={summary} />;
}

function BusinessFunnel({ growth }: { growth: PlatformGrowth }) {
  const { gym, trainer, median_days_to_subscribe: median } = growth.business_funnel;
  const signedUp = gym.signed_up + trainer.signed_up;
  const steps = [
    { label: "Signed up", value: signedUp },
    { label: "Confirmed their email", value: gym.confirmed + trainer.confirmed },
    { label: "Added a first client or member", value: gym.first_member + trainer.first_member },
    { label: "Subscribed", value: gym.subscribed + trainer.subscribed },
  ];
  return (
    <div className="text-start">
      <ol className="space-y-3">
        {steps.map((step) => {
          const share = signedUp > 0 ? Math.round((step.value / signedUp) * 100) : null;
          return (
            <li key={step.label}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-gray-700 dark:text-gray-300">{step.label}</span>
                <span className="shrink-0 tabular-nums">
                  <span className="font-semibold text-gray-900 dark:text-white">{count(step.value)}</span>
                  <span className="ms-2 text-gray-600 dark:text-gray-400">{share === null ? "—" : `${share}%`}</span>
                </span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700" aria-hidden="true">
                <div className="h-full rounded-full" style={{ width: `${share ?? 0}%`, backgroundColor: "#257de0" }} />
              </div>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-xs text-gray-600 dark:text-gray-400">
        Percentages are of those who signed up.
        {median !== null ? ` A median ${median} days from signing up to subscribing.` : ""}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Health

interface HealthRow {
  name: string;
  /** None: nothing to judge yet (shown without an icon). */
  status?: HealthStatus;
  label: string;
  detail?: string;
}

function healthRows(today: PlatformToday, now: number): HealthRow[] {
  const { site, functions, signup_emails: emails, billing } = today.health;
  const rows: HealthRow[] = [];

  rows.push(
    site.ok === null
      ? { name: "Website", status: "warning", label: "Not checked yet" }
      : site.ok
        ? { name: "Website", status: "good", label: "Up", detail: `Checked ${ago(site.checked_at, now)}` }
        : {
            name: "Website",
            status: "critical",
            label: `Down: ${plural(site.consecutive_failures, "failed check")} in a row`,
            detail: `Checked ${ago(site.checked_at, now)}`,
          },
  );

  const failing = functions.filter((f) => f.errors_24h > 0);
  const errors = failing.reduce((sum, f) => sum + f.errors_24h, 0);
  const lastHour = failing.some((f) => f.last_error_at && now - Date.parse(f.last_error_at) <= 60 * 60_000);
  rows.push(
    errors === 0
      ? { name: "Server errors, 24 hours", status: "good", label: "None" }
      : {
          name: "Server errors, 24 hours",
          status: lastHour ? "critical" : "warning",
          label: `${plural(errors, "error")} in ${plural(failing.length, "function")}`,
          detail: failing.map((f) => f.name).join(", "),
        },
  );

  // Email sign-ups from 24 hours to 1 hour ago: the last hour's still have time to confirm.
  const { signed_up_24h: signedUp, confirmed_within_hour: confirmed } = emails;
  rows.push(
    signedUp === 0
      ? {
          name: "Sign-up emails confirmed",
          label: "No email sign-ups to check",
          detail: "From 24 hours to 1 hour ago",
        }
      : {
          name: "Sign-up emails confirmed",
          status: confirmed === 0 && signedUp >= 3 ? "critical" : confirmed * 2 < signedUp ? "warning" : "good",
          label: `${count(confirmed)} of ${count(signedUp)} within an hour`,
          detail: "Email sign-ups from 24 hours to 1 hour ago",
        },
  );

  const syncFailing = today.items.some((i) => i.kind === "sync");
  const lastEvent = billing.last_event_at ? `Last App Store event ${ago(billing.last_event_at, now)}` : undefined;
  rows.push(
    syncFailing
      ? { name: "Purchases syncing", status: "critical", label: "Failing", detail: lastEvent }
      : billing.sync_errors_7d > 0
        ? {
            name: "Purchases syncing",
            status: "warning",
            label: `${plural(billing.sync_errors_7d, "error")} in 7 days`,
            detail: lastEvent,
          }
        : {
            name: "Purchases syncing",
            status: "good",
            label: billing.last_event_at
              ? `${plural(billing.events_24h, "App Store event")} in 24 hours`
              : "No App Store events yet",
            detail: lastEvent,
          },
  );

  const lastCheck = today.job.last_check_at;
  const stale = !lastCheck || now - Date.parse(lastCheck) > 60 * 60_000;
  rows.push(
    !lastCheck
      ? { name: "Alert check", status: "critical", label: "Hasn’t run yet", detail: "Runs every 15 minutes" }
      : {
          name: "Alert check",
          status: stale ? "warning" : "good",
          label: `Ran ${ago(lastCheck, now)}`,
          detail: "Runs every 15 minutes",
        },
  );
  return rows;
}

function Health({ today }: { today: PlatformToday }) {
  const rows = healthRows(today, Date.now());
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {rows.map((row) => (
        <li key={row.name} className="min-w-0 text-start">
          <p className="text-xs font-medium text-gray-600 dark:text-gray-400">{row.name}</p>
          {row.status ? (
            <StatusIcon className="mt-1" status={row.status} label={row.label} />
          ) : (
            <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">{row.label}</p>
          )}
          {row.detail ? <p className="mt-0.5 break-words text-xs text-gray-500 dark:text-gray-400">{row.detail}</p> : null}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------

export default function Dashboard() {
  const [range, setRange] = useState<RangeDays>(DEFAULT_RANGE);
  const money = useRemoteData(() => fetchMoney(range), [range]);
  const growth = useRemoteData(() => fetchGrowth(range), [range]);
  const today = useRemoteData(fetchToday, []);

  // "This month" and the MRR change look back 30 days, or 7 on the 7-day range
  // (whose snapshots and movements don't reach further).
  const m = money.error ? null : money.data;
  const g = growth.error ? null : growth.data;
  const windowDays = Math.min(m?.days ?? range, 30);
  const mrrNow = m ? mrr(m.plans) : null;
  const mrrBefore = m ? mrrAgo(m.snapshots, windowDays) : null;
  const payingNow = m ? m.paying.businesses + m.paying.customers : null;
  const payingBefore = m ? payingAgo(m.snapshots, windowDays) : null;
  const signups = g ? signupTotals(g) : null;
  const refreshing = (r: { data: unknown; loading: boolean }) => (r.data && r.loading ? "opacity-60 transition-opacity" : "");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="text-start">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Dashboard</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">How MTDRB is doing: money, growth, usage and health.</p>
        </div>
        <RangePicker value={range} onChange={setRange} />
      </div>

      <Card
        title="Needs you"
        action={
          <Link to="/superadmin/needs-you" className={cardLink}>
            Open Needs you
          </Link>
        }
      >
        <Section remote={today} what="what needs you" pendingClass="h-20">
          {(data) => <NeedsYouStrip today={data} />}
        </Section>
      </Card>

      <div className={`grid grid-cols-2 gap-4 lg:grid-cols-3 ${refreshing(money)}`}>
        <StatTile
          to="/superadmin/money"
          label="MRR"
          value={mrrNow !== null ? formatMoney(mrrNow) : <TileValue loading={money.loading} />}
          delta={mrrNow !== null ? { percent: percentChange(mrrNow, mrrBefore), label: `vs ${windowDays} days ago` } : null}
          hint={m ? "Live App Store plans at list prices" : undefined}
        >
          {m ? <Sparkline values={weeklyMrr(m.snapshots).map((w) => w.mrr)} /> : null}
        </StatTile>
        <StatTile
          to="/superadmin/money"
          label="ARR"
          value={mrrNow !== null ? formatWholeMoney(arr(mrrNow)) : <TileValue loading={money.loading} />}
          hint={m ? "MRR × 12" : undefined}
        />
        <StatTile
          to="/superadmin/money"
          label={`Proceeds, last ${rangeLabel(m?.days ?? range)}`}
          value={m ? formatMoney(m.totals.proceeds) : <TileValue loading={money.loading} />}
          hint={m ? `of ${formatMoney(m.totals.billed)} billed, after Apple’s commission and tax` : undefined}
        />
        <StatTile
          to="/superadmin/money"
          label="Paying"
          value={payingNow !== null ? count(payingNow) : <TileValue loading={money.loading} />}
          delta={payingNow !== null ? { percent: percentChange(payingNow, payingBefore), label: `vs ${windowDays} days ago` } : null}
          hint={m ? `${plural(m.paying.businesses, "business", "businesses")} · ${plural(m.paying.customers, "tracker")}` : undefined}
        />
        <StatTile
          to="/superadmin/growth"
          label={`New accounts, ${rangeLabel(g?.days ?? range)}`}
          value={signups ? count(signups.all) : <TileValue loading={growth.loading} />}
          delta={
            g && signups
              ? { percent: percentChange(signups.all, g.previous_total), label: `vs the ${rangeLabel(g.days)} before` }
              : null
          }
          hint={
            signups
              ? `${plural(signups.customers, "customer")} · ${plural(signups.trainers, "trainer")} · ${plural(signups.gyms, "gym")}`
              : undefined
          }
        />
        <StatTile
          to="/superadmin/growth"
          label="Active people, 7 days"
          value={g ? count(g.active_people_7d[0]) : <TileValue loading={growth.loading} />}
          delta={g ? { percent: percentChange(g.active_people_7d[0], g.active_people_7d[1]), label: "vs the 7 days before" } : null}
          hint={g ? "Logged something or came to a session" : undefined}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card
          className={`lg:col-span-2 ${refreshing(money)}`}
          title="Monthly recurring revenue"
          hint="By week, from the daily snapshot of live App Store plans at list prices"
          action={
            <Link to="/superadmin/money" className={cardLink}>
              Open Money
            </Link>
          }
        >
          <Section remote={money} what="money">
            {(data) => <MrrTrend money={data} windowDays={windowDays} />}
          </Section>
        </Card>
        <Card
          className={refreshing(money)}
          title={windowDays >= 30 ? "MRR this month" : "MRR this week"}
          hint={`Subscriptions in the last ${windowDays} days, at monthly list prices`}
        >
          <Section remote={money} what="money" announce={false}>
            {(data) => <MrrThisMonth money={data} />}
          </Section>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card
          className={`lg:col-span-2 ${refreshing(growth)}`}
          title="New accounts per day"
          hint="Customers, personal trainers and gyms who signed up"
          action={
            <Link to="/superadmin/growth" className={cardLink}>
              Open Growth and usage
            </Link>
          }
        >
          <Section remote={growth} what="growth and usage">
            {(data) => <NewAccounts growth={data} />}
          </Section>
        </Card>
        <Card
          className={refreshing(growth)}
          title="Business sign-up funnel"
          hint={`Gyms and personal trainers who signed up in the last ${rangeLabel(g?.days ?? range)}`}
        >
          <Section remote={growth} what="growth and usage" announce={false}>
            {(data) => <BusinessFunnel growth={data} />}
          </Section>
        </Card>
      </div>

      <Card
        title="Health"
        action={
          <Link to="/superadmin/needs-you" className={cardLink}>
            Is everything working?
          </Link>
        }
      >
        <Section remote={today} what="health" announce={false} pendingClass="h-16">
          {(data) => <Health today={data} />}
        </Section>
      </Card>
    </div>
  );
}
