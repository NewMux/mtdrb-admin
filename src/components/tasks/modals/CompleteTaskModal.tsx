import i18n from "../../../i18n";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import {
  FiCheck,
  FiUpload,
  FiFileText,
  FiZap,
  FiAlertTriangle,
} from "react-icons/fi";
import { SmartTaskModal } from "./SmartTaskModal";
import { useSmartTaskModal } from "./useSmartTaskModal";
import { useAuth } from "../../../contexts/AuthContext";
import { supabase } from "../../../supabaseClient";

interface CompleteTaskModalProps {
  open: boolean;
  onClose: () => void;
  taskId: string;
  isPro?: boolean;
}

export const CompleteTaskModal: React.FC<CompleteTaskModalProps> = ({
  open,
  onClose,
  taskId,
  isPro = false,
}) => {
  const { t, i18n: lang } = useTranslation();
  const { loading, task, changeTaskStatus, alerts, clearAlerts } =
    useSmartTaskModal({ taskId, isPro });
  const { tenantId } = useAuth();

  const [comment, setComment] = React.useState("");
  const [outcomeSummary, setOutcomeSummary] = React.useState("");
  const [uploadedFiles, setUploadedFiles] = React.useState<File[]>([]);
  const [showLateWarning, setShowLateWarning] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);

  // Check if task is late
  const isLate = task?.dueDate && new Date(task.dueDate) < new Date();
  const isPastDue =
    task?.dueDate &&
    new Date(task.dueDate) < new Date(Date.now() - 24 * 60 * 60 * 1000);

  React.useEffect(() => {
    if (isLate) {
      setShowLateWarning(true);
    }
  }, [isLate]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    setUploadedFiles((prev) => [...prev, ...files]);
  };

  const removeFile = (index: number) => {
    setUploadedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleCompleteTask = async () => {
    if (!task) return;

    let attachments: string[] = [];
    if (uploadedFiles.length > 0 && tenantId) {
      setUploading(true);
      try {
        const uploads = await Promise.all(
          uploadedFiles.map(async (file) => {
            const safeFileName = file.name
              .replace(/[^a-zA-Z0-9._-]/g, "_")
              .slice(-120);
            const path = `attachments/${tenantId}/${task.id}/${crypto.randomUUID()}_${safeFileName}`;
            const { error } = await supabase.storage
              .from("task-attachments")
              .upload(path, file);
            if (error) throw error;
            return path;
          }),
        );
        attachments = uploads;
      } catch (error) {
        console.error("Error uploading task attachments:", error);
        toast.error(i18n.t("toasts.attachmentsFailed"));
        return;
      } finally {
        setUploading(false);
      }
    }

    const result = await changeTaskStatus(task.id, "completed", comment, {
      outcome: outcomeSummary,
      attachments,
    });
    if (result.success) {
      onClose();
    }
  };

  const outcomeOptions = [
    {
      value: "success",
      label: t("tasks.completeForm.outcomes.success"),
      color: "text-green-600 bg-green-50",
    },
    {
      value: "partial",
      label: t("tasks.completeForm.outcomes.partial"),
      color: "text-yellow-600 bg-yellow-50",
    },
    {
      value: "blocked",
      label: t("tasks.completeForm.outcomes.blocked"),
      color: "text-red-600 bg-red-50",
    },
    {
      value: "deferred",
      label: t("tasks.completeForm.outcomes.deferred"),
      color: "text-blue-600 bg-blue-50",
    },
  ];

  if (!task) {
    return null;
  }

  return (
    <SmartTaskModal
      open={open}
      onClose={onClose}
      title={t("tasks.completeForm.title")}
      subtitle={`Completing: ${task.title}`}
    >
      <div className="space-y-6">
        {/* Alerts */}
        {alerts.length > 0 && (
          <div className="space-y-2">
            {alerts.map((alert, index) => (
              <div
                key={index}
                className={`p-3 rounded-lg ${
                  alert.type === "error"
                    ? "bg-red-50 text-red-700"
                    : alert.type === "warning"
                      ? "bg-yellow-50 text-yellow-700"
                      : "bg-blue-50 text-blue-700"
                }`}
              >
                {alert.message}
              </div>
            ))}
            <button
              onClick={clearAlerts}
              className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700"
            >
              {t("tasks.editForm.clearAlerts")}
            </button>
          </div>
        )}

        {/* Late Warning */}
        {showLateWarning && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 dark:bg-red-900/20 dark:border-red-800">
            <div className="flex items-start space-x-3">
              <FiAlertTriangle className="w-5 h-5 text-red-500 mt-0.5" />
              <div>
                <h4 className="text-sm font-medium text-red-800 dark:text-red-200">
                  {isPastDue ? t("tasks.editForm.pastDueTitle") : t("tasks.editForm.overdueTitle")}
                </h4>
                <p className="text-sm text-red-700 dark:text-red-300 mt-1">
                  {isPastDue
                    ? t("tasks.completeForm.pastDueHint")
                    : t("tasks.completeForm.lateHint")}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Task Info */}
        <div className="bg-gray-50 rounded-lg p-4 dark:bg-gray-800">
          <h3 className="text-sm font-medium text-gray-900 dark:text-white mb-3">
            {t("tasks.completeForm.info")}
          </h3>
          <div className="space-y-2 text-sm">
            <div className="flex items-center space-x-2">
              <span className="text-gray-600 dark:text-gray-400">{t("tasks.completeForm.titleLabel")}</span>
              <span className="font-medium">{task.title}</span>
            </div>
            <div className="flex items-center space-x-2">
              <span className="text-gray-600 dark:text-gray-400">{t("tasks.completeForm.typeLabel")}</span>
              <span className="font-medium capitalize">
                {t(`tasks.form.types.${task.type}`)}
              </span>
            </div>
            <div className="flex items-center space-x-2">
              <span className="text-gray-600 dark:text-gray-400">
                {t("tasks.completeForm.priorityLabel")}
              </span>
              <span className="font-medium capitalize">{t(`tasks.${task.priority}`)}</span>
            </div>
            {task.dueDate && (
              <div className="flex items-center space-x-2">
                <span className="text-gray-600 dark:text-gray-400">
                  {t("tasks.completeForm.dueLabel")}
                </span>
                <span className={`font-medium ${isLate ? "text-red-600 dark:text-red-400" : ""}`}>
                  {new Date(task.dueDate).toLocaleDateString(lang.language)}
                  {isLate && ` (${t("tasks.overdue")})`}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Outcome Summary */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">
            {t("tasks.completeForm.outcome")}
          </label>
          <div className="grid grid-cols-2 gap-2">
            {outcomeOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setOutcomeSummary(option.value)}
                className={`p-3 rounded-lg border text-left transition-all ${
                  outcomeSummary === option.value
                    ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20"
                    : "border-gray-200 hover:border-gray-300 dark:border-gray-600"
                }`}
              >
                <div className="text-sm font-medium">{option.label}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Comment */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t("tasks.completeForm.comment")}
          </label>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={3}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-800 dark:border-gray-600 dark:text-white"
            placeholder={t("tasks.completeForm.commentPlaceholder")}
          />
        </div>

        {/* File Upload */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t("tasks.completeForm.attach")}
          </label>
          <div className="border-2 border-dashed border-gray-300 rounded-lg p-4 text-center dark:border-gray-600">
            <FiUpload className="w-8 h-8 text-gray-500 dark:text-gray-400 mx-auto mb-2" />
            <input
              type="file"
              multiple
              onChange={handleFileUpload}
              className="hidden"
              id="file-upload"
            />
            <label
              htmlFor="file-upload"
              className="cursor-pointer text-blue-600 hover:text-blue-700 dark:text-blue-400"
            >
              {t("tasks.completeForm.chooseFiles")}
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              or drag and drop
            </p>
          </div>

          {/* Uploaded Files */}
          {uploadedFiles.length > 0 && (
            <div className="mt-3 space-y-2">
              {uploadedFiles.map((file, index) => (
                <div
                  key={index}
                  className="flex items-center justify-between p-2 bg-gray-50 rounded dark:bg-gray-800"
                >
                  <div className="flex items-center space-x-2">
                    <FiFileText className="w-4 h-4 text-gray-500 dark:text-gray-400" />
                    <span className="text-sm">{file.name}</span>
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                      ({(file.size / 1024).toFixed(1)} KB)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeFile(index)}
                    className="text-red-500 hover:text-red-700"
                  >
                    {t("classes.drawer.remove")}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="sticky bottom-0 bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 -mx-6 px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <FiZap className="w-4 h-4 text-blue-500" />
              <span className="text-sm text-gray-600 dark:text-gray-400">
                {isLate ? t("tasks.completeForm.lateFooter") : t("tasks.completeForm.readyFooter")}
              </span>
            </div>
            <div className="flex items-center space-x-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 dark:text-gray-300 dark:border-gray-600 dark:hover:bg-gray-800"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={handleCompleteTask}
                disabled={loading || uploading || !outcomeSummary}
                className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center space-x-2"
              >
                <FiCheck className="w-4 h-4" />
                <span>{uploading ? t("tasks.completeForm.uploading") : loading ? t("tasks.completeForm.completing") : t("tasks.completeForm.title")}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </SmartTaskModal>
  );
};
