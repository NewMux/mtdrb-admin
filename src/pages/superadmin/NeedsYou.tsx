import React, { useId, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { toast } from "react-hot-toast";
import { FiCheckCircle, FiExternalLink, FiRefreshCw } from "react-icons/fi";
import i18n from "../../i18n";
import { EmptyState, SmartButton, SmartLoading } from "../../components/ui";
import AuditList from "../../components/superadmin/AuditList";
import Card from "../../components/superadmin/Card";
import StatusIcon, { type HealthStatus } from "../../components/superadmin/StatusIcon";
import GrantAccessModal, { type GrantTarget } from "../../components/superadmin/GrantAccessModal";
import { fetchTenantDetail, fetchToday, hideTodayItem, unhideTodayItem } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import type {
  FunctionHealth,
  HiddenTodayItem,
  PlatformToday,
  SiteAddressCheck,
  TodayHealth,
  TodayItem,
} from "../../types/platformAdmin";
import { formatDateTime } from "../../utils/platformAdmin";
import { count, plural } from "../../utils/platformMetrics";
import { functionLogsUrl } from "../../utils/supabaseProject";
import type { SuperAdminOutletContext } from "./SuperAdminLayout";

/** The secrets the alert job checks for (names only; it never reads a value). */
const REQUIRED_SECRETS: ReadonlyArray<{ name: string; label: string }> = [
  { name: "RESEND_API_KEY", label: "Email sending (Resend)" },
  { name: "REVENUECAT_SECRET_API_KEY", label: "RevenueCat secret key" },
  { name: "REVENUECAT_WEBHOOK_AUTH", label: "RevenueCat webhook value" },
];

const FUNCTION_PURPOSE: Readonly<Record<string, string>> = {
  "apple-subscription-sync": "Unlocks App Store purchases",
  "attendance-ingest": "Gym door check-ins",
  "calendar-feed": "Calendar links for staff",
  "delete-account": "Account deletion",
  "invite-staff": "Gym staff invites",
  "member-automations": "Automatic reminders by email",
  "mtdrb-mcp": "AI apps connector",
  "platform-delete-business": "Delete a business and its files",
  "platform-invite-gym": "Invite a gym or trainer",
  "platform-alerts": "These checks and alert emails",
  "push-send": "Phone notifications",
};

const NOT_CONNECTED: ReadonlyArray<{ title: string; detail: string }> = [
  {
    title: "App Store ratings and reviews",
    detail: "New reviews to answer, and the average rating. Needs an App Store Connect key.",
  },
  { title: "Support inbox", detail: "Unanswered emails to support@mtdrb.net. Needs incoming mail set up." },
  { title: "Email delivery", detail: "Bounced and undelivered sign-up emails. Needs Resend’s delivery reports." },
];

/** A function's name, linked to its logs when this build's Supabase project has a dashboard page. */
function FunctionName({ name, failing }: { name: string; failing: boolean }) {
  const url = functionLogsUrl(name);
  const weight = failing ? "font-semibold" : "";
  if (!url) return <span className={`text-gray-900 dark:text-white ${weight}`}>{name}</span>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={`text-accent hover:underline ${weight}`}>
      {name}
      <span className="sr-only"> (logs, opens in a new tab)</span>
    </a>
  );
}

/** The alert job runs every 15 minutes; with nothing for an hour it has stopped. */
const ALERT_JOB_STALE_MS = 60 * 60_000;

const linkButton =
  "inline-flex min-h-[28px] items-center justify-center gap-1.5 rounded-md border border-black/10 bg-white px-2.5 py-1 text-sm font-medium text-gray-900 shadow-sm transition-colors hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent dark:border-white/10 dark:bg-white/10 dark:text-gray-100 dark:hover:bg-white/15";

