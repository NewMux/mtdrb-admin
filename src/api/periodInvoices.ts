import { supabase } from "../supabaseClient";
import { fetchAllRows } from "../utils/fetchAllRows";
import { daysOf, revenueOf, type DayRange } from "../utils/invoiceDays";
import type { PeriodBoundary } from "../utils/periodBoundaries";

const COLUMNS =
  "id, member_id, type, status, issue_date, paid_date, created_at, due_date, payment_method, total, amount, paid_amount, vat_total, currency, line_items" as const;

/** Every invoice issued or paid on these days; utils/invoiceDays.ts sorts out which. */
export const fetchPeriodInvoices = (tenantId: string, { from, to }: DayRange) =>
  fetchAllRows((a, b) =>
    supabase
      .from("invoices")
      .select(COLUMNS)
      .eq("tenant_id", tenantId)
      .or(`and(paid_date.gte.${from},paid_date.lte.${to}),and(issue_date.gte.${from},issue_date.lte.${to})`)
      .order("id", { ascending: true })
      .range(a, b),
  );

/** The money a business was paid in a period: its paid invoices, by the day they were paid. */
export async function fetchRevenue(tenantId: string, period: PeriodBoundary, timeZone: string): Promise<number> {
  const { from, to } = daysOf(period.startISO, new Date(Date.parse(period.endExclusiveISO) - 1), timeZone);
  return revenueOf(
    await fetchAllRows<{ amount: number | null; total: number | null }>((a, b) =>
      supabase
        .from("invoices")
        .select("amount, total")
        .eq("tenant_id", tenantId)
        .eq("status", "paid")
        .gte("paid_date", from)
        .lte("paid_date", to)
        .order("id", { ascending: true })
        .range(a, b),
    ),
  );
}
