import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { supabase } from "../../../supabaseClient";
import type { TableMember } from "../../../utils/memberTableRow";
import { activeFilters } from "../../../utils/memberActivity";
import { toZonedDateString } from "../../../utils/periodBoundaries";
import { SmartButton } from "../../ui/DesignSystem";
import { UnifiedModal } from "../../ui/UnifiedModal";
import TrainerChoice, { type TrainerOption } from "../../trainers/TrainerChoice";
import { listed } from "../../../utils/listText";

interface AssignTrainerModalProps {
  isOpen: boolean;
  onClose: () => void;
  member: TableMember;
  /** An empty trainer id takes the trainer off. */
  onSuccess: (member: TableMember, trainerId: string) => Promise<void>;
}
type Slot = { day_of_week: number | null; start_time: string | null; end_time: string | null };

/** "Mon, Wed 09:00-17:00", in the reader's language. */
function weekOf(slots: Slot[], language: string): string {
  // Day 0 is Sunday, and 1 January 2023 was one.
  const dayName = (day: number) => new Date(Date.UTC(2023, 0, 1 + day)).toLocaleDateString(language, { weekday: "short", timeZone: "UTC" });
  const byTime = new Map<string, number[]>();
  for (const { day_of_week, start_time, end_time } of slots) {
    if (day_of_week === null || !start_time || !end_time) continue;
    const time = `${start_time.slice(0, 5)}-${end_time.slice(0, 5)}`;
    byTime.set(time, [...(byTime.get(time) ?? []), day_of_week]);
  }
  return [...byTime].map(([time, days]) => `${listed(days.sort((a, b) => a - b).map(dayName))} ${time}`).join(" • ");
}

/** Which trainer looks after a member, or nobody. */
export default function AssignTrainerModal({ isOpen, onClose, member, onSuccess }: AssignTrainerModalProps) {
  const { t, i18n } = useTranslation();
  const { tenantId } = useAuth();
  const { timezone } = useGymConfig().config;
  const [options, setOptions] = useState<TrainerOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(member.assignedTrainerId ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!tenantId) return;
    let live = true;
    const load = async () => {
      const [standing, running] = activeFilters(toZonedDateString(new Date(), timezone));
      const [trainers, slots] = await Promise.all([
        supabase.from("trainers").select("id, first_name, last_name, email, specialties, rating").eq("tenant_id", tenantId).eq("status", "active").order("first_name"),
        supabase.from("trainer_schedule").select("trainer_id, day_of_week, start_time, end_time").eq("tenant_id", tenantId).eq("is_available", true),
      ]);
      const error = trainers.error ?? slots.error;
      if (error) throw error;
      const rows = await Promise.all(
        (trainers.data ?? []).map(async (trainer): Promise<TrainerOption> => {
          const { count } = await supabase
            .from("members")
            .select("id", { count: "exact", head: true })
            .eq("tenant_id", tenantId)
            .eq("trainer_id", trainer.id)
            .eq("status", "active")
            .or(standing)
            .or(running);
          return {
            id: trainer.id,
            name: `${trainer.first_name ?? ""} ${trainer.last_name ?? ""}`.trim() || trainer.email,
            facts: [
              listed(trainer.specialties ?? []),
              t("members.assignTrainerForm.members", { count: count ?? 0 }),
              Number(trainer.rating) > 0 ? `${trainer.rating}/5` : "",
              weekOf((slots.data ?? []).filter((s) => s.trainer_id === trainer.id), i18n.language),
            ],
          };
        }),
      );
      if (live) setOptions(rows);
    };
    load().catch((error) => {
      console.error("Error loading trainers:", error);
      if (live) setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [tenantId, timezone, i18n.language, t]);

  const save = async (trainerId: string) => {
    setSaving(true);
    await onSuccess(member, trainerId);
    setSaving(false);
  };

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={() => !saving && onClose()}
      title={t("members.assignPersonalTrainer")}
      subtitle={member.name ?? undefined}
      maxWidth="lg"
      footer={
        <>
          {member.assignedTrainerId && (
            <SmartButton variant="danger" onClick={() => void save("")} disabled={saving} className="me-auto">
              {t("members.assignTrainerForm.remove")}
            </SmartButton>
          )}
          <SmartButton variant="secondary" onClick={onClose} disabled={saving}>
            {t("common.cancel")}
          </SmartButton>
          <SmartButton variant="primary" onClick={() => void save(selected)} loading={saving} disabled={!selected || selected === member.assignedTrainerId || saving}>
            {t("classes.assignTrainerForm.title")}
          </SmartButton>
        </>
      }
    >
      {failed ? (
        <p role="alert" className="text-start text-sm text-red-700 dark:text-red-300">
          {t("classes.assignTrainerForm.loadFailed")}
        </p>
      ) : !options ? (
        <p role="status" className="py-6 text-center text-sm text-gray-600 dark:text-gray-300">
          {t("common.loading")}
        </p>
      ) : options.length === 0 ? (
        <p className="text-start text-sm text-gray-600 dark:text-gray-300">{t("classes.assignTrainerForm.none")}</p>
      ) : (
        <div className="text-start">
          <TrainerChoice label={t("members.availableTrainers")} options={options} value={selected} onChange={setSelected} />
        </div>
      )}
    </UnifiedModal>
  );
}
