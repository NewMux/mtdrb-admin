import * as React from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { m as motion, AnimatePresence } from "framer-motion";
import {
  FiPlus,
  FiSearch,
  FiFilter,
  FiDownload,
  FiUsers,
  FiUserPlus,
  FiBarChart2,
  FiInbox,
  FiUpload,
} from "react-icons/fi";
import SmartMemberTable from "../components/members/SmartMemberTable";
import { useRTL } from "../hooks/useRTL";
import { useTranslation } from "react-i18next";
import { useSubscription } from "../contexts/SubscriptionContext";

import { showError, showSuccess } from "../hooks/useToast";
import { usePageThemeContext } from "../contexts/PageThemeContext";
import { useAuth } from "../contexts/AuthContext";
import { exportCSV } from "../utils/exportData";
import { memberFileRows } from "../utils/importedMember";

// Import modal components
import {
  MemberFormModal,
  DeleteMemberModal,
  CancelMembershipModal,
  FreezeMemberModal,
  ViewMemberProfileModal,
  ImportMembersModal,
  AssignTrainerModal,
} from "../components/members/modals";
import type { LayoutContext } from "../components/Layout";
import MemberPlanModal from "../components/members/modals/MemberPlanModal";

// Import hooks
// Removed mock members - using real data from Supabase
import { supabase } from "../supabaseClient";
import TabFallback from "../components/ui/TabFallback";
// The charts (and the charting library) are fetched when the analytics tab is first opened.
const AnalyticsTab = React.lazy(() => import("../components/members/tabs/AnalyticsTab"));
const CancellationReasons = React.lazy(() => import("../components/members/CancellationReasons"));
const RequestsTab = React.lazy(() => import("../components/members/tabs/RequestsTab"));
const InviteEveryone = React.lazy(() => import("../components/members/InviteEveryone"));
import { usePermissions } from "../hooks/usePermissions";
import { PageHeader } from "../components/ui/PageHeader";
import { formatNumber } from "../components/members/goalFormat";
import { StatStrip } from "../components/ui/StatStrip";
import { fetchAllMembersForExport, fetchMemberCounts, fetchMemberPage, fetchRecentMembers, type MemberCounts, type MemberFilter } from "../api/memberList";
import type { TableMember } from "../utils/memberTableRow";
import { shiftDay } from "../utils/memberActivity";
import { monthBoundary, toZonedDateString } from "../utils/periodBoundaries";
import { useGymConfig } from "../contexts/gym-config-context";
import Can from "../components/auth/Can";
import { fetchMemberActivity, isMemberSegment, segmentDays, SEGMENT_DAYS, type MemberActivity, type MemberSegment } from "../api/memberActivity";
import MemberFilterPanel, { type MemberFilterChoice } from "../components/members/MemberFilterPanel";
import { MEMBER_GOAL_TYPES, isMemberGoalType, type MemberGoalType } from "../utils/memberGoalTypes";

/** The window that is open over the page, and whom it is about. */
type OpenWindow = { kind: "add" | "import" } | { kind: "edit" | "delete" | "cancel" | "view" | "trainer" | "freeze" | "plan"; member: TableMember };

/** The days the counts and filters go by, on the business's calendar. */
const calendarDays = (timezone: string) => {
  const today = toZonedDateString(new Date(), timezone);
  const monthStart = `${today.slice(0, 7)}-01`;
  return { today, monthStart, lastMonthEnd: shiftDay(monthStart, -1) };
};

