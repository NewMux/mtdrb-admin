import React, { useState } from "react";
import { fetchGrowth } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import Card from "../../components/superadmin/Card";
import FeatureUse from "../../components/superadmin/FeatureUse";
import RangePicker from "../../components/superadmin/RangePicker";
import StatTile from "../../components/superadmin/StatTile";
import { DailyStackedBars, MrrLine } from "../../components/superadmin/MetricCharts";
import { SmartButton } from "../../components/ui/DesignSystem";
import type {
  ActivityKey,
  BusinessFunnelSteps,
  Cohort,
  PlatformGrowth,
  RangeDays,
} from "../../types/platformAdmin";
import {
  DEFAULT_RANGE,
  formatPercentChange,
  percentChange,
  rangeLabel,
  weekStartOf,
} from "../../utils/platformMetrics";

/**
 * Growth and usage: who signs up, how far they get, and how much MTDRB Go is
 * used, from platform_growth(p_days). The range sets the sign-ups, the country
 * table, both funnels and the weeks of active people (at least the last 4);
 * the 7-day active people, the cohorts (the last 8 weeks) and "What people did"
 * are always the latest, and their cards say so. What people use, and who has gone
 * quiet, is FeatureUse with its own request.
 */

const NUMBER = new Intl.NumberFormat("en-US");
const count = (n: number) => NUMBER.format(n);
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