/** "just now", "42 minutes ago", "3 hours ago", "4 days ago"; "—" without a time. */
function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "—";
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "—";
  const diff = now - at;
  if (diff < 0) return formatDateTime(iso);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${plural(minutes, "minute")} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${plural(hours, "hour")} ago`;
  return `${plural(Math.floor(hours / 24), "day")} ago`;
}

/** "Today 08:45", "Yesterday 07:00", or "13 Dec 07:16" (local time). */
function shortDateTime(iso: string, now: number = Date.now()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const t = d.getTime();
  if (t >= startOfToday.getTime() && t < startOfToday.getTime() + 86_400_000) return `Today ${time}`;
  if (t >= startOfToday.getTime() - 86_400_000 && t < startOfToday.getTime()) return `Yesterday ${time}`;
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${time}`;
}

/** "7 Dec" from a yyyy-mm-dd UTC day. */
function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
}

/** The share of checks that passed, rounded down so a failure never shows as 100%. */
function passedPercent(days: ReadonlyArray<{ checks: number; failed: number }>): string | null {
  const checks = days.reduce((sum, d) => sum + d.checks, 0);
  if (checks <= 0) return null;
  const failed = days.reduce((sum, d) => sum + Math.min(d.failed, d.checks), 0);
  const percent = Math.floor(((checks - failed) / checks) * 10_000) / 100;
  return `${percent}%`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// --- Needs you items

interface ItemActions {
  busyKey: string | null;
  grantLoadingId: string | null;
  onHide: (item: TodayItem) => void;
  onGiveFreeAccess: (item: TodayItem) => void;
}

function ItemRow({ item, actions }: { item: TodayItem; actions: ItemActions }) {
  const titleId = useId();
  const urgent = item.urgency === "urgent";
  const functionName = item.key.startsWith("function:") ? item.key.slice("function:".length) : null;
  const logsUrl = functionName ? functionLogsUrl(functionName) : null;
  const stuck = item.key.startsWith("stuck:");
  return (
    <li className="relative flex flex-wrap items-start gap-x-4 gap-y-2 py-3.5 text-start">
      <div className="min-w-0 flex-1 basis-80">
        <h3 id={titleId}>
          <StatusIcon
            status={urgent ? "critical" : "warning"}
            label={<span className="text-[15px] font-semibold text-gray-900 dark:text-white">{item.title}</span>}
          />
        </h3>
        {item.detail ? (
          <p className="mt-1 break-words text-sm text-gray-600 dark:text-gray-300">{item.detail}</p>
        ) : null}
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {item.since ? (
            <>
              Since{" "}
              <time dateTime={item.since} title={formatDateTime(item.since)}>
                {timeAgo(item.since)}
              </time>
            </>
          ) : null}
          {item.since && item.email ? " · " : null}
          {item.email ? <span className="break-all">{item.email}</span> : null}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {logsUrl ? (
          <a
            href={logsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={linkButton}
            aria-describedby={titleId}
          >
            Open the function’s logs
            <FiExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
        {item.key.startsWith("reports:") ? (
          <Link to="/superadmin/moderation" className={linkButton} aria-describedby={titleId}>
            Open reports
          </Link>
        ) : null}
        {item.key.startsWith("recipes:") ? (
          <Link to="/superadmin/moderation?tab=recipes" className={linkButton} aria-describedby={titleId}>
            Open recipes
          </Link>
        ) : null}
        {item.key.startsWith("crash:") ? (
          <Link to={`/superadmin/problems?problem=${encodeURIComponent(item.key.slice("crash:".length))}`} className={linkButton} aria-describedby={titleId}>
            Open the problem
          </Link>
        ) : null}
        {item.key.startsWith("push:") ? (
          <Link to="/superadmin/growth" className={linkButton} aria-describedby={titleId}>
            See notifications
          </Link>
        ) : null}
        {item.tenant_id ? (
          <Link to={`/superadmin/tenants/${item.tenant_id}`} className={linkButton} aria-describedby={titleId}>
            Open business
          </Link>
        ) : null}
        {/* A person's item (a community's owner, a free tracker); a business's item links to the business. */}
        {item.user_id && !item.tenant_id ? (
          <Link to={`/superadmin/customers/${item.user_id}`} className={linkButton} aria-describedby={titleId}>
            Open customer
          </Link>
        ) : null}
        {stuck && item.email ? (
          <a href={`mailto:${item.email}`} className={linkButton} aria-describedby={titleId}>
            Email the admin
          </a>
        ) : null}
        {stuck && item.tenant_id ? (
          <SmartButton
            type="button"
            size="sm"
            variant="secondary"
            aria-describedby={titleId}
            loading={actions.grantLoadingId === item.tenant_id}
            onClick={() => actions.onGiveFreeAccess(item)}
          >
            Give free access
          </SmartButton>
        ) : null}
        <SmartButton
          type="button"
          size="sm"
          variant="secondary"
          aria-describedby={titleId}
          loading={actions.busyKey === item.key}
          disabled={actions.busyKey !== null && actions.busyKey !== item.key}
          onClick={() => actions.onHide(item)}
        >
          Hide for 7 days
        </SmartButton>
      </div>
    </li>
  );
}

function Group({
  title,
  note,
  items,
  emptyText,
  actions,
  headerAction,
  children,
}: {
  title: string;
  note: string;
  items: TodayItem[];
  emptyText: string;
  actions: ItemActions;
  headerAction?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="text-start text-base font-semibold text-gray-900 dark:text-white">
          {title} <span className="text-sm font-normal text-gray-600 dark:text-gray-300">· {note}</span>
        </h2>
        {headerAction}
      </div>
      {items.length === 0 ? (
        <p className="mt-3 text-start text-sm text-gray-500 dark:text-gray-400">{emptyText}</p>
      ) : (
        <ul className="mt-2 divide-y divide-gray-100 dark:divide-gray-700">
          {items.map((item) => (
            <ItemRow key={item.key} item={item} actions={actions} />
          ))}
        </ul>
      )}
      {children}
    </section>
  );
}

function HiddenToggle({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  if (count === 0) return null;
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="min-h-[28px] rounded-md px-2 py-1 text-sm font-medium text-accent hover:bg-accent/5 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {count} hidden · {open ? "Hide list" : "Show"}
    </button>
  );
}

function HiddenRow({
  item,
  busy,
  disabled,
  onUnhide,
}: {
  item: HiddenTodayItem;
  busy: boolean;
  disabled: boolean;
  onUnhide: (item: HiddenTodayItem) => void;
}) {
  const titleId = useId();
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3 text-start">
      <div className="min-w-0">
        <p id={titleId} className="text-sm font-medium text-gray-900 dark:text-gray-100">
          {item.title}
        </p>
        <p className="text-xs text-gray-500 dark:text-gray-400">Hidden until {formatDateTime(item.hidden_until)}</p>
      </div>
      <SmartButton
        type="button"
        size="sm"
        variant="secondary"
        aria-describedby={titleId}
        loading={busy}
        disabled={disabled}
        onClick={() => onUnhide(item)}
      >
        Unhide
      </SmartButton>
    </li>
  );
}

function HiddenList({
  hidden,
  busyKey,
  onUnhide,
}: {
  hidden: HiddenTodayItem[];
  busyKey: string | null;
  onUnhide: (item: HiddenTodayItem) => void;
}) {
  const headingId = useId();
  return (
    <div className="mt-4 rounded-lg bg-gray-50 p-4 dark:bg-gray-900/40" role="group" aria-labelledby={headingId}>
      <h3 id={headingId} className="text-start text-sm font-semibold text-gray-900 dark:text-white">
        Hidden for 7 days
      </h3>
      <p className="mt-0.5 text-start text-xs text-gray-500 dark:text-gray-400">
        Left off this page and out of your emails. Each comes back after 7 days if its cause is still there.
      </p>
      <ul className="mt-1 divide-y divide-gray-200 dark:divide-gray-700">
        {hidden.map((item) => (
          <HiddenRow
            key={item.key}
            item={item}
            busy={busyKey === item.key}
            disabled={busyKey !== null && busyKey !== item.key}
            onUnhide={onUnhide}
          />
        ))}
      </ul>
    </div>
  );
}

// --- Is everything working?

/** One "label ..... value" line, with a status icon when the line is a check. */
function CheckRow({
  label,
  value,
  status,
  hint,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  status?: HealthStatus;
  /** A smaller line under the label. */
  hint?: React.ReactNode;
}) {
  // Wraps the value under the label when the card is too narrow for both.
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-0.5 py-2 text-sm">
      <div className="min-w-0 text-start text-gray-700 dark:text-gray-200">
        {status ? <StatusIcon status={status} label={label} /> : label}
        {hint ? (
          <p className={`text-xs text-gray-500 dark:text-gray-400 ${status ? "ps-[22px]" : ""}`}>{hint}</p>
        ) : null}
      </div>
      <span className="ms-auto text-end font-medium tabular-nums text-gray-900 dark:text-white">{value}</span>
    </div>
  );
}

/** "Status 200 in 184 ms", or why there was no answer. */
function addressDetail(a: SiteAddressCheck): string {
  const time = Number.isFinite(a.ms) ? ` in ${a.ms.toLocaleString("en")} ms` : "";
  if (a.status !== null && a.status !== undefined) return `Status ${a.status}${time}`;
  return `No answer${a.error ? `: ${a.error}` : ""}${time ? ` (gave up after ${a.ms.toLocaleString("en")} ms)` : ""}`;
}

function dayStatus(day: { checks: number; failed: number }): { color: string; text: string } {
  if (day.checks <= 0) return { color: "", text: "no checks" };
  if (day.failed <= 0) return { color: "#0aac23", text: `all ${day.checks} checks passed` };
  if (day.failed >= day.checks) return { color: "#dc3c3d", text: `all ${day.checks} checks failed` };
  return { color: "#fbb315", text: `${day.failed} of ${day.checks} checks failed` };
}

function SiteDays({ days }: { days: TodayHealth["site_days"] }) {
  if (days.length === 0) {
    return <p className="mt-3 text-start text-sm text-gray-500 dark:text-gray-400">No checks recorded yet.</p>;
  }
  const percent = passedPercent(days);
  const failing = days.filter((d) => d.checks > 0 && d.failed > 0);
  const failingText = failing.map((d) => `${dayLabel(d.day)}, ${dayStatus(d).text}`).join("; ");
  const summary =
    failing.length === 0
      ? `Site checks for the last ${plural(days.length, "day")}: no check failed.`
      : `Site checks for the last ${plural(days.length, "day")}: checks failed on ${plural(failing.length, "day")}. ${failingText}.`;
  return (
    <div className="mt-3 text-start">
      <p className="text-sm text-gray-600 dark:text-gray-300">
        Last {plural(days.length, "day")} ·{" "}
        {percent ? (
          <>
            <span className="font-semibold text-gray-900 dark:text-white">{percent}</span> of checks passed
          </>
        ) : (
          "no checks yet"
        )}
      </p>
      <div role="img" aria-label={summary} className="mt-2 flex h-7 items-stretch gap-0.5">
        {days.map((d) => {
          const { color, text } = dayStatus(d);
          return (
            <span
              key={d.day}
              title={`${dayLabel(d.day)}: ${text}`}
              className={`flex-1 rounded-sm ${color ? "" : "bg-gray-200 dark:bg-gray-600"}`}
              style={color ? { backgroundColor: color } : undefined}
            />
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-xs text-gray-500 dark:text-gray-400" aria-hidden="true">
        <span>{dayLabel(days[0].day)}</span>
        <span>Today</span>
      </div>
      {failing.length > 0 ? (
        <ul className="mt-2 space-y-0.5 text-xs text-gray-600 dark:text-gray-300" aria-label="Days with failed checks">
          {failing.map((d) => (
            <li key={d.day}>
              {dayLabel(d.day)}: {dayStatus(d).text}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function WebsiteCard({ health }: { health: TodayHealth }) {
  const site = health.site;
  const raw = site?.detail?.addresses;
  const addresses: SiteAddressCheck[] = Array.isArray(raw) ? raw : [];
  const overall: { status: HealthStatus; label: string } =
    site?.ok === null || site?.ok === undefined
      ? { status: "warning", label: "Not checked yet" }
      : site.ok
        ? { status: "good", label: "Up" }
        : site.consecutive_failures >= 2
          ? { status: "critical", label: `Down · the last ${site.consecutive_failures} checks failed` }
          : { status: "warning", label: "The last check failed" };
  return (
    <Card
      title="Website"
      hint={site?.checked_at ? `Checked every 15 minutes · last ${timeAgo(site.checked_at)}` : "Checked every 15 minutes"}
    >
      <div className="divide-y divide-gray-100 dark:divide-gray-700">
        {addresses.length === 0 ? (
          <CheckRow label="mtdrb.net" status={overall.status} value={overall.label} />
        ) : (
          addresses.map((a) => (
            <CheckRow
              key={a.url}
              label={hostOf(a.url)}
              hint={addressDetail(a)}
              status={a.ok ? "good" : "critical"}
              value={a.ok ? "Up" : "Down"}
            />
          ))
        )}
      </div>
      <SiteDays days={Array.isArray(health.site_days) ? health.site_days : []} />
    </Card>
  );
}

function SignupsCard({ health }: { health: TodayHealth }) {
  const emails = health.signup_emails ?? { signed_up_24h: 0, confirmed_within_hour: 0 };
  const billing = health.billing ?? { events_24h: 0, last_event_at: null, sync_errors_7d: 0 };
  // Email sign-ups from 24 hours to 1 hour ago (the last hour's still have time
  // to confirm). With none there is nothing to judge: no icon, not red.
  const emailStatus: HealthStatus | undefined =
    emails.signed_up_24h === 0
      ? undefined
      : emails.signed_up_24h >= 3 && emails.confirmed_within_hour === 0
        ? "critical"
        : emails.confirmed_within_hour / emails.signed_up_24h < 0.5
          ? "warning"
          : "good";
  return (
    <Card title="Sign-ups and purchases" hint="The paths that bring in people and money">
      <div className="divide-y divide-gray-100 dark:divide-gray-700">
        <CheckRow
          label="Sign-up emails confirmed within an hour"
          hint="Of the email sign-ups from 24 hours to 1 hour ago"
          status={emailStatus}
          value={
            emails.signed_up_24h > 0 ? `${emails.confirmed_within_hour} of ${emails.signed_up_24h}` : "None to check"
          }
        />
        <CheckRow label="App Store events, 24 hours" value={billing.events_24h} />
        <CheckRow
          label="Last purchase event"
          value={billing.last_event_at ? <span title={formatDateTime(billing.last_event_at)}>{timeAgo(billing.last_event_at)}</span> : "None yet"}
        />
        <CheckRow
          label="Purchase sync errors, 7 days"
          status={billing.sync_errors_7d > 0 ? "warning" : "good"}
          value={billing.sync_errors_7d}
        />
      </div>
    </Card>
  );
}

function SetupCard({ health, lastCheckAt, now }: { health: TodayHealth; lastCheckAt: string | null; now: number }) {
  const setup = health.setup ?? { ok: null, missing: [], checked_at: null };
  const missing = Array.isArray(setup.missing) ? setup.missing : [];
  const checked = setup.checked_at !== null || setup.ok !== null;
  const known = new Set(REQUIRED_SECRETS.map((s) => s.name));
  const rows = [
    ...REQUIRED_SECRETS,
    ...missing.filter((name) => !known.has(name)).map((name) => ({ name, label: name })),
  ];
  const lastCheck = lastCheckAt ? Date.parse(lastCheckAt) : NaN;
  const jobRunning = Number.isFinite(lastCheck) && now - lastCheck < ALERT_JOB_STALE_MS;
  return (
    <Card title="Setup" hint="Keys the server needs. Only whether each is set, never its value.">
      <div className="divide-y divide-gray-100 dark:divide-gray-700">
        {rows.map((s) => {
          const isMissing = missing.includes(s.name);
          return (
            <CheckRow
              key={s.name}
              label={s.label}
              status={!checked ? "warning" : isMissing ? "warning" : "good"}
              value={!checked ? "Not checked yet" : isMissing ? "Missing" : "Set"}
            />
          );
        })}
        <CheckRow
          label="15-minute alert check"
          hint={lastCheckAt ? `Last ran ${timeAgo(lastCheckAt, now)}` : undefined}
          status={jobRunning ? "good" : "warning"}
          value={lastCheckAt ? (jobRunning ? "Running" : "Not running") : "Has not run yet"}
        />
      </div>
    </Card>
  );
}

/** Null from a database that does not count them yet. */
function ProblemsCard({ problems }: { problems: NonNullable<TodayHealth["problems"]> }) {
  return (
    <Card
      title="App and website problems"
      hint="What failed and where, never who it was"
      action={<Link to="/superadmin/problems" className="text-sm font-medium text-accent hover:underline">Open them</Link>}
    >
      <div className="divide-y divide-gray-100 dark:divide-gray-700">
        <CheckRow label="Open problems" status={problems.open > 0 ? "warning" : "good"} value={count(problems.open)} />
        <CheckRow label="New in the last 7 days" value={count(problems.new_7d)} />
        <CheckRow
          label="App closed or page not opened, 7 days"
          hint={`Of ${plural(problems.reports_7d, "report")}`}
          status={problems.stopped_7d > 0 ? "warning" : "good"}
          value={count(problems.stopped_7d)}
        />
      </div>
    </Card>
  );
}

function NotificationsCard({ notifications: n }: { notifications: NonNullable<TodayHealth["notifications"]> }) {
  const state: { status: HealthStatus; label: string } | null = !n.on
    ? { status: "warning", label: "Paused by you" }
    : n.problem
      ? { status: "critical", label: "Not going out" }
      : n.working_at
        ? { status: "good", label: "Going out" }
        : null;
  return (
    <Card title="Phone notifications" hint={n.working_at ? `Last sent ${timeAgo(n.working_at)}` : "None sent yet"}>
      <div className="divide-y divide-gray-100 dark:divide-gray-700">
        <CheckRow label="Notifications" hint={n.on ? n.problem : "Turn them on again under Controls"} status={state?.status} value={state?.label ?? "Nothing to send yet"} />
        <CheckRow label="Phones that get them" value={count(n.phones)} />
        <CheckRow label="Sent, 24 hours" hint={n.failed_24h > 0 ? `${count(n.failed_24h)} more could not be delivered` : undefined} value={count(n.sent_24h)} />
        <CheckRow label="Waiting to be sent" value={count(n.waiting)} />
      </div>
    </Card>
  );
}

function FunctionsCard({ functions }: { functions: FunctionHealth[] }) {
  return (
    <Card
      title="Server functions"
      hint="Errors each function caught and recorded. A function that crashes or times out before recording shows only in Supabase’s own logs."
    >
      {functions.length === 0 ? (
        <p className="text-start text-sm text-gray-500 dark:text-gray-400">No functions reported yet.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-xs font-semibold text-gray-600 dark:border-gray-700 dark:text-gray-300">
                <th scope="col" className="py-2 pe-3 text-start">Function</th>
                <th scope="col" className="py-2 pe-3 text-start">What it does</th>
                <th scope="col" className="py-2 pe-3 text-end">24 hours</th>
                <th scope="col" className="py-2 pe-3 text-end">7 days</th>
                <th scope="col" className="py-2 text-start">Last error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {functions.map((f) => (
                <tr key={f.name}>
                  <th scope="row" className="py-2 pe-3 text-start font-normal">
                    <FunctionName name={f.name} failing={f.errors_24h > 0} />
                  </th>
                  <td className="py-2 pe-3 text-start text-gray-600 dark:text-gray-300">{FUNCTION_PURPOSE[f.name] ?? "—"}</td>
                  <td className={`py-2 pe-3 text-end tabular-nums text-gray-900 dark:text-white ${f.errors_24h > 0 ? "font-semibold" : ""}`}>
                    {f.errors_24h}
                  </td>
                  <td className="py-2 pe-3 text-end tabular-nums text-gray-900 dark:text-white">{f.errors_7d}</td>
                  <td className="py-2 text-start text-gray-600 dark:text-gray-300">
                    {f.last_error_at ? (
                      <>
                        <span title={formatDateTime(f.last_error_at)}>{timeAgo(f.last_error_at)}</span>
                        {f.last_message ? <span className="break-words"> · “{f.last_message}”</span> : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function AlertsCard({ alerts, className }: { alerts: TodayHealth["alerts_sent"]; className?: string }) {
  return (
    <Card title="Alerts sent" hint="To your account email, from alerts@mtdrb.net" className={className}>
      {alerts.length === 0 ? (
        <p className="text-start text-sm text-gray-500 dark:text-gray-400">No alert emails sent yet.</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[380px] text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-xs font-semibold text-gray-600 dark:border-gray-700 dark:text-gray-300">
                <th scope="col" className="py-2 pe-3 text-start">When</th>
                <th scope="col" className="py-2 pe-3 text-start">Email</th>
                <th scope="col" className="py-2 text-start">Sent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {alerts.map((a, i) => (
                <tr key={`${a.sent_at}-${i}`}>
                  <td className="whitespace-nowrap py-2 pe-3 text-start text-gray-600 dark:text-gray-300">
                    <time dateTime={a.sent_at} title={formatDateTime(a.sent_at)}>
                      {shortDateTime(a.sent_at)}
                    </time>
                  </td>
                  <th scope="row" className="py-2 pe-3 text-start font-normal text-gray-900 dark:text-white">
                    <span className="me-1.5 text-xs font-semibold uppercase text-gray-500 dark:text-gray-400">
                      {a.kind === "urgent" ? "Urgent" : "Morning"}
                    </span>
                    {a.subject}
                  </th>
                  <td className="whitespace-nowrap py-2 text-start">
                    <StatusIcon status={a.ok ? "good" : "critical"} label={a.ok ? "Yes" : "Failed"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function NotConnectedCard({ className }: { className?: string }) {
  return (
    <Card
      title="Not connected yet"
      hint="Each appears here, and in Needs you, once its service is connected"
      className={className}
    >
      <ul className="divide-y divide-gray-100 dark:divide-gray-700">
        {NOT_CONNECTED.map((n) => (
          <li key={n.title} className="py-2 text-start text-sm">
            <p className="font-medium text-gray-900 dark:text-white">{n.title}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">{n.detail}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// --- The page

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong.";
}

export default function NeedsYou() {
  const { data, error, loading, refresh } = useRemoteData<PlatformToday>(fetchToday, []);
  const outlet = useOutletContext<SuperAdminOutletContext | null | undefined>();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [grantLoadingId, setGrantLoadingId] = useState<string | null>(null);
  const [granting, setGranting] = useState<GrantTarget | null>(null);

  const changed = () => {
    refresh();
    outlet?.refreshNeedsYou();
  };

  const hide = async (item: TodayItem) => {
    setBusyKey(item.key);
    try {
      await hideTodayItem(item.key);
      toast.success(i18n.t("toasts.ownerItemHidden"));
      changed();
    } catch (err) {
      toast.error(i18n.t("toasts.ownerActionFailed", { message: errorMessage(err) }));
    } finally {
      setBusyKey(null);
    }
  };

  const unhide = async (item: HiddenTodayItem) => {
    setBusyKey(item.key);
    try {
      await unhideTodayItem(item.key);
      toast.success(i18n.t("toasts.ownerItemShown"));
      changed();
    } catch (err) {
      toast.error(i18n.t("toasts.ownerActionFailed", { message: errorMessage(err) }));
    } finally {
      setBusyKey(null);
    }
  };

  // The item has only the business's id: its name and kind (which the dialog
  // words its plan by, and asks to be typed for "no end date") come from its page.
  const giveFreeAccess = async (item: TodayItem) => {
    if (!item.tenant_id) return;
    setGrantLoadingId(item.tenant_id);
    try {
      const detail = await fetchTenantDetail(item.tenant_id);
      setGranting({
        id: detail.tenant.id,
        name: detail.tenant.name,
        kind: detail.tenant.kind,
        subscription: detail.subscription ?? null,
        accessState: detail.access_state,
      });
    } catch (err) {
      toast.error(i18n.t("toasts.ownerActionFailed", { message: errorMessage(err) }));
    } finally {
      setGrantLoadingId(null);
    }
  };

  const actions: ItemActions = { busyKey, grantLoadingId, onHide: hide, onGiveFreeAccess: giveFreeAccess };

  if (!data && loading) return <SmartLoading message="Loading what needs you…" />;

  if (!data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-start dark:border-red-800 dark:bg-red-900/20">
        <p className="text-sm text-red-700 dark:text-red-300" role="alert">
          {error ?? "Could not load what needs you."}
        </p>
        <SmartButton className="mt-3" size="sm" onClick={refresh}>
          Try again
        </SmartButton>
      </div>
    );
  }

  const now = Date.now();
  const items = Array.isArray(data.items) ? data.items : [];
  const hidden = Array.isArray(data.hidden) ? data.hidden : [];
  const urgent = items.filter((i) => i.urgency === "urgent");
  const today = items.filter((i) => i.urgency !== "urgent");
  const health = (data.health ?? {}) as TodayHealth;
  const lastCheckAt = data.job?.last_check_at ?? null;

  const hiddenToggle = (
    <HiddenToggle count={hidden.length} open={showHidden} onToggle={() => setShowHidden((v) => !v)} />
  );
  const hiddenList =
    showHidden && hidden.length > 0 ? <HiddenList hidden={hidden} busyKey={busyKey} onUnhide={unhide} /> : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="text-start">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Needs you</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            What needs you now, and whether everything is working. Checked every 15 minutes; urgent items are
            emailed to you.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-gray-600 dark:text-gray-300">
            {lastCheckAt ? (
              <>
                Alert check ran <span title={formatDateTime(lastCheckAt)}>{timeAgo(lastCheckAt, now)}</span>
              </>
            ) : (
              "The alert check has not run yet"
            )}
          </span>
          <SmartButton
            variant="secondary"
            size="sm"
            icon={<FiRefreshCw className="h-4 w-4" aria-hidden="true" />}
            loading={loading}
            onClick={refresh}
          >
            Refresh
          </SmartButton>
        </div>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 p-3 text-start text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
          Showing the last loaded data — refresh failed: {error}
        </p>
      )}

      {items.length === 0 ? (
        <section
          aria-label="Needs you"
          className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800"
        >
          <EmptyState
            icon={<FiCheckCircle aria-hidden="true" />}
            title="Nothing needs you"
            description="No urgent problems and nothing for today. New items appear here and in your emails."
          />
          {hidden.length > 0 ? <div className="flex justify-center">{hiddenToggle}</div> : null}
          {hiddenList}
        </section>
      ) : (
        <>
          <Group
            title="Urgent"
            note="emailed to you within 15 minutes"
            items={urgent}
            emptyText="Nothing urgent."
            actions={actions}
          />
          <Group
            title="Today"
            note="in your 07:00 morning email"
            items={today}
            emptyText="Nothing else today."
            actions={actions}
            headerAction={hiddenToggle}
          >
            {hiddenList}
          </Group>
        </>
      )}

      <h2 className="pt-2 text-start text-xl font-semibold text-gray-900 dark:text-white">Is everything working?</h2>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <WebsiteCard health={health} />
        <SignupsCard health={health} />
        <SetupCard health={health} lastCheckAt={lastCheckAt} now={now} />
      </div>

      {health.problems || health.notifications ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {health.problems ? <ProblemsCard problems={health.problems} /> : null}
          {health.notifications ? <NotificationsCard notifications={health.notifications} /> : null}
        </div>
      ) : null}

      <FunctionsCard functions={Array.isArray(health.functions) ? health.functions : []} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <AlertsCard
          className="min-w-0 lg:col-span-3"
          alerts={Array.isArray(health.alerts_sent) ? health.alerts_sent : []}
        />
        <NotConnectedCard className="min-w-0 lg:col-span-2" />
      </div>

      <Card title="Recent changes">
        <AuditList
          entries={Array.isArray(health.recent_changes) ? health.recent_changes : []}
          showTenant
          emptyText="No changes made from this console yet."
        />
      </Card>

      {granting && (
        <GrantAccessModal
          isOpen
          tenant={granting}
          onClose={() => setGranting(null)}
          onDone={() => {
            setGranting(null);
            changed();
          }}
        />
      )}
    </div>
  );
}
