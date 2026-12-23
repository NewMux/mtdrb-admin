import { showInstant } from "../../../utils/showDay";
import * as React from "react";
import { m as motion } from "framer-motion";
import { useTranslation } from "react-i18next";
import {
  FiEdit,
  FiUser,
  FiCalendar,
  FiAlertTriangle,
  FiActivity,
} from "react-icons/fi";
import { SmartTaskModal } from "./SmartTaskModal";
import { useSmartTaskModal, type Task } from "./useSmartTaskModal";
import { StoredFileLinks } from "../../ui/StoredFileLinks";
import { personName, type TeamPerson } from "../../../api/team";
import { isTaskOverdue } from "../../../utils/tasks";
import { toZonedDateString } from "../../../utils/periodBoundaries";
import { useGymConfig } from "../../../contexts/gym-config-context";

interface EditTaskModalProps {
  open: boolean;
  onClose: () => void;
  taskId: string;
  /** Who it can be given to. */
  team: TeamPerson[];
}

type TaskType = Task["type"];
type TaskPriority = Task["priority"];

interface TaskFormData {
  title: string;
  description: string;
  type: TaskType;
  priority: TaskPriority;
  status: Task["status"];
  dueDate: string;
  assignedTo: string;
}

export const EditTaskModal: React.FC<EditTaskModalProps> = ({
  open,
  onClose,
  taskId,
  team,
}) => {
  const { t, i18n } = useTranslation();
  const { loading, task, updateTask } = useSmartTaskModal({ taskId });
  const { config } = useGymConfig();
  const dueDateRef = React.useRef<HTMLInputElement>(null);
  const assigneeRef = React.useRef<HTMLSelectElement>(null);

  const [formData, setFormData] = React.useState<TaskFormData>({
    title: "",
    description: "",
    type: "custom",
    priority: "medium",
    status: "pending",
    dueDate: "",
    assignedTo: "",
  });

  const [showHistory, setShowHistory] = React.useState(false);

  // Update form when task loads
  React.useEffect(() => {
    if (task) {
      setFormData({
        title: task.title,
        description: task.description,
        type: task.type,
        priority: task.priority,
        status: task.status,
        dueDate: task.dueDate ?? "",
        assignedTo: task.assignedTo || "",
      });
    }
  }, [task]);

  const taskTypes: Array<{ value: TaskType; icon: string }> = [
    { value: "onboarding", icon: "👋" },
    { value: "class_setup", icon: "🏋️" },
    { value: "maintenance", icon: "🔧" },
    { value: "cleaning", icon: "🧹" },
    { value: "equipment_check", icon: "✅" },
    { value: "member_support", icon: "💬" },
    { value: "admin", icon: "📋" },
    { value: "custom", icon: "📝" },
  ];

  const priorities: Array<{ value: TaskPriority; color: string }> = [
    { value: "low", color: "text-green-700 bg-green-50 dark:text-green-300 dark:bg-green-900/20" },
    { value: "medium", color: "text-yellow-700 bg-yellow-50 dark:text-yellow-300 dark:bg-yellow-900/20" },
    { value: "high", color: "text-orange-700 bg-orange-50 dark:text-orange-300 dark:bg-orange-900/20" },
    { value: "urgent", color: "text-red-700 bg-red-50 dark:text-red-300 dark:bg-red-900/20" },
  ];

  const formatDate = (value: string) => showInstant(value, i18n.language, config.timezone);

  const today = toZonedDateString(new Date(), config.timezone);
  const yesterday = toZonedDateString(new Date(Date.now() - 24 * 60 * 60 * 1000), config.timezone);
  const late = (day: string) => (task ? isTaskOverdue({ status: task.status, due_date: task.dueDate ?? null }, day) : false);
  const isOverdue = late(today);
  const isPastDue = late(yesterday);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task) return;

    if (await updateTask(task, formData)) onClose();
  };

  const handleTypeChange = (type: TaskType) => {
    setFormData((prev) => ({ ...prev, type }));
  };

  const handlePriorityChange = (priority: TaskPriority) => {
    setFormData((prev) => ({ ...prev, priority }));
  };

  const focusField = (ref: React.RefObject<HTMLInputElement | HTMLSelectElement>) => {
    ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    ref.current?.focus();
  };

  if (!task) {
    return null;
  }

  const labelClass = "block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2 text-start";
  const fieldClass =
    "w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white text-gray-900 dark:bg-gray-800 dark:border-gray-600 dark:text-white";

  return (
    <SmartTaskModal
      open={open}
      onClose={onClose}
      title={t("tasks.editForm.title")}
      subtitle={t("tasks.editForm.subtitle", { title: task.title })}
    >
      <div className="space-y-6">
        {/* Overdue Warning */}
        {isOverdue && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 dark:bg-red-900/20 dark:border-red-800">
            <div className="flex items-start gap-3">
              <FiAlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 mt-0.5 flex-shrink-0" aria-hidden="true" />
              <div className="text-start">
                <h4 className="text-sm font-medium text-red-800 dark:text-red-200">
                  {isPastDue ? t("tasks.editForm.pastDueTitle") : t("tasks.editForm.overdueTitle")}
                </h4>
                <p className="text-sm text-red-700 dark:text-red-300 mt-1">
                  {isPastDue ? t("tasks.editForm.pastDueHint") : t("tasks.editForm.overdueHint")}
                </p>
                <div className="flex flex-wrap items-center gap-4 mt-2">
                  <button
                    type="button"
                    onClick={() => focusField(assigneeRef)}
                    className="text-sm font-medium text-red-700 hover:text-red-800 dark:text-red-300"
                  >
                    {t("tasks.editForm.reassign")}
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePriorityChange("urgent")}
                    disabled={formData.priority === "urgent"}
                    className="text-sm font-medium text-red-700 hover:text-red-800 dark:text-red-300 disabled:opacity-60"
                  >
                    {formData.priority === "urgent" ? t("tasks.editForm.escalated") : t("tasks.editForm.escalate")}
                  </button>
                  <button
                    type="button"
                    onClick={() => focusField(dueDateRef)}
                    className="text-sm font-medium text-red-700 hover:text-red-800 dark:text-red-300"
                  >
                    {t("tasks.editForm.updateDeadline")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Task Name */}
          <div>
            <label htmlFor="edit-task-title" className={labelClass}>
              {t("tasks.form.taskTitle")} *
            </label>
            <input
              id="edit-task-title"
              type="text"
              value={formData.title}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, title: e.target.value }))
              }
              className={fieldClass}
              placeholder={t("tasks.form.titlePlaceholder")}
              required
            />
          </div>

          {/* Task Type */}
          <div>
            <p className={labelClass}>{t("tasks.form.type")} *</p>
            <div className="grid grid-cols-2 gap-2">
              {taskTypes.map((type) => (
                <button
                  key={type.value}
                  type="button"
                  aria-pressed={formData.type === type.value}
                  onClick={() => handleTypeChange(type.value)}
                  className={`p-3 rounded-lg border text-start transition-all ${
                    formData.type === type.value
                      ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20"
                      : "border-gray-200 hover:border-gray-300 dark:border-gray-600"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-lg" aria-hidden="true">{type.icon}</span>
                    <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                      {t(`tasks.form.types.${type.value}`)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Description */}
          <div>
            <label htmlFor="edit-task-description" className={labelClass}>
              {t("tasks.form.description")}
            </label>
            <textarea
              id="edit-task-description"
              value={formData.description}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  description: e.target.value,
                }))
              }
              rows={3}
              className={fieldClass}
              placeholder={t("tasks.form.descriptionPlaceholder")}
            />
          </div>

          {/* Priority */}
          <div>
            <p className={labelClass}>{t("tasks.form.priority")} *</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {priorities.map((priority) => (
                <button
                  key={priority.value}
                  type="button"
                  aria-pressed={formData.priority === priority.value}
                  onClick={() => handlePriorityChange(priority.value)}
                  className={`p-2 rounded-lg border text-sm font-medium transition-all ${
                    formData.priority === priority.value
                      ? "border-blue-500 ring-1 ring-blue-500"
                      : "border-gray-200 hover:border-gray-300 dark:border-gray-600"
                  } ${priority.color}`}
                >
                  {t(`tasks.${priority.value}`)}
                </button>
              ))}
            </div>
          </div>

          {/* Status */}
          <div>
            <label htmlFor="edit-task-status" className={labelClass}>{t("tasks.status")}</label>
            <select
              id="edit-task-status"
              value={formData.status}
              onChange={(e) => setFormData((prev) => ({ ...prev, status: e.target.value as Task["status"] }))}
              className={`${fieldClass} pe-9`}
            >
              {(["pending", "in_progress", "paused", "completed", "cancelled"] as const).map((status) => (
                <option key={status} value={status}>{t(`tasks.statuses.${status}`)}</option>
              ))}
            </select>
          </div>

          {/* Due Date */}
          <div>
            <label htmlFor="edit-task-due" className={labelClass}>
              {t("tasks.form.dueDate")}
            </label>
            <div className="relative">
              <FiCalendar className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400" aria-hidden="true" />
              <input
                id="edit-task-due"
                ref={dueDateRef}
                type="date"
                value={formData.dueDate}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, dueDate: e.target.value }))
                }
                className={`${fieldClass} ps-10`}
              />
            </div>
          </div>

          {/* Assigned To */}
          <div>
            <label htmlFor="edit-task-assignee" className={labelClass}>
              {t("tasks.form.assignedTo")}
            </label>
            <div className="relative">
              <FiUser className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400" aria-hidden="true" />
<select
                id="edit-task-assignee"
                ref={assigneeRef}
                value={formData.assignedTo}
                onChange={(e) => setFormData((prev) => ({ ...prev, assignedTo: e.target.value }))}
                className={`${fieldClass} ps-10 pe-9`}
              >
                <option value="">{t("tasks.unassigned")}</option>
                {task.assignedTo && !team.some((p) => p.userId === task.assignedTo) && (
                  <option value={task.assignedTo}>{personName(team, task.assignedTo, t)}</option>
                )}
                {team.map((p) => (
                  <option key={p.userId} value={p.userId}>{p.name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* How it was completed, with the files added then */}
          {task.completion && (
            <div className="border border-gray-200 rounded-lg p-4 text-start dark:border-gray-700">
              <h3 className="text-sm font-medium text-gray-900 dark:text-white">{t("tasks.editForm.completion")}</h3>
              {task.completion.outcome && (
                <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">
                  {t(`tasks.completeForm.outcomes.${task.completion.outcome}`, { defaultValue: task.completion.outcome })}
                </p>
              )}
              {task.completion.comment && (
                <p className="mt-1 whitespace-pre-line text-sm text-gray-600 dark:text-gray-400">{task.completion.comment}</p>
              )}
              <StoredFileLinks bucket="task-attachments" files={task.completion.attachments.map((path) => ({ path }))} className="mt-3" />
            </div>
          )}

          {/* Task History */}
          <div className="border border-gray-200 rounded-lg p-4 dark:border-gray-700">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 flex items-center gap-2">
                <FiActivity className="w-4 h-4" aria-hidden="true" />
                <span>{t("tasks.editForm.history")}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowHistory(!showHistory)}
                aria-expanded={showHistory}
                className="text-sm text-blue-700 hover:text-blue-800 dark:text-blue-400"
              >
                {showHistory ? t("tasks.editForm.hideHistory") : t("tasks.editForm.showHistory")}
              </button>
            </div>

            {showHistory && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                className="space-y-2"
              >
                {task.createdBy && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600 dark:text-gray-400">{t("tasks.editForm.createdBy")}</span>
                    <span className="font-medium text-gray-900 dark:text-gray-100">
                      {personName(team, task.createdBy, t)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-400">{t("tasks.editForm.createdAt")}</span>
                  <span className="font-medium text-gray-900 dark:text-gray-100">{formatDate(task.createdAt)}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-400">{t("tasks.editForm.updatedAt")}</span>
                  <span className="font-medium text-gray-900 dark:text-gray-100">{formatDate(task.updatedAt)}</span>
                </div>
                {task.completedAt && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600 dark:text-gray-400">{t("tasks.editForm.completedAt")}</span>
                    <span className="font-medium text-gray-900 dark:text-gray-100">{formatDate(task.completedAt)}</span>
                  </div>
                )}
              </motion.div>
            )}
          </div>

          {/* Sticky Footer */}
          <div className="sticky bottom-0 bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 -mx-6 px-6 py-4">
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 dark:text-gray-300 dark:border-gray-600 dark:hover:bg-gray-800"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={loading || !formData.title}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                <FiEdit className="w-4 h-4" aria-hidden="true" />
                <span>{loading ? t("tasks.editForm.updating") : t("tasks.editForm.update")}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </SmartTaskModal>
  );
};
