import { describe, expect, it } from "vitest";
import { daysOf, issuedIn, paidIn, revenueOf } from "./invoiceDays";

const invoices = [
  { id: "a", status: "paid", issue_date: "2026-11-28", paid_date: "2026-12-02", amount: 100, total: 110 },
  { id: "b", status: "paid", issue_date: "2026-12-05", paid_date: null, amount: 50, total: null },
  { id: "c", status: "pending", issue_date: "2026-12-06", paid_date: null, amount: 70, total: 77 },
  { id: "d", status: "paid", issue_date: "2026-12-30", paid_date: "2027-01-01", amount: 10, total: 11 },
];
const december = { from: "2026-12-01", to: "2026-12-31" };

describe("which day an invoice counts on", () => {
  it("counts money on the day it was paid", () => {
    expect(paidIn(invoices, december).map((i) => i.id)).toEqual(["a", "b"]);
    expect(revenueOf(paidIn(invoices, december))).toBe(160);
    expect(paidIn(invoices, { from: "2026-11-01", to: "2026-11-30" })).toEqual([]);
  });

  it("counts the invoices themselves on the day they were issued", () => {
    expect(issuedIn(invoices, december).map((i) => i.id)).toEqual(["b", "c", "d"]);
  });

  it("uses the business's days", () => {
    // 21:00 UTC is midnight in Riyadh.
    expect(daysOf("2026-11-30T21:00:00Z", "2026-12-31T20:59:59.999Z", "Asia/Riyadh")).toEqual(december);
  });
});
