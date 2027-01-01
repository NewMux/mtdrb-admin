import { supabase } from "../supabaseClient";
import { billingFigures } from "../utils/billingFilters";
import { fetchAllRows } from "../utils/fetchAllRows";
import type { StoredInvoice } from "../utils/invoiceFields";
import { toZonedDateString } from "../utils/periodBoundaries";

export interface MoneyOwed {
  total: number;
  /** The part of it that is past its due date. */
  overdue: number;
}

/** What is still to be paid, by the same rule as Billing (billingFigures). */
export async function fetchMoneyOwed(tenantId: string, timeZone: string, now = new Date()): Promise<MoneyOwed> {
  const rows = await fetchAllRows<StoredInvoice>((from, to) =>
    supabase
      .from("invoices")
      .select("id, status, due_date, total, amount, paid_amount")
      .eq("tenant_id", tenantId)
      .not("status", "in", "(paid,draft,cancelled)")
      .order("id", { ascending: true })
      .range(from, to),
  );
  const { unpaid, overdue } = billingFigures(rows, [], toZonedDateString(now, timeZone));
  return { total: unpaid, overdue };
}
