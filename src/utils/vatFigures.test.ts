import { describe, expect, it } from "vitest";
import { posVatDocuments } from "./posVat";
import { collectedByTax, vatFigures, type VatRecords } from "./vatFigures";

const RIYADH = "Asia/Riyadh";
const december = { from: "2026-12-01", to: "2026-12-31" };
const at = "2026-12-10T09:00:00Z";
const records: VatRecords = {
  invoices: [
    { status: "paid", issue_date: "2026-11-28", paid_date: "2026-12-02", vat_total: 5, tax_breakdown: null }, // December's money
    { status: "paid", issue_date: "2026-11-02", paid_date: "2026-11-03", vat_total: 40, tax_breakdown: null },
    { status: "pending", issue_date: "2026-12-05", paid_date: null, vat_total: 70, tax_breakdown: null },
  ],
  shop: posVatDocuments(
    [
      { status: "completed", created_at: at, vat_total: 10, tax_breakdown: null },
      { status: "voided", created_at: at, vat_total: 99, tax_breakdown: null },
      { status: "completed", created_at: "2026-11-30T21:30:00Z", vat_total: 1, tax_breakdown: null }, // 1 December in Riyadh
    ],
    [
      { status: "completed", created_at: at, vat_total: 2.5, tax_breakdown: null },
      { status: "cancelled", created_at: at, vat_total: 7, tax_breakdown: null },
    ],
    "SAR",
  ),
  expenses: [
    { status: "pending", date: "2026-12-04", vat_amount: 3 },
    { status: "approved", date: "2026-12-31", vat_amount: "1.5" },
    { status: "rejected", date: "2026-12-04", vat_amount: 50 },
    { status: "cancelled", date: "2026-12-04", vat_amount: 50 },
    { status: "approved", date: "2027-01-01", vat_amount: 50 },
  ],
};

describe("vatFigures", () => {
  it("counts paid invoices by the day they were paid, shop sales less returns, and expenses that stand", () => {
    expect(vatFigures(records, december, RIYADH)).toEqual({ collected: 13.5, paid: 4.5, net: 9 });
  });
  it("splits what was collected by tax, older documents under the business's tax name", () => {
    const split = { ...records, invoices: [{ status: "paid", paid_date: "2026-12-02", vat_total: 15, tax_breakdown: [{ name: "Service charge", rate: 10, amount: 10 }, { name: "VAT", rate: 5, amount: 5 }] }] };
    expect(collectedByTax(split, december, RIYADH, "VAT", "SAR")).toEqual([
      { name: "VAT", amount: 13.5 },
      { name: "Service charge", amount: 10 },
    ]);
  });
});
