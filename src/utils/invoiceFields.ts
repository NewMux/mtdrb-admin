// What the invoices table accepts (its CHECK constraints), and what a stored invoice is
// called. The form that changes one is utils/invoiceForm.ts.

import type { InvoiceType } from "../types";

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
  /** What MTDRB Go writes its one line to. */
  items?: unknown;
  metadata?: Record<string, unknown> | null;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The number a customer sees on it; an invoice saved without one shows the start of its id. */
export const invoiceNumber = (row: Pick<StoredInvoice, "id" | "metadata">): string =>
  text(row.metadata?.invoice_number) || row.id.slice(0, 8).toUpperCase();

export const invoiceMember = (row: Pick<StoredInvoice, "members">): string =>
  `${row.members?.first_name ?? ""} ${row.members?.last_name ?? ""}`.trim() || row.members?.email || "";

/** A new invoice's number, in the shape the database gives a plan's invoice. */
export const newInvoiceNumber = (day: string): string =>
  `INV-${day.replace(/-/g, "")}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