/** "Dec 14" for a yyyy-mm-dd (UTC) day. */
function shortDay(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** `part` as a share of `whole` in percent, no more than 100; null without a whole. */
function shareOf(part: number, whole: number): number | null {
  if (!(whole > 0)) return null;
  return Math.min(100, Math.max(0, (part / whole) * 100));
}

/** "31%", or one decimal under 10% ("7.2%"); "—" without a share. */
function formatShare(share: number | null): string {
  if (share === null) return "—";
  if (share < 10) {
    const oneDecimal = share.toFixed(1);
    return `${oneDecimal.endsWith(".0") ? oneDecimal.slice(0, -2) : oneDecimal}%`;
  }
  return `${Math.round(share)}%`;
}

const COUNTRY_NAMES: Readonly<Record<string, string>> = {
  SA: "Saudi Arabia",
  AE: "United Arab Emirates",
  KW: "Kuwait",
  BH: "Bahrain",
  QA: "Qatar",
  OM: "Oman",
};

/** The six Gulf countries by name; any other country by its code. */
function countryLabel(code: string): string {
  if (!code || code === "unknown") return "Not known yet";
  return COUNTRY_NAMES[code.toUpperCase()] ?? code;
}

// ---------------------------------------------------------------------------
// Sign-ups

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

// ---------------------------------------------------------------------------
// Tables

const TH = "px-2 py-2 text-xs font-semibold text-gray-600 dark:text-gray-300";
const ROW_TH = "px-2 py-2 text-start font-normal text-gray-900 dark:text-white";
const TD = "px-2 py-2 text-end tabular-nums text-gray-900 dark:text-white";
const MUTED = "text-gray-600 dark:text-gray-400";

function TableFrame({ minWidth, children }: { minWidth: string; children: React.ReactNode }) {
  return (
    <div className="relative overflow-x-auto">
      <table className={`w-full ${minWidth} text-sm`}>{children}</table>
    </div>
  );
}

function ByCountry({ growth }: { growth: PlatformGrowth }) {
  if (growth.by_country.length === 0) {
    return (
      <p className={`text-start text-sm ${MUTED}`}>No businesses signed up in the last {rangeLabel(growth.days)}.</p>
    );
  }
  return (
    <TableFrame minWidth="min-w-[18rem]">
      <thead>
        <tr className="border-b border-gray-200 dark:border-gray-700">
          <th scope="col" className={`${TH} text-start`}>
            Country
          </th>
          <th scope="col" className={`${TH} text-end`}>
            Businesses
          </th>
          <th scope="col" className={`${TH} text-end`}>
            Subscribed
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
        {growth.by_country.map((row) => (
          <tr key={row.country}>
            <th scope="row" className={ROW_TH}>
              {countryLabel(row.country)}
            </th>
            <td className={TD}>{count(row.businesses)}</td>
            <td className={TD}>{count(row.subscribed)}</td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  );
}

// ---------------------------------------------------------------------------
// Business funnel

type StepKey = keyof BusinessFunnelSteps;

const BUSINESS_STEPS: { key: StepKey; label: string; doing: string }[] = [
  { key: "signed_up", label: "Signed up", doing: "signing up" },
  { key: "confirmed", label: "Confirmed their email", doing: "confirming their email" },
  { key: "first_member", label: "Added a first client or member", doing: "adding a first client or member" },
  { key: "subscribed", label: "Subscribed", doing: "subscribing" },
];

const allKinds = (gym: BusinessFunnelSteps, trainer: BusinessFunnelSteps, key: StepKey) => gym[key] + trainer[key];

/**
 * The pair of neighbouring steps with the largest fall in the All column (the
 * first such pair on a tie), with each kind's figures for the same pair. The
 * steps are counted independently, so a later step can be larger than an
 * earlier one; null when no step falls.
 */
function biggestDrop(gym: BusinessFunnelSteps, trainer: BusinessFunnelSteps): string | null {
  let best: { i: number; fall: number } | null = null;
  for (let i = 1; i < BUSINESS_STEPS.length; i++) {
    const fall = allKinds(gym, trainer, BUSINESS_STEPS[i - 1].key) - allKinds(gym, trainer, BUSINESS_STEPS[i].key);
    if (fall > 0 && (!best || fall > best.fall)) best = { i, fall };
  }
  if (!best) return null;
  const from = BUSINESS_STEPS[best.i - 1];
  const to = BUSINESS_STEPS[best.i];
  const pair = (s: BusinessFunnelSteps) => `${count(s[from.key])} → ${count(s[to.key])}`;
  return (
    `Biggest drop: between ${from.doing} and ${to.doing} ` +
    `(${count(allKinds(gym, trainer, from.key))} → ${count(allKinds(gym, trainer, to.key))}; ` +
    `gyms ${pair(gym)}, trainers ${pair(trainer)}).`
  );
}

function BusinessFunnel({ growth }: { growth: PlatformGrowth }) {
  const { gym, trainer } = growth.business_funnel;
  const signedUp = gym.signed_up + trainer.signed_up;
  const drop = biggestDrop(gym, trainer);
  return (
    <div className="text-start">
      <TableFrame minWidth="min-w-[24rem]">
        <thead>
          <tr className="border-b border-gray-200 dark:border-gray-700">
            <th scope="col" className={`${TH} text-start`}>
              Step
            </th>
            <th scope="col" className={`${TH} text-end`}>
              Gyms
            </th>
            <th scope="col" className={`${TH} text-end`}>
              Trainers
            </th>
            <th scope="col" className={`${TH} text-end`}>
              All
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
          {BUSINESS_STEPS.map((step, i) => (
            <tr key={step.key}>
              <th scope="row" className={ROW_TH}>
                {step.label}
              </th>
              <td className={TD}>{count(gym[step.key])}</td>
              <td className={TD}>{count(trainer[step.key])}</td>
              <td className={`${TD} whitespace-nowrap`}>
                <span className="font-semibold">{count(allKinds(gym, trainer, step.key))}</span>
                {i > 0 ? (
                  <span className={`ms-2 text-xs ${MUTED}`}>
                    {formatShare(shareOf(allKinds(gym, trainer, step.key), signedUp))}
                  </span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
      <p className={`mt-3 text-xs ${MUTED}`}>Percentages are of those who signed up.</p>
      {drop ? <p className="mt-1 text-sm text-gray-700 dark:text-gray-300">{drop}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Customer funnel

function CustomerFunnel({ growth }: { growth: PlatformGrowth }) {
  const f = growth.customer_funnel;
  const steps = [
    { label: "Signed up", value: f.signed_up },
    { label: "Confirmed their email", value: f.confirmed },
    { label: "Logged something in week 1", value: f.active_week1 },
    { label: "Joined a gym or coach", value: f.linked },
    { label: "Bought the personal tracker", value: f.bought_tracker },
  ];
  return (
    <div className="text-start">
      <ol className="space-y-3">
        {steps.map((step, i) => {
          const share = shareOf(step.value, f.signed_up);
          return (
            <li key={step.label}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-gray-700 dark:text-gray-300">{step.label}</span>
                <span className="shrink-0 tabular-nums">
                  <span className="font-semibold text-gray-900 dark:text-white">{count(step.value)}</span>
                  {i > 0 ? <span className={`ms-2 ${MUTED}`}>{formatShare(share)}</span> : null}
                </span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700" aria-hidden="true">
                <div className="h-full rounded-full" style={{ width: `${share ?? 0}%`, backgroundColor: "#257de0" }} />
              </div>
            </li>
          );
        })}
      </ol>
      <p className={`mt-3 text-xs ${MUTED}`}>
        Percentages are of those who signed up. Anyone who signed up in the last 7 days is still in their first week.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Active people and cohorts

function ActiveWeekly({ growth }: { growth: PlatformGrowth }) {
  if (growth.active_weekly.length === 0) {
    return <p className={`text-start text-sm ${MUTED}`}>No weeks to show yet.</p>;
  }
  // The current week is still running: say so on its point.
  const thisWeek = weekStartOf(growth.generated_at);
  const points = growth.active_weekly.map((w) => ({
    label: w.week_start === thisWeek ? `${shortDay(w.week_start)} (so far)` : shortDay(w.week_start),
    value: w.people,
  }));
  const first = points[0];
  const last = points[points.length - 1];
  const summary =
    points.length === 1
      ? `Active people in the week of ${last.label}: ${count(last.value)}.`
      : `Active people per week, from ${count(first.value)} in the week of ${first.label} to ${count(last.value)} in the week of ${last.label}.`;
  return <MrrLine points={points} ariaLabel={summary} />;
}

/** The fill and text of a cohort cell: darker means more of the group came back. */
function cohortTone(pct: number): { background: string; color: string } {
  if (pct >= 100) return { background: "#1757ac", color: "#ffffff" };
  if (pct >= 60) return { background: "#2370cd", color: "#ffffff" };
  if (pct >= 50) return { background: "#6aabf1", color: "#111827" };
  return { background: "#9dc8f7", color: "#111827" };
}

const COHORT_WEEKS = 8;

function CohortCell({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) {
    return (
      <td className="h-9 border-2 border-white bg-gray-50 text-center text-gray-600 dark:border-gray-800 dark:bg-gray-900/40 dark:text-gray-400">
        —
      </td>
    );
  }
  return (
    <td className="h-9 border-2 border-white text-center tabular-nums dark:border-gray-800" style={cohortTone(value)}>
      {value}%
    </td>
  );
}

function Cohorts({ cohorts }: { cohorts: Cohort[] }) {
  if (cohorts.length === 0) {
    return <p className={`text-start text-sm ${MUTED}`}>No new customers in the last 8 weeks.</p>;
  }
  return (
    <div className="text-start">
      <TableFrame minWidth="min-w-[32rem]">
        <thead>
          <tr className="border-b border-gray-200 dark:border-gray-700">
            <th scope="col" className={`${TH} whitespace-nowrap ps-0 text-start`}>
              Week of
            </th>
            <th scope="col" className={`${TH} text-end`}>
              People
            </th>
            {Array.from({ length: COHORT_WEEKS }, (_, n) => (
              <th key={n} scope="col" className="whitespace-nowrap px-1 py-2 text-center text-xs font-semibold text-gray-600 dark:text-gray-300">
                Week {n}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cohorts.map((c) => (
            <tr key={c.week_start}>
              <th scope="row" className={`${ROW_TH} whitespace-nowrap ps-0`}>
                {shortDay(c.week_start)}
              </th>
              <td className={TD}>{count(c.people)}</td>
              {Array.from({ length: COHORT_WEEKS }, (_, n) => (
                <CohortCell key={n} value={c.weeks[n]} />
              ))}
            </tr>
          ))}
        </tbody>
      </TableFrame>
      <p className={`mt-3 text-xs ${MUTED}`}>
        Each row is the customers who signed up that week; Week 0 is the week they signed up, and each cell is the share
        active in that week. Darker blue means more came back: darkest 100%, dark 60–99%, light 50–59%, lightest under
        50%. “—” means that week isn’t over yet.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// What people did

const ACTIVITY_ROWS: { key: ActivityKey; label: string }[] = [
  { key: "workouts", label: "Workouts logged" },
  { key: "meals", label: "Meals logged" },
  { key: "checkins", label: "Daily check-ins" },
  { key: "badges", label: "Badges earned" },
  { key: "sessions_booked", label: "Sessions booked" },
  { key: "sessions_held", label: "Sessions held" },
  { key: "no_shows", label: "No-shows" },
  { key: "gym_visits", label: "Gym visits recorded" },
  { key: "community_events", label: "Community events held" },
  { key: "event_signups", label: "Event sign-ups" },
];

function WhatPeopleDid({ growth }: { growth: PlatformGrowth }) {
  return (
    <TableFrame minWidth="min-w-[32rem]">
      <thead>
        <tr className="border-b border-gray-200 dark:border-gray-700">
          <th scope="col" className={`${TH} text-start`}>
            Activity
          </th>
          <th scope="col" className={`${TH} text-end`}>
            Last 7 days
          </th>
          <th scope="col" className={`${TH} text-end`}>
            Week before
          </th>
          <th scope="col" className={`${TH} text-end`}>
            Change
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
        {ACTIVITY_ROWS.map((row) => {
          const [last, before] = growth.activity[row.key] ?? [0, 0];
          return (
            <tr key={row.key}>
              <th scope="row" className={ROW_TH}>
                {row.label}
              </th>
              <td className={TD}>{count(last)}</td>
              <td className={TD}>{count(before)}</td>
              <td className={TD}>{formatPercentChange(percentChange(last, before))}</td>
            </tr>
          );
        })}
      </tbody>
    </TableFrame>
  );
}

// ---------------------------------------------------------------------------

function Tiles({ growth }: { growth: PlatformGrowth }) {
  const range = rangeLabel(growth.days);
  const signups = signupTotals(growth);
  const { gym, trainer, median_days_to_subscribe: median } = growth.business_funnel;
  const businesses = gym.signed_up + trainer.signed_up;
  const subscribed = gym.subscribed + trainer.subscribed;
  const customers = growth.customer_funnel;
  const [activeNow, activeBefore] = growth.active_people_7d;
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
      <StatTile
        label={`New accounts, ${range}`}
        value={count(signups.all)}
        delta={{ percent: percentChange(signups.all, growth.previous_total), label: `vs the ${range} before` }}
        hint={`${plural(signups.customers, "customer")} · ${plural(signups.trainers, "trainer")} · ${plural(signups.gyms, "gym")}`}
      />
      <StatTile
        label="New businesses"
        value={count(businesses)}
        hint={`${plural(trainer.signed_up, "trainer")} · ${plural(gym.signed_up, "gym")}`}
      />
      <StatTile
        label="Businesses that subscribed"
        value={formatShare(shareOf(subscribed, businesses))}
        hint={
          businesses > 0
            ? `${count(subscribed)} of ${count(businesses)}${median !== null ? `, in a median ${median} days` : ""}`
            : "No new businesses yet"
        }
      />
      <StatTile
        label="Customers active in week 1"
        value={formatShare(shareOf(customers.active_week1, customers.signed_up))}
        hint={`${count(customers.active_week1)} of ${count(customers.signed_up)} logged something`}
      />
      <StatTile
        label="Bought the tracker"
        value={formatShare(shareOf(customers.bought_tracker, customers.signed_up))}
        hint={`${count(customers.bought_tracker)} of ${plural(customers.signed_up, "new customer")}`}
      />
      <StatTile
        label="Active people, 7 days"
        value={count(activeNow)}
        delta={{ percent: percentChange(activeNow, activeBefore), label: "vs the 7 days before" }}
        hint="Logged something or came to a session"
      />
    </div>
  );
}

function GrowthBody({ growth }: { growth: PlatformGrowth }) {
  const range = rangeLabel(growth.days);
  return (
    <>
      <Tiles growth={growth} />

      <div className="grid gap-6 lg:grid-cols-5">
        <Card
          className="min-w-0 lg:col-span-3"
          title="New accounts per day"
          hint={`Last ${range}, by kind. Hover a day for its numbers.`}
        >
          <NewAccounts growth={growth} />
        </Card>
        <Card
          className="min-w-0 lg:col-span-2"
          title="Businesses by country"
          hint={`Gyms and trainers who signed up in the last ${range}, by the country in their settings`}
        >
          <ByCountry growth={growth} />
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card
          className="min-w-0"
          title="Business funnel"
          hint={`Gyms and trainers who signed up in the last ${range}, and how far each got`}
        >
          <BusinessFunnel growth={growth} />
        </Card>
        <Card className="min-w-0" title="Customer funnel" hint={`Customers who signed up in the last ${range}`}>
          <CustomerFunnel growth={growth} />
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card
          className="min-w-0 lg:col-span-2"
          title="Active people per week"
          hint="Logged a workout, meal or check-in, or came to a session. Weeks start on Monday (UTC); the latest is still running."
        >
          <ActiveWeekly growth={growth} />
        </Card>
        <Card
          className="min-w-0 lg:col-span-3"
          title="Do customers keep coming back?"
          hint="Customers who signed up in each of the last 8 weeks, and the share active in each week since"
        >
          <Cohorts cohorts={growth.cohorts} />
        </Card>
      </div>

      <Card title="What people did" hint="Last 7 days, against the 7 days before, whatever the range">
        <WhatPeopleDid growth={growth} />
      </Card>
    </>
  );
}

export default function Growth() {
  const [range, setRange] = useState<RangeDays>(DEFAULT_RANGE);
  const growth = useRemoteData(() => fetchGrowth(range), [range]);
  const data = growth.error ? null : growth.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="text-start">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Growth and usage</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Who signs up, how far they get, and how much MTDRB Go is used. All from your own database.
          </p>
        </div>
        <RangePicker value={range} onChange={setRange} />
      </div>

      {growth.error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-start dark:border-red-800 dark:bg-red-900/20">
          <p className="text-sm text-red-700 dark:text-red-300" role="alert">
            Couldn’t load growth and usage: {growth.error}
          </p>
          <SmartButton className="mt-3" size="sm" variant="secondary" onClick={growth.refresh}>
            Try again
          </SmartButton>
        </div>
      ) : data ? (
        <div className={`space-y-6 ${growth.loading ? "opacity-60 transition-opacity" : ""}`}>
          <GrowthBody growth={data} />
        </div>
      ) : (
        <div aria-busy="true" className="h-96 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-700/50">
          <span className="sr-only">Loading growth and usage…</span>
        </div>
      )}

      <FeatureUse days={range} />
    </div>
  );
}
