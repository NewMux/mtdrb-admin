import * as React from "react";
import { FiBarChart2, FiCheckSquare, FiFilter, FiSearch } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import TaskTable from "../components/tasks/TaskTable";
import TabFallback from "../components/ui/TabFallback";
import AddButton from "../components/ui/AddButton";
import AdvancedFilterModal from "../components/ui/AdvancedFilterModal";
import { PageHeader } from "../components/ui/PageHeader";
import { StatStrip } from "../components/ui/StatStrip";
import { AddTaskModal } from "../components/tasks/modals/AddTaskModal";
import { usePageThemeContext } from "../contexts/PageThemeContext";
import { useAuth } from "../contexts/AuthContext";
import { useSubscription } from "../contexts/SubscriptionContext";
import { useBusinessKind } from "../hooks/useBusinessKind";
import { fetchTeam, type TeamPerson } from "../api/team";
import { supabase } from "../supabaseClient";
import { fetchAllRows } from "../utils/fetchAllRows";
import { filterTasks, NO_TASK_FILTERS, TASK_PRIORITIES, type TaskFilters, type TaskRow } from "../utils/tasks";

// Charts load when the analytics tab is first opened.
const SmartTaskAnalytics = React.lazy(() => import("../components/tasks/SmartTaskAnalytics"));

const STATUSES = ["pending", "in_progress", "paused", "completed", "cancelled"] as const;

