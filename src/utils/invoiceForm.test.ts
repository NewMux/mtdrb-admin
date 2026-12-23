import { describe, expect, it } from "vitest";
import { resolveGymConfig } from "../config/gymConfig";
import type { StoredInvoice } from "./invoiceFields";
import { hasInvoiceFormErrors, invoiceFormErrors, invoiceFormOf, invoiceFormTotals, invoiceRecord, newInvoiceForm, type InvoiceForm } from "./invoiceForm";

const config = (rate: number, included = false, currency = "BHD") =>
  resolveGymConfig({
    currency,
    vat_enabled: rate > 0,
    vat_rate: rate,
    metadata: { tax: { name: "VAT", components: [{ name: "VAT", rate, compound: false }], prices_include_tax: included } },
  }, { currency: "USD", timezone: "Asia/Riyadh", countryCode: "", vatRate: 0 });
const TODAY = "2026-05-10";
const row: StoredInvoice = {
  id: "abcdef12-0000-4000-8000-000000000000",
  member_id: "m1",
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
  paid_date: "2026-05-02",
  metadata: { title: "Pilates", notes: "Two people", internal_notes: "Cousins", invoice_url: "x.pdf", plan_id: "p1" },
};
const filled = (form: InvoiceForm, more: Partial<InvoiceForm> = {}): InvoiceForm => ({
  ...form, memberId: "m1", lines: [{ ...form.lines[0], description: "Monthly", price: "100" }], ...more,
});

describe("a new invoice", () => {
  it("starts from today, a week to pay, and the business's own tax", () => {
    const form = newInvoiceForm(config(10), TODAY, "membership");
    expect(form).toMatchObject({ issueDate: TODAY, dueDate: "2026-05-17", status: "pending", currency: "BHD", includesTax: false, method: "" });
    expect(form.lines).toMatchObject([{ quantity: "1", rate: 10 }]);
    expect(newInvoiceForm(config(0), TODAY, "membership").lines[0].rate).toBe(0);
  });

  it("adds the tax, or takes it out of prices that have it in them", () => {
    expect(invoiceFormTotals(filled(newInvoiceForm(config(10), TODAY, "other")))).toEqual({ net: 100, vat: 10, gross: 110 });
    expect(invoiceFormTotals(filled(newInvoiceForm(config(10, true), TODAY, "other")))).toEqual({ net: 90.909, vat: 9.091, gross: 100 });
  });

  it("names what is missing, and what cannot be", () => {
    const blank = invoiceFormErrors(newInvoiceForm(config(10), TODAY, "other"), TODAY);
    expect(blank).toMatchObject({ member: "billing.requiredField", lines: [{ description: "billing.requiredField", price: "billing.form.priceNeeded" }] });
    const form = filled(newInvoiceForm(config(10), TODAY, "other"));
    expect(hasInvoiceFormErrors(invoiceFormErrors(form, TODAY))).toBe(false);
    expect(invoiceFormErrors({ ...form, dueDate: "2026-05-01" }, TODAY).dueDate).toBe("billing.form.dueTooEarly");
    expect(invoiceFormErrors({ ...form, status: "paid", paidDate: "2026-05-11" }, TODAY)).toMatchObject({ paidDate: "billing.form.paidInFuture", method: "billing.requiredField" });
    expect(invoiceFormErrors({ ...form, paidSoFar: "110" }, TODAY).paidSoFar).toBe("billing.form.paidInFull");
    expect(invoiceFormErrors({ ...form, paidSoFar: "50" }, TODAY).paidSoFar).toBeUndefined();
  });

  it("is written as paid in full, or with only what was paid so far", () => {
    const form = filled(newInvoiceForm(config(10), TODAY, "membership"));
    expect(invoiceRecord({ ...form, status: "paid", paidDate: TODAY, method: "cash" }, config(10), null, undefined, "u1")).toMatchObject({
      status: "paid", paid_date: TODAY, paid_amount: 110, amount: 100, vat_total: 10, total: 110, payment_method: "cash",
      tax_breakdown: [{ name: "VAT", rate: 10, amount: 10 }], metadata: { title: "Monthly", created_by: "u1", notes: null, invoice_url: null },
    });
    expect(invoiceRecord({ ...form, paidSoFar: "50" }, config(10), "a.pdf")).toMatchObject({ status: "pending", paid_date: null, paid_amount: 50, payment_method: null, metadata: { invoice_url: "a.pdf" } });
  });
});

describe("an invoice being changed", () => {
  it("has everything the stored one holds, with its older notes in one place", () => {
    expect(invoiceFormOf(row, config(10))).toMatchObject({
      memberId: "m1", number: "ABCDEF12", type: "class", status: "paid", issueDate: "2026-05-01", dueDate: "2026-05-08", paidDate: "2026-05-02",
      method: "cash", paidSoFar: "", notes: "Two people\nCousins", lines: [{ description: "Pilates", quantity: "1", price: "20.505", rate: 10 }],
    });
  });

  it("comes back the same when nothing was changed", () => {
    expect(invoiceRecord(invoiceFormOf(row, config(10)), config(10), "x.pdf", row)).toMatchObject({
      amount: 20.505, vat_total: 2.051, total: 22.556, paid_amount: 22.556, paid_date: "2026-05-02",
      metadata: { title: "Pilates", notes: "Two people\nCousins", invoice_url: "x.pdf", plan_id: "p1" },
    });
  });

  it("keeps prices that include tax to the last fils, however many there are", () => {
    for (const [rate, currency, price, quantity] of [[15, "SAR", "10", 3], [5, "AED", "19.99", 7], [10, "BHD", "12.345", 11]] as const) {
      const form = filled(newInvoiceForm(config(rate, true, currency), TODAY, "other"));
      form.lines[0] = { ...form.lines[0], price, quantity: String(quantity) };
      const saved = invoiceRecord(form, config(rate, true, currency), null);
      expect(saved.total).toBeCloseTo(Number(price) * quantity, 6);
      expect(saved.amount + saved.vat_total).toBeCloseTo(saved.total, 6);
      const again = invoiceFormOf({ id: "1", ...saved } as unknown as StoredInvoice, config(rate, true, currency));
      expect(again.lines[0].price).toBe(price);
      expect(invoiceRecord(again, config(rate, true, currency), null).total).toBe(saved.total);
    }
  });

  it("works out an older tax rate, reads MTDRB Go's lines, and lets overdue be decided by the day", () => {
    expect(invoiceFormOf({ ...row, amount: 100, vat_total: 5 }, config(10)).lines[0].rate).toBe(5);
    expect(invoiceFormOf({ ...row, vat_total: 0 }, config(10)).lines[0].rate).toBe(0);
    expect(invoiceFormOf({ ...row, line_items: [], items: [{ description: "Session", quantity: 2, unit_price: 5 }] }, config(10)).lines).toMatchObject([{ description: "Session", quantity: "2", price: "5" }]);
    expect(invoiceFormOf({ ...row, status: "overdue", paid_amount: 5 }, config(10))).toMatchObject({ status: "pending", paidSoFar: "5" });
    expect(invoiceFormOf({ ...row, type: "Facility", payment_method: "cheque" }, config(10))).toMatchObject({ type: "other", method: "" });
  });
});
