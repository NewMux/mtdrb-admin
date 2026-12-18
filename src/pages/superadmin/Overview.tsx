import React, { useState } from "react";
import { Link } from "react-router-dom";
import { FiCheckCircle, FiRefreshCw } from "react-icons/fi";
import { EmptyState, SmartButton, SmartLoading } from "../../components/ui";
import AccessStateBadge from "../../components/superadmin/AccessStateBadge";
import GymsByCountryCard from "../../components/superadmin/GymsByCountryCard";
import AuditList from "../../components/superadmin/AuditList";
import KindBadge, { TestPurchaseBadge } from "../../components/superadmin/KindBadge";
import GrantAccessModal, { type GrantTarget } from "../../components/superadmin/GrantAccessModal";
import { fetchOverview } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import {
  GYM_PLAN_PRICE,
  PLATFORM_CURRENCY,
  TRACKER_YEARLY_PRICE,
  TRAINER_PRO_PRICE,
  TRAINER_PRO_YEARLY_PRICE,
} from "../../config/runtimeConfig";
import type { AccessState, EndingSoonTenant, TenantFilter } from "../../types/platformAdmin";
import {
  estimateMonthlyRevenue,
  formatDate,
  formatRelativeDays,
  planLabel,
  type PlanPrices,
} from "../../utils/platformAdmin";

const PRICES: PlanPrices = {
  gymMonthly: GYM_PLAN_PRICE,
  trainerMonthly: TRAINER_PRO_PRICE,
  trainerYearly: TRAINER_PRO_YEARLY_PRICE,
  trackerYearly: TRACKER_YEARLY_PRICE,
};

function money(amount: number): string {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: PLATFORM_CURRENCY }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${PLATFORM_CURRENCY}`;
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function StatTile({
  to,
  label,
  value,
  hint,
  emphasise = false,
}: {
  to: string;
  label: string;
  value: number;
  hint?: string;
  emphasise?: boolean;
}) {
  return (
    <Link
      to={to}
      className={`block rounded-xl border p-4 text-start transition-colors hover:border-sky-400 ${
        emphasise && value > 0
          ? "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-900/20"
          : "border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800"
      }`}
    >
      <p className="text-sm font-medium text-gray-600 dark:text-gray-400">{label}</p>
      <p className="mt-1 text-2xl font-bold text-gray-900 dark:text-white">{value}</p>
      {hint && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
    </Link>
  );
}

const tenantsLink = (filter: TenantFilter) =>
  filter === "all" ? "/superadmin/tenants" : `/superadmin/tenants?filter=${filter}`;

function Card({
  title,
  children,
  action,
  className = "",
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800 ${className}`}
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white text-start">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One "label ..... value" line in a card. */
function Line({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <span className="text-start text-gray-600 dark:text-gray-300">
        {label}
        {hint && <span className="block text-xs text-gray-500 dark:text-gray-400">{hint}</span>}
      </span>
      <span className="font-semibold tabular-nums text-gray-900 dark:text-white">{value}</span>
    </div>
  );
}

function endingPlan(t: EndingSoonTenant): string {
  return planLabel(
    {
      status: "",
      plan_tier: t.plan_tier ?? "",
      payment_provider: t.payment_provider ?? (t.access_state === "complimentary" ? "manual" : ""),
      app_plan: t.app_plan ?? null,
      billing_period: t.billing_period ?? null,
      trial_end: null,
      current_period_end: t.current_period_end,
    },
    t.kind,
  );
}

