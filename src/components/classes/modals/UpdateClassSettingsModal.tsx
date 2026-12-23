import { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { useSmartClassModal } from "../../../hooks/useSmartClassModal";
import { supabase } from "../../../supabaseClient";
import { invalidClassRules, readClassRules, writeClassRules, type ClassBookingRules } from "../../../utils/bookingRules";
import { CLASS_LEVELS, classNotes, EQUIPMENT_KEYS, REQUIREMENT_KEYS, storedClassNotes, type ClassLevel, type ClassNotes } from "../../../utils/classNotes";
import { AppleInput, AppleSelect, AppleTextarea } from "../../AppleStyleModal";
import { SmartButton } from "../../ui/DesignSystem";
import { SegmentedControl } from "../../ui/SegmentedControl";
import { UnifiedModal } from "../../ui/UnifiedModal";
import ClassBookingRulesFields from "../ClassBookingRulesFields";
import ClassSummary from "./ClassSummary";

interface UpdateClassSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  classId: string;
  onSuccess: () => void;
}
/** Numbers are kept as typed until they are saved, so "2." is not swallowed on the way to "2.5". */
interface Draft extends Omit<ClassNotes, "minimum"> {
  capacity: string;
  price: string;
  room: string;
  description: string;
  minimum: string;
  rules: ClassBookingRules;
}

const Ticks = ({ title, keys, words, value, onChange }: { title: string; keys: Record<string, string>; words: string; value: string[]; onChange: (value: string[]) => void }) => {
  const { t } = useTranslation();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">{title}</legend>
      {Object.entries(keys).map(([stored, key]) => (
        <label key={stored} className="flex items-center gap-2 text-sm text-gray-900 dark:text-white">
          <input
            type="checkbox"
            checked={value.includes(stored)}
            onChange={(e) => onChange(e.target.checked ? [...value, stored] : value.filter((v) => v !== stored))}
            className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          {t(`${words}.${key}`)}
        </label>
      ))}
    </fieldset>
  );
};