const Members: React.FC = () => {
  const { config: gymConfig } = useGymConfig();
  const timezone = gymConfig.timezone;
  usePageThemeContext();
  const { isRTL } = useRTL();
  const { t, i18n } = useTranslation();
  // The top bar's search arrives as ?search=…: open the list with it.
  const [searchParams, setSearchParams] = useSearchParams();
  const searchFromUrl = searchParams.get("search");
  // The dashboard's members-by-goal tile links here with ?goal=….
  const goalParam = searchParams.get("goal");
  const goalFromUrl = isMemberGoalType(goalParam) ? goalParam : null;
  const { can, tenantId } = useAuth();
  const maySeeActivity = can("members.manage");
  const maySeeInvoices = can("billing.view") || can("billing.manage");
  // The activity list, plan and trainer live in the address (?segment=no_visit&days=30),
  // so the dashboard's counts link to them and a refresh or a shared link keeps them.
  const segmentParam = searchParams.get("segment");
  const segment: MemberSegment | null =
    maySeeActivity && isMemberSegment(segmentParam) && (segmentParam !== "overdue" || maySeeInvoices) ? segmentParam : null;
  const days = segment ? segmentDays(segment, Number(searchParams.get("days") ?? Number.NaN)) : null;
  const planId = searchParams.get("plan") ?? "";
  const trainerId = searchParams.get("trainer") ?? "";
  const listFromUrl = Boolean(segment || planId || trainerId);
  // The bell links here with ?tab=requests, also while this page is already open.
  const requestsFromUrl = searchParams.get("tab") === "requests";
  const { pendingRequests } = useOutletContext<LayoutContext | null>() ?? {};
  const requestsWaiting = pendingRequests ? pendingRequests.join + pendingRequests.change : 0;
  const [activeTab, setActiveTab] = React.useState(
    requestsFromUrl ? "requests" : searchFromUrl || goalFromUrl || listFromUrl ? "list" : "dashboard",
  );
  React.useEffect(() => {
    if (!requestsFromUrl) return;
    setActiveTab("requests");
    // Taken from the address once: another tab chosen by hand must stay chosen.
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("tab");
        return next;
      },
      { replace: true },
    );
  }, [requestsFromUrl, setSearchParams]);
  const [refreshKey, setRefreshKey] = React.useState(0);
  // A goal changed in the open profile; the list is refreshed when it closes.
  const memberChanged = React.useRef(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = React.useState(false);

  // State management for members. The table shows ONE page, fetched from the
  // database with the search and filter applied there (api/memberList.ts).
  const [members, setMembers] = React.useState<TableMember[]>([]);
  const [recentMembers, setRecentMembers] = React.useState<TableMember[]>([]);
  const [totalMembers, setTotalMembers] = React.useState(0);
  const [searchTerm, setSearchTerm] = React.useState(searchFromUrl ?? "");
  React.useEffect(() => {
    if (searchFromUrl === null) return;
    setSearchTerm(searchFromUrl);
    setActiveTab("list");
  }, [searchFromUrl]);
  const [search, setSearch] = React.useState("");
  const [selectedFilter, setSelectedFilter] = React.useState<MemberFilter>("all");
  const [goalFilter, setGoalFilter] = React.useState<MemberGoalType | "">(goalFromUrl ?? "");
  const [loading, setLoading] = React.useState(true);
  const [listFailed, setListFailed] = React.useState(false);
  // Null while they load. Check-ins are this month's, and last month's to compare with.
  const [stats, setStats] = React.useState<(MemberCounts & { checkIns: number; previousCheckIns: number }) | null>(null);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);
  const [itemsPerPage, setItemsPerPage] = React.useState(10);

  const applyFilters = React.useCallback(
    (choice: Partial<MemberFilterChoice>) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          const put = (key: string, value: string | null | undefined) => (value ? next.set(key, value) : next.delete(key));
          if (choice.segment !== undefined) {
            put("segment", choice.segment);
            put("days", choice.segment && choice.days ? String(choice.days) : null);
          }
          if (choice.planId !== undefined) put("plan", choice.planId);
          if (choice.trainerId !== undefined) put("trainer", choice.trainerId);
          return next;
        },
        { replace: true },
      );
      setCurrentPage(1);
      setActiveTab("list");
    },
    [setSearchParams],
  );

  // Visits and reasons for the members on screen; undefined hides the column.
  const [activity, setActivity] = React.useState<Map<string, MemberActivity> | null | undefined>(maySeeActivity ? null : undefined);
  const shownIds = [...members, ...recentMembers].map((m) => m.id).join(",");
  React.useEffect(() => {
    if (!maySeeActivity) {
      setActivity(undefined);
      return;
    }
    if (!shownIds) return;
    let live = true;
    fetchMemberActivity([...new Set(shownIds.split(","))])
      .then((found) => live && setActivity(found))
      .catch((error) => {
        if (!live) return;
        console.error("Error fetching member activity:", error);
        setActivity(undefined);
      });
    return () => {
      live = false;
    };
  }, [maySeeActivity, shownIds, refreshKey]);

  // The headline numbers: counts only, so nothing is downloaded however many
  // members the gym has.
  React.useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    const loadStats = async () => {
      try {
        // Months in the gym's timezone as full instants with an exclusive upper
        // bound (see periodBoundaries.ts); a bare date string would drop the last
        // day of every range.
        const now = new Date();
        const currentMonth = monthBoundary(now, 0, timezone);
        const previousMonth = monthBoundary(now, 1, timezone);

        const checkInsIn = (period: { startISO: string; endExclusiveISO: string }) =>
          supabase
            .from("attendance_events")
            .select("id", { count: "exact", head: true })
            .eq("tenant_id", tenantId)
            .eq("status", "accepted")
            .in("direction", ["check_in", "access"])
            .gte("occurred_at", period.startISO)
            .lt("occurred_at", period.endExclusiveISO);

        const [counts, currentCheckIns, previousCheckIns] = await Promise.all([
          // Compare with where the gym stood at the END of last month (join/expiry
          // dates), not with the members who JOINED last month, a much smaller group.
          fetchMemberCounts({ tenantId, ...calendarDays(timezone) }),
          checkInsIn(currentMonth),
          checkInsIn(previousMonth),
        ]);
        if (!cancelled) setStats({ ...counts, checkIns: currentCheckIns.count ?? 0, previousCheckIns: previousCheckIns.count ?? 0 });
      } catch (error) {
        console.error("Error fetching member stats:", error);
      }
    };
    void loadStats();
    return () => {
      cancelled = true;
    };
  }, [refreshKey, tenantId, timezone]);

  // The table: one page, with the search and filter applied in the database.
  React.useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    setLoading(true);
    setListFailed(false);
    fetchMemberPage({
      tenantId,
      page: currentPage,
      pageSize: itemsPerPage,
      search,
      filter: selectedFilter,
      ...calendarDays(timezone),
      goal: goalFilter || null,
      segment,
      days,
      planId: planId || null,
      trainerId: trainerId || null,
    })
      .then(({ rows, total }) => {
        if (cancelled) return;
        const pages = Math.max(1, Math.ceil(total / itemsPerPage));
        if (currentPage > pages) {
          // The last page emptied (a member was removed): step back to the new last one.
          setCurrentPage(pages);
          return;
        }
        setMembers(rows);
        setTotalMembers(total);
        setTotalPages(pages);
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("Error fetching members:", error);
        // Never leave the last list under a filter that did not load.
        setMembers([]);
        setTotalMembers(0);
        setListFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tenantId, currentPage, itemsPerPage, search, selectedFilter, goalFilter, segment, days, planId, trainerId, refreshKey, timezone]);

  // The newest few, for the dashboard tab.
  React.useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;
    fetchRecentMembers(tenantId, 5)
      .then((rows) => {
        if (!cancelled) setRecentMembers(rows);
      })
      .catch((error) => {
        if (!cancelled) console.error("Error fetching recent members:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [tenantId, refreshKey]);

  // Typing searches after a short pause, and always starts again from page 1.
  React.useEffect(() => {
    const trimmed = searchTerm.trim();
    if (trimmed === search) return;
    const id = setTimeout(() => {
      setSearch(trimmed);
      setCurrentPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [searchTerm, search]);

  const updateSearch = React.useCallback((term: string) => setSearchTerm(term), []);
  // One box for both kinds of list: a status ("active"), or an activity list with its
  // days ("list:no_visit:30").
  const updateFilter = React.useCallback(
    (value: string) => {
      const [kind, list, forDays] = value.split(":");
      if (kind === "list" && isMemberSegment(list)) {
        setSelectedFilter("all");
        applyFilters({ segment: list, days: forDays ? Number(forDays) : null });
        return;
      }
      setSelectedFilter(value as MemberFilter);
      applyFilters({ segment: null, days: null });
    },
    [applyFilters],
  );
  const updateItemsPerPage = React.useCallback((count: number) => {
    setItemsPerPage(count);
    setCurrentPage(1);
  }, []);
  const goToPage = React.useCallback((page: number) => setCurrentPage(page), []);

  const [open, setOpen] = React.useState<OpenWindow | null>(null);
  const close = () => setOpen(null);
  const act = (kind: Exclude<OpenWindow["kind"], "add" | "import">) => (member: TableMember) => setOpen({ kind, member });
  const refresh = () => setRefreshKey((prev) => prev + 1);


  // Export members function
  const handleExportMembers = React.useCallback(async () => {
    if (!tenantId) {
      showError(t("toasts.noTenantSignIn"));
      return;
    }

    try {
      // Every member, page by page: one request is cut off at 1,000 rows.
      const allMembers = await fetchAllMembersForExport(tenantId);

      exportCSV(memberFileRows(allMembers, i18n.language === "ar" ? "ar" : "en"), `members-${toZonedDateString(new Date(), timezone)}`);
      showSuccess(t("members.membersDataExported"));
    } catch (error) {
      console.error("Export failed:", error);
      showError(t("members.failedToExport"));
    }
  }, [tenantId, timezone, t, i18n.language]);

  // Permission checks
  const { canManageMembers: canEdit } = usePermissions();
  const { canUseAnalytics } = useSubscription();

  const allTabs = [
    { id: "dashboard", name: t("members.dashboard"), icon: FiUsers },
    { id: "list", name: t("members.memberList"), icon: FiUserPlus },
    { id: "analytics", name: t("members.analytics"), icon: FiBarChart2 },
    { id: "requests", name: t("customers.requests.tab"), icon: FiInbox },
  ];
  const tabs = allTabs.filter((tab) => tab.id !== "analytics" || canUseAnalytics);

  const filters = [
    { id: "all", name: t("members.allMembers"), count: stats?.total },
    { id: "active", name: t("members.active"), count: stats?.active },
    { id: "inactive", name: t("members.inactive"), count: stats?.inactive },
    { id: "new", name: t("members.newThisMonth"), count: stats?.newThisMonth },
  ];

  const segmentLabel = (list: MemberSegment, forDays: number | null) =>
    forDays ? t(`members.activity.lists.${list}`, { count: forDays }) : t(`members.activity.lists.${list}`);
  const segmentOptions = (["at_risk", "no_visit", "expiring", "lapsed", "overdue", "regulars"] as const)
    .filter((list) => list !== "overdue" || maySeeInvoices)
    .flatMap((list) => {
      const known: readonly (number | null)[] = SEGMENT_DAYS[list] ?? [null];
      // A number of days from the address that isn't one of ours still shows as chosen.
      const all = list === segment && !known.includes(days) ? [...known, days] : known;
      return all.map((d) => ({ value: d ? `list:${list}:${d}` : `list:${list}`, label: segmentLabel(list, d) }));
    });
  const isFiltered = Boolean(search || selectedFilter !== "all" || goalFilter || segment || planId || trainerId);
  const clearFilters = () => {
    setSearchTerm("");
    setSearch("");
    setSelectedFilter("all");
    setGoalFilter("");
    setSearchParams({}, { replace: true });
    setCurrentPage(1);
  };

  const deleteMember = async (member: TableMember) => {
    // The row coming back is the proof: a refused delete is not an error, only nothing deleted.
    const { error } = await supabase.from("members").delete().eq("id", member.id).select("id").single();
    if (error) {
      console.error("Failed to delete member:", error);
      showError(t("toasts.memberDeleteFailed"));
      return;
    }
    close();
    refresh();
    showSuccess(t("toasts.memberDeleted", { name: member.name }));
  };

  /** An empty trainer id takes the trainer off. */
  const assignTrainer = async (member: TableMember, trainerId: string) => {
    const { error } = await supabase.from("members").update({ trainer_id: trainerId || null }).eq("id", member.id).select("id").single();
    if (error) {
      console.error("Failed to assign trainer:", error);
      showError(t("toasts.trainerAssignFailed"));
      return;
    }
    close();
    refresh();
    showSuccess(t(trainerId ? "toasts.trainerAssigned" : "toasts.trainerUnassigned", { name: member.name }));
  };

  const change = (now: number, before: number) => `${now >= before ? "+" : ""}${formatNumber(now - before, i18n.language, 0)} ${t("members.fromLastMonth")}`;
  const summary = [
    { label: t("members.totalMembers"), value: stats?.total, detail: stats && change(stats.total, stats.previousTotal) },
    { label: t("members.activeMembers"), value: stats?.active, detail: stats && change(stats.active, stats.previousActive) },
    { label: t("members.newThisMonth"), value: stats?.newThisMonth },
    // No check-ins last month means there is nothing to compare, not "+0%".
    { label: t("members.monthlyCheckins"), value: stats?.checkIns, detail: stats && (stats.previousCheckIns ? change(stats.checkIns, stats.previousCheckIns) : t("dashboard.noComparison")) },
  ].map((item) => ({ label: item.label, value: item.value === undefined ? "–" : formatNumber(item.value, i18n.language, 0), detail: stats ? item.detail || undefined : t("common.loading") }));

  const renderActiveTab = () => {
    switch (activeTab) {
      case "requests":
        return (
          <React.Suspense fallback={<TabFallback />}>
            <RequestsTab onMembersChanged={refresh} />
          </React.Suspense>
        );
      case "dashboard":
        return (
          <div className="space-y-6">
            {/* Summary */}
            <StatStrip items={summary} />

            <Can permission="members.manage">
              <React.Suspense fallback={null}>
                <InviteEveryone onShowRequests={() => setActiveTab("requests")} />
              </React.Suspense>
            </Can>

            {/* Member List Section */}
            <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                  {t("members.recentMembers")}
                </h2>
                <button
                  onClick={() => setActiveTab("list")}
                  className="text-blue-600 dark:text-blue-400 text-sm font-medium hover:text-blue-700 dark:hover:text-blue-300"
                >
                  {t("members.viewAllMembers")}
                </button>
              </div>
              <SmartMemberTable
                members={recentMembers}
                activity={activity}
                onEdit={act("edit")}
                onDelete={act("delete")}
                onCancelMembership={act("cancel")}
                onFreeze={act("freeze")}
                onChangePlan={act("plan")}
                onView={act("view")}
                loading={loading}
              />
            </div>
          </div>
        );

      case "analytics":
        if (!canUseAnalytics) return null;
        return (
          <div className="space-y-6">
            <React.Suspense fallback={<TabFallback />}>
              <AnalyticsTab refreshKey={refreshKey} />
              <Can permission="members.manage">
                <CancellationReasons refreshKey={refreshKey} />
              </Can>
            </React.Suspense>
          </div>
        );


      case "list":
        return (
          <div className="space-y-6">
            <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
                <div className="text-start">
                  <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                    {t("members.memberManagement")}
                  </h2>
                  <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                    {t("members.manageAllMembers")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Can permission="members.manage">
                    <button
                      onClick={() => setOpen({ kind: "import" })}
                      className="btn btn-secondary"
                    >
                      <FiUpload className="w-4 h-4" />
                      <span>{t("members.import")}</span>
                    </button>
                  </Can>
                  <button
                    onClick={handleExportMembers}
                    className="btn btn-secondary"
                  >
                    <FiDownload className="w-4 h-4" />
                    <span>{t("members.export")}</span>
                  </button>
                  {canEdit && (
                    <button
                      onClick={() => setOpen({ kind: "add" })}
                      className="btn btn-primary"
                    >
                      <FiPlus className="w-4 h-4" />
                      <span>{t("members.addMember")}</span>
                    </button>
                  )}
                </div>
              </div>

              {isFiltered && (
                <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-700 dark:text-gray-300" role="status">
                  <span>
                    {segment && <strong className="font-semibold">{segmentLabel(segment, days)}: </strong>}
                    {loading ? t("common.loading") : t("members.activity.found", { count: totalMembers })}
                  </span>
                  <button type="button" onClick={clearFilters} className="min-h-[24px] font-medium text-blue-700 hover:underline dark:text-blue-300">
                    {t("members.activity.clearFilters")}
                  </button>
                </p>
              )}
              {listFailed && <p className="mb-4 text-sm text-red-700 dark:text-red-300" role="alert">{t("members.activity.listFailed")}</p>}
              <SmartMemberTable
                members={members}
                activity={activity}
                filtered={isFiltered || listFailed}
                onEdit={act("edit")}
                onDelete={act("delete")}
                onCancelMembership={act("cancel")}
                onFreeze={act("freeze")}
                onChangePlan={act("plan")}
                onView={act("view")}
                loading={loading}
                currentPage={currentPage}
                totalPages={totalPages}
                totalItems={totalMembers}
                itemsPerPage={itemsPerPage}
                onPageChange={goToPage}
                onItemsPerPageChange={updateItemsPerPage}
              />
            </div>
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="space-y-6" dir={isRTL ? "rtl" : "ltr"}>
      {/* Header */}
      <PageHeader
        title={t("members.smartMemberManagement")}
        subtitle={t("members.intelligentTracking")}
        actions={
          <>
            {canEdit && (
              <button
                onClick={() => setOpen({ kind: "add" })}
                className="btn btn-primary"
              >
                <FiPlus className="w-4 h-4" />
                <span>{t("members.addMember")}</span>
              </button>
            )}
          </>
        }
      />

      {/* Search and Filters */}
      <div>
        <div className="flex flex-col sm:flex-row gap-4">
          {/* Search */}
          <div className="flex-1 relative">
            <FiSearch className="absolute start-3 top-1/2 transform -translate-y-1/2 text-gray-500 dark:text-gray-400 w-4 h-4" />
            <input
              type="text"
              placeholder={t("members.searchPlaceholder")}
              value={searchTerm}
              onChange={(e) => updateSearch(e.target.value)}
              className="w-full ps-10 pe-4 text-start py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-white/5 text-gray-900 dark:text-gray-100 placeholder-gray-500 dark:placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200"
              dir={isRTL ? "rtl" : "ltr"}
            />
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t("common.filter")}
              value={segment ? `list:${segment}${days ? `:${days}` : ""}` : selectedFilter}
              onChange={(e) => updateFilter(e.target.value)}
              className="ps-4 pe-9 py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-white/5 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200"
              dir={isRTL ? "rtl" : "ltr"}
            >
              {filters.map((filter) => (
                <option key={filter.id} value={filter.id}>
                  {filter.count === undefined ? filter.name : `${filter.name} (${filter.count})`}
                </option>
              ))}
              {maySeeActivity && (
                <optgroup label={t("members.activity.filterGroup")}>
                  {segmentOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </optgroup>
              )}
            </select>

            <Can permission="members.manage">
              <select
                aria-label={t("memberGoals.filterLabel")}
                value={goalFilter}
                onChange={(e) => {
                  setGoalFilter(isMemberGoalType(e.target.value) ? e.target.value : "");
                  setCurrentPage(1);
                  setActiveTab("list");
                }}
                className="ps-4 pe-9 py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-white/5 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200"
                dir={isRTL ? "rtl" : "ltr"}
              >
                <option value="">{t("memberGoals.filterAll")}</option>
                {MEMBER_GOAL_TYPES.map((goal) => (
                  <option key={goal} value={goal}>
                    {t(`memberGoals.types.${goal}`)}
                  </option>
                ))}
              </select>
            </Can>

            <button
              type="button"
              onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
              className={`p-2 rounded-lg transition-colors ${
                planId || trainerId
                  ? "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 border-2 border-blue-300 dark:border-blue-700"
                  : "bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
              }`}
              aria-label={t("trainers.advancedFilters")}
            >
              <FiFilter className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div role="tablist" className="mac-segmented max-w-full overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`mac-segment whitespace-nowrap ${
              activeTab === tab.id ? "mac-segment-active" : "hover:text-gray-900 dark:hover:text-white"
            }`}
          >
            <tab.icon className="w-3.5 h-3.5" />
            <span>{tab.name}</span>
            {tab.id === "requests" && requestsWaiting > 0 && (
              <span className="min-w-[18px] rounded-full bg-red-600 px-1.5 text-center text-[11px] font-semibold leading-[18px] text-white">
                {requestsWaiting}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
        >
          {renderActiveTab()}
        </motion.div>
      </AnimatePresence>

      {(open?.kind === "add" || open?.kind === "edit") && (
        <MemberFormModal
          member={open.kind === "edit" ? open.member : undefined}
          onClose={close}
          onSaved={(name, problems) => {
            for (const p of problems) showError(p.title, p.message);
            if (!problems.length) showSuccess(open.kind === "edit" ? t("toasts.memberUpdated") : t("toasts.memberAdded", { name }));
            close();
            refresh();
          }}
        />
      )}
      {open?.kind === "import" && (
        <ImportMembersModal
          onClose={close}
          onImported={(count) => {
            showSuccess(t("toasts.membersImported", { count }));
            close();
            refresh();
          }}
        />
      )}
      {open?.kind === "view" && (
        <ViewMemberProfileModal
          member={open.member}
          onClose={() => {
            close();
            if (!memberChanged.current) return;
            memberChanged.current = false;
            refresh();
          }}
          onEdit={canEdit ? () => setOpen({ kind: "edit", member: open.member }) : undefined}
          onAssignTrainer={canEdit ? () => setOpen({ kind: "trainer", member: open.member }) : undefined}
          onMemberChanged={() => {
            memberChanged.current = true;
          }}
        />
      )}
      {open?.kind === "delete" && <DeleteMemberModal member={open.member} onClose={close} onConfirm={deleteMember} />}
      {open?.kind === "trainer" && <AssignTrainerModal isOpen member={open.member} onClose={close} onSuccess={assignTrainer} />}
      {open?.kind === "cancel" && (
        <CancelMembershipModal
          isOpen
          member={open.member}
          onClose={close}
          onSuccess={() => {
            close();
            refresh();
          }}
        />
      )}
      {open?.kind === "freeze" && (
        <FreezeMemberModal
          member={open.member}
          onClose={close}
          onDone={() => {
            close();
            refresh();
          }}
        />
      )}
      {open?.kind === "plan" && (
        <MemberPlanModal
          isOpen
          member={open.member}
          onClose={close}
          onDone={() => {
            close();
            refresh();
          }}
        />
      )}

      <MemberFilterPanel
        isOpen={showAdvancedFilters}
        onClose={() => setShowAdvancedFilters(false)}
        planId={planId}
        trainerId={trainerId}
        onApply={applyFilters}
      />

    </div>
  );
};

export default Members;
