import type { PosCartItem, PosPaymentMethod, PosSale, PosSaleReceipt } from "../types/pos";
import { computePosTotals } from "./posMath";

export const PAYMENT_METHOD_WORDS: Record<PosPaymentMethod, string> = {
  cash: "pos.cash",
  card: "pos.cardTerminal",
  bank_transfer: "pos.bankTransfer",
  digital_wallet: "pos.digitalWallet",
  other: "pos.other",
};

/** What a receipt says was bought: a receipt without its items is no proof of anything. */
export const cartLines = (cart: PosCartItem[], currency: string): PosSaleReceipt["lines"] => {
  const { lines } = computePosTotals(cart.map((item) => ({ price: item.product.price, quantity: item.quantity, vatRate: item.product.vat_rate })), 0, currency);
  return cart.map((item, index) => ({ name: item.product.name, quantity: item.quantity, amount: lines[index].subtotal }));
};

/** The receipt of a sale already made, the same as the one handed over that day. */
export const receiptOfSale = (sale: PosSale): PosSaleReceipt => ({
  sale_id: sale.id,
  sale_number: sale.sale_number,
  subtotal: sale.subtotal,
  discount_total: sale.discount_total,
  vat_total: sale.vat_total,
  tax_breakdown: sale.tax_breakdown,
  total: sale.total,
  currency: sale.currency,
  created_at: sale.created_at,
  payment_method: sale.payment_method,
  customer: sale.member?.name ?? null,
  lines: (sale.items ?? []).map((item) => ({ name: item.product_name, quantity: item.quantity, amount: item.line_subtotal })),
});

/** What the shop kept of a sale once anything brought back was refunded. */
export const keptOf = (sale: PosSale): number =>
  sale.status === "voided"
    ? 0
    : sale.total - (sale.items ?? []).reduce((sum, item) => sum + (item.quantity > 0 ? (item.line_total * item.returned_quantity) / item.quantity : 0), 0);
