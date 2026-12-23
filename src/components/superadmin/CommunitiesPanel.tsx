import React, { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import ConfirmActionModal from "./ConfirmActionModal";
import Pager from "./Pager";
import PanelState from "./PanelState";
import { chip, panelInput, personLink, pill } from "./panelStyles";
import { useDebouncedSearch } from "../../hooks/useDebouncedSearch";
import { deleteCommunity, listCommunities } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import type { CommunityFilter, PlatformCommunity } from "../../types/platformAdmin";
import { formatDate, formatRelativeDays } from "../../utils/platformAdmin";

const PAGE_SIZE = 25;
const FILTERS: { value: CommunityFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "public", label: "Public" },
  { value: "private", label: "Private" },
  { value: "reported", label: "Reported" },
];

/** Every community with its owner and counts. Posts and members' names are not shown here. */
export default function CommunitiesPanel({ onChanged }: { onChanged?: () => void }) {
  const [filter, setFilter] = useState<CommunityFilter>("all");
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<PlatformCommunity | null>(null);
  const { input, setInput, search } = useDebouncedSearch(useCallback(() => setPage(1), []));
  const { data, error, loading, refresh } = useRemoteData(
    () => listCommunities({ search, filter, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    [search, filter, page],
  );
  const rows = data?.rows ?? [];

  return (
    <div>
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
        <input
          type="search"
          aria-label="Search communities by name or owner's email"
          placeholder="Search by name or owner’s email"
          value={input}
          maxLength={100}
          onChange={(e) => setInput(e.target.value)}
          className={`${panelInput} md:max-w-sm`}
        />
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter communities">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={filter === f.value}
              className={chip(filter === f.value)}
              onClick={() => {
                setFilter(f.value);
                setPage(1);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <PanelState
        loading={loading}
        error={error}
        hasData={!!data}
        empty={rows.length === 0}
        emptyText="No communities match."
        onRetry={refresh}
      >
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
              <tr>
                <th scope="col" className="py-2 pe-4 text-start font-medium">Community</th>
                <th scope="col" className="py-2 pe-4 text-start font-medium">Owner</th>
                <th scope="col" className="py-2 pe-4 text-end font-medium">Members</th>
                <th scope="col" className="py-2 pe-4 text-end font-medium">Posts</th>
                <th scope="col" className="py-2 pe-4 text-start font-medium">Last post</th>
                <th scope="col" className="py-2 pe-4 text-start font-medium">Created</th>
                <th scope="col" className="py-2 text-start font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 pe-4 text-start">
                    <span className="font-medium text-gray-900 dark:text-gray-100">{c.name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span className={pill.gray}>{c.is_public ? "Public" : "Private"}</span>
                      {c.open_reports > 0 && (
                        <span className={pill.red}>
                          {c.open_reports} {c.open_reports === 1 ? "report" : "reports"}
                        </span>
                      )}
                      {c.city && <span className="text-xs text-gray-500 dark:text-gray-400">{c.city}</span>}
                    </span>
                  </td>
                  <td className="py-2 pe-4 text-start">
                    <Link to={`/superadmin/customers/${c.owner_id}`} className={personLink}>
                      {c.owner_email ?? "no email"}
                    </Link>
                  </td>
                  <td className="py-2 pe-4 text-end tabular-nums text-gray-700 dark:text-gray-300">{c.members}</td>
                  <td className="py-2 pe-4 text-end tabular-nums text-gray-700 dark:text-gray-300">{c.posts}</td>
                  <td className="whitespace-nowrap py-2 pe-4 text-gray-700 dark:text-gray-300">
                    {c.last_post_at ? formatRelativeDays(c.last_post_at) : "None"}
                  </td>
                  <td className="whitespace-nowrap py-2 pe-4 text-gray-700 dark:text-gray-300">{formatDate(c.created_at)}</td>
                  <td className="py-2">
                    <button
                      type="button"
                      aria-label={`Delete ${c.name}`}
                      onClick={() => setTarget(c)}
                      className="min-h-[1.75rem] rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-900/30"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPage={setPage} />
      </PanelState>

      {target && (
        <ConfirmActionModal
          isOpen
          onClose={() => setTarget(null)}
          onDone={() => {
            setTarget(null);
            if (rows.length === 1 && page > 1) setPage(page - 1);
            refresh();
            onChanged?.();
          }}
          title="Delete community"
          subtitle={target.name}
          variant="danger"
          confirmLabel="Delete community"
          successMessage={`${target.name} deleted`}
          confirmText={target.name}
          caseSensitive
          description={
            <p>
              Deletes the community with its posts, events and challenges, for all {target.members} members. This can’t be
              undone.
            </p>
          }
          action={({ reason }) => deleteCommunity({ id: target.id, confirmName: target.name, reason })}
        />
      )}
    </div>
  );
}
