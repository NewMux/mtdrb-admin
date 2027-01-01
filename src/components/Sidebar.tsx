import * as React from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  FiHome,
  FiUsers,
  FiUserPlus,
  FiCalendar,
  FiDollarSign,
  FiShoppingCart,
  FiBarChart2,
  FiActivity,
  FiSettings,
  FiCheckSquare,
  FiUser,
  FiLogOut,
  FiMapPin,
  FiPackage,
  FiTarget,
  FiSend,
} from "react-icons/fi";
import { useAuth } from "../contexts/AuthContext";
import { useSubscription } from "../contexts/SubscriptionContext";
import { useGymConfig } from "../contexts/gym-config-context";
import { gymLogoUrl } from "../api/settings";
import { useBusinessKind } from "../hooks/useBusinessKind";
import type { BusinessKind } from "../types/business";
import { BrandMark } from "./BrandMark";
import { GoMark } from "./GoMark";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

interface SidebarProps {
  onClose?: () => void;
  /** Requests from MTDRB Go nobody has answered yet: a badge on Members. */
  requestsWaiting?: number;
  /** Messages waiting for staff to send: a badge on Follow-ups. */
  followUpsWaiting?: number;
  leadsWaiting?: number;
}

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  /** A custom role must hold one of these to see the item. */
  permission?: readonly string[];
  /** Hidden on plans that do not include this feature. */
  feature?: "analytics";
  /** Only the business's admin sees it (the page itself needs admin too). */
  adminOnly?: boolean;
  /** Not for coaches (the page needs employee or higher). */
  employeeOnly?: boolean;
}

interface NavSection {
  // Untitled sections render without a heading, like the top group of a
  // Finder sidebar.
  title?: string;
  items: NavItem[];
}

// A personal trainer's business, as in MTDRB Go: clients, sessions and packages, and no
// staff list, front-desk check-in, point of sale or branches (those routes send a trainer
// back to the dashboard: GymOnly in App.tsx). The words come from businessWording.ts.
const getTrainerNavigation = (t: TFunction): NavSection[] => [
  {
    items: [{ name: t("sidebar.dashboard"), href: "/dashboard", icon: FiHome }],
  },
  {
    title: t("sidebar.sectionPeople"),
    items: [
      { name: t("sidebar.members"), href: "/dashboard/members", icon: FiUsers },
      { name: t("sidebar.leads"), href: "/dashboard/leads", icon: FiUserPlus, permission: ["members.manage"], employeeOnly: true },
      { name: t("sidebar.classes"), href: "/dashboard/classes", icon: FiCalendar },
      { name: t("sidebar.packages"), href: "/dashboard/plans", icon: FiPackage, adminOnly: true },
    ],
  },
  {
    title: t("sidebar.sectionBusiness"),
    items: [
      { name: t("sidebar.billing"), href: "/dashboard/billing", icon: FiDollarSign, permission: ["billing.view", "billing.manage"] },
      { name: t("sidebar.analytics"), href: "/dashboard/analytics", icon: FiBarChart2, feature: "analytics" },
    ],
  },
  {
    title: t("sidebar.sectionWorkspace"),
    items: [
      { name: t("sidebar.followUps"), href: "/dashboard/follow-ups", icon: FiSend, permission: ["members.manage"], employeeOnly: true },
      { name: t("sidebar.tasks"), href: "/dashboard/tasks", icon: FiCheckSquare },
      { name: t("sidebar.settings"), href: "/dashboard/settings", icon: FiSettings },
    ],
  },
];

