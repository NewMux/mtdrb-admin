import React from "react";
import { Link } from "react-router-dom";
import { fetchFeatureUse } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import type { BusinessFeatureKey, CustomerFeatureKey, PlatformFeatureUse, RangeDays } from "../../types/platformAdmin";
import { rangeLabel } from "../../utils/platformMetrics";
import { SmartButton } from "../ui/DesignSystem";
import Card from "./Card";
import KindBadge from "./KindBadge";

/**
 * Which parts of the product people use, from platform_feature_use(p_days): counts only,
 * never who. It loads apart from the rest of the Growth page, so one failing leaves the other.
 */

const NUMBER = new Intl.NumberFormat("en-US");
const TH = "px-2 py-2 text-xs font-semibold text-gray-600 dark:text-gray-300";
const ROW_TH = "px-2 py-2 text-start font-normal text-gray-900 dark:text-white";
const TD = "px-2 py-2 text-end tabular-nums text-gray-900 dark:text-white";
const MUTED = "text-gray-600 dark:text-gray-400";

const BUSINESS_FEATURES: Record<BusinessFeatureKey, string> = {
  plan_sales: "Plans and packages sold",
  bookings: "Class and session bookings",
  check_ins: "Check-ins",
  shop: "Shop sales",
  coached_sessions: "Workouts logged for a client",
  programmes: "Programmes given",
  client_files: "Client notes, measurements and goals",
  expenses: "Expenses",
  tasks: "Tasks",
  messages: "Reminders and follow-ups sent",
  leads: "Leads",
  promo_codes: "Promo codes used",
  app_requests: "Requests from customers",
  share_links: "Shared invoices and progress",
  app_members: "Members with MTDRB Go",
  listing: "Listed in Discover",
  repeat_invoices: "Repeating invoices",
  custom_roles: "Their own staff roles",
  door_readers: "Door readers",
  calendar: "Calendar link",
  ai_apps: "ChatGPT or Claude connected",
};

const CUSTOMER_FEATURES: Record<CustomerFeatureKey, string> = {
  workouts: "Workouts",
  meals: "Food",
  water: "Water (days)",
  body: "Weight and measurements",
  daily_check_ins: "Daily check-ins",
  weekly_check_ins: "Weekly check-ins",
  challenges: "Challenges joined",
  events: "Community events",
  requests: "Requests to a gym or coach",
  goals: "A goal or calorie target",
  communities: "In a community",
  sharing: "Sharing their log with a coach",
};

/** A share of `whole` as a thin bar with its figure; "—" when there is nobody to share. */
function Share({ part, whole }: { part: number; whole: number }) {
  const percent = whole > 0 ? Math.min(100, Math.round((part / whole) * 100)) : null;
  return (
    <span className="flex items-center justify-end gap-2">
      <span aria-hidden="true" className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-gray-100 sm:block dark:bg-gray-700">
        <span className="block h-full rounded-full bg-[#257de0]" style={{ width: `${percent ?? 0}%` }} />
      </span>
      <span className="w-10">{percent === null ? "—" : `${percent}%`}</span>
    </span>
  );
}

function Name({ label, now }: { label: string; now: boolean }) {
  return (
    <th scope="row" className={ROW_TH}>
      {label}
      {now ? <> <span className={`text-xs ${MUTED}`}>· now</span></> : null}
    </th>
  );
}