const Tasks: React.FC = () => {
  usePageThemeContext();
  const { tenantId, user } = useAuth();
  const { canUseAnalytics } = useSubscription();
  const { isTrainer } = useBusinessKind();
  const { t } = useTranslation();

  const [activeTab, setActiveTab] = React.useState("overview");
  const [filters, setFilters] = React.useState<TaskFilters>(NO_TASK_FILTERS);
  const [showAddTaskModal, setShowAddTaskModal] = React.useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = React.useState(false);
  const [refreshKey, setRefreshKey] = React.useState(0);
  const [tasks, setTasks] = React.useState<TaskRow[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  // null until the names have loaded (or failed to), so nobody is shown without theirs first.
  const [loadedTeam, setTeam] = React.useState<TeamPerson[] | null>(null);
  const team = React.useMemo(() => loadedTeam ?? [], [loadedTeam]);
  const refresh = React.useCallback(() => setRefreshKey((n) => n + 1), []);

  React.useEffect(() => {
    if (!tenantId) return;
    let current = true;
    setFailed(false);
    // Paged: the counts and the analytics come from this list, and one response stops at 1000 rows.
    fetchAllRows<TaskRow>((from, to) =>
      supabase.from("tasks").select("*").eq("tenant_id", tenantId).order("due_date", { ascending: true }).order("id", { ascending: true }).range(from, to),
    )
      .then((rows) => current && setTasks(rows))
      .catch((error) => {
        console.error("Loading tasks failed:", error);
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [tenantId, refreshKey]);

  React.useEffect(() => {
    if (!tenantId) return;
    let current = true;
    // Without the names the tasks still show, and can still be saved.
    fetchTeam().then((people) => current && setTeam(people)).catch((error) => {
      console.error("Loading the team failed:", error);
      if (current) setTeam([]);
    });
    return () => {
      current = false;
    };
  }, [tenantId]);

  const all = React.useMemo(() => tasks ?? [], [tasks]);
  const count = (status: string) => all.filter((task) => task.status === status).length;
  const shown = React.useMemo(
    () => filterTasks(all, filters, Object.fromEntries(team.map((p) => [p.userId, p.name])), user?.id ?? null),
    [all, filters, team, user?.id],
  );
  const set = (change: Partial<TaskFilters>) => setFilters((prev) => ({ ...prev, ...change }));
  const advanced = Boolean(filters.priority || filters.assignee || filters.dueFrom || filters.dueTo);

  const tabs = [
    { id: "overview", name: t("tasks.overview"), icon: FiCheckSquare },
    ...(canUseAnalytics ? [{ id: "analytics", name: t("tasks.analytics"), icon: FiBarChart2 }] : []),
  ];
  const fieldClass =
    "w-full ps-4 pe-9 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white dark:bg-gray-700 dark:text-gray-100 transition-all";
  const labelClass = "block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 text-start";
  const statusOptions = (
    <>
      <option value="all">{t("tasks.allTasks")} ({all.length})</option>
      {STATUSES.map((status) => (
        <option key={status} value={status}>{t(`tasks.statuses.${status}`)} ({count(status)})</option>
      ))}
    </>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("tasks.title")}
        subtitle={t("tasks.subtitle")}
        actions={<AddButton label={t("tasks.addTask")} onClick={() => setShowAddTaskModal(true)} />}
      />

      <div role="tablist" className="mac-segmented max-w-full overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`mac-segment whitespace-nowrap ${activeTab === tab.id ? "mac-segment-active" : "hover:text-gray-900 dark:hover:text-white"}`}
          >
            <tab.icon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{tab.name}</span>
          </button>
        ))}
      </div>

      {failed ? (
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-6 text-start dark:border-red-800 dark:bg-red-900/20">
          <p className="text-sm font-medium text-red-700 dark:text-red-300">{t("tasks.loadFailed")}</p>
          <button type="button" onClick={refresh} className="mt-3 rounded-lg bg-red-600 px-4 py-2 text-sm text-white hover:bg-red-700">
            {t("messages.tryAgain")}
          </button>
        </div>
      ) : tasks === null || loadedTeam === null ? (
        <TabFallback />
      ) : activeTab === "analytics" && canUseAnalytics ? (
        <React.Suspense fallback={<TabFallback />}>
          <SmartTaskAnalytics tasks={all} team={team} />
        </React.Suspense>
      ) : (
        <>
          <StatStrip
            items={[
              { label: t("tasks.totalTasks"), value: all.length },
              { label: t("tasks.pending"), value: count("pending") },
              { label: t("tasks.inProgress"), value: count("in_progress") },
              { label: t("tasks.completed"), value: count("completed") },
            ]}
          />
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="relative flex-1">
              <FiSearch className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500 dark:text-gray-400" aria-hidden="true" />
              <input
                type="search"
                aria-label={t("tasks.searchPlaceholder")}
                placeholder={t("tasks.searchPlaceholder")}
                value={filters.search}
                onChange={(e) => set({ search: e.target.value })}
                className="form-input ps-10"
              />
            </div>
            <div className="flex items-center gap-2">
              <select aria-label={t("tasks.status")} value={filters.status} onChange={(e) => set({ status: e.target.value })} className="form-select pe-8">
                {statusOptions}
              </select>
              <button
                type="button"
                onClick={() => setShowAdvancedFilters(true)}
                aria-label={t("tasks.advancedFilters")}
                aria-pressed={advanced}
                className={`rounded-lg p-2 transition-colors ${
                  advanced
                    ? "bg-blue-100 text-blue-700 ring-2 ring-blue-300 dark:bg-blue-900/30 dark:text-blue-300 dark:ring-blue-700"
                    : "bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600"
                }`}
              >
                <FiFilter className="h-4 w-4" />
              </button>
            </div>
          </div>
          <TaskTable tasks={shown} team={team} filtered={all.length > 0} onChanged={refresh} />
        </>
      )}

      <AdvancedFilterModal
        isOpen={showAdvancedFilters}
        onClose={() => setShowAdvancedFilters(false)}
        title={t("tasks.advancedFilters")}
        clearLabel={t("tasks.clearAllFilters")}
        onClear={() => setFilters(NO_TASK_FILTERS)}
      >
        <div>
          <label htmlFor="task-filter-priority" className={labelClass}>{t("tasks.priority")}</label>
          <select id="task-filter-priority" value={filters.priority} onChange={(e) => set({ priority: e.target.value })} className={fieldClass}>
            <option value="">{t("tasks.allPriorities")}</option>
            {TASK_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>{t(`tasks.${priority}`)}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="task-filter-assignee" className={labelClass}>{t("tasks.assignee")}</label>
          <select id="task-filter-assignee" value={filters.assignee} onChange={(e) => set({ assignee: e.target.value })} className={fieldClass}>
            <option value="">{t("tasks.allAssignees")}</option>
            <option value="unassigned">{t("tasks.unassigned")}</option>
            <option value="me">{t("tasks.assignedToMe")}</option>
            {!isTrainer && team.filter((p) => p.userId !== user?.id).map((p) => (
              <option key={p.userId} value={p.userId}>{p.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="task-filter-from" className={labelClass}>{t("tasks.dueDateFrom")}</label>
          <input id="task-filter-from" type="date" value={filters.dueFrom} onChange={(e) => set({ dueFrom: e.target.value })} className={fieldClass} />
        </div>
        <div>
          <label htmlFor="task-filter-to" className={labelClass}>{t("tasks.dueDateTo")}</label>
          <input id="task-filter-to" type="date" value={filters.dueTo} onChange={(e) => set({ dueTo: e.target.value })} className={fieldClass} />
        </div>
        <div>
          <label htmlFor="task-filter-status" className={labelClass}>{t("tasks.status")}</label>
          <select id="task-filter-status" value={filters.status} onChange={(e) => set({ status: e.target.value })} className={fieldClass}>
            {statusOptions}
          </select>
        </div>
      </AdvancedFilterModal>

      <AddTaskModal open={showAddTaskModal} onClose={() => setShowAddTaskModal(false)} onSuccess={refresh} team={team} />
    </div>
  );
};

export default Tasks;
