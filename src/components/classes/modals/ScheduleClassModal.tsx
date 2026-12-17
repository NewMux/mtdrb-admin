import i18n from "../../../i18n";
import React, { useState, useEffect } from "react";
import {
  FiCalendar,
  FiClock,
  FiRepeat,
  FiZap,
  FiCheck,
} from "react-icons/fi";
import { SmartModal } from "../../ui/SmartModal";
import {
  FormField,
  SelectField,
  TimeField,
  DateField,
  FormSection,
  SmartRecommendationCard,
  ConflictAlert,
} from "./SmartFormComponents";
import { useSmartClassModal } from "../../../hooks/useSmartClassModal";
import { SmartButton } from "../../ui/DesignSystem";
import { toast } from "react-hot-toast";
import { supabase } from "../../../supabaseClient";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../contexts/AuthContext";

interface ScheduleClassModalProps {
  isOpen: boolean;
  onClose: () => void;
  classId?: string;
  onSuccess?: () => void;
  isPro?: boolean;
}

const ScheduleClassModal: React.FC<ScheduleClassModalProps> = ({
  isOpen,
  onClose,
  classId,
  onSuccess,
  isPro = false,
}) => {
  const { t } = useTranslation();
  const { tenantId } = useAuth();
  type RecurrenceOption = "daily" | "weekly" | "biweekly" | "monthly";

  interface ScheduleFormData {
    name: string;
    type: string;
    trainer_id: string;
    room_id: string;
    start_time: string;
    end_time: string;
    start_date: string;
    end_date: string;
    recurrence: RecurrenceOption;
    days_of_week: string[];
    max_occurrences: number;
  }

  const [formData, setFormData] = useState<ScheduleFormData>({
    name: "",
    type: "",
    trainer_id: "",
    room_id: "",
    start_time: "",
    end_time: "",
    start_date: "",
    end_date: "",
    recurrence: "weekly",
    days_of_week: [],
    max_occurrences: 12,
  });

  const [loading, setLoading] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [_conflicts, _setConflicts] = useState<{ date: string; reason: string }[]>([]);
  const [optimalTimes, setOptimalTimes] = useState<string[]>([]);
  const [schedulePreview, setSchedulePreview] = useState<{ date: string; time: string; dayOfWeek: string }[]>([]);

  const {
    trainers,
    rooms,
    errors,
    recommendations,
    validateForm,
    getPopularTimeSlots,
  } = useSmartClassModal({ classId, isPro });

  const generateSchedulePreview = () => {
    if (
      !formData.start_date ||
      !formData.end_date ||
      formData.days_of_week.length === 0
    ) {
      setSchedulePreview([]);
      return;
    }

    const startDate = new Date(formData.start_date);
    const endDate = new Date(formData.end_date);
    const preview: { date: string; time: string; dayOfWeek: string }[] = [];
    const currentDate = new Date(startDate);
    let occurrenceCount = 0;

    // The same values the day buttons store (they used to be compared with "Mon", "Tue"...,
    // which never matched, so no series could be created).
    const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

    while (
      currentDate <= endDate &&
      (formData.max_occurrences === 0 || occurrenceCount < formData.max_occurrences)
    ) {
      const dayIndex = currentDate.getDay();
      const dayName = dayNames[dayIndex];

      if (formData.days_of_week.includes(dayName)) {
        preview.push({
          date: currentDate.toISOString().split("T")[0],
          time: formData.start_time || "09:00",
          dayOfWeek: dayName,
        });
        occurrenceCount++;
      }

      currentDate.setDate(currentDate.getDate() + 1);
    }

    setSchedulePreview(preview);
  };

  // Get optimal times on mount
  useEffect(() => {
    const fetchOptimalTimes = async () => {
      const times = await getPopularTimeSlots();
      setOptimalTimes(times);
    };
    fetchOptimalTimes();
  }, [getPopularTimeSlots]);

  // Generate schedule preview when form data changes
  useEffect(() => {
    if (
      formData.start_date &&
      formData.end_date &&
      formData.days_of_week.length > 0
    ) {
      generateSchedulePreview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    formData.start_date,
    formData.end_date,
    formData.days_of_week,
    formData.recurrence,
    formData.max_occurrences,
    formData.start_time,
  ]);

  const handleInputChange = <K extends keyof ScheduleFormData>(
    field: K,
    value: ScheduleFormData[K],
  ) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleDayToggle = (day: string) => {
    setFormData((prev) => ({
      ...prev,
      days_of_week: prev.days_of_week.includes(day)
        ? prev.days_of_week.filter((d) => d !== day)
        : [...prev.days_of_week, day],
    }));
  };

  const handleSave = async () => {
    if (!validateForm(formData)) {
      toast.error(i18n.t("toasts.fillRequired"));
      return;
    }
    if (schedulePreview.length === 0) {
      toast.error(i18n.t("toasts.noSessions"));
      return;
    }

    setLoading(true);
    try {
      // The business comes from the membership (AuthProvider), never from user_metadata.
      if (!tenantId) throw new Error("No tenant found");

      const selectedRoom = rooms.find((r) => r.id === formData.room_id);
      const [startHour, startMinute] = formData.start_time.split(":");
      const [endHour, endMinute] = formData.end_time.split(":");

      const rows = schedulePreview.map((session) => {
        const start = new Date(session.date);
        start.setHours(Number(startHour), Number(startMinute), 0, 0);
        const end = new Date(session.date);
        end.setHours(Number(endHour), Number(endMinute), 0, 0);

        return {
          tenant_id: tenantId,
          name: formData.name,
          trainer_id: formData.trainer_id,
          start_time: start.toISOString(),
          end_time: end.toISOString(),
          capacity: selectedRoom?.capacity || 20,
          room: selectedRoom?.name || null,
        };
      });

      const { error } = await supabase.from("classes").insert(rows);
      if (error) throw error;

      toast.success(i18n.t("toasts.classesScheduled", { count: rows.length }));
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error("Error creating schedule:", error);
      toast.error(i18n.t("toasts.scheduleFailed"));
    } finally {
      setLoading(false);
    }
  };

  const getError = (field: string) => {
    return errors.find((error) => error.field === field)?.message;
  };

  const classTypes = [
    { value: "yoga", label: t("classes.form.types.yoga") },
    { value: "pilates", label: t("classes.form.types.pilates") },
    { value: "hiit", label: t("classes.form.types.hiit") },
    { value: "strength", label: t("classes.form.types.strength") },
    { value: "cardio", label: t("classes.form.types.cardio") },
    { value: "spinning", label: t("classes.form.types.spinning") },
    { value: "zumba", label: t("classes.form.types.zumba") },
    { value: "boxing", label: t("classes.form.types.boxing") },
    { value: "martial-arts", label: t("classes.form.types.martial-arts") },
    { value: "dance", label: t("classes.form.types.dance") },
  ];

  const recurrenceOptions = [
    { value: "daily", label: t("classes.form.recurrence.daily") },
    { value: "weekly", label: t("classes.form.recurrence.weekly") },
    { value: "biweekly", label: t("classes.form.recurrence.biweekly") },
    { value: "monthly", label: t("classes.form.recurrence.monthly") },
  ];

  const daysOfWeek = [
    { value: "monday", label: t("classes.form.days.monday") },
    { value: "tuesday", label: t("classes.form.days.tuesday") },
    { value: "wednesday", label: t("classes.form.days.wednesday") },
    { value: "thursday", label: t("classes.form.days.thursday") },
    { value: "friday", label: t("classes.form.days.friday") },
    { value: "saturday", label: t("classes.form.days.saturday") },
    { value: "sunday", label: t("classes.form.days.sunday") },
  ];

  const isFormValid =
    formData.name &&
    formData.type &&
    formData.start_time &&
    formData.end_time &&
    formData.start_date &&
    formData.end_date &&
    formData.days_of_week.length > 0;

  return (
    <SmartModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("classes.form.schedule.title")}
      subtitle={t("classes.form.schedule.subtitle")}
      isProFeature={isPro}
      footer={
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            {isPro && recommendations.length > 0 && (
              <div className="flex items-center space-x-1 text-sm text-blue-600 dark:text-blue-400">
                <FiZap className="h-4 w-4" />
                <span>{t("classes.form.schedule.suggestions", { count: recommendations.length })}</span>
              </div>
            )}
            {schedulePreview.length > 0 && (
              <div className="flex items-center space-x-1 text-sm text-green-600 dark:text-green-400">
                <FiCheck className="h-4 w-4" />
                <span>{t("classes.form.schedule.scheduledCount", { count: schedulePreview.length })}</span>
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
            >
              {loading ? t("classes.form.schedule.scheduling") : t("classes.form.schedule.create")}
            </SmartButton>
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Smart Recommendations */}
        {isPro && recommendations.length > 0 && (
          <FormSection
            title={t("classes.form.schedule.recommendations")}
            subtitle={t("classes.form.schedule.recommendationsSubtitle")}
            icon={<FiZap className="h-5 w-5" />}
            collapsible={true}
            defaultOpen={true}
          >
            <div className="space-y-3">
              {recommendations.map((recommendation) => (
                <SmartRecommendationCard
                  key={recommendation.id}
                  recommendation={recommendation}
                  onApply={() => {
                    // Apply recommendation logic
                  }}
                />
              ))}
            </div>
          </FormSection>
        )}

        {/* Class Information */}
        <FormSection
          title={t("classes.form.info")}
          subtitle={t("classes.form.infoSubtitleRecurring")}
          icon={<FiCalendar className="h-5 w-5" />}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormField
              label={t("classes.form.name")}
              value={formData.name}
              onChange={(value) => handleInputChange("name", value)}
              placeholder={t("classes.form.namePlaceholder")}
              error={getError("name")}
              required
            />
            <SelectField
              label={t("classes.form.type")}
              value={formData.type}
              onChange={(value) => handleInputChange("type", value)}
              options={classTypes}
              placeholder={t("classes.form.selectType")}
              error={getError("type")}
              required
            />
          </div>
        </FormSection>

        {/* Trainer & Location */}
        <FormSection
          title={t("classes.trainerLocation")}
          subtitle={t("classes.form.trainerSubtitle")}
          icon={<FiCalendar className="h-5 w-5" />}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <SelectField
              label={t("classes.form.trainer")}
              value={formData.trainer_id}
              onChange={(value) => handleInputChange("trainer_id", value)}
              options={trainers.map((trainer) => ({
                value: trainer.id,
                label: trainer.name,
              }))}
              placeholder={t("classes.form.selectTrainer")}
              error={getError("trainer_id")}
              required
            />
            <SelectField
              label={t("classes.form.room")}
              value={formData.room_id}
              onChange={(value) => handleInputChange("room_id", value)}
              options={rooms.map((room) => ({
                value: room.id,
                label: t("classes.form.roomCapacity", { name: room.name, capacity: room.capacity }),
              }))}
              placeholder={t("classes.form.selectRoom")}
            />
          </div>
        </FormSection>

        {/* Time & Date Range */}
        <FormSection
          title={t("classes.form.schedule.dateRange")}
          subtitle={t("classes.form.schedule.dateRangeSubtitle")}
          icon={<FiClock className="h-5 w-5" />}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <DateField
              label={t("classes.form.schedule.startDate")}
              value={formData.start_date}
              onChange={(value) => handleInputChange("start_date", value)}
              error={getError("start_date")}
              required
              min={new Date().toISOString().split("T")[0]}
            />
            <DateField
              label={t("classes.form.schedule.endDate")}
              value={formData.end_date}
              onChange={(value) => handleInputChange("end_date", value)}
              error={getError("end_date")}
              required
              min={
                formData.start_date || new Date().toISOString().split("T")[0]
              }
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <TimeField
              label={t("classes.form.startTime")}
              value={formData.start_time}
              onChange={(value) => handleInputChange("start_time", value)}
              error={getError("start_time")}
              required
            />
            <TimeField
              label={t("classes.form.endTime")}
              value={formData.end_time}
              onChange={(value) => handleInputChange("end_time", value)}
              error={getError("end_time")}
              required
            />
          </div>

          {/* Optimal Times Suggestion */}
          {isPro && optimalTimes.length > 0 && (
            <div className="mt-4 p-3 bg-blue-50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-800 rounded-lg">
              <div className="flex items-center space-x-2 mb-2">
                <FiClock className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span className="text-sm font-medium text-blue-900 dark:text-blue-100">
                  {t("classes.form.popularTimes")}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {optimalTimes.slice(0, 5).map((time, index) => (
                  <button
                    key={index}
                    onClick={() => handleInputChange("start_time", time)}
                    className="px-2 py-1 text-xs bg-blue-100 dark:bg-blue-800 text-blue-700 dark:text-blue-300 rounded hover:bg-blue-200 dark:hover:bg-blue-700 transition-colors"
                  >
                    {time}
                  </button>
                ))}
              </div>
            </div>
          )}
        </FormSection>

        {/* Recurrence Pattern */}
        <FormSection
          title={t("classes.form.recurrencePattern")}
          subtitle={t("classes.form.schedule.patternSubtitle")}
          icon={<FiRepeat className="h-5 w-5" />}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <SelectField
              label={t("classes.form.schedule.recurrenceType")}
              value={formData.recurrence}
              onChange={(value) =>
                handleInputChange("recurrence", value as RecurrenceOption)
              }
              options={recurrenceOptions}
              required
            />
            <FormField
              label={t("classes.form.schedule.maxOccurrences")}
              value={formData.max_occurrences.toString()}
              onChange={(value) =>
                handleInputChange("max_occurrences", parseInt(value) || 12)
              }
              type="number"
              required
            />
          </div>
        </FormSection>

        {/* Days of Week */}
        <FormSection
          title={t("classes.form.schedule.days")}
          subtitle={t("classes.form.schedule.daysSubtitle")}
          icon={<FiCalendar className="h-5 w-5" />}
        >
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {daysOfWeek.map((day) => (
              <button
                key={day.value}
                onClick={() => handleDayToggle(day.value)}
                className={`p-3 rounded-xl border transition-all duration-200 ${
                  formData.days_of_week.includes(day.value)
                    ? "border-brand-500 bg-brand-50 dark:bg-brand-900/20 text-brand-700 dark:text-brand-300"
                    : "border-light-200 dark:border-dark-600 bg-light-50 dark:bg-dark-700 text-light-700 dark:text-dark-300 hover:border-brand-300"
                }`}
              >
                <div className="text-sm font-medium">{day.label}</div>
              </button>
            ))}
          </div>
        </FormSection>

        {/* Schedule Preview */}
        {schedulePreview.length > 0 && (
          <FormSection
            title={t("classes.form.schedule.preview")}
            subtitle={t("classes.form.schedule.previewSubtitle", { count: schedulePreview.length })}
            icon={<FiCheck className="h-5 w-5" />}
          >
            <div className="max-h-60 overflow-y-auto space-y-2">
              {schedulePreview.slice(0, 10).map((session, index) => (
                <div
                  key={index}
                  className="p-3 bg-light-50 dark:bg-dark-700 rounded-lg border border-light-200 dark:border-dark-600"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-sm font-medium text-dark-900 dark:text-white">
                        {new Date(session.date).toLocaleDateString(i18n.language, {
                          weekday: "long",
                          month: "short",
                          day: "numeric",
                        })}
                      </span>
                      <span className="text-sm text-light-600 dark:text-dark-400 ml-2">
                        {session.time}
                      </span>
                    </div>
                    <span className="text-xs text-light-500 dark:text-dark-500">
                      {t(`classes.form.days.${session.dayOfWeek}`, { defaultValue: session.dayOfWeek })}
                    </span>
                  </div>
                </div>
              ))}
              {schedulePreview.length > 10 && (
                <div className="text-center text-sm text-light-600 dark:text-dark-400 py-2">
                  {t("classes.form.schedule.more", { count: schedulePreview.length - 10 })}
                </div>
              )}
            </div>
          </FormSection>
        )}

        {/* Conflict Alert */}
        <ConflictAlert conflicts={_conflicts} />
      </div>
    </SmartModal>
  );
};

export default ScheduleClassModal;
