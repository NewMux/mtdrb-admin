import React, { useEffect, useMemo } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { FiLogOut } from "react-icons/fi";
import { useAuth } from "../../contexts/AuthContext";
import { fetchToday, listReports } from "../../api/platformAdmin";
import { GoMark } from "../../components/GoMark";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { useCurrentInView } from "../../hooks/useCurrentInView";
import { useRemoteData } from "../../hooks/useRemoteData";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `inline-flex items-center whitespace-nowrap px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
    isActive
      ? "bg-gray-900/[0.07] text-gray-900 dark:bg-white/15 dark:text-white"
      : "text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700"
  }`;

/**
 * What the console's pages get from `useOutletContext()`. Optional on the page's
 * side: a page rendered on its own (in a test) has none.
 */
export interface SuperAdminOutletContext {
  /** Re-reads the counts in the nav (Needs you, open reports, app problems), e.g. after hiding an item. */
  refreshNeedsYou: () => void;
}

/**
 * A nav link with how many things are open in it: red when one is urgent. Nothing on error or with none open.
 * The link's name starts with its visible text ("Needs you 2 open, urgent"), so voice control finds it.
 */
function CountedLink({ to, label, count, urgent }: { to: string; label: string; count: number | null; urgent: boolean }) {
  const show = count !== null && count > 0;
  return (
    <NavLink to={to} className={navClass}>
      {label}
      {show ? " " : null}
      {show ? (
        <span
          className={`ms-1 rounded-full px-1.5 text-xs font-semibold tabular-nums ${
            urgent
              ? "bg-red-600 text-white"
              : "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
          }`}
        >
          {count}{" "}
          <span className="sr-only">{`open${urgent ? ", urgent" : ""}`}</span>
        </span>
      ) : null}
    </NavLink>
  );
}

/**
 * Shell for the platform-owner console. Deliberately separate from the gym
 * Layout/Sidebar: it needs no tenant and shows nothing tenant-specific.
 * English-only on purpose (owner tool); logical utilities keep it RTL-safe.
 */
export default function SuperAdminLayout() {
  const { user, signOut } = useAuth();
  const { pathname } = useLocation();
  const today = useRemoteData(fetchToday, []);
  const items = today.error ? null : (today.data?.items ?? null);
  const reports = useRemoteData(() => listReports({ status: "open", limit: 1 }), []);
  const openReports = reports.error ? null : (reports.data?.open ?? null);
  const openProblems = today.error ? null : (today.data?.health?.problems?.open ?? null);
  // The counts arrive after the page and make the row wider.
  const sections = useCurrentInView<HTMLElement>([pathname, items?.length, openReports, openProblems].join(" "));
  const { refresh: refreshToday } = today;
  const { refresh: refreshReports } = reports;
  const outletContext = useMemo<SuperAdminOutletContext>(
    () => ({
      refreshNeedsYou: () => {
        refreshToday();
        refreshReports();
      },
    }),
    [refreshToday, refreshReports],
  );

  useEffect(() => {
    const previous = document.title;
    document.title = "MTDRB Platform";
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <header className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
        {/* The sections have a row of their own under the title: a scroller on a phone. `relative`
            keeps the counts' sr-only words inside it. */}
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 px-4 sm:px-6">
          <span className="flex h-14 items-center gap-2.5 whitespace-nowrap font-semibold text-gray-900 dark:text-white">
            <GoMark className="h-4" />
            MTDRB Platform
          </span>
          <nav
            ref={sections}
            className="relative order-last flex w-full gap-1 overflow-x-auto pb-2"
            aria-label="Platform sections"
          >
            <NavLink to="/superadmin" end className={navClass}>
              Dashboard
            </NavLink>
            <CountedLink
              to="/superadmin/needs-you"
              label="Needs you"
              count={items ? items.length : null}
              urgent={!!items?.some((i) => i.urgency === "urgent")}
            />
            <NavLink to="/superadmin/money" className={navClass}>
              Money
            </NavLink>
            <NavLink to="/superadmin/growth" className={navClass}>
              Growth and usage
            </NavLink>
            <NavLink to="/superadmin/tenants" className={navClass}>
              Businesses
            </NavLink>
            <NavLink to="/superadmin/customers" className={navClass}>
              Customers
            </NavLink>
            <CountedLink
              to="/superadmin/moderation"
              label="Moderation"
              count={openReports}
              urgent={false}
            />
            <CountedLink
              to="/superadmin/problems"
              label="App problems"
              count={openProblems}
              urgent={false}
            />
            <NavLink to="/superadmin/controls" className={navClass}>
              Controls
            </NavLink>
            <NavLink to="/superadmin/activity" className={navClass}>
              Activity
            </NavLink>
          </nav>
          <div className="ms-auto flex min-w-0 items-center gap-3">
            <span className="hidden max-w-[16rem] truncate text-sm text-gray-500 dark:text-gray-400 lg:block" title={user?.email ?? ""}>
              {user?.email}
            </span>
            <button
              type="button"
              onClick={() => void signOut()}
              aria-label="Sign out"
              className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200"
            >
              <FiLogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <ErrorBoundary path={pathname}>
          <Outlet context={outletContext} />
        </ErrorBoundary>
      </main>
    </div>
  );
}
