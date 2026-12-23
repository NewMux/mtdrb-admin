import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FiSearch, FiUser } from "react-icons/fi";
import { EmptyState, SmartButton, SmartLoading } from "../../components/ui";
import TrackingStateBadge from "../../components/superadmin/TrackingStateBadge";
import { listCustomers } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import {
  CUSTOMER_FILTERS,
  CUSTOMER_PAGE_SIZE,
  CUSTOMER_SORTS,
  formatDate,
  formatRelativeDays,
  parseCustomerListQuery,
  serializeCustomerListQuery,
  trackingDetail,
  type CustomerListQuery,
} from "../../utils/platformAdmin";

const links = (n: number) => (n === 0 ? "None" : `${n} ${n === 1 ? "gym or coach" : "gyms or coaches"}`);
/** On a phone card there is no column heading to say what "None" is of. */
const linksOnCard = (n: number) => (n === 0 ? "No gym or coach" : links(n));

/**
 * MTDRB Go customers: accounts that run no business. Their one plan is the
 * personal tracker, monthly or yearly; each row says where theirs stands. Account-level facts
 * only, never their food or workout log.
 */
export default function Customers() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo(() => parseCustomerListQuery(searchParams), [searchParams]);
  const [searchInput, setSearchInput] = useState(query.q);

  const update = useCallback(
    (patch: Partial<CustomerListQuery>) => {
      setSearchParams(serializeCustomerListQuery({ ...query, ...patch }), { replace: true });
    },
    [query, setSearchParams],
  );

  // Debounce typing into the URL; keep the box in step with back/forward.
  useEffect(() => {
    if (searchInput.trim() === query.q) return;
    const id = setTimeout(() => update({ q: searchInput.trim(), page: 1 }), 300);
    return () => clearTimeout(id);
  }, [searchInput, query.q, update]);
  useEffect(() => setSearchInput(query.q), [query.q]);

  const { data, error, loading, refresh } = useRemoteData(
    () =>
      listCustomers({
        search: query.q,
        filter: query.filter,
        sort: query.sort,
        limit: CUSTOMER_PAGE_SIZE,
        offset: (query.page - 1) * CUSTOMER_PAGE_SIZE,
      }),
    [query.q, query.filter, query.sort, query.page],
  );

  const total = data?.total ?? 0;
  const rows = data?.rows ?? [];
  const counts = data?.counts;
  const first = total === 0 ? 0 : (query.page - 1) * CUSTOMER_PAGE_SIZE + 1;
  const last = Math.min(query.page * CUSTOMER_PAGE_SIZE, total);

  return (
    <div className="space-y-5">
      <div className="text-start">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Customers</h1>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          People using MTDRB Go who don’t run a business: their personal tracker and their account. Their food and
          workout logs are never shown here.
        </p>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="relative flex-1">
            <FiSearch className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500 dark:text-gray-400" aria-hidden="true" />
            <label htmlFor="customer-search" className="sr-only">
              Search customers by email
            </label>
            <input
              id="customer-search"
              type="search"
              value={searchInput}
              maxLength={100}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by email"
              className="w-full rounded-lg border border-gray-300 bg-white py-2 ps-9 pe-3 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-gray-600 dark:bg-gray-900 dark:text-white"
            />
          </div>
          <label htmlFor="customer-sort" className="sr-only">
            Sort customers
          </label>
          <select
            id="customer-sort"
            value={query.sort}
            onChange={(e) => update({ sort: e.target.value as CustomerListQuery["sort"], page: 1 })}
            className="rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-white"
          >
            {CUSTOMER_SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter by personal tracker">
          {CUSTOMER_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={query.filter === f.value}
              onClick={() => update({ filter: f.value, page: 1 })}
              className={`rounded-full border px-3 py-1 text-sm ${
                query.filter === f.value
                  ? "border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-900/20 dark:text-sky-300"
                  : "border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-300"
              }`}
            >
              {f.label}
              {typeof counts?.[f.value] === "number" && (
                <span className="ms-1.5 tabular-nums text-gray-500 dark:text-gray-400">{counts[f.value]}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
          {error}{" "}
          <button type="button" className="underline" onClick={refresh}>
            Try again
          </button>
        </div>
      )}

      {!data && loading ? (
        <SmartLoading message="Loading customers…" />
      ) : rows.length === 0 && !error ? (
        <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
          <EmptyState
            icon={<FiUser />}
            title="No customers match"
            description={query.page > 1 ? "There is nothing on this page." : "Try a different search or filter."}
            action={
              <SmartButton variant="secondary" size="sm" onClick={() => update({ q: "", filter: "all", page: 1 })}>
                Clear filters
              </SmartButton>
            }
          />
        </div>
      ) : (
        <div className={`transition-opacity ${loading ? "opacity-60" : ""}`}>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800 md:block">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start font-medium">Customer</th>
                  <th scope="col" className="px-4 py-3 text-start font-medium">Personal tracker</th>
                  <th scope="col" className="px-4 py-3 text-start font-medium">Renews or ends</th>
                  <th scope="col" className="px-4 py-3 text-start font-medium">Gyms and coaches</th>
                  <th scope="col" className="px-4 py-3 text-start font-medium">Signed up</th>
                  <th scope="col" className="px-4 py-3 text-start font-medium">Last signed in</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {rows.map((row) => (
                  <tr key={row.user_id} className="hover:bg-gray-50 dark:hover:bg-gray-700/30">
                    <td className="max-w-[20rem] px-4 py-3 text-start">
                      <Link
                        to={`/superadmin/customers/${row.user_id}`}
                        className="block truncate font-medium text-gray-900 hover:underline dark:text-gray-100"
                        title={row.email ?? ""}
                      >
                        {row.email ?? "No email"}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <TrackingStateBadge state={row.tracking.state} />
                        {row.banned && (
                          <span className="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/30 dark:text-red-300">
                            Banned
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-700 dark:text-gray-300">{trackingDetail(row.tracking)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-700 dark:text-gray-300">{links(row.links)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-700 dark:text-gray-300">{formatDate(row.created_at)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-gray-700 dark:text-gray-300">
                      {row.last_sign_in_at ? formatRelativeDays(row.last_sign_in_at) : "Never"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="space-y-3 md:hidden">
            {rows.map((row) => (
              <li key={row.user_id} className="rounded-xl border border-gray-200 bg-white p-4 text-start shadow-sm dark:border-gray-700 dark:bg-gray-800">
                <div className="flex items-start justify-between gap-2">
                  <Link to={`/superadmin/customers/${row.user_id}`} className="min-w-0 truncate font-medium text-gray-900 dark:text-gray-100">
                    {row.email ?? "No email"}
                  </Link>
                  <span className="flex flex-shrink-0 items-center gap-1.5">
                    <TrackingStateBadge state={row.tracking.state} />
                    {row.banned && (
                      <span className="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/30 dark:text-red-300">
                        Banned
                      </span>
                    )}
                  </span>
                </div>
                <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">{trackingDetail(row.tracking)}</p>
                <p className="mt-1 truncate text-xs text-gray-500 dark:text-gray-400">
                  {linksOnCard(row.links)} · signed up {formatDate(row.created_at)}
                </p>
              </li>
            ))}
          </ul>

          <div className="mt-4 flex items-center justify-between text-sm text-gray-600 dark:text-gray-400">
            <span>
              {first}–{last} of {total}
            </span>
            <div className="flex gap-2">
              <SmartButton variant="secondary" size="sm" disabled={query.page <= 1} onClick={() => update({ page: query.page - 1 })}>
                Previous
              </SmartButton>
              <SmartButton variant="secondary" size="sm" disabled={last >= total} onClick={() => update({ page: query.page + 1 })}>
                Next
              </SmartButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
