import React, { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { SmartButton } from "../ui";
import KindBadge from "./KindBadge";
import ListingVisibilityModal from "./ListingVisibilityModal";
import Pager from "./Pager";
import PanelState from "./PanelState";
import { chip, panelInput, pill } from "./panelStyles";
import { useDebouncedSearch } from "../../hooks/useDebouncedSearch";
import { marketplacePhotoUrl } from "../../api/customers";
import { listListings } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import type { ListingState, PlatformListing } from "../../types/platformAdmin";
import { formatDate } from "../../utils/platformAdmin";
import { LISTING_FILTERS, listingStateLabel } from "../../utils/platformControls";

const PAGE_SIZE = 20;
const STATE_PILL: Record<ListingState, string> = { live: pill.green, hidden: pill.red, waiting: pill.amber, off: pill.gray };

/** Marketplace listings as customers see them, with the photo, the words and the rating. */
export default function ListingsPanel() {
  const [filter, setFilter] = useState<"all" | ListingState>("all");
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<{ action: "hide" | "show"; row: PlatformListing } | null>(null);
  const { input, setInput, search } = useDebouncedSearch(useCallback(() => setPage(1), []));
  const { data, error, loading, refresh } = useRemoteData(
    () => listListings({ search, filter, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    [search, filter, page],
  );
  const rows = data?.rows ?? [];

  return (
    <div>
      <div className="mb-4 space-y-3">
        <input
          type="search"
          aria-label="Search listings by business or city"
          placeholder="Search by business or city"
          value={input}
          maxLength={100}
          onChange={(e) => setInput(e.target.value)}
          className={`${panelInput} md:max-w-sm`}
        />
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter listings">
          {LISTING_FILTERS.map((f) => (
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
              {data ? <span className="ms-1.5 tabular-nums">{data.counts[f.value] ?? 0}</span> : null}
            </button>
          ))}
        </div>
      </div>

      <PanelState
        loading={loading}
        error={error}
        hasData={!!data}
        empty={rows.length === 0}
        emptyText="No listings match."
        onRetry={refresh}
      >
        <ul className="grid gap-4 lg:grid-cols-2">
          {rows.map((l) => {
            const photo = marketplacePhotoUrl(l.cover_path ?? l.logo_path);
            return (
              <li key={l.tenant_id} className="flex flex-col rounded-lg border border-gray-200 p-4 text-start dark:border-gray-700">
                <div className="flex items-start gap-3">
                  {photo ? (
                    <img src={photo} alt={`Photo of ${l.name}`} loading="lazy" className="h-16 w-16 shrink-0 rounded-lg object-cover" />
                  ) : null}
                  <div className="min-w-0">
                    <Link
                      to={`/superadmin/tenants/${l.tenant_id}`}
                      className="font-medium text-gray-900 hover:underline dark:text-gray-100"
                    >
                      {l.name}
                    </Link>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <KindBadge kind={l.kind} />
                      <span className={STATE_PILL[l.state] ?? pill.gray}>{listingStateLabel(l.state)}</span>
                    </div>
                    <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                      {[
                        [l.city, l.country].filter(Boolean).join(", "),
                        l.rating_count > 0 ? `${l.rating_avg} stars from ${l.rating_count}` : "no ratings",
                        l.waiting_requests > 0 ? `${l.waiting_requests} waiting to join` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                </div>
                {l.headline && <p className="mt-3 break-words text-sm font-medium text-gray-900 dark:text-gray-100">{l.headline}</p>}
                {l.bio && <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words text-sm text-gray-700 dark:text-gray-300">{l.bio}</p>}
                {l.offer && <p className="mt-1 break-words text-sm text-gray-700 dark:text-gray-300">Offer: {l.offer}</p>}
                {l.state === "hidden" && l.hidden_reason && (
                  <p className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-800 dark:bg-red-900/20 dark:text-red-200">
                    Hidden {formatDate(l.hidden_at)}: {l.hidden_reason}
                  </p>
                )}
                <div className="mt-auto pt-3">
                  {l.state === "hidden" ? (
                    <SmartButton size="sm" variant="secondary" onClick={() => setDialog({ action: "show", row: l })}>
                      Show again
                    </SmartButton>
                  ) : (
                    <SmartButton size="sm" variant="warning" onClick={() => setDialog({ action: "hide", row: l })}>
                      Hide listing
                    </SmartButton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <Pager page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPage={setPage} />
      </PanelState>

      {dialog && (
        <ListingVisibilityModal
          action={dialog.action}
          business={{ id: dialog.row.tenant_id, name: dialog.row.name }}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}
