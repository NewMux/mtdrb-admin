import * as React from "react";
import { FiMenu, FiMoon, FiSearch, FiSun } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import type { RequestCounts } from "../api/customers";
import { useGymConfig } from "../contexts/gym-config-context";
import { useTheme } from "../contexts/ThemeContext";
import { staffNoticeLink } from "../utils/noticeLinks";
import NoticeBell from "./NoticeBell";

/** Said by the lines at the top of the bell, so not again as notices. */
const REQUEST_NOTICES = ["join_request", "membership_request"];

interface TopBarProps {
  onMenuClick: () => void;
  /** Requests from MTDRB Go waiting for an answer (usePendingRequests). */
  pendingRequests: RequestCounts;
  /** The page's own title has scrolled away, so the bar says it. */
  titleShown: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({ onMenuClick, pendingRequests, titleShown }) => {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { isDark, toggleTheme } = useTheme();

  const { timezone } = useGymConfig().config;

  const [searchQuery, setSearchQuery] = React.useState("");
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

            {/* Each page has its own h1: this one comes in when that has scrolled away. */}
            <span
              aria-hidden={!titleShown}
              className={`text-base font-semibold text-gray-900 dark:text-gray-100 truncate transition-opacity duration-150 ${titleShown ? "" : "opacity-0"}`}
            >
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
              <FiSearch className="absolute start-2 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400 w-3.5 h-3.5 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={t("topbar.searchPlaceholder")}
                aria-label={t("topbar.searchPlaceholder")}
                className="mac-search ps-7 pe-2 text-start"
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

            <NoticeBell
              side="business"
              linkFor={staffNoticeLink}
              timeZone={timezone}
              buttonClassName="mac-toolbar-button"
              waiting={{
                count: waiting,
                label: t("sidebar.requestsWaiting", { count: waiting }),
                lines: ([
                  { id: "joinRequests", count: pendingRequests.join },
                  { id: "membershipRequests", count: pendingRequests.change },
                ] as const)
                  .filter((line) => line.count > 0)
                  .map((line) => ({
                    id: line.id,
                    title: t(`topbar.${line.id}`, { count: line.count }),
                    hint: t("topbar.requestsHint"),
                    to: "/dashboard/members?tab=requests",
                  })),
                kinds: REQUEST_NOTICES,
              }}
            />
          </div>
        </div>
      </header>
    </>
  );
};
