import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { fetchMemberActivity, fetchMemberAttention, isMemberSegment, segmentDays, segmentPath } from "./memberActivity";

beforeEach(() => rpc.mockReset());

describe("fetchMemberActivity", () => {
  it("does not ask about nobody", async () => {
    expect((await fetchMemberActivity([])).size).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("asks for at most 200 members, as the function allows", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    await fetchMemberActivity(Array.from({ length: 250 }, (_, i) => `m${i}`));
    expect(rpc.mock.calls[0][1].p_member_ids).toHaveLength(200);
  });

  it("keeps 'not known' apart from zero", async () => {
    rpc.mockResolvedValue({
      data: [
        { member_id: "a", last_visit_on: null, visits_30: 0, quiet_days: null, overdue_count: null, reasons: [] },
        { member_id: "b", last_visit_on: "2026-06-10", visits_30: 9, visits_prev_30: 4, quiet_days: 0, overdue_count: 0, overdue_amount: "0", reasons: ["expiring", "something_new"] },
      ],
      error: null,
    });
    const found = await fetchMemberActivity(["a", "b"]);
    expect(found.get("a")).toMatchObject({ lastVisitOn: null, quietDays: null, overdueCount: null, lapsed: false, reasons: [] });
    // A reason this version has no words for is left out rather than shown raw.
    expect(found.get("b")).toMatchObject({ lastVisitOn: "2026-06-10", visits30: 9, quietDays: 0, overdueCount: 0, overdueAmount: 0, reasons: ["expiring"] });
  });

  it("raises the database's refusal", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "no", code: "42501" } });
    await expect(fetchMemberActivity(["a"])).rejects.toMatchObject({ code: "42501" });
  });
});

describe("fetchMemberAttention", () => {
  it("reads the counts, and null for invoices this person may not see", async () => {
    rpc.mockResolvedValue({
      data: { tracking: true, at_risk: 3, no_visit_14: 2, expiring_7: 1, lapsed: 4, overdue: null, people: [{ member_id: "a", first_name: "Emily", last_name: "Chen", quiet_days: 21, reasons: ["no_visit"] }] },
      error: null,
    });
    const a = await fetchMemberAttention();
    expect(a).toMatchObject({ tracking: true, atRisk: 3, noVisit14: 2, expiring7: 1, lapsed: 4, overdue: null });
    expect(a.people).toEqual([{ memberId: "a", name: "Emily Chen", quietDays: 21, daysToExpiry: null, reasons: ["no_visit"] }]);
  });

  it("does not turn an unexpected answer into zeros", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(fetchMemberAttention()).rejects.toThrow();
  });
});

describe("activity lists in the address", () => {
  it("knows its lists and their days", () => {
    expect(isMemberSegment("at_risk")).toBe(true);
    expect(isMemberSegment("everyone")).toBe(false);
    expect(segmentDays("no_visit", 45)).toBe(45);
    expect(segmentDays("no_visit", 0)).toBe(14);
    expect(segmentDays("no_visit", Number.NaN)).toBe(14);
    expect(segmentDays("lapsed", 7)).toBeNull();
    expect(segmentPath("expiring", 7)).toBe("/dashboard/members?segment=expiring&days=7");
    expect(segmentPath("at_risk")).toBe("/dashboard/members?segment=at_risk");
  });
});
