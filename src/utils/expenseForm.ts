// The expense form (components/billing/ExpenseFormModal.tsx). The amount is what was paid,
// tax included, like every other amount in Billing; the tax is the part of it to claim back.

import { taxRateToApply, type GymConfig } from "../config/gymConfig";
import type { StoredExpense } from "./billingFilters";
import { getCurrencyDecimals, roundMoney, splitVat } from "./invoiceMath";

export const EXPENSE_STATUSES = ["pending", "approved", "rejected"] as const;
export type ExpenseFormStatus = (typeof EXPENSE_STATUSES)[number];
export const EXPENSE_STATUS_WORDS: Record<ExpenseFormStatus, string> = { pending: "billing.pending", approved: "billing.approved", rejected: "billing.rejected" };
/** Each with the word it is shown as. */
export const EXPENSE_PAYMENT_METHODS = { cash: "billing.cash", card: "billing.card", bank_transfer: "billing.bankTransfer", cheque: "billing.cheque", digital_wallet: "billing.digitalWallet" } as const;

export interface ExpenseForm {
  title: string;
  amount: string;
  date: string;
  category: string;
  method: string;
  vendor: string;
  description: string;
  status: ExpenseFormStatus;
  hasTax: boolean;
  tax: string;
  notes: string;
}

export interface ExpenseRow extends StoredExpense {
  payment_method?: string | null;
  vat_amount?: string | number | null;
  receipt_url?: string | null;
  internal_notes?: string | null;
  public_notes?: string | null;
}

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** The tax in an amount at the business's own rate, as the form suggests it. */
export function taxWithin(amount: string, config: GymConfig): string {
  const { vat } = splitVat(num(amount), taxRateToApply(config), true, config.currency);
  return vat > 0 ? vat.toFixed(getCurrencyDecimals(config.currency)) : "";
}

export const newExpenseForm = (today: string): ExpenseForm => ({
  title: "", amount: "", date: today, category: "", method: "", vendor: "", description: "", status: "approved", hasTax: false, tax: "", notes: "",
});

export function expenseFormOf(row: ExpenseRow): ExpenseForm {
  const tax = num(row.vat_amount);
  const title = row.title ?? "";
  const notes = [row.internal_notes, row.public_notes].map((note) => (note ?? "").trim()).filter(Boolean);
  return {
    title,
    amount: String(num(row.amount)),
    date: (row.date ?? row.created_at ?? "").slice(0, 10),
    category: row.category ?? "",
    method: row.payment_method ?? "",
    vendor: row.vendor ?? "",
    // The database repeats the title when there was no description.
    description: row.description === title ? "" : (row.description ?? ""),
    status: EXPENSE_STATUSES.find((status) => status === row.status) ?? (row.status === "cancelled" ? "rejected" : "pending"),
    hasTax: tax > 0,
    tax: tax > 0 ? String(tax) : "",
    notes: [...new Set(notes)].join("\n"),
  };
}

export type ExpenseFormErrors = Partial<Record<"title" | "amount" | "date" | "category" | "tax", string>>;

export function expenseFormErrors(form: ExpenseForm): ExpenseFormErrors {
  const errors: ExpenseFormErrors = {};
  if (!form.title.trim()) errors.title = "billing.requiredField";
  if (!(num(form.amount) > 0)) errors.amount = "billing.amountPositive";
  if (!form.date) errors.date = "billing.requiredField";
  if (!form.category) errors.category = "billing.requiredField";
  if (form.hasTax && (num(form.tax) < 0 || num(form.tax) >= Math.max(num(form.amount), 0.001))) errors.tax = "billing.form.taxTooMuch";
  return errors;
}

export function expenseRecord(form: ExpenseForm, config: GymConfig) {
  const decimals = getCurrencyDecimals(config.currency);
  return {
    title: form.title.trim(),
    amount: roundMoney(num(form.amount), decimals),
    date: form.date,
    category: form.category,
    payment_method: form.method || null,
    vendor: form.vendor.trim() || null,
    description: form.description.trim(),
    status: form.status,
    vat_amount: form.hasTax ? roundMoney(num(form.tax), decimals) : 0,
    internal_notes: form.notes.trim() || null,
    public_notes: null,
  };
}
