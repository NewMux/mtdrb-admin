import { dayBoundary } from "../utils/periodBoundaries";
import { supabase } from "../supabaseClient";
import { fetchAllRows } from "../utils/fetchAllRows";
import type { DayRange } from "../utils/invoiceDays";
import { shiftDay } from "../utils/memberActivity";
import { posVatDocuments } from "../utils/posVat";
import type { VatFigures, VatRecords } from "../utils/vatFigures";

/** Everything with tax in it on these days, whatever its status; utils/vatFigures.ts sorts out what counts. */
export async function fetchVatRecords(tenantId: string, { from, to }: DayRange, timeZone: string, currency: string): Promise<VatRecords> {
  // Midday, so that the day stays the same one in every time zone.
  const start = dayBoundary(new Date(`${from}T12:00:00Z`), 0, timeZone).startISO;
  const end = dayBoundary(new Date(`${to}T12:00:00Z`), 0, timeZone).endExclusiveISO;
  const [invoices, sales, returns, expenses] = await Promise.all([
    fetchAllRows((a, b) =>
      supabase
        .from("invoices")
        .select("id, status, issue_date, paid_date, created_at, vat_total, tax_breakdown")
        .eq("tenant_id", tenantId)
        .eq("status", "paid")
        .gte("paid_date", from)
        .lte("paid_date", to)
        .order("id")
        .range(a, b),
    ),
    fetchAllRows((a, b) =>
      supabase.from("pos_sales").select("id, status, created_at, vat_total, tax_breakdown").eq("tenant_id", tenantId).gte("created_at", start).lt("created_at", end).order("id").range(a, b),
    ),
    fetchAllRows((a, b) =>
      supabase.from("pos_returns").select("id, status, created_at, vat_total, tax_breakdown").eq("tenant_id", tenantId).gte("created_at", start).lt("created_at", end).order("id").range(a, b),
    ),
    fetchAllRows((a, b) =>
      supabase.from("expenses").select("id, status, date, created_at, vat_amount").eq("tenant_id", tenantId).gte("date", from).lte("date", to).order("id").range(a, b),
    ),
  ]);
  return { invoices, shop: posVatDocuments(sales, returns, currency), expenses };
}

export const fetchVatReturns = async (tenantId: string) => {
  const { data, error } = await supabase
    .from("vat_returns")
    .select("id, period_start, period_end, status, vat_collected, vat_paid, net_vat_payable, due_date, filing_deadline, filed_date")
    .eq("tenant_id", tenantId)
    .order("period_start", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data;
};
export type StoredVatReturn = Awaited<ReturnType<typeof fetchVatReturns>>[number];

const amounts = (figures: VatFigures) => ({ vat_collected: figures.collected, vat_paid: figures.paid, net_vat_payable: figures.net });

/** Keeps a period's figures as a draft, or brings the draft already kept for it up to date. */
export async function saveVatReturn(tenantId: string, days: DayRange, figures: VatFigures, draftId?: string): Promise<void> {
  const { error } = draftId
    ? await supabase.from("vat_returns").update(amounts(figures)).eq("id", draftId).eq("tenant_id", tenantId).eq("status", "draft")
    : await supabase.from("vat_returns").insert([
        {
          tenant_id: tenantId,
          period: days.from.slice(0, 7),
          period_start: days.from,
          period_end: days.to,
          status: "draft",
          ...amounts(figures),
          // The 28th of the month after: the earliest of the Gulf's filing dates.
          due_date: `${shiftDay(days.to, 1).slice(0, 7)}-28`,
        },
      ]);
  if (error) throw error;
}

export async function markVatReturnFiled(tenantId: string, id: string, day: string): Promise<void> {
  const { error } = await supabase.from("vat_returns").update({ status: "submitted", filed_date: day }).eq("id", id).eq("tenant_id", tenantId);
  if (error) throw error;
}

export async function deleteVatDraft(tenantId: string, id: string): Promise<void> {
  const { error } = await supabase.from("vat_returns").delete().eq("id", id).eq("tenant_id", tenantId).eq("status", "draft");
  if (error) throw error;
}
