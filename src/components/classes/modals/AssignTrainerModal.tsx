import { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { usePermissions } from "../../../hooks/usePermissions";
import { useSmartClassModal } from "../../../hooks/useSmartClassModal";
import { supabase } from "../../../supabaseClient";
import { formatMoney } from "../../../utils/formatMoney";
import { SmartButton } from "../../ui/DesignSystem";
import { UnifiedModal } from "../../ui/UnifiedModal";
import TrainerChoice from "../../trainers/TrainerChoice";
import ClassSummary from "./ClassSummary";
import { listed } from "../../../utils/listText";

interface AssignTrainerModalProps {
  isOpen: boolean;
  onClose: () => void;
  classId: string;
  onSuccess: () => void;
}
interface Candidate {
  id: string;
  name: string;
  specialties: string[];
  rating: number;
  hourlyRate: number;
  /** Classes they give in the seven days from now. */
  week: number;
  /** Their class at the same time as this one. */
  clash: string | null;
}

async function loadCandidates(tenantId: string, classId: string): Promise<Candidate[]> {
  const classes = () => supabase.from("classes").select("name, trainer_id").eq("tenant_id", tenantId).neq("id", classId).neq("status", "cancelled");
  const now = Date.now();
  const cls = await supabase.from("classes").select("start_time, end_time").eq("id", classId).single();
  if (cls.error) throw cls.error;
  const [trainers, week, sameTime] = await Promise.all([
    supabase.from("trainers").select("id, first_name, last_name, email, specialties, rating, hourly_rate").eq("tenant_id", tenantId).eq("status", "active").order("first_name"),
    classes().gte("start_time", new Date(now).toISOString()).lt("start_time", new Date(now + 7 * 86_400_000).toISOString()),
    classes().lt("start_time", cls.data.end_time).gt("end_time", cls.data.start_time),
  ]);
  const error = trainers.error ?? week.error ?? sameTime.error;
  if (error) throw error;
  return (trainers.data ?? []).map((trainer) => ({
    id: trainer.id,
    name: `${trainer.first_name} ${trainer.last_name}`.trim() || trainer.email,
    specialties: trainer.specialties ?? [],
    rating: Number(trainer.rating) || 0,
    hourlyRate: Number(trainer.hourly_rate) || 0,
    week: (week.data ?? []).filter((c) => c.trainer_id === trainer.id).length,
    clash: (sameTime.data ?? []).find((c) => c.trainer_id === trainer.id)?.name ?? null,
  }));
}

/** Who gives this class. A clash is pointed out, never refused: the timetable is theirs to run. */
export default function AssignTrainerModal({ isOpen, onClose, classId, onSuccess }: AssignTrainerModalProps) {
  const { t, i18n } = useTranslation();
  const { tenantId } = useAuth();
  const { currency } = useGymConfig().config;
  const { canSeeMoney } = usePermissions();
  const { classData } = useSmartClassModal({ classId });
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const selected = chosen ?? classData?.trainer_id ?? "";

  useEffect(() => {
    if (!tenantId) return;
    let live = true;
    loadCandidates(tenantId, classId)
      .then((rows) => live && setCandidates(rows))
      .catch((error) => {
        console.error("Error loading trainers:", error);
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [tenantId, classId]);

  const assign = async () => {
    setSaving(true);
    const { error } = await supabase.from("classes").update({ trainer_id: selected }).eq("id", classId).select("id").single();
    setSaving(false);
    if (error) {
      console.error("Error assigning trainer:", error);
      toast.error(t("toasts.trainerAssignFailed"));
      return;
    }
    toast.success(t("toasts.classTrainerAssigned"));
    onSuccess();
    onClose();
  };

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={() => !saving && onClose()}
      title={t("classes.assignTrainerForm.title")}
      maxWidth="lg"
      footer={
        <>
          <SmartButton variant="secondary" onClick={onClose} disabled={saving}>
            {t("common.cancel")}
          </SmartButton>
          <SmartButton variant="primary" onClick={() => void assign()} loading={saving} disabled={!classData || !selected || selected === classData.trainer_id}>
            {t("classes.assignTrainerForm.title")}
          </SmartButton>
        </>
      }
    >
      <div className="space-y-5 text-start">
        {classData && <ClassSummary classData={classData} />}
        {failed ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {t("classes.assignTrainerForm.loadFailed")}
          </p>
        ) : !candidates || !classData ? (
          <p role="status" className="py-6 text-center text-sm text-gray-600 dark:text-gray-300">
            {t("common.loading")}
          </p>
        ) : candidates.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">{t("classes.assignTrainerForm.none")}</p>
        ) : (
          <TrainerChoice
            label={t("classes.assignTrainerForm.available")}
            value={selected}
            onChange={setChosen}
            options={candidates.map((trainer) => ({
              id: trainer.id,
              name: trainer.name,
              facts: [
                listed(trainer.specialties),
                t("classes.assignTrainerForm.week", { count: trainer.week }),
                trainer.rating > 0 ? `${trainer.rating}/5` : "",
                canSeeMoney && trainer.hourlyRate > 0 ? t("classes.assignTrainerForm.perHour", { amount: formatMoney(trainer.hourlyRate, currency, i18n.language) }) : "",
              ],
              warning: trainer.clash === null ? undefined : t("classes.assignTrainerForm.clash", { name: trainer.clash || t("classes.unnamedClass") }),
            }))}
          />
        )}
      </div>
    </UnifiedModal>
  );
}
