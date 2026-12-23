import { describe, expect, it } from "vitest";
import { resolveAnalyticsRange } from "./analyticsRange";
import { businessAnalytics, lastMonths, type AnalyticsInvoice, type AnalyticsMember } from "./businessAnalytics";

const now = new Date("2026-12-23T09:00:00Z");
const timeZone = "Asia/Riyadh";
const range = resolveAnalyticsRange("last-30-days", undefined, undefined, timeZone, now); // 24 Nov to 23 Dec
const member = (id: string, more: Partial<AnalyticsMember> = {}): AnalyticsMember => ({
  id, first_name: id, last_name: null, email: `${id}@x.test`, status: "active", membership_status: "active", membership_type: "Monthly",
  join_date: "2026-01-10", expiry_date: null, freeze_from: null, freeze_until: null, assigned_branch_id: "north", ...more,
});
const invoice = (id: string, more: Partial<AnalyticsInvoice> = {}): AnalyticsInvoice => ({
  id, member_id: "ali", type: "membership", status: "paid", issue_date: "2026-12-01", paid_date: "2026-12-01", created_at: null,
  payment_method: "cash", total: 110, amount: 100, vat_total: 10, line_items: [{ description: "Monthly", quantity: 1, total: 110 }], ...more,
});
const members = [
  member("ali"),
  member("sara", { join_date: "2026-12-05", assigned_branch_id: "south", membership_type: null }),
  member("omar", { freeze_from: "2026-12-20", freeze_until: "2026-12-30", status: "suspended" }),
  member("noor", { expiry_date: "2026-12-01" }),
];
const invoices = [
  invoice("1"),
  invoice("2", { member_id: "sara", total: 220, amount: 200, vat_total: 20, payment_method: "card", line_items: [] }),
  invoice("3", { issue_date: "2026-11-10", paid_date: "2026-12-10" }), // issued before, paid in the period
  invoice("4", { issue_date: "2026-10-30", paid_date: "2026-11-02" }), // the period before
  invoice("5", { status: "pending", paid_date: null }),
  invoice("6", { status: "draft", paid_date: null }),
  invoice("7", { status: "cancelled", paid_date: null }),
];
const classes = [
  { id: "c", name: "Yoga", trainer_id: null, start_time: "2026-12-10T15:00:00Z", end_time: "2026-12-10T16:00:00Z", capacity: 10, status: "scheduled" },
  { id: "next", name: "Yoga", trainer_id: null, start_time: "2026-12-24T15:00:00Z", end_time: "2026-12-24T16:00:00Z", capacity: 10, status: "scheduled" },
];
const bookings = [
  { class_id: "c", member_id: "ali", status: "checked_in" },
  { class_id: "c", member_id: "sara", status: "no_show" },
  { class_id: "next", member_id: "ali", status: "booked" },
];
const all = { members, invoices, classes, bookings, range, timeZone, now };

describe("businessAnalytics", () => {
  const a = businessAnalytics(all);

  it("counts money on the day it was paid, and what is owed by the day it was sent", () => {
    expect(a.revenue).toBe(440);
    expect(a.vat).toBe(40);
    expect(a.revenueBefore).toBe(110);
    expect(a.collected).toBeCloseTo((2 / 3) * 100); // 1 and 2 are paid, 5 is owed; a draft and a cancelled one are not
    expect(a.months.map((m) => m.revenue)).toEqual([0, 0, 0, 0, 110, 440]);
    expect(a.byMethod).toEqual([{ key: "cash", amount: 220 }, { key: "card", amount: 220 }]);
    expect(a.topSpenders.map((p) => [p.id, p.amount])).toEqual([["ali", 220], ["sara", 220]]);
    expect(a.products).toEqual([{ name: "Monthly", amount: 220, units: 2 }]);
  });

  it("says where each member stands today", () => {
    expect(a.active).toBe(2);
    expect(a.joined).toBe(1);
    expect(a.staying).toBe(1);
    expect(Object.fromEntries(a.statuses.map((s) => [s.key, s.count]))).toEqual({ active: 2, frozen: 1, expired: 1 });
  });

  it("measures who came against the classes that have ended", () => {
    expect(a.showUp).toBe(50);
    expect(a.showUpBefore).toBeNull();
    expect(a.noShows).toEqual([{ id: "sara", name: "sara", email: "sara@x.test", count: 1, last: "2026-12-10" }]);
  });

  it("a branch narrows its members, their money and their bookings alike", () => {
    const south = businessAnalytics({ ...all, branch: "south" });
    expect([south.members, south.revenue, south.showUp]).toEqual([1, 220, 0]);
  });
});

it("lastMonths crosses the year and never skips a short month", () => {
  expect(lastMonths("2027-01-31", 3)).toEqual(["2026-11", "2026-12", "2027-01"]);
  expect(lastMonths("2026-03-31", 2)).toEqual(["2026-02", "2026-03"]);
});
