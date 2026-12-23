import { resolveInvoiceGrossAmount } from "./invoiceMath";
import { toZonedDateString } from "./periodBoundaries";

// Which day an invoice counts on. Money counts on the day it was paid, as the Billing page
// and MTDRB Go count it: an invoice written in November and paid in December is December's
// money. Anything about the invoices themselves (how many, how many are paid) goes by the
// day they were issued. Both are plain dates, so periods are compared as "YYYY-MM-DD".

interface DatedInvoice {
  status?: string | null;
  issue_date?: string | null;
  paid_date?: string | null;
  created_at?: string | null;
}
export interface DayRange {
  from: string;
  to: string;
}

export const issuedDay = (invoice: DatedInvoice): string => (invoice.issue_date ?? invoice.created_at ?? "").slice(0, 10);
export const paidDay = (invoice: DatedInvoice): string => (invoice.paid_date ?? issuedDay(invoice)).slice(0, 10);

const within = (day: string, { from, to }: DayRange) => day >= from && day <= to;
export const isPaid = (invoice: DatedInvoice) => (invoice.status ?? "").toLowerCase() === "paid";
export const paidIn = <T extends DatedInvoice>(invoices: readonly T[], days: DayRange): T[] => invoices.filter((i) => isPaid(i) && within(paidDay(i), days));
export const issuedIn = <T extends DatedInvoice>(invoices: readonly T[], days: DayRange): T[] => invoices.filter((i) => within(issuedDay(i), days));

/** What customers paid, VAT included. */
export const revenueOf = (invoices: ReadonlyArray<{ total?: number | null; amount?: number | null }>): number =>
  invoices.reduce((sum, invoice) => sum + resolveInvoiceGrossAmount(invoice), 0);

/** The business's own days in a period given as instants; `end` is the last moment included. */
export const daysOf = (start: Date | string, end: Date | string, timeZone: string): DayRange => ({
  from: toZonedDateString(new Date(start), timeZone),
  to: toZonedDateString(new Date(end), timeZone),
});
