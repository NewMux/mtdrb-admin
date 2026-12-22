import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { logWeight } from "../../api/portal";
import { inLimits, LIMITS } from "../../utils/customerPlan";
import type { Units } from "../../utils/bodyUnits";
import { NumberField, WeightField } from "./fields";
import { usePortalError } from "./portalContext";
import { primaryButton } from "./styles";

/**
 * A day's weigh-in, starting from what that day already has: saving replaces it, so
 * the form must show a body fat figure that would otherwise be wiped.
 */
export default function LogWeightForm({ day, weightKg, bodyFatPct, units, withBodyFat, onSaved }: {
  day: string; weightKg: number | null; bodyFatPct: number | null; units: Units; withBodyFat?: boolean; onSaved: () => void;
}) {
  const { t } = useTranslation();
  const describe = usePortalError();
  const [weight, setWeight] = useState(weightKg);
  const [fat, setFat] = useState(bodyFatPct);
  const [busy, setBusy] = useState(false);
  const weightOk = inLimits(weight, LIMITS.weightKg);
  const fatOk = inLimits(fat, LIMITS.bodyFatPct);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (weight === null || !weightOk || !fatOk || busy) return;
    setBusy(true);
    try {
      await logWeight(day, weight, fat);
      toast.success(t("toasts.portalSaved"));
      onSaved();
    } catch (err) {
      toast.error(describe(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className="flex flex-wrap items-end gap-3">
      <div className="min-w-[8rem] flex-1">
        <WeightField label={t("portal.weight.today")} units={units} value={weight} onChange={setWeight} error={weightOk ? null : t("portal.errors.weight")} />
      </div>
      {withBodyFat && (
        <div className="min-w-[8rem] flex-1">
          <NumberField label={t("portal.weight.bodyFat")} unit="%" value={fat} onChange={setFat} error={fatOk ? null : t("portal.errors.bodyFat")} />
        </div>
      )}
      <button type="submit" className={primaryButton} disabled={busy || weight === null || !weightOk || !fatOk}>
        {busy ? t("portal.saving") : weightKg === null ? t("portal.weight.log") : t("portal.weight.update")}
      </button>
    </form>
  );
}
