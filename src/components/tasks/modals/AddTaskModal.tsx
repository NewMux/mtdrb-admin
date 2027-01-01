import React, { useState, useEffect } from "react";
import {
  FiAlertTriangle,
} from "react-icons/fi";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { AppleInput, AppleSelect, AppleTextarea } from "../../AppleStyleModal";
import { useSmartTaskModal, type Task } from "./useSmartTaskModal";
import type { TeamPerson } from "../../../api/team";
import { SmartButton } from "../../ui/DesignSystem";
import { useTranslation } from "react-i18next";
import { useBusinessKind } from "../../../hooks/useBusinessKind";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { toZonedDateString } from "../../../utils/periodBoundaries";
import { splitTyped } from "../../../utils/listText";

interface AddTaskModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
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
  assignedTo: string;
  dueDate: string;
  tags: string;
}

const EMPTY: TaskFormData = { title: "", description: "", type: "custom", priority: "medium", assignedTo: "", dueDate: "", tags: "" };

const AddTaskModal: React.FC<AddTaskModalProps> = ({
  open,
  onClose,
  onSuccess,
  team,
}) => {
  const [formData, setFormData] = useState<TaskFormData>(EMPTY);
  const [errors, setErrors] = useState<
    Array<{ field: string; message: string }>
  >([]);

  const { t } = useTranslation();
  const { config } = useGymConfig();
  const { isTrainer } = useBusinessKind();
  const { createTask, loading } = useSmartTaskModal();

  // The next task starts from an empty form, not from the last one.
  useEffect(() => {
    if (!open) return;
    setFormData(EMPTY);
    setErrors([]);
  }, [open]);

  const handleInputChange = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >,
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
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
    const saved = await createTask({
      ...formData,
      tags: splitTyped(formData.tags),
    });
    if (saved) {
      onSuccess?.();
      onClose();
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
      <div className="flex items-center gap-2">
        {errors.length > 0 && (
          <div className="flex items-center gap-1 text-sm text-orange-600">
            <FiAlertTriangle className="h-4 w-4" />
            <span>{t("tasks.form.errors", { count: errors.length })}</span>
          </div>
        )}
      </div>
      <div className="flex items-center gap-3">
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
          className="bg-accent hover:bg-accent-hover"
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
              {team.map((person) => (
                <option key={person.userId} value={person.userId}>
                  {person.name}
                </option>
              ))}
            </AppleSelect>
          </div>
          {team.length === 1 && !isTrainer && (
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("tasks.onlyYou")}</p>
          )}
        </section>

        {/* Schedule & Organization Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("tasks.form.scheduleAndOrganization")}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <AppleInput
              label={t("tasks.form.dueDate")}
              name="dueDate"
              type="date"
              value={formData.dueDate}
              onChange={handleInputChange}
              aria-label={t("tasks.form.dueDate")}
              error={getError("dueDate")}
              min={toZonedDateString(new Date(), config.timezone)}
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
      </form>
    </UnifiedModal>
  );
};

export default AddTaskModal;
export { AddTaskModal };
