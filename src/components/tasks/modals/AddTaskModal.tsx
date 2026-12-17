import i18n from "../../../i18n";
import React, { useState, useEffect } from "react";
import { m as motion } from "framer-motion";
import { toast } from "react-hot-toast";
import {
  FiZap,
  FiInfo,
  FiCheck,
  FiAlertTriangle,
  FiStar,
} from "react-icons/fi";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { AppleInput, AppleSelect, AppleTextarea } from "../../AppleStyleModal";
import {
  useSmartTaskModal,
  type SmartSuggestion,
} from "./useSmartTaskModal";
import { SmartButton } from "../../ui/DesignSystem";
import { supabase } from "../../../supabaseClient";
import { useAuth } from "../../../contexts/AuthContext";
import { useTranslation } from "react-i18next";
// Removed mock data - using real data from Supabase

interface AddTaskModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  isPro?: boolean;
}

type TaskType =
  | "onboarding"
  | "class_setup"
  | "maintenance"
  | "cleaning"
  | "equipment_check"
  | "member_support"
  | "admin"
  | "custom";
type TaskPriority = "low" | "medium" | "high" | "urgent";

interface TaskFormData {
  title: string;
  description: string;
  type: TaskType;
  priority: TaskPriority;
  assignedTo: string;
  dueDate: string;
  tags: string;
  estimatedHours: number;
}

interface RecentTask {
  id: string;
  title: string;
  type: TaskType;
  priority: TaskPriority;
}

