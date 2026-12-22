import React, { useState } from "react";
import AuditList from "../../components/superadmin/AuditList";
import Pager from "../../components/superadmin/Pager";
import PanelState from "../../components/superadmin/PanelState";
import { listAuditLog } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";

const PAGE_SIZE = 50;

/** Everything done from this console, newest first. The database never lets it be changed or deleted. */
export default function ActivityLog() {
  const [page, setPage] = useState(1);
  const { data, error, loading, refresh } = useRemoteData(
    () => listAuditLog(null, PAGE_SIZE, (page - 1) * PAGE_SIZE),
    [page],
  );
  return (
    <div className="space-y-5">
      <div className="text-start">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Activity</h1>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Every change made from this console, with who made it and why. Nothing here can be edited or deleted.
        </p>
      </div>
      <section
        aria-label="Changes"
        className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800"
      >
        <PanelState
          loading={loading}
          error={error}
          hasData={!!data}
          empty={data?.rows.length === 0}
          emptyText="Nothing recorded yet."
          onRetry={refresh}
        >
          <AuditList entries={data?.rows ?? []} showTenant />
          <Pager page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPage={setPage} />
        </PanelState>
      </section>
    </div>
  );
}
