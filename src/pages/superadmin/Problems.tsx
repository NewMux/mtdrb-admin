import React, { useId, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { toast } from "react-hot-toast";
import i18n from "../../i18n";
import { listAppProblems, setAppProblem } from "../../api/platformAdmin";
import Pager from "../../components/superadmin/Pager";
import PanelState from "../../components/superadmin/PanelState";
import { chip, muted, pill } from "../../components/superadmin/panelStyles";
import { SmartButton } from "../../components/ui";
import { useRemoteData } from "../../hooks/useRemoteData";
import type { AppProblem, ProblemApp, ProblemStatus } from "../../types/platformAdmin";
import { formatDate, formatDateTime } from "../../utils/platformAdmin";
import { PROBLEM_KINDS, problemApp, problemForDeveloper, problemVersions } from "../../utils/platformLoops";
import { count, plural } from "../../utils/platformMetrics";
import type { SuperAdminOutletContext } from "./SuperAdminLayout";

const PAGE_SIZE = 20;
const STATUSES: ReadonlyArray<{ value: ProblemStatus; label: string; empty: string }> = [
  { value: "open", label: "Open", empty: "Nothing is going wrong that anybody’s phone or browser told us about." },
  { value: "fixed", label: "Fixed", empty: "Nothing marked as fixed." },
  { value: "ignored", label: "Ignored", empty: "Nothing ignored." },
];
const APPS: ReadonlyArray<{ value: ProblemApp | null; label: string }> = [
  { value: null, label: "Everything" },
  { value: "ios", label: "MTDRB Go" },
  { value: "web", label: "Website" },
];
const DONE: Readonly<Record<ProblemStatus, string>> = {
  fixed: "toasts.ownerProblemFixed",
  ignored: "toasts.ownerProblemIgnored",
  open: "toasts.ownerProblemOpened",
};

/** Reports a day for the last 14 days, as small columns. */
function Days({ days }: { days: number[] }) {
  const most = Math.max(1, ...days);
  return (
    <span role="img" aria-label={`Reports a day over the last ${days.length} days, oldest first: ${days.join(", ")}`} className="flex h-8 items-end gap-0.5">
      {days.map((n, i) => (
        <span
          // The columns are the days themselves, always as many and in the same order.
          key={i}
          className={`w-1.5 rounded-sm ${n > 0 ? "bg-[#257de0]" : "bg-gray-200 dark:bg-gray-600"}`}
          style={{ height: n > 0 ? `${Math.max(16, (n / most) * 100)}%` : "2px" }}
        />
      ))}
    </span>
  );
}

function ProblemRow({ problem: p, start, busy, onSet }: { problem: AppProblem; start: boolean; busy: boolean; onSet: (p: AppProblem, status: ProblemStatus) => void }) {
  const id = useId();
  const [open, setOpen] = useState(start);
  const kind = PROBLEM_KINDS[p.kind];
  const versions = problemVersions(p);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(problemForDeveloper(p));
      toast.success(i18n.t("toasts.ownerProblemCopied"));
    } catch {
      setOpen(true);
      toast.error(i18n.t("toasts.ownerProblemNotCopied"));
    }
  };
  const facts: Array<[string, string]> = [
    ["Last seen on", [p.last_system, p.last_language === "ar" ? "Arabic" : p.last_language === "en" ? "English" : null].filter(Boolean).join(", ") || "Not known"],
    ["First seen", formatDateTime(p.first_seen_at)],
    ["Last seen", formatDateTime(p.last_seen_at)],
    ["In 30 days", plural(p.reports_30d, "report")],
  ];
  return (
    <li className="py-4 text-start">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-80">
          <p className="flex flex-wrap items-center gap-1.5">
            <span className={pill[kind.tone]}>{kind.label}</span>
            <span className={pill.gray}>{problemApp(p.app)}</span>
            {p.came_back_at ? <span className={pill.amber}>Came back {formatDate(p.came_back_at)}</span> : null}
          </p>
          <h2 id={`${id}-title`} className="mt-1.5 break-words font-mono text-sm font-medium text-gray-900 dark:text-white">{p.message}</h2>
          <p className={`mt-1 break-words text-xs ${muted}`}>
            {[p.screen, versions, p.status === "fixed" && p.closed_at ? `fixed ${formatDate(p.closed_at)}` : null].filter(Boolean).join(" · ") || "The page is not known"}
          </p>
        </div>
        <div className="flex items-end gap-3">
          <Days days={p.days} />
          <p className="text-sm text-gray-900 dark:text-white sm:min-w-[5.5rem]">
            <span className="font-semibold tabular-nums">{count(p.reports_7d)}</span> <span className={`text-xs ${muted}`}>in 7 days</span>
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <SmartButton size="sm" variant="secondary" aria-expanded={open} aria-controls={`${id}-more`} aria-describedby={`${id}-title`} onClick={() => setOpen((v) => !v)}>
          {open ? "Less" : "Details"}
        </SmartButton>
        <SmartButton size="sm" variant="secondary" aria-describedby={`${id}-title`} onClick={() => void copy()}>
          Copy for a developer
        </SmartButton>
        {p.status === "open" ? (
          <>
            <SmartButton size="sm" variant="secondary" aria-describedby={`${id}-title`} disabled={busy} onClick={() => onSet(p, "fixed")}>
              Mark as fixed
            </SmartButton>
            <SmartButton size="sm" variant="ghost" aria-describedby={`${id}-title`} disabled={busy} onClick={() => onSet(p, "ignored")}>
              Ignore
            </SmartButton>
          </>
        ) : (
          <SmartButton size="sm" variant="secondary" aria-describedby={`${id}-title`} disabled={busy} onClick={() => onSet(p, "open")}>
            Open again
          </SmartButton>
        )}
      </div>
      <div id={`${id}-more`} hidden={!open}>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className={`text-xs ${muted}`}>{label}</dt>
              <dd className="text-gray-900 dark:text-white">{value}</dd>
            </div>
          ))}
        </dl>
        {p.stack ? (
          <div
            role="region" aria-label="Where in the code" tabIndex={0}
            className="relative mt-3 max-h-72 overflow-auto rounded-lg bg-gray-50 p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:bg-gray-900/40"
          >
            <pre className="whitespace-pre font-mono text-xs text-gray-800 dark:text-gray-200">{p.stack}</pre>
          </div>
        ) : (
          <p className={`mt-3 text-sm ${muted}`}>The report did not say where in the code.</p>
        )}
      </div>
    </li>
  );
}

