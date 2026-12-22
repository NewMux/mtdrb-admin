import * as React from "react";
import { useTranslation } from "react-i18next";
import { FiArchive, FiTrash2 } from "react-icons/fi";
import type { TeamPerson } from "../../../api/team";
import { formatDay } from "../../members/goalFormat";
import { SmartButton } from "../../ui/DesignSystem";
import { SmartTaskModal } from "./SmartTaskModal";
import { useSmartTaskModal } from "./useSmartTaskModal";

interface DeleteTaskModalProps {
  open: boolean;
  onClose: () => void;
  taskId: string;
  team: TeamPerson[];
}

/** Archives a task (it stays, cancelled, and can be reopened) or deletes it for good. */
export const DeleteTaskModal: React.FC<DeleteTaskModalProps> = ({ open, onClose, taskId, team }) => {
  const { t, i18n } = useTranslation();
  const { loading, task, deleteTask } = useSmartTaskModal({ taskId });
  const [archive, setArchive] = React.useState(true);

  if (!task) return null;

  const facts: Array<[string, string]> = [
    [t("tasks.completeForm.typeLabel"), t(`tasks.form.types.${task.type}`)],
    [t("tasks.completeForm.priorityLabel"), t(`tasks.${task.priority}`)],
    [t("tasks.deleteForm.statusLabel"), t(`tasks.statuses.${task.status}`)],
  ];
  if (task.assignedTo) facts.push([t("tasks.deleteForm.assignedLabel"), team.find((p) => p.userId === task.assignedTo)?.name ?? t("tasks.formerStaff")]);
  if (task.dueDate) facts.push([t("tasks.completeForm.dueLabel"), formatDay(task.dueDate, i18n.language)]);

  const option = (value: boolean, Icon: typeof FiArchive, title: string, hint: string) => (
    <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-200 p-3 hover:border-gray-300 dark:border-gray-600">
      <input type="radio" name="deleteType" checked={archive === value} onChange={() => setArchive(value)} className="text-blue-600 focus:ring-blue-500" />
      <Icon className={`h-4 w-4 shrink-0 ${value ? "text-blue-600 dark:text-blue-400" : "text-red-600 dark:text-red-400"}`} aria-hidden="true" />
      <span>
        <span className="block text-sm font-medium text-gray-900 dark:text-white">{title}</span>
        <span className="block text-xs text-gray-600 dark:text-gray-400">{hint}</span>
      </span>
    </label>
  );

  return (
    <SmartTaskModal
      open={open}
      onClose={onClose}
      title={t("tasks.deleteForm.deleteTitle")}
      subtitle={task.title}
      footer={
        <div className="flex w-full justify-end gap-3">
          <SmartButton variant="secondary" onClick={onClose}>{t("common.cancel")}</SmartButton>
          <SmartButton
            variant={archive ? "primary" : "danger"}
            loading={loading}
            onClick={() => void deleteTask(task.id, archive).then((ok) => ok && onClose())}
          >
            {t(archive ? "tasks.deleteForm.archiveTitle" : "tasks.deleteForm.deleteOption")}
          </SmartButton>
        </div>
      }
    >
      <div className="space-y-6 text-start">
        <dl className="space-y-2 rounded-lg bg-gray-50 p-4 text-sm dark:bg-gray-800">
          {facts.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="text-gray-600 dark:text-gray-400">{label}</dt>
              <dd className="font-medium text-gray-900 dark:text-white">{value}</dd>
            </div>
          ))}
        </dl>
        <fieldset className="space-y-2">
          <legend className="mb-3 text-sm font-medium text-gray-700 dark:text-gray-300">{t("tasks.deleteForm.actionType")}</legend>
          {option(true, FiArchive, t("tasks.deleteForm.archiveTitle"), t("tasks.deleteForm.archiveOption"))}
          {option(false, FiTrash2, t("tasks.deleteForm.deleteOption"), t("tasks.deleteForm.deleteOptionHint"))}
        </fieldset>
      </div>
    </SmartTaskModal>
  );
};
