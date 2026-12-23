import { describe, expect, it } from "vitest";
import { invoiceNumber, newInvoiceNumber, type StoredInvoice } from "./invoiceFields";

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