export default function Overview() {
  const { data, error, loading, refresh } = useRemoteData(fetchOverview, []);
  const [activating, setActivating] = useState<GrantTarget | null>(null);

  if (!data && loading) return <SmartLoading message="Loading overview…" />;

  if (!data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-start dark:border-red-800 dark:bg-red-900/20">
        <p className="text-sm text-red-700 dark:text-red-300" role="alert">
          {error ?? "Could not load the overview."}
        </p>
        <SmartButton className="mt-3" size="sm" onClick={refresh}>
          Try again
        </SmartButton>
      </div>
    );
  }

  const by = data.by_state;
  const { totals } = data;
  const app = data.app_store;
  const tracking = data.tracking;
  const customers = data.customers;
  const communities = data.communities;
  const stateTile = (state: AccessState, label: string, hint?: string, emphasise = false) => (
    <StatTile to={tenantsLink(state)} label={label} value={by[state] ?? 0} hint={hint} emphasise={emphasise} />
  );
  const businessesHint =
    totals.gyms !== undefined && totals.trainers !== undefined
      ? `${plural(totals.gyms, "gym")} · ${plural(totals.trainers, "trainer")} · +${totals.new_7d} this week`
      : `+${totals.new_7d} this week · +${totals.new_30d} this month`;
  const revenue = app || tracking ? estimateMonthlyRevenue(app, tracking?.active ?? 0, PRICES) : null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="text-start">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Overview</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Gyms, personal trainers and MTDRB Go customers at a glance.
          </p>
        </div>
        <SmartButton variant="secondary" size="sm" icon={<FiRefreshCw className="h-4 w-4" />} loading={loading} onClick={refresh}>
          Refresh
        </SmartButton>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
          Showing the last loaded data — refresh failed: {error}
        </p>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <StatTile to={tenantsLink("all")} label="Businesses" value={totals.tenants} hint={businessesHint} />
        {stateTile(
          "paid",
          "Paying",
          app && app.test > 0 ? `incl. ${plural(app.test, "test purchase")}` : "App Store, and Paddle for older gyms",
        )}
        {stateTile(
          "complimentary",
          "Free access",
          data.no_expiry_comps > 0 ? `${data.no_expiry_comps} with no end date` : "Given from this console",
        )}
        {stateTile("awaiting_activation", "Not subscribed", "Signed up, no plan yet")}
        {stateTile("past_due", "Payment issue", "Still has access (grace period)", true)}
        {stateTile("inactive", "No access", "Cancelled or lapsed")}
        {(by.trialing ?? 0) > 0 && stateTile("trialing", "Free trial")}
      </div>

      {(app || customers || communities) && (
        <div className="grid gap-6 lg:grid-cols-3">
          {app && (
            <Card title="App Store">
              <div className="divide-y divide-gray-100 dark:divide-gray-700">
                <Line label="MTDRB Gym · monthly" hint={`${money(PRICES.gymMonthly)} a month`} value={app.gym_month} />
                {app.gym_year > 0 && <Line label="MTDRB Gym · yearly" value={app.gym_year} />}
                <Line label="MTDRB Go Pro · monthly" hint={`${money(PRICES.trainerMonthly)} a month`} value={app.trainer_month} />
                <Line label="MTDRB Go Pro · yearly" hint={`${money(PRICES.trainerYearly)} a year`} value={app.trainer_year} />
                {tracking && (
                  <Line label="Personal tracker · yearly" hint={`${money(PRICES.trackerYearly)} a year`} value={tracking.active} />
                )}
              </div>
              {revenue !== null && (
                <p className="mt-3 rounded-lg bg-gray-50 p-3 text-start text-sm text-gray-700 dark:bg-gray-900/40 dark:text-gray-300">
                  About <span className="font-semibold text-gray-900 dark:text-white">{money(revenue)}</span> a month
                  at list prices, before Apple’s commission. Other storefronts charge in their own currency.
                </p>
              )}
              <ul className="mt-3 space-y-1 text-start text-xs text-gray-500 dark:text-gray-400">
                {app.turning_off > 0 && <li>{plural(app.turning_off, "subscription")} set not to renew</li>}
                {app.payment_issue > 0 && <li>{plural(app.payment_issue, "renewal")} Apple couldn’t charge (grace period)</li>}
                {(app.test > 0 || (tracking?.test ?? 0) > 0) && (
                  <li>
                    {plural(app.test + (tracking?.test ?? 0), "test purchase")} (TestFlight or App Review), not counted
                  </li>
                )}
                {(data.paddle_live ?? 0) > 0 && (
                  <li>{plural(data.paddle_live ?? 0, "gym")} still billed by Paddle (from before the App Store)</li>
                )}
              </ul>
            </Card>
          )}

          {customers && (
            <Card
              title="MTDRB Go customers"
              action={
                <Link to="/superadmin/customers" className="text-sm text-sky-700 hover:underline dark:text-sky-400">
                  View customers
                </Link>
              }
            >
              <div className="divide-y divide-gray-100 dark:divide-gray-700">
                <Line
                  label="Accounts"
                  hint={`+${customers.new_7d} this week · +${customers.new_30d} this month`}
                  value={customers.accounts}
                />
                {tracking && (
                  <Line
                    label="Personal tracker"
                    hint={tracking.lapsed > 0 ? `${tracking.lapsed} whose year ended` : "Yearly subscription"}
                    value={tracking.active}
                  />
                )}
                <Line label="Linked to a gym or coach" value={customers.linked} />
              </div>
              <p className="mt-3 text-start text-xs text-gray-500 dark:text-gray-400">
                Customers are MTDRB Go accounts that don’t run a business. Give one the personal tracker free from
                their page under Customers.
              </p>
            </Card>
          )}

          {communities && (
            <Card title="Communities">
              <div className="divide-y divide-gray-100 dark:divide-gray-700">
                <Line label="Communities" value={communities.total} />
                <Line
                  label="Open reports"
                  hint={
                    communities.oldest_open_report_at
                      ? `Oldest from ${formatRelativeDays(communities.oldest_open_report_at)}`
                      : undefined
                  }
                  value={communities.open_reports}
                />
              </div>
              <p className="mt-3 text-start text-xs text-gray-500 dark:text-gray-400">
                Each community’s owner and admins deal with reports in MTDRB Go. Counts only: no names or content.
              </p>
            </Card>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card
          title="Not subscribed yet"
          action={
            data.awaiting_activation.length > 0 ? (
              <Link to={tenantsLink("awaiting_activation")} className="text-sm text-sky-600 hover:underline dark:text-sky-400">
                View all
              </Link>
            ) : undefined
          }
        >
          {data.awaiting_activation.length === 0 ? (
            <EmptyState
              icon={<FiCheckCircle />}
              title="All caught up"
              description="Every business that signed up has a plan or free access."
            />
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {data.awaiting_activation.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0 text-start">
                    <div className="flex min-w-0 items-center gap-2">
                      <Link
                        to={`/superadmin/tenants/${t.id}`}
                        className="truncate text-sm font-medium text-gray-900 hover:underline dark:text-gray-100"
                      >
                        {t.name}
                      </Link>
                      <KindBadge kind={t.kind} />
                    </div>
                    <p className="truncate text-xs text-gray-500 dark:text-gray-400" title={t.admin_email ?? ""}>
                      {t.admin_email ?? "no admin email"}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Signed up {formatRelativeDays(t.created_at)} ·{" "}
                      {plural(t.members, t.kind === "trainer" ? "client" : "member")}
                      {t.admin_last_sign_in ? ` · last seen ${formatRelativeDays(t.admin_last_sign_in)}` : " · never signed in"}
                    </p>
                  </div>
                  <SmartButton
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setActivating({
                        id: t.id,
                        name: t.name,
                        kind: t.kind,
                        subscription: null,
                        accessState: "awaiting_activation",
                      })
                    }
                  >
                    Give free access
                  </SmartButton>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-start text-xs text-gray-500 dark:text-gray-400">
            They subscribe themselves in MTDRB Go. Free access is for exceptions.
          </p>
        </Card>

        <Card title="Ending in the next 14 days">
          {data.ending_soon.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400 text-start">
              No free access is running out, and no subscription is set to end.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {data.ending_soon.map((t) => {
                const end = t.ends_at ?? t.current_period_end;
                return (
                  <li key={t.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0 text-start">
                      <div className="flex min-w-0 items-center gap-2">
                        <Link
                          to={`/superadmin/tenants/${t.id}`}
                          className="truncate text-sm font-medium text-gray-900 hover:underline dark:text-gray-100"
                        >
                          {t.name}
                        </Link>
                        <KindBadge kind={t.kind} />
                        {t.is_test && <TestPurchaseBadge />}
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {endingPlan(t)} · ends {formatDate(end)} ({formatRelativeDays(end)})
                      </p>
                    </div>
                    <AccessStateBadge state={t.access_state} />
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 text-start text-xs text-gray-500 dark:text-gray-400">
            Free access running out, and App Store or Paddle plans whose renewal was turned off.
          </p>
        </Card>
      </div>

      <GymsByCountryCard />

      <Card title="Recent changes">
        <AuditList entries={data.recent_changes} showTenant emptyText="No changes made from this console yet." />
      </Card>

      {activating && (
        <GrantAccessModal
          isOpen
          tenant={activating}
          onClose={() => setActivating(null)}
          onDone={() => {
            setActivating(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}
