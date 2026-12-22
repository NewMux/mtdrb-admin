import { describe, expect, it } from "vitest";
import { invoiceNumber, newInvoiceNumber, toEditableInvoice, type StoredInvoice } from "./invoiceFields";
import { computeInvoiceTotals } from "./invoiceMath";

const row: StoredInvoice = {
  id: "abcdef12-0000-4000-8000-000000000000",
  member_id: "m1",
  members: { first_name: "Sara", last_name: "Ali", email: "sara@example.com" },
  type: "class",
  status: "paid",
  amount: "20.505",
  vat_total: "2.051",
  total: "22.556",
  paid_amount: 22.556,
  payment_method: "cash",
  currency: "BHD",
  issue_date: "2026-05-01",
  due_date: "2026-05-08",
  metadata: { title: "Pilates", notes: "Two people", invoice_url: "x.pdf" },
};

describe("invoice numbers", () => {
  it("shows the stored number, or the start of the id", () => {
    expect(invoiceNumber({ ...row, metadata: { invoice_number: "INV-7" } })).toBe("INV-7");
    expect(invoiceNumber(row)).toBe("ABCDEF12");
    expect(newInvoiceNumber("2026-05-01")).toMatch(/^INV-20260501-[0-9A-F]{8}$/);
  });
});

describe("toEditableInvoice", () => {
  it("keeps the member, status, type, dates, notes and metadata", () => {
    expect(toEditableInvoice(row, 10)).toMatchObject({
      status: "paid", type: "class", payment_method: "cash", paid_amount: 22.556, issue_date: "2026-05-01", due_date: "2026-05-08",
      notes: "Two people", member: { id: "m1", name: "Sara Ali" }, metadata: { invoice_url: "x.pdf" },
    });
  });

  it("gives an invoice without lines one that comes to the same total", () => {
    const [line] = toEditableInvoice(row, 10).line_items ?? [];
    expect(line).toMatchObject({ description: "Pilates", quantity: 1, unit_price: 20.505, vat_rate: 10 });
    const totals = computeInvoiceTotals([{ quantity: 1, unitPrice: line.unit_price, discountPercent: 0, vatRatePercent: line.vat_rate }], "BHD");
    expect(totals.gross).toBe(22.556);
    // An older rate than the gym's own is worked out from the tax charged.
    expect(toEditableInvoice({ ...row, amount: 100, vat_total: 5 }, 10).line_items?.[0].vat_rate).toBe(5);
    expect(toEditableInvoice({ ...row, vat_total: 0 }, 10).line_items?.[0].vat_rate).toBe(0);
  });

  it("keeps stored lines, and only offers what the table accepts", () => {
    const edited = toEditableInvoice({ ...row, type: "Facility", payment_method: "cheque", line_items: [{ description: "Plan", unit_price: 50, vat_rate: 5, discount_percentage: 10, quantity: 2 }] }, 10);
    expect(edited.line_items).toEqual([{ id: "1", description: "Plan", quantity: 2, unit_price: 50, vat_rate: 5, discount_percentage: 10, total: 0 }]);
    expect(edited.type).toBe("other");
    expect(edited.payment_method).toBeUndefined();
  });
});
