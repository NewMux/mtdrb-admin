import { describe, expect, it } from "vitest";
import type { PosCartItem, PosSale } from "../types/pos";
import { cartLines, keptOf, receiptOfSale } from "./posReceipt";

const sale = {
  id: "s1", sale_number: "POS-1", status: "partially_returned", subtotal: 30, discount_total: 0, vat_total: 3, total: 33,
  tax_breakdown: [{ name: "VAT", rate: 5, amount: 1.5 }, { name: "City", rate: 5, amount: 1.5 }],
  currency: "BHD", payment_method: "card", created_at: "2026-12-23T09:00:00Z", member: { name: "Sara", email: "" },
  items: [
    { product_name: "Shake", quantity: 2, returned_quantity: 1, line_subtotal: 20, line_total: 22 },
    { product_name: "Towel", quantity: 1, returned_quantity: 0, line_subtotal: 10, line_total: 11 },
  ],
} as unknown as PosSale;

describe("shop receipts", () => {
  it("lists what was bought, on the day and at the till", () => {
    const cart = [{ product: { name: "Shake", price: 10, vat_rate: 10 }, quantity: 2 }] as unknown as PosCartItem[];
    expect(cartLines(cart, "BHD")).toEqual([{ name: "Shake", quantity: 2, amount: 20 }]);
    expect(receiptOfSale(sale).lines).toEqual([{ name: "Shake", quantity: 2, amount: 20 }, { name: "Towel", quantity: 1, amount: 10 }]);
  });

  it("keeps each tax, the customer and the way it was paid when an old sale is opened", () => {
    expect(receiptOfSale(sale)).toMatchObject({ tax_breakdown: sale.tax_breakdown, customer: "Sara", payment_method: "card", created_at: sale.created_at });
  });

  it("counts only what was not refunded", () => {
    expect(keptOf(sale)).toBe(22);
    expect(keptOf({ ...sale, status: "voided" })).toBe(0);
  });
});