export default function UpdateClassSettingsModal({ isOpen, onClose, classId, onSuccess }: UpdateClassSettingsModalProps) {
  const { t } = useTranslation();
  const { currency } = useGymConfig().config;
  const { classData } = useSmartClassModal({ classId });
  const [tab, setTab] = useState<"basic" | "advanced">("basic");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  // Only once the class has arrived: a form's own starting values must never be saved over it.
  useEffect(() => {
    if (!classData) return;
    const notes = classNotes(classData.metadata);
    setDraft({
      ...notes,
      capacity: String(classData.capacity),
      price: String(classData.price ?? 0),
      room: classData.location ?? "",
      description: classData.description ?? "",
      minimum: notes.minimum > 0 ? String(notes.minimum) : "",
      rules: readClassRules(classData.metadata?.booking),
    });
  }, [classData]);

  const set = (change: Partial<Draft>) => setDraft((prev) => prev && { ...prev, ...change });
  const capacity = Number(draft?.capacity);
  const price = Number(draft?.price);
  const minimum = Number(draft?.minimum || 0);
  const errors = !draft
    ? []
    : [
        !Number.isInteger(capacity) || capacity < 1 ? t("classes.settingsForm.errors.capacity") : "",
        !(price >= 0) ? t("classes.settingsForm.errors.price") : "",
        !Number.isInteger(minimum) || minimum < 0 || minimum > capacity ? t("classes.settingsForm.errors.minimum") : "",
        invalidClassRules(draft.rules).length > 0 ? t("classes.settingsForm.errors.rules") : "",
      ].filter(Boolean);

  const save = async () => {
    if (!draft || !classData || errors.length > 0) return;
    setSaving(true);
    const metadata: Record<string, unknown> = { ...classData.metadata };
    delete metadata.booking;
    const rules = writeClassRules(draft.rules);
    const { error } = await supabase
      .from("classes")
      .update({
        price,
        capacity,
        room: draft.room.trim() || null,
        description: draft.description.trim(),
        metadata: { ...metadata, ...(rules ? { booking: rules } : {}), advanced: storedClassNotes({ ...draft, minimum }) },
      })
      .eq("id", classId)
      .select("id")
      .single();
    setSaving(false);
    if (error) {
      console.error("Error updating settings:", error);
      toast.error(t("toasts.settingsUpdateFailed"));
      return;
    }
    toast.success(t("toasts.classSettingsUpdated"));
    onSuccess();
    onClose();
  };

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={() => !saving && onClose()}
      title={t("classes.settingsForm.title")}
      maxWidth="2xl"
      footer={
        <>
          <SmartButton variant="secondary" onClick={onClose} disabled={saving}>
            {t("common.cancel")}
          </SmartButton>
          <SmartButton variant="primary" onClick={() => void save()} loading={saving} disabled={!draft || saving || errors.length > 0}>
            {t("classes.settingsForm.save")}
          </SmartButton>
        </>
      }
    >
      {!draft || !classData ? (
        <p role="status" className="py-12 text-center text-sm text-gray-600 dark:text-gray-300">
          {t("classes.settingsForm.loading")}
        </p>
      ) : (
        <div className="space-y-5 text-start">
          <ClassSummary classData={classData} />
          <SegmentedControl
            label={t("classes.settingsForm.title")}
            segments={[
              { id: "basic", label: t("classes.settingsForm.tabBasic") },
              { id: "advanced", label: t("classes.settingsForm.tabAdvanced") },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === "basic" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <AppleInput label={t("classes.settingsForm.location")} value={draft.room} placeholder={t("classes.settingsForm.locationPlaceholder")} onChange={(e) => set({ room: e.target.value })} />
                <AppleInput label={t("classes.form.capacityTitle")} type="number" min={1} step={1} value={draft.capacity} onChange={(e) => set({ capacity: e.target.value })} />
                <AppleInput label={t("classes.settingsForm.price", { currency })} type="number" min={0} step="any" value={draft.price} onChange={(e) => set({ price: e.target.value })} />
                <AppleSelect label={t("classes.settingsForm.difficulty")} value={draft.difficulty ?? ""} onChange={(e) => set({ difficulty: (e.target.value || null) as ClassLevel | null })}>
                  <option value="">{t("classes.detailsView.notSet")}</option>
                  {CLASS_LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {t(`classes.settingsForm.levels.${level}`)}
                    </option>
                  ))}
                </AppleSelect>
              </div>
              <AppleTextarea label={t("classes.form.description")} rows={3} value={draft.description} placeholder={t("classes.form.descriptionPlaceholder")} onChange={(e) => set({ description: e.target.value })} />
            </div>
          ) : (
            <div className="space-y-6">
              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t("classes.settingsForm.rules")}</h3>
                <p className="text-sm text-gray-600 dark:text-gray-400">{t("classes.settingsForm.rulesHint")}</p>
                <ClassBookingRulesFields value={draft.rules} onChange={(rules) => set({ rules })} />
              </section>
              <section className="space-y-4">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t("classes.settingsForm.advancedTitle")}</h3>
                <p className="text-sm text-gray-600 dark:text-gray-400">{t("classes.settingsForm.advancedSubtitle")}</p>
                <AppleInput
                  label={t("classes.settingsForm.minimum")} type="number" min={0} step={1} value={draft.minimum} placeholder={t("classes.settingsForm.minimumPlaceholder")}
                  onChange={(e) => set({ minimum: e.target.value })}
                />
                <Ticks title={t("classes.settingsForm.requirements")} keys={REQUIREMENT_KEYS} words="classes.settingsForm.requirementOptions" value={draft.requirements} onChange={(requirements) => set({ requirements })} />
                <Ticks title={t("classes.settingsForm.equipment")} keys={EQUIPMENT_KEYS} words="classes.settingsForm.equipmentOptions" value={draft.equipment} onChange={(equipment) => set({ equipment })} />
                <AppleTextarea label={t("classes.settingsForm.instructions")} rows={3} value={draft.instructions} placeholder={t("classes.settingsForm.instructionsPlaceholder")} onChange={(e) => set({ instructions: e.target.value })} />
              </section>
            </div>
          )}
          {errors.length > 0 && (
            <ul role="alert" className="list-disc space-y-1 ps-5 text-sm text-red-700 dark:text-red-300">
              {errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </UnifiedModal>
  );
}
