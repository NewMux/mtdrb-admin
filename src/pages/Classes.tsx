import i18n from "../i18n";
import React, { useState, useEffect, useCallback, lazy, Suspense } from "react";
import { m as motion, AnimatePresence } from "framer-motion";
import { toast } from "react-hot-toast";
import { useAuth } from "../contexts/AuthContext";
import { exportCSV } from "../utils/exportData";
import { formatMoney } from "../utils/formatMoney";
import { useGymConfig } from "../contexts/gym-config-context";
import { useSubscription } from "../contexts/SubscriptionContext";
import { supabase } from "../supabaseClient";
import { Class } from "../types";
import { usePageThemeContext } from "../contexts/PageThemeContext";
import { useRTL } from "../hooks/useRTL";
import { useTranslation } from "react-i18next";
import {
  FiPlus,
  FiCalendar,
  FiUsers,
  FiDollarSign,
  FiActivity,
  FiSearch,
  FiFilter,
  FiDownload,
  FiRefreshCw,
  FiTarget,
  FiCheckCircle,
  FiSettings,
} from "react-icons/fi";
import type { IconType } from "react-icons";
import ClassTable from "../components/classes/ClassTable";
// The calendar (FullCalendar is a large library) is only fetched when that tab is opened.
const ClassCalendar = lazy(() => import("../components/classes/ClassCalendar"));

// Import smart class modals
import {
  AddClassModal,
  EditClassModal,
  DeleteClassModal,
  ScheduleClassModal,
  CancelClassModal,
  AssignTrainerModal,
  ViewClassDetailsModal,
  ExportClassDataModal,
  UpdateClassSettingsModal,
} from "../components/classes/modals";

import {
  getSmartInsights,
} from "../api/automation";
import {
  getAllClasses,
  getClassStats,
  getClassAnalytics,
} from "../api/class";

import TabFallback from "../components/ui/TabFallback";
// Charts load when the analytics tab is first opened.
const ClassAnalyticsTab = lazy(() => import("../components/classes/tabs/ClassAnalyticsTab"));
import AdvancedFilterModal from "../components/ui/AdvancedFilterModal";
import { PageHeader } from "../components/ui/PageHeader";
import { StatStrip } from "../components/ui/StatStrip";
import Can from "../components/auth/Can";

type ModalType =
  | "add"
  | "edit"
  | "delete"
  | "view"
  | "schedule"
  | "assign"
  | "roster"
  | "cancel"
  | "export"
  | "settings"
  | null;

type ClassesView =
  | "dashboard"
  | "insights"
  | "analytics"
  | "management"
  | "calendar"
  | "automation";

interface ClassStats {
  totalClasses: number;
  totalCapacity: number;
  bookedSpots: number;
  upcomingClasses: number;
  revenue: number;
  utilization: number;
}

interface LocalClassAnalytics {
  popularTimes: {
    morning: number;
    afternoon: number;
    evening: number;
    night: number;
  };
  classTypes: {
    strength: number;
    cardio: number;
    yoga: number;
    other: number;
  };
  classRating: {
    average: number;
    totalReviews: number;
  };
  weeklyTrends: Array<{
    week: string;
    totalClasses: number;
    attendance: number;
  }>;
  capacityStats: {
    thisWeek: number;
    totalCapacity: number;
  };
  revenueGrowth: number;
}

interface SmartInsights {
  criticalAlerts: Array<{
    type: string;
    title: string;
    action: string;
    impact: string;
  }>;
  opportunities: Array<{
    type: string;
    title: string;
    action: string;
    potential: string;
  }>;
  trends: unknown[];
  automationSuggestions: Array<{
    type: string;
    title: string;
    description: string;
    timeSaved: string;
  }>;
}