const getNavigation = (t: TFunction, kind: BusinessKind = "gym"): NavSection[] => kind === "trainer" ? getTrainerNavigation(t) : [
  {
    items: [{ name: t("sidebar.dashboard"), href: "/dashboard", icon: FiHome }],
  },
  {
    title: t("sidebar.sectionPeople"),
    items: [
      { name: t("sidebar.members"), href: "/dashboard/members", icon: FiUsers },
      { name: t("sidebar.leads"), href: "/dashboard/leads", icon: FiUserPlus, permission: ["members.manage"], employeeOnly: true },
      { name: t("sidebar.classes"), href: "/dashboard/classes", icon: FiCalendar },
      { name: t("sidebar.trainers"), href: "/dashboard/trainers", icon: FiUser },
      // The page is admin-only; it had no link, so a gym could only reach it by its address.
      { name: t("sidebar.plans"), href: "/dashboard/plans", icon: FiPackage, adminOnly: true },
      { name: t("sidebar.attendance"), href: "/dashboard/attendance", icon: FiActivity },
    ],
  },
  {
    title: t("sidebar.sectionBusiness"),
    items: [
      { name: t("sidebar.billing"), href: "/dashboard/billing", icon: FiDollarSign, permission: ["billing.view", "billing.manage"] },
      { name: t("sidebar.pos"), href: "/dashboard/pos", icon: FiShoppingCart, permission: ["pos.use", "pos.manage"] },
      { name: t("sidebar.analytics"), href: "/dashboard/analytics", icon: FiBarChart2, feature: "analytics" },
      // Class popularity and trainer performance; it had a page but no link.
      { name: t("sidebar.insights"), href: "/dashboard/insights", icon: FiTarget, feature: "analytics" },
    ],
  },
  {
    title: t("sidebar.sectionWorkspace"),
    items: [
      { name: t("sidebar.followUps"), href: "/dashboard/follow-ups", icon: FiSend, permission: ["members.manage"], employeeOnly: true },
      { name: t("sidebar.tasks"), href: "/dashboard/tasks", icon: FiCheckSquare },
      { name: t("sidebar.branches"), href: "/dashboard/branches", icon: FiMapPin },
      { name: t("sidebar.settings"), href: "/dashboard/settings", icon: FiSettings },
    ],
  },
];

function getActiveSidebarItem(pathname: string): string {
  if (pathname.startsWith("/dashboard/members")) return "/dashboard/members";
  if (pathname.startsWith("/dashboard/leads")) return "/dashboard/leads";
  if (pathname.startsWith("/dashboard/classes")) return "/dashboard/classes";
  if (pathname.startsWith("/dashboard/trainers")) return "/dashboard/trainers";
  if (pathname.startsWith("/dashboard/billing")) return "/dashboard/billing";
  if (pathname.startsWith("/dashboard/pos")) return "/dashboard/pos";
  if (pathname.startsWith("/dashboard/analytics")) return "/dashboard/analytics";
  if (pathname.startsWith("/dashboard/attendance")) return "/dashboard/attendance";
  if (pathname.startsWith("/dashboard/follow-ups")) return "/dashboard/follow-ups";
  if (pathname.startsWith("/dashboard/tasks")) return "/dashboard/tasks";
  if (pathname.startsWith("/dashboard/branches")) return "/dashboard/branches";
  if (pathname.startsWith("/dashboard/plans")) return "/dashboard/plans";
  if (pathname.startsWith("/dashboard/insights")) return "/dashboard/insights";
  if (pathname.startsWith("/dashboard/settings")) return "/dashboard/settings";
  if (pathname.startsWith("/dashboard")) return "/dashboard";
  // Handle home/landing page
  if (pathname === "/" || pathname === "") return "/";
  // fallback: try to match top-level
  return pathname.split("/").length > 1
    ? `/${pathname.split("/")[1]}`
    : pathname;
}

