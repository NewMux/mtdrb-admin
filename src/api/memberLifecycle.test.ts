import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));

import {
  addDays, cancelMembership, fetchMemberHistory, freezeLength, freezeMember, lifecycleErrorKey, paidUntil, parseCancellationSummary, unfreezeMember,
} from "./memberLifecycle";

beforeEach(() => rpc.mockReset());

describe("freezing", () => {
  it("sends the days, the reason and the request it answers, and reads the answer", async () => {
    rpc.mockResolvedValue({
      data: { expiry_date: "2026-07-05", cancel_at: null, freeze: { from: "2026-06-10", until: "2026-06-14", active: true }, cancelled_bookings: 2 }, error: null,
    });
    await expect(
      freezeMember({ memberId: "m1", from: "2026-06-10", until: "2026-06-14", reason: "travel", note: "  ", request: { id: "r1", response: " Enjoy " } }),
    ).resolves.toEqual({ expiryDate: "2026-07-05", cancelAt: null, freeze: { from: "2026-06-10", until: "2026-06-14", active: true }, cancelledBookings: 2 });
    expect(rpc).toHaveBeenCalledWith("member_freeze", {
      p_member_id: "m1", p_from: "2026-06-10", p_to: "2026-06-14", p_reason: "travel", p_note: null, p_request_id: "r1", p_response: "Enjoy",
    });
  });

  it("says why it was refused", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "This membership is not frozen", code: "55000", hint: "not_frozen" } });
    await expect(unfreezeMember("m1")).rejects.toMatchObject({ key: "not_frozen" });
    expect(lifecycleErrorKey({ message: "x", code: "42501" })).toBe("not_allowed");
    expect(lifecycleErrorKey({ message: "Request not found or already answered", code: "P0002" })).toBe("answered");
    expect(lifecycleErrorKey({ message: "Member not found", code: "P0002" })).toBe("failed");
    expect(lifecycleErrorKey({ message: "x", code: "55000", hint: "something new" })).toBe("failed");
  });

  it("counts both ends of a freeze", () => {
    expect(freezeLength("2026-06-10", "2026-06-10")).toBe(1);
    expect(freezeLength("2026-02-27", "2026-03-01")).toBe(3);
    expect(freezeLength("2026-06-10", "2026-06-09")).toBe(0);
    expect(freezeLength("", "2026-06-09")).toBe(0);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("cancelling", () => {
  it("asks for the ending chosen and gives back the last day", async () => {
    rpc.mockResolvedValue({ data: { last_day: "2026-06-30", cancel_at: "2026-06-30", expiry_date: "2026-06-30", cancelled_bookings: 1 }, error: null });
    await expect(cancelMembership({ memberId: "m1", type: "end_of_period", reason: "relocation", note: "Dubai" }))
      .resolves.toMatchObject({ lastDay: "2026-06-30", cancelledBookings: 1, freeze: null });
    expect(rpc).toHaveBeenCalledWith("member_cancel", {
      p_member_id: "m1", p_when: "end_of_period", p_reason: "relocation", p_note: "Dubai", p_request_id: null, p_response: null,
    });
  });

  it("offers the end of the period only while there is one, on the gym's calendar", () => {
    const lateEvening = new Date("2026-06-10T22:30:00Z"); // already the 11th in Riyadh
    expect(paidUntil("2026-06-10", "UTC", lateEvening)).toBe("2026-06-10");
    expect(paidUntil("2026-06-10", "Asia/Riyadh", lateEvening)).toBeNull();
    expect(paidUntil(null, "UTC", lateEvening)).toBeNull();
    expect(paidUntil("", "UTC", lateEvening)).toBeNull();
  });
});

describe("history and reasons", () => {
  it("keeps the events it knows, in the order given", async () => {
    rpc.mockResolvedValue({
      data: { freeze: null, events: [
        { id: "2", event: "unfrozen", on: "2026-06-13", days: 3 },
        { id: "x", event: "teleported", on: "2026-06-13" },
        { id: "1", event: "frozen", on: "2026-06-10", until: "2026-06-14", days: 5, reason: "travel", note: "Away" },
      ] }, error: null,
    });
    const { events } = await fetchMemberHistory("m1");
    expect(events.map((e) => e.event)).toEqual(["unfrozen", "frozen"]);
    expect(events[1]).toEqual({ id: "1", event: "frozen", on: "2026-06-10", until: "2026-06-14", days: 5, reason: "travel", note: "Away" });
  });

  it("reads the summary, and an empty one as nothing", () => {
    expect(parseCancellationSummary({ days: 90, total: 3, reasons: [{ reason: "financial", count: 2 }, { reason: "new", count: 1 }], leaving: 1, frozen: 4 }))
      .toEqual({ days: 90, total: 3, reasons: [{ reason: "financial", count: 2 }, { reason: "other", count: 1 }], leaving: 1, frozen: 4 });
    expect(parseCancellationSummary(null).reasons).toEqual([]);
  });
});
