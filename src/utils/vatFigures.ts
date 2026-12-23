import { countsAsExpense, expenseDay, type StoredExpense } from "./billingFilters";
import { isPaid, paidDay, type DayRange } from "./invoiceDays";
import { toZonedDateString } from "./periodBoundaries";
import type { PosVatDocument } from "./posVat";
import { aggregateTaxBreakdowns, parseTaxBreakdown, type TaxTotalLine } from "./taxMath";

// The tax a business took and paid in a period. An invoice counts on the day it was paid,
// as its money does everywhere else; a shop sale or return on the day it was made; and an
// expense on its own date unless it was rejected or cancelled.

interface TaxedInvoice {
  status?: string | null;
  issue_date?: string | null;
  paid_date?: string | null;
  created_at?: string | null;
  vat_total?: number | string | null;
  tax_breakdown?: unknown;
}
export interface TaxedExpense extends Pick<StoredExpense, "status" | "date" | "created_at"> {
  vat_amount?: number | string | null;
}
export interface VatRecords {
  invoices: readonly TaxedInvoice[];
  shop: readonly PosVatDocument[];
  expenses: readonly TaxedExpense[];
}
export interface VatFigures {
  collected: number;
  paid: number;
  /** Below zero when more was paid than collected. */
  net: number;
}

/** How much a return's figures may be out by before they are worth pointing out. */
const HALF_A_FIL = 0.0005;
export const sameFigures = (a: VatFigures, b: VatFigures) => Math.abs(a.collected - b.collected) < HALF_A_FIL && Math.abs(a.paid - b.paid) < HALF_A_FIL;

const round = (value: number) => Math.round(value * 1000) / 1000;
const within = (day: string, { from, to }: DayRange) => day >= from && day <= to;

const collectedIn = ({ invoices, shop }: VatRecords, days: DayRange, timeZone: string) => [
  ...invoices.filter((i) => isPaid(i) && within(paidDay(i), days)).map((i) => ({ breakdown: parseTaxBreakdown(i.tax_breakdown), taxTotal: Number(i.vat_total ?? 0) })),
  ...shop.filter((doc) => within(toZonedDateString(new Date(doc.date), timeZone), days)),
];

export function vatFigures(records: VatRecords, days: DayRange, timeZone: string): VatFigures {
  const collected = round(collectedIn(records, days, timeZone).reduce((sum, doc) => sum + doc.taxTotal, 0));
  const paid = round(records.expenses.filter((e) => countsAsExpense(e) && within(expenseDay(e), days)).reduce((sum, e) => sum + Number(e.vat_amount ?? 0), 0));
  return { collected, paid, net: round(collected - paid) };
}

/** The same collected tax split by tax (service charge, VAT...); older documents count under `taxName`. */
export const collectedByTax = (records: VatRecords, days: DayRange, timeZone: string, taxName: string, currency: string): TaxTotalLine[] =>
  aggregateTaxBreakdowns(collectedIn(records, days, timeZone), taxName, currency);
