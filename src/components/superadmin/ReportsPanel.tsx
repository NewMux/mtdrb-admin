import React, { useState } from "react";
import { Link } from "react-router-dom";
import { SmartButton } from "../ui";
import ConfirmActionModal from "./ConfirmActionModal";
import Pager from "./Pager";
import PanelState from "./PanelState";
import { chip, personLink, pill } from "./panelStyles";
import { banUser, deleteCommunity, listReports, resolveReport } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import type { PlatformReport, ReportStatus } from "../../types/platformAdmin";
import { formatDateTime } from "../../utils/platformAdmin";
import { reportAge, reportReason } from "../../utils/platformControls";

const PAGE_SIZE = 20;

type Dialog = { kind: "dismiss" | "remove" | "delete" | "ban"; report: PlatformReport };

/**
 * What people reported in communities, oldest first: read it, then dismiss it, remove the
 * post, ban whoever wrote it or delete the community. Never says who reported it.
 */
export default function ReportsPanel({ onChanged }: { onChanged?: () => void }) {
  const [status, setStatus] = useState<ReportStatus>("open");
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const { data, error, loading, refresh } = useRemoteData(
    () => listReports({ status, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    [status, page],
  );
  const rows = data?.rows ?? [];
  const close = () => setDialog(null);
  const done = () => {
    setDialog(null);
    // The last report on a page can be the one just closed.
    if (rows.length === 1 && page > 1) setPage(page - 1);
    refresh();
    onChanged?.();
  };
  const report = dialog?.report;
  const author = report?.post?.author_email ?? null;

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter reports">
        {(["open", "closed"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={status === s}
            className={chip(status === s)}
            onClick={() => {
              setStatus(s);
              setPage(1);
            }}
          >
            {s === "open" ? "Open" : "Closed"}
            {s === "open" && data ? <span className="ms-1.5 tabular-nums">{data.open}</span> : null}
          </button>
        ))}
      </div>

      <PanelState
        loading={loading}
        error={error}
        hasData={!!data}
        empty={rows.length === 0}
        emptyText={status === "open" ? "No open reports." : "No closed reports yet."}
        onRetry={refresh}
      >
        <ul className="space-y-4">
          {rows.map((r) => {
            const age = reportAge(r.created_at);
            const open = r.resolved_at === null;
            return (
              <li key={r.id} className="rounded-lg border border-gray-200 p-4 text-start dark:border-gray-700">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={pill.amber}>{reportReason(r.reason)}</span>
                  {open ? (
                    <span className={age.late ? pill.red : pill.gray}>Reported {age.label}</span>
                  ) : (
                    <span className={pill.gray}>
                      {r.resolution === "post_removed" ? "Post removed" : "Dismissed"} {formatDateTime(r.resolved_at)}
                    </span>
                  )}
                </div>
                <h3 className="mt-2 text-sm font-semibold text-gray-900 dark:text-white">
                  {r.community.name}{" "}
                  <span className="font-normal text-gray-600 dark:text-gray-400">
                    · {r.community.is_public ? "public" : "private"}, {r.community.members}{" "}
                    {r.community.members === 1 ? "member" : "members"}
                  </span>
                </h3>
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  Owner:{" "}
                  <Link to={`/superadmin/customers/${r.community.owner_id}`} className={personLink}>
                    {r.community.owner_email ?? "no email"}
                  </Link>
                </p>
                {r.note && <p className="mt-2 text-sm text-gray-800 dark:text-gray-200">What they said: {r.note}</p>}
                {r.post ? (
                  <figure className="mt-3 rounded-lg bg-gray-50 p-3 dark:bg-gray-900/50">
                    <figcaption className="mb-1 text-xs text-gray-600 dark:text-gray-400">
                      {r.post.kind === "event" ? "Event" : "Post"} by {r.post.author_email ?? "a deleted account"},{" "}
                      {formatDateTime(r.post.created_at)}
                    </figcaption>
                    <blockquote className="whitespace-pre-wrap break-words text-sm text-gray-900 dark:text-gray-100">
                      {[r.post.title, r.post.body, r.post.location].filter(Boolean).join("\n")}
                    </blockquote>
                  </figure>
                ) : (
                  <p className="mt-3 text-sm text-gray-700 dark:text-gray-300">
                    {r.resolution === "post_removed" ? "The post is gone." : "About the community, or a post that is already gone."}
                    {r.community.description ? ` Its description: “${r.community.description}”` : ""}
                  </p>
                )}
                {open && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <SmartButton size="sm" variant="secondary" onClick={() => setDialog({ kind: "dismiss", report: r })}>
                      Dismiss
                    </SmartButton>
                    {r.post && (
                      <SmartButton size="sm" variant="danger" onClick={() => setDialog({ kind: "remove", report: r })}>
                        Remove post
                      </SmartButton>
                    )}
                    {r.post?.author_id && (
                      <SmartButton size="sm" variant="warning" onClick={() => setDialog({ kind: "ban", report: r })}>
                        Ban author
                      </SmartButton>
                    )}
                    <SmartButton size="sm" variant="danger" onClick={() => setDialog({ kind: "delete", report: r })}>
                      Delete community
                    </SmartButton>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <Pager page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPage={setPage} />
      </PanelState>

      {report && dialog?.kind === "dismiss" && (
        <ConfirmActionModal
          isOpen
          onClose={close}
          onDone={done}
          title="Dismiss report"
          subtitle={report.community.name}
          confirmLabel="Dismiss report"
          successMessage="Report dismissed"
          description={<p>Closes this report and leaves the community as it is.</p>}
          action={({ reason }) => resolveReport(report.id, "dismiss", reason)}
        />
      )}
      {report && dialog?.kind === "remove" && (
        <ConfirmActionModal
          isOpen
          onClose={close}
          onDone={done}
          title="Remove post"
          subtitle={report.community.name}
          variant="danger"
          confirmLabel="Remove post"
          successMessage="Post removed"
          description={<p>Deletes the post for everyone and closes every open report about it. This can’t be undone.</p>}
          action={({ reason }) => resolveReport(report.id, "remove_post", reason)}
        />
      )}
      {report && dialog?.kind === "ban" && report.post?.author_id && (
        <ConfirmActionModal
          isOpen
          onClose={close}
          onDone={done}
          title="Ban author"
          subtitle={author ?? undefined}
          variant="warning"
          confirmLabel="Ban author"
          successMessage={`${author ?? "The author"} banned`}
          description={
            <p>
              They are signed out everywhere and can’t sign in to MTDRB until you unban them. The post stays until you
              remove it.
            </p>
          }
          action={({ reason }) => banUser(report.post?.author_id as string, reason)}
        />
      )}
      {report && dialog?.kind === "delete" && (
        <ConfirmActionModal
          isOpen
          onClose={close}
          onDone={done}
          title="Delete community"
          subtitle={report.community.name}
          variant="danger"
          confirmLabel="Delete community"
          successMessage={`${report.community.name} deleted`}
          confirmText={report.community.name}
          caseSensitive
          description={
            <p>
              Deletes the community with its posts, events and challenges, for all {report.community.members} members. This
              can’t be undone.
            </p>
          }
          action={({ reason }) => deleteCommunity({ id: report.community.id, confirmName: report.community.name, reason })}
        />
      )}
    </div>
  );
}