export default function SmartClassManagement() {
  const { isRTL } = useRTL();
  usePageThemeContext();
  const { t } = useTranslation();
  const { config: gymConfig } = useGymConfig();

  type ClassRow = Class & {
    startTime?: string;
  };
  const isUpcoming = (c: ClassRow) => new Date(c.start_time ?? c.startTime ?? "") > new Date();
  const isPopular = (c: ClassRow) => (c.current_bookings ?? 0) > 10;
  const isUnderbooked = (c: ClassRow) => (c.current_bookings ?? 0) < 5;

  // Core State
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [, setError] = useState<string | null>(null);
  const { tenantId: authTenantId } = useAuth();
  const { isPro } = useSubscription();

  // View State
  const [activeView, setActiveView] = useState<ClassesView>("dashboard");

  // Modal State
  const [activeModal, setActiveModal] = useState<ModalType>(null);
  const [selectedClass, setSelectedClass] = useState<ClassRow | null>(null);

  // Search & Filter State
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedFilter, setSelectedFilter] = useState("all");
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [trainerOptions, setTrainerOptions] = useState<
    { id: string; name: string }[]
  >([]);
  const [advancedFilters, setAdvancedFilters] = useState({
    type: "",
    trainerId: "",
    dateFrom: "",
    dateTo: "",
  });
  const [appliedAdvancedFilters, setAppliedAdvancedFilters] = useState(
    advancedFilters,
  );

  // Analytics & Insights State
  const [classStats, setClassStats] = useState<ClassStats>({
    totalClasses: 0,
    totalCapacity: 0,
    bookedSpots: 0,
    upcomingClasses: 0,
    revenue: 0,
    utilization: 0,
  });

  const [, setClassAnalytics] = useState<LocalClassAnalytics>({
    popularTimes: { morning: 0, afternoon: 0, evening: 0, night: 0 },
    classTypes: { strength: 0, cardio: 0, yoga: 0, other: 0 },
    classRating: { average: 0, totalReviews: 0 },
    weeklyTrends: [],
    capacityStats: { thisWeek: 0, totalCapacity: 0 },
    revenueGrowth: 0,
  });

  const [smartInsights, setSmartInsights] = useState<SmartInsights>({
    criticalAlerts: [],
    opportunities: [],
    trends: [],
    automationSuggestions: [],
  });


  const classStatsData = [
    {
      name: t("classes.totalClasses"),
      value: classStats.totalClasses.toString(),
      icon: FiCalendar,
      color: "bg-blue-500",
    },
    {
      name: t("classes.totalCapacity"),
      value: classStats.totalCapacity.toString(),
      icon: FiUsers,
      color: "bg-green-500",
    },
    {
      name: t("classes.bookedSpots"),
      value: classStats.bookedSpots.toString(),
      icon: FiCheckCircle,
      color: "bg-purple-500",
    },
    {
      name: t("classes.revenue"),
      value: formatMoney(classStats.revenue, gymConfig.currency, i18n.language),
      icon: FiDollarSign,
      color: "bg-yellow-500",
    },
  ];

  const tabs: { id: ClassesView; name: string; icon: IconType }[] = [
    { id: "dashboard", name: t("classes.dashboard"), icon: FiActivity },
    { id: "calendar", name: t("classes.calendar"), icon: FiCalendar },
    { id: "management", name: t("classes.classManagement"), icon: FiSettings },
  ];

  // Already in order of start time.
  const nowAndNext = classes
    .filter((c) => c.status !== "cancelled" && new Date(c.end_time).getTime() > Date.now())
    .slice(0, 5);

  const filters = [
    { id: "all", name: t("classes.allClasses"), count: classes.length },
    {
      id: "upcoming",
      name: t("classes.upcoming"),
      count: classes.filter(isUpcoming).length,
    },
    {
      id: "popular",
      name: t("classes.popular"),
      count: classes.filter((c) => isPopular(c)).length,
    },
    {
      id: "underbooked",
      name: t("classes.underbooked"),
      count: classes.filter((c) => isUnderbooked(c)).length,
    },
  ];

  // Data fetching functions
  const fetchAllClasses = async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      const fetchedClasses = await getAllClasses();
      setClasses(fetchedClasses);
    } catch (error) {
      console.error("Error fetching classes:", error);
      setError("Failed to load classes");
    } finally {
      setLoading(false);
    }
  };

  const fetchClassStats = async () => {
    try {
      const stats = await getClassStats();
      setClassStats(stats);
    } catch (error) {
      console.error("Error fetching class stats:", error);
    }
  };

  const fetchClassAnalytics = async () => {
    try {
      const analytics = await getClassAnalytics();
      setClassAnalytics(analytics);
    } catch (error) {
      console.error("Error fetching class analytics:", error);
    }
  };

  const fetchSmartInsights = useCallback(async () => {
    try {
      // The gym of the signed-in staff member (from the membership).
      const tenantId = authTenantId;
      if (!tenantId) {
        setSmartInsights({
          criticalAlerts: [],
          opportunities: [],
          trends: [],
          automationSuggestions: [],
        });
        return;
      }
      await getSmartInsights(tenantId);
      // getSmartInsights returns an array, but we need to transform it to match SmartInsights structure
      // For now, just set empty structure since insights are optional
      setSmartInsights({
        criticalAlerts: [],
        opportunities: [],
        trends: [],
        automationSuggestions: [],
      });
    } catch (error) {
      console.error("Error fetching smart insights:", error);
      setSmartInsights({
        criticalAlerts: [],
        opportunities: [],
        trends: [],
        automationSuggestions: [],
      });
    }
  }, [authTenantId]);

  // Initialize data
  useEffect(() => {
    const initializeData = async () => {
      await Promise.all([
        fetchAllClasses(),
        fetchClassStats(),
        fetchClassAnalytics(),
        fetchSmartInsights(),
      ]);
    };

    initializeData();
  }, [fetchSmartInsights]);

  useEffect(() => {
    const loadTrainerOptions = async () => {
      const { data, error } = await supabase
        .from("trainers")
        .select("id, first_name, last_name")
        .order("first_name", { ascending: true });
      if (!error && data) {
        setTrainerOptions(
          data.map((trainer) => ({
            id: trainer.id,
            name: `${trainer.first_name || ""} ${trainer.last_name || ""}`.trim() || t("common.unknown", "Unknown"),
          })),
        );
      }
    };
    loadTrainerOptions();
  }, [t]);

  const searched = searchTerm.trim().toLowerCase();
  const filteredClasses = classes.filter((classItem) => {
    if (searched) {
      const trainer = `${classItem.trainers?.first_name ?? ""} ${classItem.trainers?.last_name ?? ""}`;
      if (!`${classItem.name} ${trainer}`.toLowerCase().includes(searched)) return false;
    }
    if (selectedFilter === "upcoming" && !isUpcoming(classItem)) return false;
    if (selectedFilter === "popular" && !isPopular(classItem)) return false;
    if (selectedFilter === "underbooked" && !isUnderbooked(classItem)) return false;
    if (appliedAdvancedFilters.type && (classItem.metadata?.type || classItem.type) !== appliedAdvancedFilters.type) {
      return false;
    }
    if (
      appliedAdvancedFilters.trainerId &&
      classItem.trainer_id !== appliedAdvancedFilters.trainerId
    ) {
      return false;
    }
    if (appliedAdvancedFilters.dateFrom) {
      const start = classItem.start_time ? new Date(classItem.start_time) : null;
      if (!start || start < new Date(appliedAdvancedFilters.dateFrom)) return false;
    }
    if (appliedAdvancedFilters.dateTo) {
      const start = classItem.start_time ? new Date(classItem.start_time) : null;
      if (!start || start > new Date(appliedAdvancedFilters.dateTo)) return false;
    }
    return true;
  });

  // Modal handlers
  const handleAddClass = () => {
    setActiveModal("add");
  };

  const handleEditClass = (classItem: ClassRow) => {
    setSelectedClass(classItem);
    setActiveModal("edit");
  };

  const handleDeleteClass = (classItem: ClassRow) => {
    setSelectedClass(classItem);
    setActiveModal("delete");
  };

  const handleViewClass = (classItem: ClassRow) => {
    setSelectedClass(classItem);
    setActiveModal("view");
  };

  const handleScheduleClass = (classItem: ClassRow) => {
    setSelectedClass(classItem);
    setActiveModal("schedule");
  };

  const handleAssignTrainer = (classItem: ClassRow) => {
    setSelectedClass(classItem);
    setActiveModal("assign");
  };

  const handleRoster = (classItem: ClassRow) => {
    setSelectedClass(classItem);
    setActiveModal("roster");
  };

  // The roster and the details stay open while bookings change; the counts behind them follow.
  const handleRosterChanged = () => {
    fetchAllClasses(true);
    fetchClassStats();
  };

  const handleCancelClass = (classItem: ClassRow) => {
    setSelectedClass(classItem);
    setActiveModal("cancel");
  };

  const handleExportClass = (classItem: ClassRow) => {
    setSelectedClass(classItem);
    setActiveModal("export");
  };

  const handleSettings = (classItem: ClassRow) => {
    setSelectedClass(classItem);
    setActiveModal("settings");
  };

  const closeModal = () => {
    setActiveModal(null);
    setSelectedClass(null);
  };

  const handleClassModalSuccess = () => {
    closeModal();
    fetchAllClasses();
    fetchClassStats();
    toast.success(i18n.t("toasts.classOpDone"));
  };

  const handleRefresh = () => {
    fetchAllClasses();
    fetchClassStats();
    toast.success(t("classes.dataRefreshed"));
  };

  const handleExport = () => {
    if (classes.length === 0) {
      toast.error(t("classes.nothingToExport"));
      return;
    }
    exportCSV(
      classes.map((c) => ({
        name: c.name,
        type: c.type,
        start_time: c.start_time,
        end_time: c.end_time,
        location: c.location,
        trainer: c.trainer,
        capacity: c.capacity,
        booked: c.current_bookings ?? 0,
        price: c.price ?? "",
      })),
      "classes",
    );
    toast.success(t("classes.exportCompleted"));
  };

  const renderActiveView = () => {
    switch (activeView) {
      case "dashboard":
        return (
          <div className="space-y-6">
            {/* Summary */}
            <StatStrip
              items={classStatsData.map((stat) => ({ label: stat.name, value: stat.value }))}
            />

            {/* Critical Alerts */}
            {smartInsights.criticalAlerts.length > 0 && (
              <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
                <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4">
                  {t("classes.criticalAlerts")}
                </h3>
                <div className="space-y-3">
                  {smartInsights?.criticalAlerts?.map((alert, index) => (
                    <div
                      key={index}
                      className="flex items-center justify-between p-3 bg-red-50 dark:bg-red-900/20 rounded-lg border border-red-200 dark:border-red-800 gap-3"
                    >
                      <div className="flex items-center gap-3">
                        <FiTarget className="h-4 w-4 text-red-600 dark:text-red-400 flex-shrink-0" />
                        <span className="text-sm font-medium text-red-800 dark:text-red-300 text-start">
                          {alert.title}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* The classes on now and the next ones, for the front desk */}
            <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
              <div className="flex items-center justify-between gap-4 mb-6">
                <h2 className="text-base font-semibold text-gray-900 dark:text-white text-start">
                  {t("classes.nowAndNext")}
                </h2>
                <button
                  onClick={() => setActiveView("management")}
                  className="text-blue-600 dark:text-blue-400 text-sm font-medium hover:text-blue-700 dark:hover:text-blue-300"
                >
                  {t("classes.viewAllClasses")}
                </button>
              </div>
              <ClassTable
                classes={nowAndNext}
                onEdit={handleEditClass}
                onDelete={handleDeleteClass}
                onView={handleViewClass}
                onSchedule={handleScheduleClass}
                onAssignTrainer={handleAssignTrainer}
                onRoster={handleRoster}
                onCancel={handleCancelClass}
                onExport={handleExportClass}
                onSettings={handleSettings}
                loading={loading}
              />
            </div>
          </div>
        );

      case "analytics":
        return (
          <div className="space-y-6">
            <Suspense fallback={<TabFallback />}>
              <ClassAnalyticsTab classes={classes} />
            </Suspense>
          </div>
        );



      case "management":
        return (
          <div className="space-y-6">
            <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
              <div className="flex items-center justify-between gap-4 mb-6">
                <div className="text-start">
                  <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                    {t("classes.classManagement")}
                  </h2>
                  <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                    {t("classes.manageAllClasses")}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={handleExport}
                    className="btn btn-secondary"
                  >
                    <FiDownload className="w-4 h-4" />
                    <span>{t("classes.export")}</span>
                  </button>
                  <Can permission="classes.manage">
                    <button
                      onClick={handleAddClass}
                      className="btn btn-primary"
                    >
                      <FiPlus className="w-4 h-4" />
                      <span>{t("classes.addClass")}</span>
                    </button>
                  </Can>
                </div>
              </div>

              <ClassTable
                classes={filteredClasses}
                onEdit={handleEditClass}
                onDelete={handleDeleteClass}
                onView={handleViewClass}
                onSchedule={handleScheduleClass}
                onAssignTrainer={handleAssignTrainer}
                onRoster={handleRoster}
                onCancel={handleCancelClass}
                onExport={handleExportClass}
                onSettings={handleSettings}
                loading={loading}
              />
            </div>
          </div>
        );

      case "calendar":
        return (
          <div className="h-[calc(100vh-300px)]">
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center" role="status" aria-label={t("classes.loadingCalendar")}>
                  <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-sky-600" />
                </div>
              }
            >
              <ClassCalendar onChanged={handleRosterChanged} />
            </Suspense>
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
        title={t("classes.smartClassManagement")}
        subtitle={t("classes.intelligentScheduling")}
        actions={
          <>
            <button
              onClick={handleRefresh}
              className="btn btn-secondary"
            >
              <FiRefreshCw className="w-4 h-4" />
              <span>{t("classes.refresh")}</span>
            </button>
            <Can permission="classes.manage">
              <button
                onClick={handleAddClass}
                className="btn btn-primary"
              >
                <FiPlus className="w-4 h-4" />
                <span>{t("classes.addClass")}</span>
              </button>
            </Can>
          </>
        }
      />

      {/* Search and Filters */}
      <div>
        <div className="flex flex-col sm:flex-row gap-4">
          {/* Search */}
          <div className="flex-1 relative">
            <FiSearch className={`absolute ${isRTL ? 'right-3' : 'left-3'} top-1/2 transform -translate-y-1/2 text-gray-500 dark:text-gray-400 w-4 h-4`} />
            <input
              type="text"
              placeholder={t("classes.searchPlaceholder")}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className={`w-full ${isRTL ? 'pr-10 pl-4 text-right' : 'pl-10 pr-4 text-left'} py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-white/5 text-gray-900 dark:text-gray-100 placeholder-gray-500 dark:placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200`}
              dir={isRTL ? "rtl" : "ltr"}
            />
          </div>

          {/* Filters */}
          <div className="flex items-center gap-2">
            <select
              aria-label={t("common.filter")}
              value={selectedFilter}
              onChange={(e) => setSelectedFilter(e.target.value)}
              className="ps-4 pe-9 py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-white/5 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200"
              dir={isRTL ? "rtl" : "ltr"}
            >
              {filters.map((filter) => (
                <option key={filter.id} value={filter.id}>
                  {filter.name} ({filter.count})
                </option>
              ))}
            </select>

            <button
              onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
              className={`p-2 rounded-lg transition-colors ${
                showAdvancedFilters
                  ? "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 border-2 border-blue-300 dark:border-blue-700"
                  : "bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
              }`}
              aria-label={t("classes.advancedFilters")}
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
            aria-selected={activeView === tab.id}
            onClick={() => setActiveView(tab.id)}
            className={`mac-segment whitespace-nowrap ${
              activeView === tab.id ? "mac-segment-active" : "hover:text-gray-900 dark:hover:text-white"
            }`}
          >
            <tab.icon className="w-3.5 h-3.5" />
            <span>{tab.name}</span>
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeView}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
        >
          {renderActiveView()}
        </motion.div>
      </AnimatePresence>

      {/* Modals */}
      <AnimatePresence>
        {activeModal === "add" && (
          <AddClassModal
            isOpen={activeModal === "add"}
            onClose={closeModal}
            onSuccess={handleClassModalSuccess}
            isPro={isPro}
          />
        )}

        {activeModal === "edit" && selectedClass && (
          <EditClassModal
            isOpen={activeModal === "edit"}
            onClose={closeModal}
            classId={selectedClass.id}
            onSuccess={handleClassModalSuccess}
            isPro={isPro}
          />
        )}

        {activeModal === "delete" && selectedClass && (
          <DeleteClassModal
            isOpen={activeModal === "delete"}
            onClose={closeModal}
            classId={selectedClass.id}
            onSuccess={handleClassModalSuccess}
          />
        )}

        {(activeModal === "view" || activeModal === "roster") && selectedClass && (
          <ViewClassDetailsModal
            isOpen
            onClose={closeModal}
            classId={selectedClass.id}
            initialTab={activeModal === "roster" ? "members" : "overview"}
            onRosterChanged={handleRosterChanged}
            onEdit={() => setActiveModal("edit")}
          />
        )}

        {activeModal === "schedule" && selectedClass && (
          <ScheduleClassModal
            isOpen={activeModal === "schedule"}
            onClose={closeModal}
            classId={selectedClass.id}
            onSuccess={handleClassModalSuccess}
            isPro={isPro}
          />
        )}

        {activeModal === "assign" && selectedClass && (
          <AssignTrainerModal
            isOpen={activeModal === "assign"}
            onClose={closeModal}
            classId={selectedClass.id}
            onSuccess={handleClassModalSuccess}
            isPro={isPro}
          />
        )}

        {activeModal === "cancel" && selectedClass && (
          <CancelClassModal
            isOpen={activeModal === "cancel"}
            onClose={closeModal}
            classId={selectedClass.id}
            onSuccess={handleClassModalSuccess}
          />
        )}

        {activeModal === "export" && selectedClass && (
          <ExportClassDataModal
            isOpen={activeModal === "export"}
            onClose={closeModal}
            classId={selectedClass.id}
            onSuccess={handleClassModalSuccess}
            isPro={isPro}
          />
        )}

        {activeModal === "settings" && selectedClass && (
          <UpdateClassSettingsModal
            isOpen={activeModal === "settings"}
            onClose={closeModal}
            classId={selectedClass.id}
            onSuccess={handleClassModalSuccess}
            isPro={isPro}
          />
        )}
      </AnimatePresence>

      {/* Filter Modal */}
      <AdvancedFilterModal
        isOpen={showAdvancedFilters}
        onClose={() => setShowAdvancedFilters(false)}
        title={t("classes.advancedFilters")}
        clearLabel={t("classes.clearFilters")}
        onApply={() => {
          setAppliedAdvancedFilters(advancedFilters);
          setShowAdvancedFilters(false);
        }}
        onClear={() => {
          setSelectedFilter("all");
          const cleared = { type: "", trainerId: "", dateFrom: "", dateTo: "" };
          setAdvancedFilters(cleared);
          setAppliedAdvancedFilters(cleared);
        }}
      >
        {/* Class Type Filter */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t("classes.form.type")}
          </label>
          <select
            className="w-full ps-4 pe-9 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 transition-all"
            dir={isRTL ? "rtl" : "ltr"}
            value={advancedFilters.type}
            onChange={(e) =>
              setAdvancedFilters((prev) => ({ ...prev, type: e.target.value }))
            }
          >
            <option value="">{t("classes.allTypes")}</option>
            <option value="yoga">{t("classes.form.types.yoga")}</option>
            <option value="pilates">{t("classes.form.types.pilates")}</option>
            <option value="hiit">{t("classes.form.types.hiit")}</option>
            <option value="strength">{t("classes.form.types.strength")}</option>
            <option value="cardio">{t("classes.form.types.cardio")}</option>
            <option value="spinning">{t("classes.form.types.spinning")}</option>
            <option value="zumba">{t("classes.form.types.zumba")}</option>
            <option value="boxing">{t("classes.form.types.boxing")}</option>
          </select>
        </div>

        {/* Trainer Filter */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t("classes.form.trainer")}
          </label>
          <select
            className="w-full ps-4 pe-9 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 transition-all"
            dir={isRTL ? "rtl" : "ltr"}
            value={advancedFilters.trainerId}
            onChange={(e) =>
              setAdvancedFilters((prev) => ({ ...prev, trainerId: e.target.value }))
            }
          >
            <option value="">{t("classes.allTrainers")}</option>
            {trainerOptions.map((trainer) => (
              <option key={trainer.id} value={trainer.id}>
                {trainer.name}
              </option>
            ))}
          </select>
        </div>

        {/* Date Range Filter */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t("classes.dateRange")}
          </label>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              className="w-full px-4 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 transition-all"
              placeholder={t("classes.from")}
              dir={isRTL ? "rtl" : "ltr"}
              value={advancedFilters.dateFrom}
              onChange={(e) =>
                setAdvancedFilters((prev) => ({ ...prev, dateFrom: e.target.value }))
              }
            />
            <input
              type="date"
              className="w-full px-4 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 transition-all"
              placeholder={t("classes.to")}
              dir={isRTL ? "rtl" : "ltr"}
              value={advancedFilters.dateTo}
              onChange={(e) =>
                setAdvancedFilters((prev) => ({ ...prev, dateTo: e.target.value }))
              }
            />
          </div>
        </div>

        {/* Capacity Filter */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t("classes.capacity")}
          </label>
          <select className="w-full ps-4 pe-9 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 transition-all" dir={isRTL ? "rtl" : "ltr"}>
            <option value="">{t("classes.anyCapacity")}</option>
            <option value="underbooked">{t("classes.underbookedLess50")}</option>
            <option value="full">{t("classes.full100")}</option>
            <option value="available">{t("classes.hasSpotsAvailable")}</option>
          </select>
        </div>

        {/* Status Filter */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t("classes.status")}
          </label>
          <select className="w-full ps-4 pe-9 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 transition-all" dir={isRTL ? "rtl" : "ltr"}>
            <option value="">{t("classes.allStatuses")}</option>
            <option value="active">{t("classes.active")}</option>
            <option value="scheduled">{t("classes.scheduled")}</option>
            <option value="completed">{t("classes.completed")}</option>
            <option value="cancelled">{t("classes.cancelled")}</option>
          </select>
        </div>
      </AdvancedFilterModal>

    </div>
  );
}
