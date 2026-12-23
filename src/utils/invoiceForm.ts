// The one invoice form (components/billing/InvoiceFormModal.tsx): what it starts from,
// what it adds up to, what stops it from being saved, and the row it writes.

import { buildTaxBreakdown, taxRateToApply, type GymConfig } from "../config/gymConfig";
import type { InvoiceType } from "../types";
import type { Json } from "../types/supabase";
import { INVOICE_PAYMENT_METHODS, INVOICE_TYPES, invoiceNumber, newInvoiceNumber, type StoredInvoice } from "./invoiceFields";
import { computeInvoiceTotals, computeLineTotals, getCurrencyDecimals, roundMoney, type InvoiceLineInput, type VatSplit } from "./invoiceMath";
import { normalizeInvoiceStatus } from "./invoiceStatus";
import { shiftDay } from "./memberActivity";

/** "Overdue" is not a choice: an unpaid invoice is, from the day after it was due. */
export const INVOICE_FORM_STATUSES = ["pending", "paid", "draft", "cancelled"] as const;
export type InvoiceFormStatus = (typeof INVOICE_FORM_STATUSES)[number];
export type InvoicePaymentMethod = (typeof INVOICE_PAYMENT_METHODS)[number];

/** Days a customer has to pay, unless somebody says otherwise. */
const DAYS_TO_PAY = 7;

export interface InvoiceFormLine {
  id: string;
  description: string;
  quantity: string;
  price: string;
  /** Percent off, on lines that were saved with one. */
  discount: number;
  rate: number;
}

