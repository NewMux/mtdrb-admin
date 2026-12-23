import * as React from "react";
import { useTranslation } from "react-i18next";
import { FiPlus, FiTrash2 } from "react-icons/fi";
import { saveInvoice } from "../../api/saveBilling";
import { taxRateToApply } from "../../config/gymConfig";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useBusinessKind } from "../../hooks/useBusinessKind";
import { useBusinessToday } from "../../hooks/useBusinessToday";
import { billingFigures } from "../../utils/billingFilters";
import { INVOICE_PAYMENT_METHODS, INVOICE_TYPES, type StoredInvoice } from "../../utils/invoiceFields";
import {
  INVOICE_FORM_STATUSES,
  blankLine,
  hasInvoiceFormErrors,
  invoiceFormErrors,
  invoiceFormOf,
  invoiceFormTotals,
  invoiceRecord,
  invoiceTaxLines,
  lineTotal,
  newInvoiceForm,
  type InvoiceForm,
  type InvoiceFormLine,
} from "../../utils/invoiceForm";
import { getCurrencyDecimals } from "../../utils/invoiceMath";
import { formatMoney } from "../../utils/formatMoney";
import { formatNumber } from "../members/goalFormat";
import { AppleInput, AppleSelect, AppleTextarea, AppleToggle } from "../AppleStyleModal";
import { AttachmentField, type Attachment } from "../ui/AttachmentField";
import { SmartButton } from "../ui/DesignSystem";
import { UnifiedModal } from "../ui/UnifiedModal";

interface InvoiceFormModalProps {
  /** The invoice to show or change; nothing for a new one. */
  invoice?: StoredInvoice;
  /** Every invoice of the business, for what a customer still owes. */
  invoices: StoredInvoice[];
  clients: ReadonlyArray<{ id: string; name: string }>;
  /** Shows the invoice without letting anything on it be changed. */
  readOnly?: boolean;
  onClose: () => void;
  onSaved: () => void;
}

const HEADING = "text-base font-semibold text-gray-900 dark:text-white";
const MUTED = "text-sm text-gray-600 dark:text-gray-400";
const STATUS_LABEL = { pending: "billing.unpaid", paid: "billing.paid", draft: "billing.draft", cancelled: "billing.cancelled" } as const;

