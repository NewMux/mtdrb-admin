import { describe, expect, it } from "vitest";
import { financialFigures, type CountedInvoice, type PayingMember } from "./financialFigures";

const today = "2026-12-23";
const days = { from: "2026-12-01", to: "2026-12-31" };
const member = (id: string, more: Partial<PayingMember> = {}): PayingMember => ({
  id, status: "active", membership_status: "active", join_date: "2026-01-10", expiry_date: null, membership_type: "Monthly", assigned_branch_id: "b1", ...more,
});
const invoice = (member_id: string, total: number, more: Partial<CountedInvoice> = {}): CountedInvoice => ({
  member_id, total, amount: total, type: "membership", status: "paid", issue_date: "2026-12-02", paid_date: "2026-12-03", created_at: "2026-12-02T09:00:00Z", due_date: null, payment_method: "card", ...more,
});
const input = {
  members: [member("a"), member("b", { expiry_date: "2026-12-30", assigned_branch_id: "b2" }), member("c", { expiry_date: "2026-12-10", membership_type: null }), member("d", { join_date: "2026-12-05" })],
  invoices: [
    invoice("a", 100, { issue_date: "2026-11-20", paid_date: "2026-12-01" }), // written in November, December's money
    invoice("b", 200, { payment_method: "cash" }),
    invoice("c", 50, { type: "product" }),
    invoice("d", 150),
    invoice("a", 80, { status: "pending", paid_date: null, due_date: "2026-12-10" }), // overdue though nobody marked it
    invoice("a", 999, { status: "draft", paid_date: null }),
    invoice("a", 999, { status: "cancelled", paid_date: null }),
    invoice("a", 999, { issue_date: "2026-11-01", paid_date: "2026-11-02" }),
  ],
  expenses: [
    { id: "1", amount: 100, category: "Rent", status: "approved", date: "2026-12-02" },
    { id: "2", amount: "25.5", category: "Towels", status: "pending", date: "2026-12-02" },
    { id: "3", amount: 900, category: "Rent", status: "rejected", date: "2026-12-02" },
  ],
  days,
  today,
};

describe("financialFigures", () => {
  const f = financialFigures(input);
  it("counts money by the day it was paid", () => {
    expect([f.revenue, f.perMonth, f.fromPlans, f.fromNew]).toEqual([500, 500, 450, 150]);
    expect(f.perMember).toBeCloseTo(500 / 3); // c's plan ran out
    expect(f.byMethod).toEqual([{ key: "card", amount: 300 }, { key: "cash", amount: 200 }]);
    expect(f.byPlan).toEqual([{ key: "Monthly", amount: 450 }, { key: "", amount: 50 }]);
  });
  it("counts invoices by the day they were issued, without drafts and cancelled ones", () => {
    expect([f.issued, f.paid, f.overdue, f.overdueAmount, f.cancelled]).toEqual([4, 3, 1, 80, 1]);
    expect(f.lateRate).toBe(25);
    expect(f.average).toBe(120);
  });
  it("takes off the expenses that stand", () => {
    expect([f.expenses, f.profit]).toEqual([125.5, 374.5]);
    expect(f.topExpenses).toEqual([{ key: "Rent", amount: 100 }, { key: "Towels", amount: 25.5 }]);
  });
  it("says what is at stake", () => {
    expect([f.ending, f.left]).toEqual([200, 50]);
  });
  it("leaves expenses out of part of the business, and says nothing where there is nothing", () => {
    const one = financialFigures({ ...input, filters: { branch: "b2" } });
    expect([one.revenue, one.expenses, one.profit, one.margin]).toEqual([200, null, null, null]);
    const none = financialFigures({ ...input, invoices: [], members: [] });
    expect([none.perMember, none.average, none.lateRate, none.margin]).toEqual([null, null, null, null]);
  });
});