/** What goes wrong for people in MTDRB Go and on the website, as the app and the website report it themselves. */
export default function Problems() {
  const [params] = useSearchParams();
  const wanted = params.get("problem");
  const context = useOutletContext<SuperAdminOutletContext | undefined>();
  const [status, setStatus] = useState<ProblemStatus>("open");
  const [app, setApp] = useState<ProblemApp | null>(null);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const { data, error, loading, refresh } = useRemoteData(
    () => listAppProblems({ status, app, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    [status, app, page],
  );
  const rows = data?.rows ?? [];

  const set = async (problem: AppProblem, next: ProblemStatus) => {
    setBusy(true);
    try {
      await setAppProblem(problem.id, next);
      toast.success(i18n.t(DONE[next]));
      if (rows.length === 1 && page > 1) setPage(page - 1);
      refresh();
      context?.refreshNeedsYou();
    } catch (err) {
      toast.error(i18n.t("toasts.ownerActionFailed", { message: err instanceof Error ? err.message : "" }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="text-start">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">App problems</h1>
        <p className={`text-sm ${muted}`}>
          What goes wrong for people in MTDRB Go and on the website. A report says what failed and where; it never says who it was or what they wrote.
        </p>
      </div>

      <section aria-label="App problems" className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
            {STATUSES.map((s) => (
              <button
                key={s.value} type="button" aria-pressed={status === s.value} className={chip(status === s.value)}
                onClick={() => {
                  setStatus(s.value);
                  setPage(1);
                }}
              >
                {s.label}
                {data ? <span className="ms-1.5 tabular-nums">{count(data.counts[s.value] ?? 0)}</span> : null}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by app">
            {APPS.map((a) => (
              <button
                key={a.label} type="button" aria-pressed={app === a.value} className={chip(app === a.value)}
                onClick={() => {
                  setApp(a.value);
                  setPage(1);
                }}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
        {data && data.versions.length > 0 ? (
          <p className={`mt-3 text-start text-sm ${muted}`}>
            MTDRB Go on phones, last 30 days: {data.versions.map((v) => `${v.version} on ${count(v.phones)}`).join(" · ")}
          </p>
        ) : null}
        <div className="mt-2">
          <PanelState
            loading={loading} error={error} hasData={!!data} empty={rows.length === 0}
            emptyText={STATUSES.find((s) => s.value === status)?.empty ?? ""} onRetry={refresh}
          >
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {rows.map((p) => (
                <ProblemRow key={p.id} problem={p} start={p.id === wanted} busy={busy} onSet={(row, next) => void set(row, next)} />
              ))}
            </ul>
            <Pager page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPage={setPage} />
          </PanelState>
        </div>
      </section>

      <p className={`text-start text-sm ${muted}`}>
        A crash in the iPhone’s own part of the app shows only in Apple’s reports (App Store Connect, or the Organizer in Xcode). A problem nobody has met for 180 days is deleted.
      </p>
    </div>
  );
}