export interface InvoiceForm {
  memberId: string;
  number: string;
  type: InvoiceType;
  status: InvoiceFormStatus;
  issueDate: string;
  dueDate: string;
  paidDate: string;
  method: InvoicePaymentMethod | "";
  /** Part of it already paid, while the rest is owed. */
  paidSoFar: string;
  currency: string;
  /** The prices typed already have the tax in them. */
  includesTax: boolean;
  lines: InvoiceFormLine[];
  /** For the team: no customer is ever shown it. */
  notes: string;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const day = (value: string | null | undefined): string => (value ?? "").slice(0, 10);

export const blankLine = (rate: number): InvoiceFormLine => ({ id: crypto.randomUUID(), description: "", quantity: "1", price: "", discount: 0, rate });

export function newInvoiceForm(config: GymConfig, today: string, type: InvoiceType): InvoiceForm {
  return {
    memberId: "",
    number: newInvoiceNumber(today),
    type,
    status: "pending",
    issueDate: today,
    dueDate: shiftDay(today, DAYS_TO_PAY),
    paidDate: "",
    method: "",
    paidSoFar: "",
    currency: config.currency,
    includesTax: config.tax.pricesIncludeTax,
    lines: [blankLine(taxRateToApply(config))],
    notes: "",
  };
}

/** The tax rate a line was charged at, when it does not say: the gym's own if that explains the amount. */
function rateOf(net: number, vat: number, gymRate: number): number {
  if (net <= 0 || vat <= 0) return 0;
  if (Math.abs((net * gymRate) / 100 - vat) < 0.01) return gymRate;
  return Math.round((vat / net) * 100_000) / 1000;
}

interface StoredLine {
  id?: string;
  description?: string;
  quantity?: number | string;
  unit_price?: number | string;
  vat_rate?: number;
  discount_percentage?: number;
}

const linesOf = (row: StoredInvoice): StoredLine[] => {
  const stored = [row.line_items, row.items].find((lines) => Array.isArray(lines) && lines.length > 0) as StoredLine[] | undefined;
  // Saved as a single amount: its title and that amount are the only line.
  return stored ?? [{ description: text(row.metadata?.title) || text(row.metadata?.notes) || invoiceNumber(row), unit_price: num(row.amount) }];
};

/** A stored invoice in the form, with everything it holds: saving writes every field back. */
export function invoiceFormOf(row: StoredInvoice, config: GymConfig): InvoiceForm {
  const status = normalizeInvoiceStatus(row.status);
  const rate = rateOf(num(row.amount), num(row.vat_total), taxRateToApply(config));
  const currency = row.currency || config.currency;
  const includesTax = row.metadata?.prices_include_tax === true;
  const paid = num(row.paid_amount);
  // Older invoices kept a note in two more places.
  const notes = [row.metadata?.notes, row.metadata?.internal_notes, row.metadata?.public_notes].map((note) => text(note).trim()).filter(Boolean);
  return {
    memberId: row.member_id ?? row.members?.id ?? "",
    number: invoiceNumber(row),
    type: INVOICE_TYPES.find((type) => type === row.type) ?? "other",
    status: status === "overdue" ? "pending" : status,
    issueDate: day(row.issue_date) || day(row.created_at),
    dueDate: day(row.due_date),
    paidDate: day(row.paid_date),
    method: INVOICE_PAYMENT_METHODS.find((method) => method === row.payment_method) ?? "",
    paidSoFar: status !== "paid" && paid > 0 ? String(paid) : "",
    currency,
    includesTax,
    lines: linesOf(row).map((line, i) => {
      const lineRate = line.vat_rate ?? rate;
      const price = num(line.unit_price) * (includesTax ? 1 + lineRate / 100 : 1);
      return {
        id: line.id || String(i + 1),
        description: line.description ?? "",
        quantity: String(line.quantity ?? 1),
        price: String(roundMoney(price, getCurrencyDecimals(currency))),
        discount: line.discount_percentage ?? 0,
        rate: lineRate,
      };
    }),
    notes: [...new Set(notes)].join("\n"),
  };
}

const lineInput = (line: InvoiceFormLine, form: Pick<InvoiceForm, "includesTax">): InvoiceLineInput => ({
  quantity: num(line.quantity),
  unitPrice: num(line.price),
  discountPercent: line.discount,
  vatRatePercent: line.rate,
  includesTax: form.includesTax,
});

export const lineTotal = (line: InvoiceFormLine, form: InvoiceForm): number => computeLineTotals(lineInput(line, form), form.currency).gross;

export const invoiceFormTotals = (form: InvoiceForm): VatSplit => computeInvoiceTotals(form.lines.map((line) => lineInput(line, form)), form.currency);

/** How the tax splits between the business's taxes, for the screen and the row. */
export function invoiceTaxLines(form: InvoiceForm, config: GymConfig) {
  const { net, vat } = invoiceFormTotals(form);
  // If every taxed line uses the same rate, that is the rate charged. If they differ, the
  // effective one is used: it is not the business's own, so the tax stays on one line.
  const rates = [...new Set(form.lines.filter((line) => line.rate > 0 && lineTotal(line, form) > 0).map((line) => line.rate))];
  const rate = rates.length === 1 ? rates[0] : net > 0 ? Math.round((vat / net) * 10_000) / 100 : 0;
  return buildTaxBreakdown(config, vat, rate, form.currency) ?? [];
}

export interface InvoiceFormErrors {
  member?: string;
  issueDate?: string;
  dueDate?: string;
  paidDate?: string;
  method?: string;
  paidSoFar?: string;
  lines: Array<{ description?: string; quantity?: string; price?: string }>;
}

/** What stops it from being saved, as the words' keys. */
export function invoiceFormErrors(form: InvoiceForm, today: string): InvoiceFormErrors {
  const { gross } = invoiceFormTotals(form);
  const errors: InvoiceFormErrors = {
    lines: form.lines.map((line) => ({
      ...(line.description.trim() ? {} : { description: "billing.requiredField" }),
      ...(num(line.quantity) > 0 ? {} : { quantity: "billing.form.quantityNeeded" }),
      ...(line.price.trim() && num(line.price) >= 0 ? {} : { price: "billing.form.priceNeeded" }),
    })),
  };
  if (!form.memberId) errors.member = "billing.requiredField";
  if (!form.issueDate) errors.issueDate = "billing.requiredField";
  if (!form.dueDate) errors.dueDate = "billing.requiredField";
  else if (form.dueDate < form.issueDate) errors.dueDate = "billing.form.dueTooEarly";
  if (form.status === "paid") {
    if (!form.paidDate) errors.paidDate = "billing.requiredField";
    else if (form.paidDate > today) errors.paidDate = "billing.form.paidInFuture";
    if (!form.method) errors.method = "billing.requiredField";
  }
  if (form.status === "pending" && form.paidSoFar.trim()) {
    if (num(form.paidSoFar) < 0) errors.paidSoFar = "billing.form.priceNeeded";
    else if (num(form.paidSoFar) >= gross && gross > 0) errors.paidSoFar = "billing.form.paidInFull";
  }
  return errors;
}

export const hasInvoiceFormErrors = ({ lines, ...rest }: InvoiceFormErrors): boolean =>
  Object.values(rest).some(Boolean) || lines.some((line) => Object.keys(line).length > 0);

/** The row to write. `stored` is what an invoice being changed already had. */
export function invoiceRecord(form: InvoiceForm, config: GymConfig, file: string | null, stored?: StoredInvoice, userId?: string) {
  const { net, vat, gross } = invoiceFormTotals(form);
  const kept = Object.fromEntries(
    Object.entries(stored?.metadata ?? {}).filter(([key]) => !["internal_notes", "public_notes", "subtotal", "discount_total"].includes(key)),
  );
  const title = form.lines[0]?.description.trim() ?? "";
  return {
    member_id: form.memberId,
    type: form.type,
    status: form.status,
    issue_date: form.issueDate,
    due_date: form.dueDate,
    paid_date: form.status === "paid" ? form.paidDate : null,
    payment_method: form.method || null,
    paid_amount: form.status === "paid" ? gross : num(form.paidSoFar),
    currency: form.currency,
    amount: net,
    vat_total: vat,
    total: gross,
    tax_breakdown: (vat > 0 ? invoiceTaxLines(form, config) : null) as unknown as Json,
    line_items: form.lines.map((line) => ({
      id: line.id,
      description: line.description.trim(),
      quantity: num(line.quantity),
      // Always before tax, in full: rounding it here would lose money on three of them.
      unit_price: form.includesTax ? roundMoney(num(line.price) / (1 + line.rate / 100), 6) : num(line.price),
      vat_rate: line.rate,
      discount_percentage: line.discount,
      total: lineTotal(line, form),
    })) as unknown as Json,
    metadata: {
      ...kept,
      invoice_number: form.number.trim() || newInvoiceNumber(form.issueDate),
      // What MTDRB Go calls it. A plan's invoice goes by the plan's name instead.
      ...(!stored || kept.title ? { title } : {}),
      notes: form.notes.trim() || null,
      invoice_url: file,
      prices_include_tax: form.includesTax,
      ...(stored ? {} : { created_by: userId ?? null, country_code: config.country || null }),
    } as Record<string, unknown>,
  };
}