export const Sidebar: React.FC<SidebarProps> = ({ onClose, requestsWaiting = 0, followUpsWaiting = 0, leadsWaiting = 0 }) => {
  const location = useLocation();
  const { signOut, user, isLoading, can, userMetadata } = useAuth();
  const { canUseAnalytics } = useSubscription();
  const { kind } = useBusinessKind();
  const { logoPath } = useGymConfig().config;
  const isAdmin = userMetadata?.role === "admin";
  const isEmployee = isAdmin || userMetadata?.role === "employee";
  const { t, i18n } = useTranslation();
  const activeItem = getActiveSidebarItem(location.pathname);
  // Force re-render when language changes by using i18n.language as dependency
  const currentLang = i18n.language;
  const navigation = React.useMemo(
    () =>
      getNavigation(t, kind)
        .map((section) => ({
          ...section,
          items: section.items.filter(
            (item) =>
              (!item.permission || can(item.permission)) &&
              (item.feature !== "analytics" || canUseAnalytics) &&
              (!item.adminOnly || isAdmin) &&
              (!item.employeeOnly || isEmployee),
          ),
        }))
        .filter((section) => section.items.length > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- currentLang forces a recompute when the language changes
    [t, currentLang, can, canUseAnalytics, kind, isAdmin, isEmployee],
  );
  const isRTL = currentLang === "ar";

  // Logout handler
  const handleLogout = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    
    try {
      await signOut();
      // The AuthContext will handle navigation to landing page
    } catch (error) {
      console.error("Logout error:", error);
      // Force navigation even if there's an error
      setTimeout(() => {
        window.location.href = "/";
      }, 500);
    }
  };

  const displayName =
    user?.user_metadata?.full_name || user?.email?.split("@")[0] || t("sidebar.user");
  const initials = String(displayName)
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      className="mac-sidebar h-full border-e border-black/10 dark:border-black/60 flex flex-col w-60 lg:w-56 select-none"
    >
      {/* Header: sits in the title-bar row, same height as the toolbar. */}
      <div className="flex items-center justify-between gap-2 h-[52px] px-4 shrink-0">
        <span className="flex items-center gap-2 text-gray-900 dark:text-white" dir="ltr">
          <GoMark className="h-4" />
          <BrandMark className="text-[15px]" />
        </span>
        {logoPath && (
          <img
            key={logoPath}
            src={gymLogoUrl(logoPath)}
            alt={t("sidebar.gymLogo")}
            className="h-8 max-w-[80px] rounded object-contain"
          />
        )}
      </div>

      {/* Source list */}
      <nav className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-4">
        {navigation.map((section, index) => (
          <div key={section.title ?? index}>
            {section.title && (
              <h2 className="px-2 pb-1 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                {section.title}
              </h2>
            )}
            <ul className="space-y-px">
              {section.items.map((item) => {
                const isActive = item.href === activeItem;
                // What is waiting there, and the words a screen reader hears for it.
                const [badge, waitingText] =
                  item.href === "/dashboard/follow-ups" ? [followUpsWaiting, t("sidebar.followUpsWaiting", { count: followUpsWaiting })]
                  : item.href === "/dashboard/leads" ? [leadsWaiting, t("sidebar.leadsWaiting", { count: leadsWaiting })]
                  : item.href === "/dashboard/members" ? [requestsWaiting, t("sidebar.requestsWaiting", { count: requestsWaiting })]
                  : [0, ""];
                return (
                  <li key={item.href}>
                    <NavLink
                      to={item.href}
                      data-tour={item.href}
                      aria-current={isActive ? "page" : undefined}
                      className={`relative flex items-center gap-2 h-7 px-2 rounded-md text-sm text-start transition-colors duration-75 ${
                        isActive
                          ? "bg-black/[0.08] dark:bg-white/[0.12] text-gray-900 dark:text-white font-medium"
                          : "text-gray-800 dark:text-gray-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                      }`}
                      onClick={onClose}
                    >
                      <item.icon
                        className="w-4 h-4 shrink-0 text-accent"
                        aria-hidden="true"
                      />
                      <span className="flex-1 truncate">{item.name}</span>
                      {badge > 0 && (
                        <>
                          <span aria-hidden="true" className="min-w-[18px] rounded-full bg-red-600 px-1.5 text-center text-[11px] font-semibold leading-[18px] text-white">
                            {badge > 99 ? "99+" : badge}
                          </span>
                          <span className="sr-only">{waitingText}</span>
                        </>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Account */}
      <div className="px-2.5 py-2.5 border-t border-black/5 dark:border-white/5">
        <div className="flex items-center gap-2 px-2 h-9">
          <div className="w-6 h-6 rounded-full bg-gray-400 dark:bg-gray-500 flex items-center justify-center text-[10px] font-semibold text-white shrink-0">
            {initials || <FiUser className="w-3 h-3" />}
          </div>
          <p className="flex-1 min-w-0 truncate text-sm text-gray-800 dark:text-gray-200 text-start">
            {displayName}
          </p>
          <button
            type="button"
            onClick={handleLogout}
            disabled={isLoading}
            aria-label={t("topbar.signOut") || "Sign out"}
            title={t("topbar.signOut") || "Sign out"}
            className="mac-toolbar-button h-6 min-w-[24px] px-1 disabled:opacity-40"
          >
            <FiLogOut className={`w-3.5 h-3.5 ${isRTL ? "rtl-flip" : ""}`} />
          </button>
        </div>
      </div>
    </div>
  );
};
