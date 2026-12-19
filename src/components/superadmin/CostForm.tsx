import React, { useEffect, useId, useState } from "react";
import { toast } from "react-hot-toast";
import { SmartButton, UnifiedModal } from "../ui";
import i18n from "../../i18n";
import { saveCost } from "../../api/platformAdmin";
import type { PlatformCost } from "../../types/platformAdmin";
import { formatMoney } from "../../utils/platformMetrics";

interface CostFormProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called after the cost is saved, so the caller can close the form and refetch. */
  onSaved: () => void;
  /** The cost to change; leave it out to add one. */
  cost?: PlatformCost | null;
}

type Period = PlatformCost["period"];

interface CostErrors {
  name?: string;
  amount?: string;
}

const NAME_MAX = 80;
// The largest amount platform_save_cost accepts.
const AMOUNT_MAX = 9_999_999_999.99;

const PERIODS: { value: Period; label: string }[] = [
  { value: "month", label: "Every month" },
  { value: "year", label: "Every year" },
];

const inputClass =
  "mt-1 w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500";

/** The same checks the database makes (platform_save_cost), worded for the form. */
function validate(name: string, amount: string): CostErrors {
  const errors: CostErrors = {};
  const trimmed = name.trim();
  if (trimmed.length === 0) errors.name = "Give the cost a name.";
  else if (trimmed.length > NAME_MAX) errors.name = `Keep the name to ${NAME_MAX} characters or fewer.`;

  const value = amount.trim() === "" ? NaN : Number(amount);
  if (!Number.isFinite(value)) errors.amount = "Enter the amount in US dollars, such as 25 or 9.99.";
  else if (value < 0) errors.amount = "The amount can’t be negative.";
  else if (value > AMOUNT_MAX) errors.amount = "That amount is too large.";
  return errors;
}

function errorMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Something went wrong.";
}

/**
 * Adds or changes one of the running costs the owner keeps on the Money page
 * (a name, an amount in US dollars, billed monthly or yearly). Their monthly
 * total is taken off proceeds to give profit; a yearly cost counts a twelfth.
 */
export default function CostForm({ isOpen, onClose, onSaved, cost }: CostFormProps) {
  const id = useId();
  const formId = `${id}-form`;
  const nameId = `${id}-name`;
  const amountId = `${id}-amount`;
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [period, setPeriod] = useState<Period>("month");
  const [errors, setErrors] = useState<CostErrors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName(cost?.name ?? "");
    setAmount(cost ? String(cost.amount) : "");
    setPeriod(cost?.period ?? "month");
    setErrors({});
  }, [isOpen, cost]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const found = validate(name, amount);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSaving(true);
    try {
      await saveCost({ id: cost?.id, name: name.trim(), amount: Number(amount), period });
      toast.success(i18n.t("toasts.ownerCostSaved"));
      onSaved();
    } catch (err) {
      toast.error(i18n.t("toasts.ownerActionFailed", { message: errorMessage(err) }));
    } finally {
      setSaving(false);
    }
  };

  const value = Number(amount);
  const yearlyHint =
    period === "year" && amount.trim() !== "" && Number.isFinite(value) && value >= 0
      ? `Counts as ${formatMoney(Math.round((value / 12) * 100) / 100)} a month.`
      : "A yearly cost counts as a twelfth of it a month.";

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={onClose}
      title={cost ? "Change a running cost" : "Add a running cost"}
      subtitle={cost?.name}
      slideFrom="center"
      maxWidth="md"
      footer={
        <div className="flex justify-end gap-3">
          <SmartButton type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </SmartButton>
          <SmartButton type="submit" form={formId} loading={saving}>
            {cost ? "Save" : "Add cost"}
          </SmartButton>
        </div>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="space-y-5 text-start">
        <p className="text-sm text-gray-600 dark:text-gray-400">
          What the business pays to run, such as hosting or the Apple Developer Program. The monthly total comes off
          proceeds to give profit.
        </p>

        <div>
          <label htmlFor={nameId} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Name
          </label>
          <input
            id={nameId}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Supabase Pro"
            autoComplete="off"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? `${nameId}-error` : undefined}
            className={inputClass}
          />
          {errors.name && (
            <p id={`${nameId}-error`} className="mt-1 text-sm text-red-600 dark:text-red-400" role="alert">
              {errors.name}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={amountId} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Amount in US dollars
          </label>
          <input
            id={amountId}
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="e.g. 25"
            aria-invalid={errors.amount ? true : undefined}
            aria-describedby={errors.amount ? `${amountId}-error` : undefined}
            className={inputClass}
          />
          {errors.amount && (
            <p id={`${amountId}-error`} className="mt-1 text-sm text-red-600 dark:text-red-400" role="alert">
              {errors.amount}
            </p>
          )}
        </div>

        <fieldset>
          <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">Billed</legend>
          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
            {PERIODS.map((p) => (
              <label key={p.value} className="inline-flex min-h-[24px] items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input
                  type="radio"
                  name={`${id}-period`}
                  value={p.value}
                  checked={period === p.value}
                  onChange={() => setPeriod(p.value)}
                  className="h-4 w-4 border-gray-300 text-sky-600 focus:ring-sky-500 dark:border-gray-600"
                />
                {p.label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{yearlyHint}</p>
        </fieldset>
      </form>
    </UnifiedModal>
  );
}
