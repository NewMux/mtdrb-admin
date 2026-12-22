// What the invoices table accepts (its CHECK constraints), and turning a stored invoice
// into what the edit form works on.

import type { Invoice, InvoiceType, LineItem } from "../types";
import { normalizeInvoiceStatus } from "./invoiceStatus";

export const INVOICE_TYPES = ["membership", "personal_training", "class", "product", "other"] as const satisfies readonly InvoiceType[];
export const INVOICE_PAYMENT_METHODS = ["cash", "card", "bank_transfer", "online", "other"] as const;

export interface StoredInvoice {
  id: string;
  members?: { id?: string; first_name?: string | null; last_name?: string | null; email?: string | null } | null;
  member_id?: string | null;
  type?: string | null;
  amount?: string | number | null;
  total?: string | number | null;
  vat_total?: string | number | null;
  paid_amount?: string | number | null;
  status?: string | null;
  currency?: string | null;
  payment_method?: string | null;
  issue_date?: string | null;
  due_date?: string | null;
  paid_date?: string | null;
  created_at?: string | null;
  line_items?: unknown;
  metadata?: Record<string, unknown> | null;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** The number a customer sees on it; an invoice saved without one shows the start of its id. */
export const invoiceNumber = (row: Pick<StoredInvoice, "id" | "metadata">): string =>
  text(row.metadata?.invoice_number) || row.id.slice(0, 8).toUpperCase();

export const invoiceMember = (row: Pick<StoredInvoice, "members">): string =>
  `${row.members?.first_name ?? ""} ${row.members?.last_name ?? ""}`.trim() || row.members?.email || "";

/** A new invoice's number, in the shape the database gives a plan's invoice. */
export const newInvoiceNumber = (day: string): string =>
  `INV-${day.replace(/-/g, "")}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

/** The tax rate a line was charged at, when it does not say: the gym's own if that explains the amount. */
function rateOf(net: number, vat: number, gymRate: number): number {
  if (net <= 0 || vat <= 0) return 0;
  if (Math.abs((net * gymRate) / 100 - vat) < 0.01) return gymRate;
  return Math.round((vat / net) * 100_000) / 1000;
}

/**
 * The invoice as the edit form takes it, with everything it holds. Saving writes every
 * field back, so one left out here would be lost. An invoice saved as a single amount
 * has no lines: its title and amount become the only one.
 */
export function toEditableInvoice(row: StoredInvoice, gymRate: number): Invoice {
  const stored = Array.isArray(row.line_items) ? (row.line_items as Array<Partial<LineItem>>) : [];
  const net = num(row.amount);
  const rate = rateOf(net, num(row.vat_total), gymRate);
  const lines = stored.length > 0 ? stored : [{ description: text(row.metadata?.title) || text(row.metadata?.notes) || invoiceNumber(row), unit_price: net }];
  const memberId = row.member_id ?? row.members?.id;
  return {
    id: row.id,
    invoice_number: invoiceNumber(row),
    type: INVOICE_TYPES.find((type) => type === row.type) ?? "other",
    status: normalizeInvoiceStatus(row.status),
    issue_date: row.issue_date ?? undefined,
    due_date: row.due_date ?? undefined,
    created_at: row.created_at ?? undefined,
    payment_method: INVOICE_PAYMENT_METHODS.find((method) => method === row.payment_method),
    paid_amount: num(row.paid_amount),
    currency: row.currency ?? undefined,
    notes: text(row.metadata?.notes),
    amount: net,
    total: row.total == null ? undefined : num(row.total),
    member: memberId ? { id: memberId, name: invoiceMember(row), email: row.members?.email ?? "", phone: "" } : undefined,
    metadata: row.metadata ?? undefined,
    line_items: lines.map((line, i) => ({
      id: line.id || String(i + 1),
      description: line.description ?? "",
      quantity: line.quantity ?? 1,
      unit_price: num(line.unit_price),
      vat_rate: line.vat_rate ?? rate,
      discount_percentage: line.discount_percentage ?? 0,
      total: num(line.total),
    })),
  };
}
