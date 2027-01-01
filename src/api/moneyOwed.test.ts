import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("../supabaseClient", () => ({ supabase: {} }));
vi.mock("../utils/fetchAllRows", () => ({ fetchAllRows: async () => h.rows }));

import { fetchMoneyOwed } from "./moneyOwed";

const invoice = (over: object) => ({ id: "i", status: "pending", due_date: "2027-01-10", total: 100, amount: 100, paid_amount: 0, ...over });

describe("fetchMoneyOwed", () => {
  beforeEach(() => (h.rows = []));

  it("counts what is left, and the part past its due date on the business's calendar", async () => {
    h.rows = [invoice({}), invoice({ paid_amount: 40 }), invoice({ due_date: "2027-01-01", total: 30, amount: 30 })];
    // 22:30 UTC on the 1st is already the 2nd in Riyadh.
    expect(await fetchMoneyOwed("t1", "Asia/Riyadh", new Date("2027-01-01T22:30:00Z"))).toEqual({ total: 190, overdue: 30 });
    expect(await fetchMoneyOwed("t1", "UTC", new Date("2027-01-01T22:30:00Z"))).toEqual({ total: 190, overdue: 0 });
  });

  it("is nothing when nobody owes anything", async () => {
    expect(await fetchMoneyOwed("t1", "UTC")).toEqual({ total: 0, overdue: 0 });
  });
});
