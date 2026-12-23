import * as React from "react";
import { m as motion, AnimatePresence } from "framer-motion";
import {
  FiMenu,
  FiBell,
  FiSearch,
} from "react-icons/fi";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { RequestCounts } from "../api/customers";
import { useTheme } from "../contexts/ThemeContext";
import { FiMoon, FiSun } from "react-icons/fi";

interface TopBarProps {
  onMenuClick: () => void;
  /** Requests from MTDRB Go waiting for an answer (usePendingRequests). */
  pendingRequests: RequestCounts;
}

export const TopBar: React.FC<TopBarProps> = ({ onMenuClick, pendingRequests }) => {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { isDark, toggleTheme } = useTheme();

  const [searchQuery, setSearchQuery] = React.useState("");
  const [showNotifications, setShowNotifications] = React.useState(false);
  const waiting = pendingRequests.join + pendingRequests.change;

  // Force re-render when language changes
  const currentLang = i18n.language;

  // Get page title based on current route - use useMemo to ensure it updates when language changes
  const pageTitle = React.useMemo(() => {
    const path = location.pathname;
    if (path.includes("/members")) return t("members.title");
    if (path.includes("/classes")) return t("classes.title");
    if (path.includes("/trainers")) return t("trainers.title");
    if (path.includes("/billing")) return t("billing.title");
    if (path.includes("/pos")) return t("sidebar.pos");
    if (path.includes("/analytics") || path.includes("/reports")) return t("analytics.title");
    if (path.includes("/attendance")) return t("sidebar.attendance");
    if (path.includes("/follow-ups")) return t("followUps.title");
    if (path.includes("/leads")) return t("leads.title");
    if (path.includes("/tasks")) return t("tasks.title");
    if (path.includes("/plans")) return t("plans.title");
    if (path.includes("/insights")) return t("sidebar.insights");
    if (path.includes("/branches")) return t("sidebar.branches");
    if (path.includes("/settings")) return t("settings.title");
    if (path.includes("/profile")) return t("settings.profile");
    return t("dashboard.title");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- currentLang isn't read directly but forces recompute when t's translations change language
  }, [location.pathname, t, currentLang]);

  const isRTL = currentLang === "ar";

  // Handle notification click
  const handleNotificationClick = () => {
    setShowNotifications(!showNotifications);
  };

  // Close dropdowns when clicking outside
  React.useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element;
      if (!target.closest(".notification-container")) {
        setShowNotifications(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowNotifications(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  return (
    <>
      <header className="mac-toolbar sticky top-0 z-30 h-[52px] shrink-0 px-3 sm:px-5 flex items-center">
        <div className="flex flex-1 items-center justify-between gap-3 min-w-0">
          {/* Start Section (Title & Mobile Menu) */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={onMenuClick}
              className="lg:hidden mac-toolbar-button"
              aria-label={t("topbar.toggleMenu")}
            >
              <FiMenu className="w-4 h-4" />
            </button>

            {/* Window title (chrome; each page renders its own h1) */}
            <span className="text-base font-semibold text-gray-900 dark:text-gray-100 truncate">
              {pageTitle}
            </span>
          </div>

          {/* End Section (Search, Theme & Notifications) */}
          <div className="flex items-center gap-1">
            {/* Finds members (a trainer's clients) by name, email or phone: Enter opens
                the list with the results. It used to be a box that did nothing. */}
            <form
              role="search"
              data-tour="search"
              className="relative w-56 me-2 hidden md:block"
              onSubmit={(event) => {
                event.preventDefault();
                const query = searchQuery.trim();
                if (!query) return;
                navigate(`/dashboard/members?search=${encodeURIComponent(query)}`);
              }}
            >
              <FiSearch className={`absolute ${isRTL ? 'right-2' : 'left-2'} top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400 w-3.5 h-3.5 pointer-events-none`} />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={t("topbar.searchPlaceholder")}
                aria-label={t("topbar.searchPlaceholder")}
                className={`mac-search ${isRTL ? 'pr-7 pl-2 text-right' : 'pl-7 pr-2 text-left'}`}
                dir={isRTL ? "rtl" : "ltr"}
              />
            </form>

            {/* Theme Toggle */}
            <button
              onClick={toggleTheme}
              className="mac-toolbar-button"
              aria-label={isDark ? t("topbar.switchToLight") : t("topbar.switchToDark")}
              title={isDark ? t("topbar.switchToLight") : t("topbar.switchToDark")}
            >
              {isDark ? <FiSun className="w-4 h-4" /> : <FiMoon className="w-4 h-4" />}
            </button>

            {/* What is waiting for an answer: requests from MTDRB Go. The bell used to read a
                notifications table that nothing ever wrote to. */}
            <div className="relative notification-container">
              <button
                onClick={handleNotificationClick}
                className="mac-toolbar-button relative"
                aria-expanded={showNotifications}
                title={t("topbar.notifications")}
              >
                <FiBell className="w-4 h-4" aria-hidden="true" />
                <span className="sr-only">{t("topbar.notifications")}</span>
                {waiting > 0 && <span className="sr-only">{t("sidebar.requestsWaiting", { count: waiting })}</span>}
                {waiting > 0 && (
                  <span aria-hidden="true" className={`absolute top-0.5 ${isRTL ? 'left-0.5' : 'right-0.5'} min-w-[14px] h-[14px] bg-red-600 rounded-full flex items-center justify-center text-white text-[9px] font-semibold px-1`}>
                    {waiting > 9 ? "9+" : waiting}
                  </span>
                )}
              </button>

              {/* Notifications Dropdown */}
              <AnimatePresence>
                {showNotifications && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.12 }}
                    className={`absolute ${isRTL ? 'left-0 origin-top-left' : 'right-0 origin-top-right'} mt-1.5 w-80 bg-white/90 dark:bg-gray-800/90 backdrop-blur-xl backdrop-saturate-150 rounded-xl shadow-xl z-50 max-h-96 overflow-hidden flex flex-col`}
                  >
                    <h2 className="px-3 py-2 border-b border-black/5 dark:border-white/10 text-sm font-semibold text-start text-gray-900 dark:text-gray-100">
                      {t("topbar.notifications")}
                    </h2>
                    {waiting === 0 ? (
                      <p className="px-3 py-8 text-center text-gray-600 dark:text-gray-300 text-sm">{t("topbar.noNotifications")}</p>
                    ) : (
                      <ul className="p-1">
                        {([
                          { id: "joinRequests", count: pendingRequests.join },
                          { id: "membershipRequests", count: pendingRequests.change },
                        ] as const)
                          .filter((line) => line.count > 0)
                          .map((line) => (
                            <li key={line.id}>
                              <Link
                                to="/dashboard/members?tab=requests"
                                onClick={() => setShowNotifications(false)}
                                className="block rounded-md px-2.5 py-2 text-start hover:bg-black/5 dark:hover:bg-white/10"
                              >
                                <span className="block text-sm font-medium text-gray-900 dark:text-gray-100">
                                  {t(`topbar.${line.id}`, { count: line.count })}
                                </span>
                                <span className="block text-xs text-gray-600 dark:text-gray-300">{t("topbar.requestsHint")}</span>
                              </Link>
                            </li>
                          ))}
                      </ul>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

          </div>
        </div>
      </header>
    </>
  );
};