const AddTaskModal: React.FC<AddTaskModalProps> = ({
  open,
  onClose,
  onSuccess,
  isPro = false,
}) => {
  const [formData, setFormData] = useState<TaskFormData>({
    title: "",
    description: "",
    type: "custom",
    priority: "medium",
    assignedTo: "",
    dueDate: "",
    tags: "",
    estimatedHours: 1,
  });

  const [loading, setLoading] = useState(false);
  const [recentTasks, setRecentTasks] = useState<RecentTask[]>([]);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [errors, setErrors] = useState<
    Array<{ field: string; message: string }>
  >([]);

  const { tenantId } = useAuth();
  const { t } = useTranslation();
  const { createTask, smartSuggestions } =
    useSmartTaskModal({
      isPro,
    });

  useEffect(() => {
    const fetchRecentTasks = async () => {
      if (!tenantId) return;
      const { data, error } = await supabase
        .from("tasks")
        .select("id, title, type, priority")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(3);
      if (!error && data) {
        setRecentTasks(data as RecentTask[]);
      }
    };
    if (open) {
      fetchRecentTasks();
    }
  }, [open, tenantId]);

  useEffect(() => {
    const fetchStaff = async () => {
      if (!tenantId) return;
      const { data, error } = await supabase
        .from("trainers")
        .select("id, first_name, last_name")
        .eq("tenant_id", tenantId)
        .eq("status", "active")
        .order("first_name", { ascending: true });
      if (!error && data) {
        setStaff(
          data.map((trainer) => ({
            id: trainer.id,
            name: `${trainer.first_name || ""} ${trainer.last_name || ""}`.trim(),
          })),
        );
      }
    };
    if (open) {
      fetchStaff();
    }
  }, [open, tenantId]);

  const handleInputChange = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >,
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: name === "estimatedHours" ? parseInt(value) || 1 : value,
    }));
    // Clear field-specific errors
    setErrors((prev) => prev.filter((error) => error.field !== name));
  };

  const validateForm = (data: typeof formData) => {
    const newErrors: Array<{ field: string; message: string }> = [];

    if (!data.title.trim()) {
      newErrors.push({ field: "title", message: t("tasks.form.titleRequired") });
    }

    if (!data.type) {
      newErrors.push({ field: "type", message: t("tasks.form.typeRequired") });
    }

    if (!data.priority) {
      newErrors.push({ field: "priority", message: t("tasks.form.priorityRequired") });
    }

    setErrors(newErrors);
    return newErrors.length === 0;
  };

  const handleSave = async () => {
    if (!validateForm(formData)) {
      return;
    }
    setLoading(true);
    try {
      const result = await createTask({
        title: formData.title,
        description: formData.description,
        type: formData.type,
        priority: formData.priority,
        status: "pending",
        assignedTo: formData.assignedTo || undefined,
        dueDate: formData.dueDate || undefined,
        tags: formData.tags
          ? formData.tags.split(",").map((tag) => tag.trim())
          : [],
      });

      if (result.success) {
        onSuccess?.();
        onClose();
      } else {
        toast.error(i18n.t("toasts.taskCreateFailed"));
      }
    } catch (error) {
      console.error("Error creating task:", error);
      toast.error(i18n.t("toasts.taskCreateFailed"));
    } finally {
      setLoading(false);
    }
  };

  const getError = (field: string) => {
    return errors.find((error) => error.field === field)?.message;
  };

  const taskTypes = [
    { value: "onboarding", label: t("tasks.form.types.onboarding") },
    { value: "class_setup", label: t("tasks.form.types.class_setup") },
    { value: "maintenance", label: t("tasks.form.types.maintenance") },
    { value: "cleaning", label: t("tasks.form.types.cleaning") },
    { value: "equipment_check", label: t("tasks.form.types.equipment_check") },
    { value: "member_support", label: t("tasks.form.types.member_support") },
    { value: "admin", label: t("tasks.form.types.admin") },
    { value: "custom", label: t("tasks.form.types.custom") },
  ];

  const priorityOptions = [
    { value: "low", label: t("tasks.form.priorities.low") },
    { value: "medium", label: t("tasks.form.priorities.medium") },
    { value: "high", label: t("tasks.form.priorities.high") },
    { value: "urgent", label: t("tasks.form.priorities.urgent") },
  ];

  const staffOptions: Array<{ value: string; label: string }> = staff.map(
    (trainer) => ({
      value: trainer.id,
      label: trainer.name,
    }),
  );

  const isFormValid = formData.title && formData.type && formData.priority;

  // Auto-set priority based on task type
  useEffect(() => {
    if (formData.type) {
      let newPriority: TaskPriority = "medium";
      if (["maintenance", "equipment_check"].includes(formData.type)) {
        newPriority = "high";
      } else if (["onboarding", "member_support"].includes(formData.type)) {
        newPriority = "medium";
      } else if (["cleaning", "admin"].includes(formData.type)) {
        newPriority = "low";
      }
      setFormData((prev) => ({ ...prev, priority: newPriority }));
    }
  }, [formData.type]);

  const footer = (
    <>
      <div className="flex items-center space-x-2">
        {errors.length > 0 && (
          <div className="flex items-center space-x-1 text-sm text-orange-600">
            <FiAlertTriangle className="h-4 w-4" />
            <span>{t("tasks.form.errors", { count: errors.length })}</span>
          </div>
        )}
      </div>
      <div className="flex items-center space-x-3">
        <SmartButton
          variant="secondary"
          onClick={onClose}
          disabled={loading}
        >
          {t("common.cancel")}
        </SmartButton>
        <SmartButton
          variant="primary"
          onClick={handleSave}
          loading={loading}
          disabled={!isFormValid || loading}
          className="bg-blue-600 hover:bg-blue-700"
        >
          {loading ? t("tasks.form.creating") : t("tasks.form.create")}
        </SmartButton>
      </div>
    </>
  );

  return (
    <UnifiedModal
      isOpen={open}
      onClose={onClose}
      title={t("tasks.form.title")}
      subtitle={t("tasks.form.subtitle")}
      footer={footer}
      maxWidth="4xl"
      slideFrom="right"
    >
      <form
        className="space-y-8"
        onSubmit={(e) => {
          e.preventDefault();
          handleSave();
        }}
      >
        {/* Pro-only Smart Recommendations */}
        {isPro && smartSuggestions.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 rounded-xl p-4"
          >
            <div className="flex items-center space-x-2 mb-3">
              <FiZap className="h-5 w-5 text-purple-600 dark:text-purple-400" />
              <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                {t("tasks.form.recommendations")}
              </h3>
              <div className="flex items-center space-x-1 bg-purple-100 px-2 py-1 rounded-full">
                <FiStar className="h-3 w-3 text-purple-600" />
                <span className="text-xs font-medium text-purple-700">
                  PRO
                </span>
              </div>
            </div>
            <div className="space-y-3">
              {smartSuggestions.map((suggestion: SmartSuggestion) => (
                <div
                  key={suggestion.id}
                  className="p-3 bg-white/50 rounded-lg"
                >
                  <div className="flex items-center space-x-2">
                    <FiCheck className="h-4 w-4 text-purple-600" />
                    <span className="text-sm text-purple-700">
                      {suggestion.description}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}

        {/* Task Details Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("tasks.form.details")}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <AppleInput
              label={t("tasks.form.taskTitle")}
              name="title"
              value={formData.title}
              onChange={handleInputChange}
              placeholder={t("tasks.form.titlePlaceholder")}
              error={getError("title")}
              required
              aria-label={t("tasks.form.taskTitle")}
            />
            <AppleSelect
              label={t("tasks.form.type")}
              name="type"
              value={formData.type}
              onChange={handleInputChange}
              required
              aria-label={t("tasks.form.type")}
              error={getError("type")}
            >
              <option value="">{t("tasks.form.selectType")}</option>
              {taskTypes.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </AppleSelect>
          </div>

          <AppleTextarea
            label={t("tasks.form.description")}
            name="description"
            value={formData.description}
            onChange={handleInputChange}
            placeholder={t("tasks.form.descriptionPlaceholder")}
            rows={4}
            aria-label={t("tasks.form.description")}
          />
        </section>

        {/* Priority & Assignment Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("tasks.form.priorityAndAssignment")}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <AppleSelect
              label={t("tasks.form.priority")}
              name="priority"
              value={formData.priority}
              onChange={handleInputChange}
              required
              aria-label={t("tasks.form.priority")}
              error={getError("priority")}
            >
              {priorityOptions.map((priority) => (
                <option key={priority.value} value={priority.value}>
                  {priority.label}
                </option>
              ))}
            </AppleSelect>
            <AppleSelect
              label={t("tasks.form.assignedTo")}
              name="assignedTo"
              value={formData.assignedTo}
              onChange={handleInputChange}
              aria-label={t("tasks.form.assignedTo")}
              error={getError("assignedTo")}
            >
              <option value="">{t("tasks.form.selectStaff")}</option>
              {staffOptions.map((staff) => (
                <option key={staff.value} value={staff.value}>
                  {staff.label}
                </option>
              ))}
            </AppleSelect>
          </div>

          {/* Priority auto-set notification */}
          {formData.type && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center space-x-2 mt-3 p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg"
            >
              <FiInfo className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <span className="text-sm text-blue-700 dark:text-blue-300">
                {t("tasks.form.priorityAutoSet", { priority: t(`tasks.form.priorities.${formData.priority}`) })}
              </span>
            </motion.div>
          )}
        </section>

        {/* Schedule & Organization Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("tasks.form.scheduleAndOrganization")}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <AppleInput
              label={t("tasks.form.dueDate")}
              name="dueDate"
              type="date"
              value={formData.dueDate}
              onChange={handleInputChange}
              aria-label={t("tasks.form.dueDate")}
              error={getError("dueDate")}
              min={new Date().toISOString().split("T")[0]}
            />
            <AppleInput
              label={t("tasks.form.estimatedHours")}
              name="estimatedHours"
              type="number"
              value={formData.estimatedHours.toString()}
              onChange={handleInputChange}
              aria-label={t("tasks.form.estimatedHours")}
              error={getError("estimatedHours")}
              min="1"
            />
            <AppleInput
              label={t("tasks.form.tags")}
              name="tags"
              value={formData.tags}
              onChange={handleInputChange}
              placeholder={t("tasks.form.tagsPlaceholder")}
              aria-label={t("tasks.form.tags")}
              error={getError("tags")}
            />
          </div>
        </section>

        {/* Recent Similar Tasks */}
        {recentTasks.length > 0 && (
          <section className="space-y-6">
            <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("tasks.form.recent")}
            </h3>
            </div>

            <div className="space-y-2">
              {recentTasks.slice(0, 3).map((task, index) => (
                <div
                  key={index}
                  className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg"
                >
                  <div className="flex items-center space-x-3">
                    <FiCheck className="h-4 w-4 text-green-600 dark:text-green-400" />
                    <span className="text-sm text-gray-700 dark:text-gray-300">
                      {task.title}
                    </span>
                  </div>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {t(`tasks.form.types.${task.type}`, { defaultValue: task.type })}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </form>
    </UnifiedModal>
  );
};

export default AddTaskModal;
export { AddTaskModal };
