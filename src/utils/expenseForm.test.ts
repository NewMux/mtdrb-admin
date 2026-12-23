import { describe, expect, it } from "vitest";
import { resolveGymConfig } from "../config/gymConfig";
import { expenseFormErrors, expenseFormOf, expenseRecord, newExpenseForm, taxWithin } from "./expenseForm";

const config = resolveGymConfig({
  currency: "BHD", vat_enabled: true, vat_rate: 10,
  metadata: { tax: { name: "VAT", components: [{ name: "VAT", rate: 10, compound: false }], prices_include_tax: false } },
}, { currency: "USD", timezone: "Asia/Riyadh", countryCode: "", vatRate: 0 });

describe("the expense form", () => {
  it("takes the tax out of what was paid", () => {
    expect(taxWithin("110", config)).toBe("10.000");
    expect(taxWithin("", config)).toBe("");
  });

  it("asks for what is missing, and for tax that is less than the amount", () => {
    expect(Object.keys(expenseFormErrors(newExpenseForm("2026-05-10")))).toEqual(["title", "amount", "category"]);
    const form = { ...newExpenseForm("2026-05-10"), title: "Towels", amount: "40", category: "Cleaning" };
    expect(expenseFormErrors(form)).toEqual({});
    expect(expenseFormErrors({ ...form, hasTax: true, tax: "40" })).toEqual({ tax: "billing.form.taxTooMuch" });
  });

  it("writes the amount paid with the tax in it, and reads it back", () => {
    const form = { ...newExpenseForm("2026-05-10"), title: " Towels ", amount: "110", category: "Cleaning", hasTax: true, tax: "10", notes: "Twelve" };
    const saved = expenseRecord(form, config);
    expect(saved).toMatchObject({ title: "Towels", amount: 110, vat_amount: 10, status: "approved", payment_method: null, internal_notes: "Twelve", public_notes: null });
    expect(expenseFormOf({ id: "1", ...saved, description: "Towels", public_notes: "Blue" })).toMatchObject({ title: "Towels", description: "", amount: "110", hasTax: true, tax: "10", notes: "Twelve\nBlue" });
    expect(expenseRecord({ ...form, hasTax: false }, config).vat_amount).toBe(0);
  });
});
