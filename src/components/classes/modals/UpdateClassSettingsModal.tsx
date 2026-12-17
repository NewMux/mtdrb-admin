import i18n from "../../../i18n";
import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useGymConfig } from "../../../contexts/gym-config-context";

// Stored in English (they are saved with the class); shown in the reader's language.
const REQUIREMENT_KEYS: Record<string, string> = {
  "Yoga certification": "yogaCertification",
  "First aid certified": "firstAid",
  "Experience with beginners": "beginners",
};
const EQUIPMENT_KEYS: Record<string, string> = {
  "Yoga mats": "yogaMats",
  "Resistance bands": "resistanceBands",
  "Water bottles": "waterBottles",
};
import { m as motion } from "framer-motion";
import {
  FiSettings,
  FiUsers,
  FiAlertTriangle,
} from "react-icons/fi";
import { SmartModal } from "../../ui/SmartModal";
import { FormField, SelectField, FormSection } from "./SmartFormComponents";
import { useSmartClassModal } from "../../../hooks/useSmartClassModal";
import { SmartButton } from "../../ui/DesignSystem";
import { toast } from "react-hot-toast";
import { supabase } from "../../../supabaseClient";

interface ClassSettings {
  capacity: number;
  price: number;
  duration: number;
  difficulty: "beginner" | "intermediate" | "advanced";
  class_type: string;
  location: string;
  description: string;
  auto_waitlist: boolean;
  auto_cancel: boolean;
  min_attendance: number;
  max_waitlist: number;
  trainer_requirements: string[];
  equipment_needed: string[];
  special_instructions: string;
}

interface UpdateClassSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  classId: string;
  onSuccess?: () => void;
  isPro?: boolean;
}

