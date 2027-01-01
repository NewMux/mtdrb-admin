import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FiLogOut, FiMoon, FiSun } from "react-icons/fi";
import AnnouncementBanner from "../../components/AnnouncementBanner";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import LanguageSwitcher from "../../components/LanguageSwitcher";
import NoticeBell from "../../components/NoticeBell";
import { useAuth } from "../../contexts/AuthContext";
import { useTheme } from "../../contexts/ThemeContext";
import { useRemoteData } from "../../hooks/useRemoteData";
import { fetchPlan, fetchTracking, type CustomerPlan } from "../../api/portal";
import { hasSignupBusiness, setupKindFor } from "../../utils/ensureGym";
import { invitePath, waitingInvite } from "../../utils/inviteLink";
import { customerNoticeLink } from "../../utils/noticeLinks";
import { todayIso } from "../../components/members/goalFormat";
import { primaryButton } from "../../components/portal/styles";
import type { PortalContextValue } from "../../components/portal/portalContext";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `inline-flex min-h-[2.25rem] items-center whitespace-nowrap rounded-lg px-2 text-sm sm:px-3 font-medium transition-colors ${
    isActive
      ? "bg-gray-900/[0.07] text-gray-900 dark:bg-white/15 dark:text-white"
      : "text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
  }`;
const iconButton =
  "rounded-lg p-2 text-gray-600 hover:bg-gray-100 hover:text-gray-800 dark:text-gray-300 dark:hover:bg-gray-700 dark:hover:text-white";

// Reached from any state: someone who only wants their classes or to leave is not
// made to answer the set-up questions first.
const OPEN_BEFORE_SETUP = ["/me/setup", "/me/memberships", "/me/account"];

/**
 * Shell of the customer area: MTDRB Go in the browser, for members and clients. It
 * loads the person's plan (portal_fitness_profile) and whether their personal
 * tracking is on (portal_tracking_status) once for every screen, and sends someone
 * who has not finished first-run set-up to it.
 */
export default function PortalLayout() {
  const { t } = useTranslation();
  const { signOut, user } = useAuth();
  // CustomerGuard has already sent anyone with a business away, so a sign-up for one
  // that is still here never finished setting it up (an emailed sign-in link opens /me).
  // It is offered, not made: opening this page must never make a business by itself.
  const unfinished = user && hasSignupBusiness(user) ? setupKindFor(user) : null;
  const { isDark, toggleTheme } = useTheme();
  const { pathname } = useLocation();
  const today = todayIso();
  const plan = useRemoteData(fetchPlan, []);
  const tracking = useRemoteData(() => fetchTracking(today), [today]);
  // The answer of a save, shown until the next load.
  const [saved, setSaved] = useState<CustomerPlan | null>(null);
  const { refresh } = plan;
  const refreshPlan = useCallback(() => refresh(), [refresh]);
  useEffect(() => setSaved(null), [plan.data]);
  const current = saved ?? plan.data;

  useEffect(() => {
    const previous = document.title;
    document.title = "MTDRB Go";
    return () => {
      document.title = previous;
    };
  }, []);

  const context = useMemo<PortalContextValue | null>(
    () =>
      current && tracking.data
        ? { plan: current, setPlan: setSaved, refreshPlan, tracking: tracking.data, refreshTracking: tracking.refresh, today }
        : null,
    [current, tracking.data, refreshPlan, tracking.refresh, today],
  );

  // Signed in to answer an invite, or made the account for one: back to it. The invite's
  // page lets go of it once it is dealt with, or not wanted.
  const invited = waitingInvite(user);
  if (invited) return <Navigate to={invitePath(invited)} replace />;

  const setup = pathname.startsWith("/me/setup");
  let body: React.ReactNode;
  if (!context && (plan.error || tracking.error)) {
    body = (
      <div role="alert" className="py-16 text-center">
        <h1 className="mb-2 text-xl font-semibold text-gray-900 dark:text-white">{t("portal.loadFailed")}</h1>
        <p className="mb-6 text-gray-600 dark:text-gray-300">{t("portal.loadFailedHint")}</p>
        <button
          type="button"
          className={primaryButton}
          onClick={() => {
            plan.refresh();
            tracking.refresh();
          }}
        >
          {t("portal.retry")}
        </button>
      </div>
    );
  } else if (!context) {
    body = (
      <div role="status" className="flex justify-center py-16">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-accent border-t-accent" aria-hidden="true" />
        <span className="sr-only">{t("common.loading")}</span>
      </div>
    );
  } else if (!context.plan.onboarded && !OPEN_BEFORE_SETUP.includes(pathname.replace(/\/$/, ""))) {
    body = <Navigate to="/me/setup" replace />;
  } else {
    body = (
      <ErrorBoundary path={pathname}>
        <Outlet context={context} />
      </ErrorBoundary>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <a
        href="#me-main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:text-gray-900"
      >
        {t("topbar.skipToContent")}
      </a>
      <header className="border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-3 px-4">
          <span className="flex h-14 items-center whitespace-nowrap font-semibold text-gray-900 dark:text-white">MTDRB Go</span>
          <div className="ms-auto flex items-center gap-1">
            <LanguageSwitcher />
            <NoticeBell side="customer" linkFor={customerNoticeLink} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone} buttonClassName={iconButton} />
            <button type="button" onClick={toggleTheme} aria-label={isDark ? t("portal.nav.light") : t("portal.nav.dark")} className={iconButton}>
              {isDark ? <FiSun className="h-4 w-4" aria-hidden="true" /> : <FiMoon className="h-4 w-4" aria-hidden="true" />}
            </button>
            <button type="button" onClick={() => void signOut().catch(() => {})} aria-label={t("portal.nav.signOut")} className={iconButton}>
              <FiLogOut className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            </button>
          </div>
          {!setup && (
            <nav aria-label={t("portal.nav.label")} className="flex w-full gap-1 overflow-x-auto pb-2">
              <NavLink to="/me" end className={navClass}>{t("portal.nav.home")}</NavLink>
              <NavLink to="/me/log" className={navClass}>{t("portal.nav.log")}</NavLink>
              <NavLink to="/me/goal" className={navClass}>{t("portal.nav.goal")}</NavLink>
              <NavLink to="/me/memberships" className={navClass}>{t("portal.nav.memberships")}</NavLink>
              <NavLink to="/me/account" className={navClass}>{t("portal.nav.account")}</NavLink>
            </nav>
          )}
        </div>
      </header>
      <AnnouncementBanner />
      <main id="me-main" tabIndex={-1} className="mx-auto max-w-3xl px-4 py-6 focus:outline-none">
        {unfinished && (
          <section
            aria-labelledby="me-finish-setup"
            className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-start dark:border-blue-800 dark:bg-blue-950"
          >
            <div className="min-w-0 flex-1 basis-60">
              <h2 id="me-finish-setup" className="text-sm font-semibold text-gray-900 dark:text-white">
                {t(unfinished === "trainer" ? "portal.finishSetup.trainerTitle" : "portal.finishSetup.gymTitle")}
              </h2>
              <p className="text-sm text-gray-700 dark:text-gray-300">{t("portal.finishSetup.body")}</p>
            </div>
            <Link to="/welcome" className={primaryButton}>{t("portal.finishSetup.action")}</Link>
          </section>
        )}
        {body}
      </main>
    </div>
  );
}
