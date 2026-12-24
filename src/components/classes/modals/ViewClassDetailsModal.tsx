import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import type { ClassRoster } from "../../../api/classRoster";
import { useSmartClassModal, type SmartClass } from "../../../hooks/useSmartClassModal";
import { CANCEL_REASONS, classNotes, EQUIPMENT_KEYS, REQUIREMENT_KEYS } from "../../../utils/classNotes";
import { formatMoney } from "../../../utils/formatMoney";
import { SmartButton } from "../../ui/DesignSystem";
import { SegmentedControl } from "../../ui/SegmentedControl";
import { UnifiedModal } from "../../ui/UnifiedModal";
import ClassRosterPanel from "../ClassRosterPanel";
import ClassSummary from "./ClassSummary";
import { listed } from "../../../utils/listText";

type Tab = "overview" | "members";
interface ViewClassDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  classId: string;
  /** Which tab opens first; "members" is the roster. */
  initialTab?: Tab;
  /** After any booking, check-in or waitlist change. */
  onRosterChanged?: () => void;
  /** Shows an Edit button to those who may schedule classes. */
  onEdit?: () => void;
}

/** start_time and end_time are "HH:mm" on the business's clock. */
const minutesOf = ({ start_time, end_time }: SmartClass) => {
  const [from, to] = [start_time, end_time].map((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)));
  return to > from ? to - from : to + 24 * 60 - from;
};

/** What was written down about the class; a line nobody filled in is left out. */
function ClassFacts({ classData }: { classData: SmartClass }) {
  const { t, i18n } = useTranslation();
  const { currency } = useGymConfig().config;
  const notes = classNotes(classData.metadata);
  const reason = String(classData.metadata?.cancellation_reason ?? "");
  const type = classData.type;
  const facts: Array<[string, string]> = [
    [t("classes.detailsView.statusLabel"), classData.status === "cancelled" ? t("classes.detailsView.statuses.cancelled") : ""],
    [t("classes.end.reason"), classData.status !== "cancelled" ? "" : CANCEL_REASONS.includes(reason) ? t(`classes.end.reasons.${reason}`) : reason],
    [t("classes.detailsView.typeLabel"), type && i18n.exists(`classes.form.types.${type}`) ? t(`classes.form.types.${type}`) : type],
    [t("classes.detailsView.durationLabel"), t("classes.detailsView.minutes", { count: minutesOf(classData) })],
    [t("classes.detailsView.locationLabel"), classData.location ?? ""],
    [t("classes.detailsView.priceLabel"), classData.price ? formatMoney(classData.price, currency, i18n.language) : ""],
    [t("classes.settingsForm.difficulty"), notes.difficulty ? t(`classes.settingsForm.levels.${notes.difficulty}`) : ""],
    [t("classes.settingsForm.minimum"), notes.minimum > 0 ? String(notes.minimum) : ""],
    [t("classes.settingsForm.requirements"), listed(notes.requirements.map((r) => (REQUIREMENT_KEYS[r] ? t(`classes.settingsForm.requirementOptions.${REQUIREMENT_KEYS[r]}`) : r)))],
    [t("classes.settingsForm.equipment"), listed(notes.equipment.map((e) => (EQUIPMENT_KEYS[e] ? t(`classes.settingsForm.equipmentOptions.${EQUIPMENT_KEYS[e]}`) : e)))],
    [t("classes.settingsForm.instructions"), notes.instructions],
    [t("classes.form.description"), classData.description ?? ""],
  ];
  return (
    <dl className="divide-y divide-gray-200 text-sm dark:divide-gray-700">
      {facts
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label} className="grid grid-cols-3 gap-4 py-2.5">
            <dt className="text-gray-600 dark:text-gray-400">{label}</dt>
            <dd className="col-span-2 whitespace-pre-line break-words text-gray-900 dark:text-white">{value}</dd>
          </div>
        ))}
    </dl>
  );
}

export default function ViewClassDetailsModal({ isOpen, onClose, classId, initialTab = "overview", onRosterChanged, onEdit }: ViewClassDetailsModalProps) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>(initialTab);
  // Once the roster has loaded, the header and the footer show its counts, not their own.
  const [roster, setRoster] = useState<ClassRoster | null>(null);
  const { classData, fetchClass } = useSmartClassModal({ classId });

  if (!classData)
    return (
      <UnifiedModal isOpen={isOpen} onClose={onClose} title={t("classes.detailsView.title")} maxWidth="3xl">
        <p role="status" className="py-12 text-center text-sm text-gray-600 dark:text-gray-300">
          {t("classes.settingsForm.loading")}
        </p>
      </UnifiedModal>
    );

  const counts =
    roster?.id === classId
      ? { taken: roster.taken, waiting: roster.waitlist.length, capacity: roster.capacity }
      : { taken: classData.enrolled_count, waiting: classData.waitlist_count, capacity: classData.capacity };

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("classes.detailsView.title")}
      maxWidth="3xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3" data-testid="class-details-footer">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            <span>{t("classes.roster.enrolledCount", { count: counts.taken })}</span>
            {counts.waiting > 0 && (
              <>
                {" · "}
                <span>{t("classes.roster.waitingCount", { count: counts.waiting })}</span>
              </>
            )}
          </p>
          <div className="flex gap-2">
            {onEdit && can("classes.manage") && (
              <SmartButton variant="secondary" onClick={onEdit}>
                {t("classes.editClass")}
              </SmartButton>
            )}
            <SmartButton variant="secondary" onClick={onClose}>
              {t("common.close")}
            </SmartButton>
          </div>
        </div>
      }
    >
      <div className="space-y-5 text-start">
        <ClassSummary classData={classData} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            label={t("classes.detailsView.title")}
            segments={[
              { id: "overview", label: t("classes.detailsView.tabs.overview") },
              { id: "members", label: t("classes.detailsView.tabs.members") },
            ]}
            value={tab}
            onChange={(id) => setTab(id as Tab)}
          />
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t("classes.roster.taken")} <strong className="tabular-nums text-gray-900 dark:text-white" data-testid="class-places">{counts.taken}/{counts.capacity}</strong>
          </p>
        </div>
        {tab === "overview" ? (
          <ClassFacts classData={classData} />
        ) : (
          <ClassRosterPanel
            classId={classId}
            onShown={setRoster}
            onChanged={() => {
              void fetchClass();
              onRosterChanged?.();
            }}
          />
        )}
      </div>
    </UnifiedModal>
  );
}