function BusinessFeatures({ use }: { use: PlatformFeatureUse }) {
  const { gyms, trainers } = use.businesses;
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[26rem] text-sm">
        <thead>
          <tr className="border-b border-gray-200 dark:border-gray-700">
            <th scope="col" className={`${TH} text-start`}>Part</th>
            <th scope="col" className={`${TH} text-end`}>Of all</th>
            <th scope="col" className={`${TH} text-end`}>Gyms</th>
            <th scope="col" className={`${TH} text-end`}>Trainers</th>
            <th scope="col" className={`${TH} text-end`}>Times</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
          {use.features.map((row) => (
            <tr key={row.key}>
              <Name label={BUSINESS_FEATURES[row.key] ?? row.key} now={row.now} />
              <td className={TD}><Share part={row.gyms + row.trainers} whole={gyms + trainers} /></td>
              <td className={TD}>{NUMBER.format(row.gyms)}</td>
              <td className={TD}>{NUMBER.format(row.trainers)}</td>
              <td className={TD}>{NUMBER.format(row.uses)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CustomerFeatures({ use }: { use: PlatformFeatureUse }) {
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[20rem] text-sm">
        <thead>
          <tr className="border-b border-gray-200 dark:border-gray-700">
            <th scope="col" className={`${TH} text-start`}>Part</th>
            <th scope="col" className={`${TH} text-end`}>Of active</th>
            <th scope="col" className={`${TH} text-end`}>People</th>
            <th scope="col" className={`${TH} text-end`}>Times</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
          {use.customer_features.map((row) => (
            <tr key={row.key}>
              <Name label={CUSTOMER_FEATURES[row.key] ?? row.key} now={row.now} />
              <td className={TD}>
                {/* What somebody has now is not a share of who was active in the range. */}
                {row.now ? "—" : <Share part={row.people} whole={use.customers} />}
              </td>
              <td className={TD}>{NUMBER.format(row.people)}</td>
              <td className={TD}>{NUMBER.format(row.uses)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Dec 3" this year, "Dec 3, 2025" before; "never" without a date. */
function dayOf(at: string | null): string {
  if (!at) return "never";
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "never";
  const sameYear = d.getUTCFullYear() === new Date().getUTCFullYear();
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC", ...(sameYear ? {} : { year: "numeric" }) });
}

function Quiet({ use }: { use: PlatformFeatureUse }) {
  if (use.quiet.length === 0) {
    return <p className={`text-start text-sm ${MUTED}`}>Every business with a plan has used it in the last 14 days.</p>;
  }
  return (
    <>
      <ul className="divide-y divide-gray-100 text-start dark:divide-gray-700">
        {use.quiet.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <Link to={`/superadmin/tenants/${b.id}`} className="font-medium text-blue-700 hover:underline dark:text-blue-300">
                {b.name}
              </Link>
              <KindBadge kind={b.kind} />
            </span>
            <span className={MUTED}>
              Last used: {dayOf(b.last_used)} · signed in: {dayOf(b.last_sign_in)}
            </span>
          </li>
        ))}
      </ul>
      {use.quiet_total > use.quiet.length ? (
        <p className={`mt-2 text-start text-sm ${MUTED}`}>
          and {NUMBER.format(use.quiet_total - use.quiet.length)} more
        </p>
      ) : null}
    </>
  );
}

export default function FeatureUse({ days }: { days: RangeDays }) {
  const { data, error, loading, refresh } = useRemoteData(() => fetchFeatureUse(days), [days]);
  if (error) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-start dark:border-red-800 dark:bg-red-900/20">
        <p className="text-sm text-red-700 dark:text-red-300" role="alert">
          Couldn’t load what people use: {error}
        </p>
        <SmartButton className="mt-3" size="sm" variant="secondary" onClick={refresh}>
          Try again
        </SmartButton>
      </div>
    );
  }
  if (!data) {
    return (
      <div aria-busy="true" className="h-64 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-700/50">
        <span className="sr-only">Loading what people use…</span>
      </div>
    );
  }
  const { gyms, trainers } = data.businesses;
  const range = rangeLabel(data.days);
  return (
    <div className={`space-y-6 ${loading ? "opacity-60 transition-opacity" : ""}`}>
      <Card
        title={`Gone quiet (${NUMBER.format(data.quiet_total)})`}
        hint="Businesses with a plan where nobody recorded anything in the last 14 days, whatever the range. Automatic invoices and messages don’t count."
      >
        <Quiet use={data} />
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card
          className="min-w-0"
          title="What businesses use"
          hint={`The ${NUMBER.format(gyms)} gyms and ${NUMBER.format(trainers)} trainers with a plan, last ${range}. “Now” means set up at the moment.`}
        >
          <BusinessFeatures use={data} />
        </Card>
        <Card
          className="min-w-0"
          title="What customers use"
          hint={`${NUMBER.format(data.customers)} customers did something in the last ${range}`}
        >
          <CustomerFeatures use={data} />
        </Card>
      </div>
    </div>
  );
}
