import * as React from "react";
import { useTranslation } from "react-i18next";
import { saveExpense } from "../../api/saveBilling";
import { BUILT_IN_EXPENSE_CATEGORIES, expenseCategoryKey } from "../../config/expenseCategories";
import { taxRateToApply } from "../../config/gymConfig";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useBusinessToday } from "../../hooks/useBusinessToday";
import {
  EXPENSE_PAYMENT_METHODS,
  EXPENSE_STATUSES,
  EXPENSE_STATUS_WORDS,
  expenseFormErrors,
  expenseFormOf,
  expenseRecord,
  newExpenseForm,
  taxWithin,
  type ExpenseForm,
  type ExpenseRow,
} from "../../utils/expenseForm";
import { getCurrencyDecimals } from "../../utils/invoiceMath";
import { AppleInput, AppleSelect, AppleTextarea, AppleToggle } from "../AppleStyleModal";
import { AttachmentField, type Attachment } from "../ui/AttachmentField";
import { SmartButton } from "../ui/DesignSystem";
import { UnifiedModal } from "../ui/UnifiedModal";

interface ExpenseFormModalProps {
  /** The expense to show or change; nothing for a new one. */
  expense?: ExpenseRow;
  /** Shows the expense without letting anything on it be changed. */
  readOnly?: boolean;
  onClose: () => void;
  onSaved: () => void;
}

/** One form for an expense: a new one, a change to one, or just a look at it. */
export default function ExpenseFormModal({ expense, readOnly = false, onClose, onSaved }: ExpenseFormModalProps) {
  const { t } = useTranslation();
  const { tenantId, user } = useAuth();
  const { config } = useGymConfig();
  const today = useBusinessToday();

  const [start] = React.useState<ExpenseForm>(() => (expense ? expenseFormOf(expense) : newExpenseForm(today)));
  const [form, setForm] = React.useState(start);
  const before = expense?.receipt_url || null;
  const [attachment, setAttachment] = React.useState<Attachment>({ stored: before, file: null });
  const [checked, setChecked] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  const change = (next: Partial<ExpenseForm>) => setForm((prev) => ({ ...prev, ...next }));
  const errors = expenseFormErrors(form);
  const wrong = Object.values(errors).some(Boolean);
  const said = (key?: string) => (checked && key ? t(key) : "");
  const step = 10 ** -getCurrencyDecimals(config.currency);
  const categories = [...new Set([...BUILT_IN_EXPENSE_CATEGORIES.filter((c) => c !== "Other"), ...config.expenseCategories, "Other", ...(form.category ? [form.category] : [])])];

  const close = () => {
    if (saving) return;
    const changed = !readOnly && (JSON.stringify(form) !== JSON.stringify(start) || attachment.file !== null || attachment.stored !== before);
    if (!changed || window.confirm(t("billing.unsavedConfirm"))) onClose();
  };

  const save = async () => {
    setChecked(true);
    if (readOnly || saving || !tenantId || wrong) return;
    setSaving(true);
    setFailed(false);
    try {
      const by = expense ? { updated_by: user?.id } : { created_by: user?.id, country_code: config.country || null };
      await saveExpense({ tenantId, id: expense?.id, attachment, before }, { ...expenseRecord(form, config), ...by });
      onSaved();
    } catch (error) {
      console.error("Error saving expense:", error);
      setFailed(true);
      setSaving(false);
    }
  };

  return (
    <UnifiedModal
      isOpen
      onClose={close}
      title={t(readOnly ? "billing.viewExpense" : expense ? "billing.editExpense" : "billing.addExpenseTitle")}
      maxWidth="3xl"
      footer={
        <>
          <SmartButton variant="secondary" onClick={close} disabled={saving}>
            {t(readOnly ? "common.close" : "common.cancel")}
          </SmartButton>
          {!readOnly && (
            <SmartButton variant="primary" onClick={() => void save()} loading={saving}>
              {t(expense ? "billing.updateExpense" : "billing.addExpense")}
            </SmartButton>
          )}
        </>
      }
    >
      <form
        noValidate
        className="space-y-6 text-start"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={readOnly} className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
          <AppleInput label={t("billing.form.expenseTitle")} required maxLength={100} value={form.title} error={said(errors.title)} onChange={(e) => change({ title: e.target.value })} />
          <AppleInput
            label={`${t("billing.form.amountPaid")} (${config.currency})`}
            type="number"
            inputMode="decimal"
            min={0}
            step={step}
            required
            value={form.amount}
            error={said(errors.amount)}
            onChange={(e) => change({ amount: e.target.value, ...(form.hasTax ? { tax: taxWithin(e.target.value, config) } : {}) })}
          />
          <AppleSelect label={t("billing.category")} required value={form.category} error={said(errors.category)} onChange={(e) => change({ category: e.target.value })}>
            <option value="">{t("billing.selectCategory")}</option>
            {categories.map((category) => {
              const key = expenseCategoryKey(category);
              return (
                <option key={category} value={category}>
                  {key ? t(key) : category}
                </option>
              );
            })}
          </AppleSelect>
          <AppleInput label={t("billing.date")} type="date" required value={form.date} error={said(errors.date)} onChange={(e) => change({ date: e.target.value })} />
          <AppleInput label={t("billing.vendor")} maxLength={200} value={form.vendor} onChange={(e) => change({ vendor: e.target.value })} />
          <AppleSelect label={t("billing.paymentMethod")} value={form.method} onChange={(e) => change({ method: e.target.value })}>
            <option value="">{t("billing.form.notSaid")}</option>
            {Object.entries(EXPENSE_PAYMENT_METHODS).map(([method, key]) => (
              <option key={method} value={method}>
                {t(key)}
              </option>
            ))}
          </AppleSelect>
          <AppleSelect label={t("billing.status")} value={form.status} onChange={(e) => change({ status: EXPENSE_STATUSES.find((s) => s === e.target.value) ?? "pending" })}>
            {EXPENSE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(EXPENSE_STATUS_WORDS[status])}
              </option>
            ))}
          </AppleSelect>
          {(taxRateToApply(config) > 0 || form.hasTax) && (
            <div className="space-y-3">
              <AppleToggle
                label={t("billing.form.hasTax", { tax: config.tax.name })}
                checked={form.hasTax}
                onChange={(hasTax) => change({ hasTax, tax: hasTax ? form.tax || taxWithin(form.amount, config) : "" })}
              />
              {form.hasTax && (
                <AppleInput label={t("billing.form.taxPaid", { tax: config.tax.name })} type="number" inputMode="decimal" min={0} step={step} value={form.tax} error={said(errors.tax)} onChange={(e) => change({ tax: e.target.value })} />
              )}
            </div>
          )}
          <div className="md:col-span-2">
            <AppleTextarea label={t("billing.description")} rows={2} maxLength={2000} value={form.description} onChange={(e) => change({ description: e.target.value })} />
          </div>
          <div className="md:col-span-2">
            <AppleTextarea label={t("billing.notes")} rows={2} maxLength={2000} value={form.notes} onChange={(e) => change({ notes: e.target.value })} />
          </div>
          <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
        </fieldset>

        {/* Outside the fieldset: the receipt can be opened while the expense is only being read. */}
        <AttachmentField bucket="expense-receipts" label={t("billing.form.receipt")} value={attachment} onChange={setAttachment} readOnly={readOnly} />

        {(failed || (checked && wrong)) && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {t(failed ? "toasts.expenseSaveFailed" : "billing.form.fixFirst")}
          </p>
        )}
      </form>
    </UnifiedModal>
  );
}
