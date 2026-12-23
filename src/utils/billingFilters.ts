// What Billing shows: which invoices and expenses the search and filters keep, and the
// figures at the top. Days are YYYY-MM-DD in the gym's own calendar.

import { invoiceMember, invoiceNumber, type StoredInvoice } from "./invoiceFields";
import { resolveInvoiceGrossAmount } from "./invoiceMath";
import { normalizeInvoiceStatus, type CanonicalInvoiceStatus } from "./invoiceStatus";

export interface StoredExpense {
  id: string;
  title?: string | null;
  description?: string | null;
  category?: string | null;
  vendor?: string | null;
  amount?: string | number | null;
  status?: string | null;
  date?: string | null;
  created_at?: string | null;
}

export interface BillingFilters {
  search: string;
  /** Invoices only: an expense has other statuses. */
  status: CanonicalInvoiceStatus | "all";
  from: string;
  to: string;
  min: string;
  max: string;
}

export const NO_BILLING_FILTERS: BillingFilters = { search: "", status: "all", from: "", to: "", min: "", max: "" };

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** An unpaid invoice is overdue from the day after it was due, whether or not anyone marked it. */
export function invoiceStatusOn(row: Pick<StoredInvoice, "status" | "due_date">, today: string): CanonicalInvoiceStatus {
  const status = normalizeInvoiceStatus(row.status);
  return status === "pending" && row.due_date && row.due_date.slice(0, 10) < today ? "overdue" : status;
}

/** What is still to be paid on it: nothing on one that is paid, a draft or cancelled. */
export function amountOwed(row: Pick<StoredInvoice, "status" | "due_date" | "total" | "amount" | "paid_amount">): number {
  const status = normalizeInvoiceStatus(row.status);
  return status === "pending" || status === "overdue" ? Math.max(0, resolveInvoiceGrossAmount(row) - num(row.paid_amount)) : 0;
}

export const invoiceDay = (row: StoredInvoice): string => (row.issue_date ?? row.created_at ?? "").slice(0, 10);
/** Money spent, or about to be: not one that was turned down or called off. */
export const countsAsExpense = (row: Pick<StoredExpense, "status">): boolean => row.status !== "rejected" && row.status !== "cancelled";
export const expenseDay = (row: Pick<StoredExpense, "date" | "created_at">): string => (row.date ?? row.created_at ?? "").slice(0, 10);

const inRange = (day: string, amount: number, f: BillingFilters): boolean =>
  (!f.from || day >= f.from) && (!f.to || day <= f.to) && (f.min.trim() === "" || amount >= num(f.min)) && (f.max.trim() === "" || amount <= num(f.max));

const matches = (search: string, fields: Array<string | null | undefined>): boolean => {
  const wanted = search.trim().toLocaleLowerCase();
  return !wanted || fields.some((field) => field?.toLocaleLowerCase().includes(wanted));
};

/** Newest first. */
export function filterInvoices<T extends StoredInvoice>(rows: T[], f: BillingFilters, today: string): T[] {
  return rows
    .filter(
      (row) =>
        (f.status === "all" || invoiceStatusOn(row, today) === f.status) &&
        inRange(invoiceDay(row), resolveInvoiceGrossAmount(row), f) &&
        matches(f.search, [invoiceNumber(row), invoiceMember(row), typeof row.metadata?.title === "string" ? row.metadata.title : ""]),
    )
    .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
}

/** Newest first. `label` is the category as the screen shows it, so it can be searched for too. */
export function filterExpenses<T extends StoredExpense>(rows: T[], f: BillingFilters, label: (category: string) => string = (c) => c): T[] {
  return rows
    .filter(
      (row) =>
        inRange(expenseDay(row), num(row.amount), f) &&
        matches(f.search, [row.title, row.description, row.vendor, row.category, row.category ? label(row.category) : ""]),
    )
    .sort((a, b) => expenseDay(b).localeCompare(expenseDay(a)));
}

export interface MonthFigure {
  total: number;
  month: number;
  /** This month against last month, in percent; null when last month had nothing to compare with. */
  change: number | null;
}

export interface BillingFigures {
  revenue: MonthFigure;
  invoices: MonthFigure;
  expenses: MonthFigure;
  unpaid: number;
  overdue: number;
}

const figure = (entries: Array<{ day: string; value: number }>, today: string): MonthFigure => {
  const month = today.slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const before = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const sum = (prefix: string) => entries.reduce((total, e) => (e.day.startsWith(prefix) ? total + e.value : total), 0);
  const current = sum(month);
  const last = sum(before);
  return { total: sum(""), month: current, change: last > 0 ? ((current - last) / last) * 100 : null };
};

export function billingFigures(invoices: StoredInvoice[], expenses: StoredExpense[], today: string): BillingFigures {
  const withStatus = invoices.map((row) => ({ row, status: invoiceStatusOn(row, today), value: resolveInvoiceGrossAmount(row) }));
  const owed = (statuses: CanonicalInvoiceStatus[]) => withStatus.reduce((sum, i) => (statuses.includes(i.status) ? sum + amountOwed(i.row) : sum), 0);
  return {
    revenue: figure(withStatus.filter((i) => i.status === "paid").map((i) => ({ day: (i.row.paid_date ?? invoiceDay(i.row)).slice(0, 10), value: i.value })), today),
    invoices: figure(withStatus.map((i) => ({ day: invoiceDay(i.row), value: 1 })), today),
    expenses: figure(
      expenses.filter(countsAsExpense).map((e) => ({ day: expenseDay(e), value: num(e.amount) })),
      today,
    ),
    unpaid: owed(["pending", "overdue"]),
    overdue: owed(["overdue"]),
  };
}
