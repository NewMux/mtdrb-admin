import * as React from "react";
import { FiCalendar, FiCheck, FiCheckSquare, FiEdit, FiTrash2, FiUser } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import { useGymConfig } from "../../contexts/gym-config-context";
import { EmptyState } from "../ui/DesignSystem";
import type { TeamPerson } from "../../api/team";
import { isTaskOpen, isTaskOverdue, type TaskRow } from "../../utils/tasks";
import { toZonedDateString } from "../../utils/periodBoundaries";
import { formatDay } from "../members/goalFormat";
import { EditTaskModal, DeleteTaskModal, CompleteTaskModal } from "./modals";

interface TaskTableProps {
  /** The tasks to show, already filtered. */
  tasks: TaskRow[];
  team: TeamPerson[];
  /** The list is empty because of the filters, not because there are no tasks. */
  filtered: boolean;
  onChanged: () => void;
}

const PRIORITY_CLASS: Record<string, string> = {
  urgent: "bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-300",
  high: "bg-rose-100 dark:bg-rose-900/30 text-rose-800 dark:text-rose-300",
  medium: "bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-300",
  low: "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300",
};
const STATUS_CLASS: Record<string, string> = {
  completed: "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300",
  in_progress: "bg-sky-100 dark:bg-sky-900/30 text-sky-800 dark:text-sky-300",
  pending: "bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-300",
};
const PLAIN_CLASS = "bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-300";

const TaskTable: React.FC<TaskTableProps> = ({ tasks, team, filtered, onChanged }) => {
  const { t, i18n } = useTranslation();
  const { config } = useGymConfig();
  const [dialog, setDialog] = React.useState<{ kind: "edit" | "delete" | "complete"; id: string } | null>(null);

  const today = toZonedDateString(new Date(), config.timezone);
  const names = React.useMemo(() => Object.fromEntries(team.map((p) => [p.userId, p.name])), [team]);

  if (tasks.length === 0) {
    return (
      <EmptyState
        icon={<FiCheckSquare className="w-12 h-12 text-gray-500 dark:text-gray-400" />}
        title={t("tasks.emptyStateTitle")}
        description={t(filtered ? "tasks.noMatches" : "tasks.emptyStateDescription")}
      />
    );
  }

  const badge = "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap";
  const action = "inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-gray-100 dark:hover:bg-gray-700";
  const close = () => {
    setDialog(null);
    onChanged();
  };

  return (
    <>
      <div className="relative overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700">
        <table className="w-full text-start">
          <thead className="bg-gray-50 dark:bg-gray-800/50">
            <tr>
              {(["tableTask", "tableAssignee", "tablePriority", "tableStatus", "tableDueDate"] as const).map((key) => (
                <th key={key} scope="col" className="px-6 py-4 text-start text-sm font-medium text-gray-700 dark:text-gray-300">{t(`tasks.${key}`)}</th>
              ))}
              <th scope="col" className="px-6 py-4 text-end text-sm font-medium text-gray-700 dark:text-gray-300">{t("tasks.tableActions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {tasks.map((task) => {
              const late = isTaskOverdue(task, today);
              return (
                <tr key={task.id} className="bg-white transition-colors hover:bg-gray-50 dark:bg-gray-800 dark:hover:bg-gray-700/50">
                  <td className="px-6 py-4">
                    <div className="text-sm font-medium text-gray-900 dark:text-white">{task.title}</div>
                    {task.description && <div className="max-w-xs truncate text-xs text-gray-600 dark:text-gray-400">{task.description}</div>}
                  </td>
                  <td className="px-6 py-4">
                    <span className="flex items-center gap-2 text-sm text-gray-900 dark:text-white">
                      <FiUser className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400" aria-hidden="true" />
                      {/* Someone who has left the business keeps their old tasks, but no longer has a name here. */}
                      {task.assigned_to ? names[task.assigned_to] ?? t("tasks.formerStaff") : t("tasks.unassigned")}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <span className={`${badge} ${PRIORITY_CLASS[task.priority] ?? PLAIN_CLASS}`}>{t(`tasks.${task.priority}`)}</span>
                  </td>
                  <td className="px-6 py-4">
                    <span className={`${badge} ${STATUS_CLASS[task.status] ?? PLAIN_CLASS}`}>{t(`tasks.statuses.${task.status}`)}</span>
                  </td>
                  <td className="px-6 py-4">
                    <span className={`flex items-center gap-2 whitespace-nowrap text-sm ${late ? "font-medium text-red-700 dark:text-red-400" : "text-gray-900 dark:text-white"}`}>
                      <FiCalendar className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400" aria-hidden="true" />
                      {task.due_date ? formatDay(task.due_date.slice(0, 10), i18n.language) : t("tasks.noDueDate")}
                      {late && <span className="text-xs">({t("tasks.overdue")})</span>}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center justify-end gap-1">
                      <button type="button" onClick={() => setDialog({ kind: "edit", id: task.id })} title={t("tasks.editTask")} aria-label={t("tasks.editNamed", { title: task.title })} className={action}>
                        <FiEdit className="h-4 w-4 text-gray-600 dark:text-gray-300" />
                      </button>
                      {isTaskOpen(task) && (
                        <button type="button" onClick={() => setDialog({ kind: "complete", id: task.id })} title={t("tasks.completeForm.title")} aria-label={t("tasks.completeNamed", { title: task.title })} className={action}>
                          <FiCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        </button>
                      )}
                      <button type="button" onClick={() => setDialog({ kind: "delete", id: task.id })} title={t("tasks.deleteTask")} aria-label={t("tasks.deleteNamed", { title: task.title })} className={action}>
                        <FiTrash2 className="h-4 w-4 text-red-600 dark:text-red-400" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {dialog?.kind === "edit" && <EditTaskModal open onClose={close} taskId={dialog.id} team={team} />}
      {dialog?.kind === "delete" && <DeleteTaskModal open onClose={close} taskId={dialog.id} team={team} />}
      {dialog?.kind === "complete" && <CompleteTaskModal open onClose={close} taskId={dialog.id} />}
    </>
  );
};

export default TaskTable;