const UpdateClassSettingsModal: React.FC<UpdateClassSettingsModalProps> = ({
  isOpen,
  onClose,
  classId,
  onSuccess,
  isPro = false,
}) => {
  const { t } = useTranslation();
  const { config: gymConfig } = useGymConfig();
  const [loading, setLoading] = useState(false);
  const [settings, setSettings] = useState<ClassSettings>({
    capacity: 20,
    price: 25,
    duration: 60,
    difficulty: "intermediate",
    class_type: "Yoga",
    location: "Studio A",
    description: "",
    auto_waitlist: true,
    auto_cancel: false,
    min_attendance: 3,
    max_waitlist: 10,
    trainer_requirements: [],
    equipment_needed: [],
    special_instructions: "",
  });
  const [activeTab, setActiveTab] = useState<"basic" | "advanced">("basic");
  const [hasChanges, setHasChanges] = useState(false);

  const { classData, fetchClass } = useSmartClassModal({ classId, isPro });

  useEffect(() => {
    if (isOpen && classId) {
      fetchClass();
      loadCurrentSettings();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, classId]);

  const loadCurrentSettings = () => {
    if (classData) {
      const start = classData.start_time ? new Date(classData.start_time) : null;
      const end = classData.end_time ? new Date(classData.end_time) : null;
      const durationMinutes =
        start && end
          ? Math.round((end.getTime() - start.getTime()) / 60000)
          : 60;
      const advanced = (classData.metadata?.advanced as Partial<ClassSettings>) || {};

      setSettings({
        capacity: classData.capacity || 20,
        price: classData.price || 0,
        duration: durationMinutes,
        difficulty: advanced.difficulty || "intermediate",
        class_type: classData.type || "Yoga",
        location: classData.location || "",
        description: classData.description || "",
        auto_waitlist: advanced.auto_waitlist ?? true,
        auto_cancel: advanced.auto_cancel ?? false,
        min_attendance: advanced.min_attendance ?? 3,
        max_waitlist: advanced.max_waitlist ?? 10,
        trainer_requirements: advanced.trainer_requirements || [],
        equipment_needed: advanced.equipment_needed || [],
        special_instructions: advanced.special_instructions || "",
      });
    }
  };

  const handleSettingChange = (key: keyof ClassSettings, value: string | number | boolean | string[]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setHasChanges(true);
  };

  const handleSave = async () => {
    if (validationErrors.length > 0) {
      toast.error(i18n.t("toasts.fixValidation"));
      return;
    }

    setLoading(true);
    try {
      const existingMetadata = classData?.metadata || {};
      const { error } = await supabase
        .from("classes")
        .update({
          price: settings.price,
          capacity: settings.capacity,
          room: settings.location,
          description: settings.description,
          metadata: {
            ...existingMetadata,
            advanced: {
              difficulty: settings.difficulty,
              auto_waitlist: settings.auto_waitlist,
              auto_cancel: settings.auto_cancel,
              min_attendance: settings.min_attendance,
              max_waitlist: settings.max_waitlist,
              trainer_requirements: settings.trainer_requirements,
              equipment_needed: settings.equipment_needed,
              special_instructions: settings.special_instructions,
            },
          },
        })
        .eq("id", classId);

      if (error) throw error;

      toast.success(i18n.t("toasts.classSettingsUpdated"));
      setHasChanges(false);
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error("Error updating settings:", error);
      toast.error(i18n.t("toasts.settingsUpdateFailed"));
    } finally {
      setLoading(false);
    }
  };

  const getValidationErrors = () => {
    const errors: string[] = [];

    if (settings.capacity < 1) {
      errors.push(t("classes.settingsForm.errors.capacity"));
    }

    if (settings.price < 0) {
      errors.push(t("classes.settingsForm.errors.price"));
    }

    if (settings.duration < 15) {
      errors.push(t("classes.settingsForm.errors.duration"));
    }

    if (settings.min_attendance > settings.capacity) {
      errors.push(t("classes.settingsForm.errors.minimum"));
    }

    return errors;
  };

  const validationErrors = getValidationErrors();

  if (!classData) {
    return (
      <SmartModal
        isOpen={isOpen}
        onClose={onClose}
        title={t("classes.settingsForm.title")}
        subtitle={t("classes.settingsForm.loading")}
      >
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
        </div>
      </SmartModal>
    );
  }

  return (
    <SmartModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("classes.settingsForm.title")}
      subtitle={`Configure settings for ${classData.name}`}
      maxWidth="4xl"
      footer={
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            {hasChanges && (
              <div className="flex items-center space-x-1 text-sm text-orange-600">
                <FiAlertTriangle className="h-4 w-4" />
                <span>{t("classes.settingsForm.unsaved")}</span>
              </div>
            )}
            {validationErrors.length > 0 && (
              <div className="flex items-center space-x-1 text-sm text-red-600">
                <FiAlertTriangle className="h-4 w-4" />
                <span>{validationErrors.length} validation errors</span>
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
              disabled={loading || validationErrors.length > 0}
            >
              {loading ? t("classes.settingsForm.saving") : t("classes.settingsForm.save")}
            </SmartButton>
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Class Info */}
        <div className="p-4 bg-light-50 dark:bg-dark-700 rounded-xl border border-light-200 dark:border-dark-600">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-dark-900 dark:text-white">
                {classData.name}
              </h3>
              <p className="text-sm text-light-600 dark:text-dark-400">
                {new Date(classData.date).toLocaleDateString()} •{" "}
                {classData.start_time} - {classData.end_time}
              </p>
            </div>
            <div className="text-right">
              <div className="text-sm text-light-600 dark:text-dark-400">
                {t("classes.settingsForm.currentCapacity")}
              </div>
              <div className="text-lg font-semibold text-dark-900 dark:text-white">
                {classData.capacity}
              </div>
            </div>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="border-b border-light-200 dark:border-dark-600">
          <nav className="flex space-x-8">
            {[
              {
                id: "basic",
                label: t("classes.settingsForm.tabBasic"),
                icon: <FiSettings className="h-4 w-4" />,
              },
              {
                id: "advanced",
                label: t("classes.settingsForm.tabAdvanced"),
                icon: <FiUsers className="h-4 w-4" />,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as "basic" | "advanced")}
                className={`flex items-center space-x-2 py-2 px-1 border-b-2 font-medium text-sm transition-colors ${
                  activeTab === tab.id
                    ? "border-brand-500 text-brand-600"
                    : "border-transparent text-light-600 dark:text-dark-400 hover:text-light-900 dark:hover:text-dark-200"
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </nav>
        </div>

        {/* Tab Content */}
        <div className="min-h-[400px]">
          {activeTab === "basic" && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6"
            >
              <FormSection
                title={t("members.basicInformation")}
                subtitle={t("classes.settingsForm.basicSubtitle")}
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <FormField
                    label={t("classes.form.type")}
                    value={settings.class_type}
                    onChange={(value) =>
                      handleSettingChange("class_type", value)
                    }
                    placeholder={t("classes.settingsForm.typePlaceholder")}
                  />

                  <FormField
                    label={t("classes.settingsForm.location")}
                    value={settings.location}
                    onChange={(value) => handleSettingChange("location", value)}
                    placeholder={t("classes.settingsForm.locationPlaceholder")}
                  />

                  <FormField
                    label={t("classes.form.capacityTitle")}
                    type="number"
                    value={settings.capacity.toString()}
                    onChange={(value) =>
                      handleSettingChange("capacity", parseInt(value) || 0)
                    }
                    placeholder={t("classes.form.capacitySubtitle")}
                  />

                  <FormField
                    label={t("classes.settingsForm.price", { currency: gymConfig.currency })}
                    type="number"
                    value={settings.price.toString()}
                    onChange={(value) =>
                      handleSettingChange("price", parseFloat(value) || 0)
                    }
                    placeholder={t("classes.settingsForm.pricePlaceholder")}
                  />

                  <FormField
                    label={t("classes.settingsForm.duration")}
                    type="number"
                    value={settings.duration.toString()}
                    onChange={(value) =>
                      handleSettingChange("duration", parseInt(value) || 0)
                    }
                    placeholder={t("classes.settingsForm.durationPlaceholder")}
                  />

                  <SelectField
                    label={t("classes.settingsForm.difficulty")}
                    value={settings.difficulty}
                    onChange={(value) =>
                      handleSettingChange("difficulty", value)
                    }
                    options={[
                      { value: "beginner", label: t("classes.settingsForm.levels.beginner") },
                      { value: "intermediate", label: t("classes.settingsForm.levels.intermediate") },
                      { value: "advanced", label: t("classes.settingsForm.levels.advanced") },
                    ]}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-dark-900 dark:text-white mb-2">
                    {t("classes.form.description")}
                  </label>
                  <textarea
                    value={settings.description}
                    onChange={(e) =>
                      handleSettingChange("description", e.target.value)
                    }
                    placeholder={t("classes.form.descriptionPlaceholder")}
                    rows={4}
                    className="w-full px-4 py-3 border border-light-200 dark:border-dark-600 rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-all duration-200 bg-light-50 dark:bg-dark-700 text-dark-900 dark:text-white"
                  />
                </div>
              </FormSection>
            </motion.div>
          )}

          {activeTab === "advanced" && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6"
            >
              <FormSection
                title={t("classes.settingsForm.advancedTitle")}
                subtitle={t("classes.settingsForm.advancedSubtitle")}
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <FormField
                    label={t("classes.settingsForm.minimum")}
                    type="number"
                    value={settings.min_attendance.toString()}
                    onChange={(value) =>
                      handleSettingChange(
                        "min_attendance",
                        parseInt(value) || 0,
                      )
                    }
                    placeholder={t("classes.settingsForm.minimumPlaceholder")}
                  />

                  <FormField
                    label={t("classes.settingsForm.waitlist")}
                    type="number"
                    value={settings.max_waitlist.toString()}
                    onChange={(value) =>
                      handleSettingChange("max_waitlist", parseInt(value) || 0)
                    }
                    placeholder={t("classes.settingsForm.waitlistPlaceholder")}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-dark-900 dark:text-white mb-2">
                    {t("classes.settingsForm.requirements")}
                  </label>
                  <div className="space-y-2">
                    {[
                      "Yoga certification",
                      "First aid certified",
                      "Experience with beginners",
                    ].map((req, idx) => (
                      <div key={idx} className="flex items-center space-x-2">
                        <input
                          type="checkbox"
                          id={`req-${idx}`}
                          checked={settings.trainer_requirements.includes(req)}
                          onChange={(e) => {
                            const newReqs = e.target.checked
                              ? [...settings.trainer_requirements, req]
                              : settings.trainer_requirements.filter(
                                  (r) => r !== req,
                                );
                            handleSettingChange(
                              "trainer_requirements",
                              newReqs,
                            );
                          }}
                          className="rounded border-gray-300 text-brand-600 focus:ring-brand-500"
                        />
                        <label
                          htmlFor={`req-${idx}`}
                          className="text-sm text-dark-900 dark:text-white"
                        >
                          {REQUIREMENT_KEYS[req] ? t(`classes.settingsForm.requirementOptions.${REQUIREMENT_KEYS[req]}`) : req}
                        </label>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-dark-900 dark:text-white mb-2">
                    {t("classes.settingsForm.equipment")}
                  </label>
                  <div className="space-y-2">
                    {["Yoga mats", "Resistance bands", "Water bottles"].map(
                      (equipment, idx) => (
                        <div key={idx} className="flex items-center space-x-2">
                          <input
                            type="checkbox"
                            id={`equipment-${idx}`}
                            checked={settings.equipment_needed.includes(
                              equipment,
                            )}
                            onChange={(e) => {
                              const newEquipment = e.target.checked
                                ? [...settings.equipment_needed, equipment]
                                : settings.equipment_needed.filter(
                                    (eq) => eq !== equipment,
                                  );
                              handleSettingChange(
                                "equipment_needed",
                                newEquipment,
                              );
                            }}
                            className="rounded border-gray-300 text-brand-600 focus:ring-brand-500"
                          />
                          <label
                            htmlFor={`equipment-${idx}`}
                            className="text-sm text-dark-900 dark:text-white"
                          >
                            {EQUIPMENT_KEYS[equipment] ? t(`classes.settingsForm.equipmentOptions.${EQUIPMENT_KEYS[equipment]}`) : equipment}
                          </label>
                        </div>
                      ),
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-dark-900 dark:text-white mb-2">
                    {t("classes.settingsForm.instructions")}
                  </label>
                  <textarea
                    value={settings.special_instructions}
                    onChange={(e) =>
                      handleSettingChange(
                        "special_instructions",
                        e.target.value,
                      )
                    }
                    placeholder={t("classes.settingsForm.instructionsPlaceholder")}
                    rows={3}
                    className="w-full px-4 py-3 border border-light-200 dark:border-dark-600 rounded-xl focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-all duration-200 bg-light-50 dark:bg-dark-700 text-dark-900 dark:text-white"
                  />
                </div>
              </FormSection>
            </motion.div>
          )}
        </div>

        {/* Validation Errors */}
        {validationErrors.length > 0 && (
          <div className="p-4 bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-800 rounded-xl">
            <div className="flex items-start space-x-3">
              <FiAlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-red-900 dark:text-red-100">
                  {t("classes.settingsForm.errorsTitle")}
                </h4>
                <ul className="text-sm text-red-700 dark:text-red-200 mt-1 space-y-1">
                  {validationErrors.map((error, idx) => (
                    <li key={idx}>• {error}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

      </div>
    </SmartModal>
  );
};

export default UpdateClassSettingsModal;
