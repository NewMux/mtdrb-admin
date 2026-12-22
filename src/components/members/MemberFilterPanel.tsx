import React from "react";
import { useTranslation } from "react-i18next";
import { listActivePlans, type ActivePlan } from "../../api/membershipPlans";
import type { MemberSegment } from "../../api/memberActivity";
import { useAuth } from "../../contexts/AuthContext";
import { useBusinessKind } from "../../hooks/useBusinessKind";
import { supabase } from "../../supabaseClient";
import AdvancedFilterModal from "../ui/AdvancedFilterModal";

export interface MemberFilterChoice {
  segment: MemberSegment | null;
  days: number | null;
  planId: string;
  trainerId: string;
}

interface MemberFilterPanelProps {
  isOpen: boolean;
  onClose: () => void;
  planId: string;
  trainerId: string;
  onApply: (choice: Pick<MemberFilterChoice, "planId" | "trainerId">) => void;
}

const SELECT =
  "w-full ps-4 pe-9 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100";

/** The members list by plan and by trainer. A trainer's own business has one coach, so only the package. */
export default function MemberFilterPanel({ isOpen, onClose, planId, trainerId, onApply }: MemberFilterPanelProps) {
  const { t } = useTranslation();
  const { tenantId } = useAuth();
  const { isTrainer } = useBusinessKind();
  const [plan, setPlan] = React.useState(planId);
  const [trainer, setTrainer] = React.useState(trainerId);
  const [plans, setPlans] = React.useState<ActivePlan[]>([]);
  const [trainers, setTrainers] = React.useState<Array<{ id: string; name: string }>>([]);
  const [failed, setFailed] = React.useState(false);

  // Opening shows what is applied now, not what was picked and left last time.
  React.useEffect(() => {
    if (!isOpen) return;
    setPlan(planId);
    setTrainer(trainerId);
  }, [isOpen, planId, trainerId]);

  React.useEffect(() => {
    if (!isOpen || !tenantId) return;
    let live = true;
    const load = async () => {
      const [activePlans, staff] = await Promise.all([
        listActivePlans(tenantId),
        supabase
          .from("trainers")
          .select("id, first_name, last_name")
          .eq("tenant_id", tenantId)
          .order("first_name", { ascending: true })
          .order("id", { ascending: true }),
      ]);
      if (staff.error) throw staff.error;
      if (!live) return;
      setPlans(activePlans);
      setTrainers((staff.data ?? []).map((r) => ({ id: r.id, name: `${r.first_name ?? ""} ${r.last_name ?? ""}`.trim() })));
      setFailed(false);
    };
    load().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [isOpen, tenantId]);

  return (
    <AdvancedFilterModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("members.advancedFilters")}
      clearLabel={t("members.clearAll")}
      applyLabel={t("members.applyFilters")}
      onClear={() => onApply({ planId: "", trainerId: "" })}
      onApply={() => onApply({ planId: plan, trainerId: trainer })}
    >
      {failed && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{t("members.activity.filtersFailed")}</p>}
      <div>
        <label htmlFor="member-filter-plan" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {t("members.activity.planFilter")}
        </label>
        <select id="member-filter-plan" value={plan} onChange={(e) => setPlan(e.target.value)} className={SELECT}>
          <option value="">{t("members.activity.allPlans")}</option>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </div>
      {!isTrainer && (
        <div>
          <label htmlFor="member-filter-trainer" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t("members.activity.trainerFilter")}
          </label>
          <select id="member-filter-trainer" value={trainer} onChange={(e) => setTrainer(e.target.value)} className={SELECT}>
            <option value="">{t("members.allTrainers")}</option>
            {trainers.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
        </div>
      )}
    </AdvancedFilterModal>
  );
}
