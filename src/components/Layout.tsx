import * as React from "react";
import { m as motion, AnimatePresence } from "framer-motion";
import { Outlet, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { PaymentFailedBanner } from "./PaymentFailedBanner";
import AnnouncementBanner from "./AnnouncementBanner";
import PageThemeDetector from "./PageThemeDetector";
import { ErrorBoundary } from "./ErrorBoundary";
import ProductTour, { type TourOutletContext } from "./ProductTour";
import { usePendingRequests } from "../hooks/usePendingRequests";
import { useStaffPoll } from "../hooks/useStaffPoll";
import { fetchFollowUpsWaiting, FOLLOW_UPS_CHANGED_EVENT } from "../api/automations";
import { fetchLeadsWaiting, LEADS_CHANGED_EVENT } from "../api/leads";
import type { RequestCounts } from "../api/customers";
import { useRTL } from "../hooks/useRTL";

/** What the shell hands to the page inside it (useOutletContext). */
export interface LayoutContext extends TourOutletContext {
  pendingRequests: RequestCounts;
}

const Layout: React.FC = () => {
  const { isRTL } = useRTL();
  const { t } = useTranslation();
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [touring, setTouring] = React.useState(false);
  const location = useLocation();
  const [scrolled, setScrolled] = React.useState(false);
  // Read once here for the bell, both sidebars and the Members page.
  const pendingRequests = usePendingRequests();
  const followUps = useStaffPoll(fetchFollowUpsWaiting, 0, FOLLOW_UPS_CHANGED_EVENT);
  const leads = useStaffPoll(fetchLeadsWaiting, 0, LEADS_CHANGED_EVENT);
  const waiting = pendingRequests.join + pendingRequests.change;
  const outletContext = React.useMemo<LayoutContext>(
    () => ({ startTour: () => setTouring(true), pendingRequests }),
    [pendingRequests],
  );

  // Close the mobile drawer on every navigation (covers back/forward and
  // any navigation that isn't a direct Sidebar link click, which already
  // closes it via its own onClose prop).
  React.useEffect(() => {
    setSidebarOpen(false);
    setScrolled(false);
  }, [location.pathname]);

  // Opt the signed-in shell into desktop (AppKit-like) type density; see
  // html.mac-app in index.css. Removed on unmount so marketing pages keep
  // their own scale.
  React.useEffect(() => {
    document.documentElement.classList.add("mac-app");
    return () => document.documentElement.classList.remove("mac-app");
  }, []);

  return (
    <div
      className="min-h-screen bg-white dark:bg-gray-900"
      dir={isRTL ? "rtl" : "ltr"}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-on-accent"
      >
        {t("topbar.skipToContent")}
      </a>
      <PageThemeDetector />
      <div className="flex h-screen">
        {/* Sidebar (desktop: static, always visible) */}
        <div className="hidden lg:block">
          <Sidebar requestsWaiting={waiting} followUpsWaiting={followUps} leadsWaiting={leads} />
        </div>

        {/* Sidebar (mobile/tablet: slide-in drawer over a backdrop) */}
        <AnimatePresence>
          {sidebarOpen && (
            <>
              <motion.div
                key="sidebar-backdrop"
                className="fixed inset-0 bg-black/30 z-40 lg:hidden"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                onClick={() => setSidebarOpen(false)}
                aria-hidden="true"
              />
              <motion.div
                key="sidebar-drawer"
                className="fixed inset-y-0 start-0 z-50 lg:hidden bg-gray-100 dark:bg-gray-800 shadow-2xl"
                initial={{ x: isRTL ? "100%" : "-100%" }}
                animate={{ x: 0 }}
                exit={{ x: isRTL ? "100%" : "-100%" }}
                transition={{ type: "tween", ease: [0.32, 0.72, 0, 1], duration: 0.3 }}
              >
                <Sidebar requestsWaiting={waiting} followUpsWaiting={followUps} leadsWaiting={leads} onClose={() => setSidebarOpen(false)} />
              </motion.div>
            </>
          )}
        </AnimatePresence>

        {/* Main Content */}
        <div className="flex-1 flex flex-col overflow-hidden min-w-0">
          {/* Unified toolbar */}
          <TopBar titleShown={scrolled} pendingRequests={pendingRequests} onMenuClick={() => setSidebarOpen(true)} />
          <PaymentFailedBanner />
          <AnnouncementBanner />
          {/* Page Content. A plain fade on navigation, like switching
              panes in a Mac app; no slide. */}
          <main id="main-content" tabIndex={-1} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 56)} className="flex-1 overflow-y-auto bg-white dark:bg-gray-900 focus:outline-none">
            <div
              key={location.pathname}
              className="px-4 py-5 sm:px-6 lg:px-8 max-w-7xl mx-auto animate-window-in"
            >
              <ErrorBoundary path={location.pathname}>
                <Outlet context={outletContext} />
              </ErrorBoundary>
            </div>
          </main>
        </div>
      </div>
      {touring && <ProductTour onClose={() => setTouring(false)} onSidebar={setSidebarOpen} />}
    </div>
  );
};

export default Layout;