/** One form for an invoice: a new one, a change to one, or just a look at it. */
export default function InvoiceFormModal({ invoice, invoices, clients, readOnly = false, onClose, onSaved }: InvoiceFormModalProps) {
  const { t, i18n } = useTranslation();
  const { tenantId, user } = useAuth();
  const { isTrainer } = useBusinessKind();
  const { config } = useGymConfig();
  const today = useBusinessToday();
  const gymRate = taxRateToApply(config);

  const [start] = React.useState<InvoiceForm>(() => (invoice ? invoiceFormOf(invoice, config) : newInvoiceForm(config, today, isTrainer ? "personal_training" : "membership")));
  const [form, setForm] = React.useState(start);
  const before = typeof invoice?.metadata?.invoice_url === "string" ? invoice.metadata.invoice_url || null : null;
  const [attachment, setAttachment] = React.useState<Attachment>({ stored: before, file: null });
  const [checked, setChecked] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  const change = (next: Partial<InvoiceForm>) => setForm((prev) => ({ ...prev, ...next }));
  const changeLine = (id: string, next: Partial<InvoiceFormLine>) => setForm((prev) => ({ ...prev, lines: prev.lines.map((line) => (line.id === id ? { ...line, ...next } : line)) }));

  const money = (value: number) => formatMoney(value, form.currency, i18n.language);
  const step = 10 ** -getCurrencyDecimals(form.currency);
  const totals = invoiceFormTotals(form);
  const taxLines = invoiceTaxLines(form, config);
  const errors = invoiceFormErrors(form, today);
  const said = (key?: string) => (checked && key ? t(key) : "");
  const charged = gymRate > 0 || form.lines.some((line) => line.rate > 0);
  const owed = React.useMemo(
    () => billingFigures(invoices.filter((row) => row.member_id === form.memberId && row.id !== invoice?.id), [], today),
    [invoices, form.memberId, invoice?.id, today],
  );
  const left = form.status === "pending" && Number(form.paidSoFar) > 0 ? totals.gross - Number(form.paidSoFar) : 0;

  const close = () => {
    if (saving) return;
    const changed = !readOnly && (JSON.stringify(form) !== JSON.stringify(start) || attachment.file !== null || attachment.stored !== before);
    if (!changed || window.confirm(t("billing.unsavedConfirm"))) onClose();
  };

  const save = async () => {
    setChecked(true);
    if (readOnly || saving || !tenantId || hasInvoiceFormErrors(errors)) return;
    setSaving(true);
    setFailed(false);
    try {
      await saveInvoice({ tenantId, id: invoice?.id, attachment, before }, (path) => invoiceRecord(form, config, path, invoice, user?.id));
      onSaved();
    } catch (error) {
      console.error("Error saving invoice:", error);
      setFailed(true);
      setSaving(false);
    }
  };

  return (
    <UnifiedModal
      isOpen
      onClose={close}
      title={t(readOnly ? "billing.viewInvoice" : invoice ? "billing.editInvoice" : "billing.addInvoiceTitle")}
      subtitle={form.number}
      maxWidth="4xl"
      footer={
        <>
          <SmartButton variant="secondary" onClick={close} disabled={saving}>
            {t(readOnly ? "common.close" : "common.cancel")}
          </SmartButton>
          {!readOnly && (
            <SmartButton variant="primary" onClick={() => void save()} loading={saving}>
              {t(invoice ? "billing.saveInvoice" : "billing.addInvoice")}
            </SmartButton>
          )}
        </>
      }
    >
      <form
        noValidate
        className="space-y-8 text-start"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={readOnly} className="min-w-0 space-y-8">
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <AppleSelect label={t("billing.client")} required value={form.memberId} error={said(errors.member)} onChange={(e) => change({ memberId: e.target.value })}>
                <option value="">{t("billing.selectClient")}</option>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </AppleSelect>
              {owed.unpaid > 0 && (
                <p className={`mt-1 ${MUTED}`}>
                  {t(owed.overdue > 0 ? "billing.form.owesOverdue" : "billing.form.owes", { value: money(owed.unpaid), overdue: money(owed.overdue) })}
                </p>
              )}
            </div>
            <AppleInput label={t("billing.invoiceNumber")} maxLength={60} value={form.number} onChange={(e) => change({ number: e.target.value })} />
            <AppleSelect label={t("billing.type")} value={form.type} onChange={(e) => change({ type: INVOICE_TYPES.find((type) => type === e.target.value) ?? "other" })}>
              {INVOICE_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`billing.invoiceTypes.${type}`)}
                </option>
              ))}
            </AppleSelect>
            <div className="grid grid-cols-2 gap-4">
              <AppleInput label={t("billing.issueDate")} type="date" required value={form.issueDate} error={said(errors.issueDate)} onChange={(e) => change({ issueDate: e.target.value })} />
              <AppleInput label={t("billing.dueDate")} type="date" required min={form.issueDate} value={form.dueDate} error={said(errors.dueDate)} onChange={(e) => change({ dueDate: e.target.value })} />
            </div>
          </section>

          <section className="space-y-3">
            <h3 className={HEADING}>{t("billing.lineItems")}</h3>
            {form.lines.map((line, i) => {
              const wrong = errors.lines[i];
              const rates = [...new Set([0, gymRate, line.rate])].sort((a, b) => a - b);
              return (
                <div key={line.id} className="grid grid-cols-2 gap-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700 sm:grid-cols-12">
                  <div className="col-span-2 sm:col-span-12 lg:col-span-4">
                    <AppleInput label={t("billing.itemDescription")} required maxLength={200} value={line.description} error={said(wrong.description)} onChange={(e) => changeLine(line.id, { description: e.target.value })} />
                  </div>
                  <div className="sm:col-span-3 lg:col-span-2">
                    <AppleInput label={t("billing.quantity")} type="number" min={0} step="any" value={line.quantity} error={said(wrong.quantity)} onChange={(e) => changeLine(line.id, { quantity: e.target.value })} />
                  </div>
                  <div className="sm:col-span-3 lg:col-span-2">
                    <AppleInput label={t("billing.unitPrice")} type="number" inputMode="decimal" min={0} step={step} required value={line.price} error={said(wrong.price)} onChange={(e) => changeLine(line.id, { price: e.target.value })} />
                  </div>
                  {charged && (
                    <div className="sm:col-span-3 lg:col-span-2">
                      <AppleSelect label={config.tax.name || t("billing.vatRate")} value={line.rate} onChange={(e) => changeLine(line.id, { rate: Number(e.target.value) })}>
                        {rates.map((rate) => (
                          <option key={rate} value={rate}>
                            {rate === 0 ? t("billing.form.noTax") : `${formatNumber(rate, i18n.language, 3)}%`}
                          </option>
                        ))}
                      </AppleSelect>
                    </div>
                  )}
                  <div className="flex items-end justify-between gap-2 sm:col-span-3 lg:col-span-2">
                    <p className="py-1.5 text-sm font-medium text-gray-900 dark:text-white">
                      <span className="block text-sm font-normal text-gray-700 dark:text-gray-300">{t("billing.total")}</span>
                      {money(lineTotal(line, form))}
                      {line.discount > 0 && <span className={`block ${MUTED}`}>{t("billing.form.discount", { percent: formatNumber(line.discount, i18n.language, 2) })}</span>}
                    </p>
                    {!readOnly && form.lines.length > 1 && (
                      <button
                        type="button"
                        aria-label={t("billing.form.removeLine", { name: line.description || String(i + 1) })}
                        onClick={() => change({ lines: form.lines.filter((other) => other.id !== line.id) })}
                        className="rounded-md p-2 text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                      >
                        <FiTrash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {!readOnly && (
              <SmartButton variant="secondary" size="sm" icon={<FiPlus className="h-4 w-4" />} onClick={() => change({ lines: [...form.lines, blankLine(gymRate)] })}>
                {t("billing.addItem")}
              </SmartButton>
            )}
          </section>

          <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="space-y-4">
              {charged && !readOnly && <AppleToggle label={t("billing.form.includesTax", { tax: config.tax.name })} checked={form.includesTax} onChange={(includesTax) => change({ includesTax })} />}
              <AppleSelect
                label={t("billing.status")}
                value={form.status}
                onChange={(e) => {
                  const status = INVOICE_FORM_STATUSES.find((s) => s === e.target.value) ?? "pending";
                  change({ status, paidDate: status === "paid" ? form.paidDate || today : form.paidDate });
                }}
              >
                {INVOICE_FORM_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(STATUS_LABEL[status])}
                  </option>
                ))}
              </AppleSelect>
              <AppleSelect
                label={t("billing.paymentMethod")}
                required={form.status === "paid"}
                value={form.method}
                error={said(errors.method)}
                onChange={(e) => change({ method: INVOICE_PAYMENT_METHODS.find((m) => m === e.target.value) ?? "" })}
              >
                <option value="">{t("billing.form.notSaid")}</option>
                {INVOICE_PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {t(`billing.paymentMethods.${method}`)}
                  </option>
                ))}
              </AppleSelect>
              {form.status === "paid" && (
                <AppleInput label={t("billing.form.paidOn")} type="date" required max={today} value={form.paidDate} error={said(errors.paidDate)} onChange={(e) => change({ paidDate: e.target.value })} />
              )}
              {form.status === "pending" && (
                <AppleInput label={t("billing.form.paidSoFar")} type="number" inputMode="decimal" min={0} step={step} value={form.paidSoFar} error={said(errors.paidSoFar)} onChange={(e) => change({ paidSoFar: e.target.value })} />
              )}
            </div>
            <dl className="h-fit space-y-2 rounded-lg bg-gray-50 p-4 text-sm text-gray-900 dark:bg-gray-800 dark:text-white">
              {[
                { key: "net", label: t("billing.form.beforeTax"), value: totals.net },
                ...taxLines.map((line) => ({ key: line.name, label: `${line.name} (${formatNumber(line.rate, i18n.language, 3)}%)`, value: line.amount })),
              ]
                .slice(taxLines.length > 0 ? 0 : 1)
                .map((row) => (
                  <div key={row.key} className="flex justify-between gap-4">
                    <dt className="text-gray-600 dark:text-gray-400">{row.label}</dt>
                    <dd>{money(row.value)}</dd>
                  </div>
                ))}
              <div className="flex justify-between gap-4 text-base font-semibold">
                <dt>{t("billing.total")}</dt>
                <dd data-testid="invoice-total">{money(totals.gross)}</dd>
              </div>
              {left > 0 && (
                <div className="flex justify-between gap-4">
                  <dt className="text-gray-600 dark:text-gray-400">{t("billing.form.left")}</dt>
                  <dd>{money(left)}</dd>
                </div>
              )}
            </dl>
          </section>

          <section>
            <AppleTextarea label={t("billing.notes")} rows={3} maxLength={2000} value={form.notes} onChange={(e) => change({ notes: e.target.value })} />
            <p className={`mt-1 ${MUTED}`}>{t("billing.form.notesHint")}</p>
          </section>
          {/* So Enter saves, as it does in any form. */}
          <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
        </fieldset>

        {/* Outside the fieldset: the file can be opened while the invoice is only being read. */}
        <AttachmentField bucket="invoice-files" label={t("billing.form.invoiceFile")} value={attachment} onChange={setAttachment} readOnly={readOnly} />

        {(failed || (checked && hasInvoiceFormErrors(errors))) && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {t(failed ? "toasts.invoiceSaveFailed" : "billing.form.fixFirst")}
          </p>
        )}
      </form>
    </UnifiedModal>
  );
}
