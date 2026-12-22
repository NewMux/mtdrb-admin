import { beforeEach, describe, expect, it } from "vitest";
import { addDays, isoDay } from "./memberGoalsMock";
import { mockMemberLifecycleRpc } from "./memberLifecycleMock";

type Row = Record<string, unknown>;
const today = isoDay(new Date());
let store: Record<string, Row[]>;
const tables = { rows: (t: string) => (store[t] ??= []), persist: () => {} };
const call = (name: string, args: Row = {}) => mockMemberLifecycleRpc(name, { p_member_id: "m1", ...args }, tables);

beforeEach(() => {
  store = {
    members: [{ id: "m1", status: "active", membership_status: "active", expiry_date: addDays(today, 10) }],
    classes: [{ id: "c1", start_time: `${addDays(today, 3)}T12:00:00` }, { id: "c2", start_time: `${addDays(today, 20)}T12:00:00` }],
    class_bookings: [{ id: "b1", class_id: "c1", member_id: "m1", status: "booked" }, { id: "b2", class_id: "c2", member_id: "m1", status: "booked" }],
    membership_requests: [{ id: "r1", member_id: "m1", kind: "freeze", status: "pending" }],
    gym_settings: [{ metadata: { general: { name: "Gym" } } }],
  };
});

describe("the demo's freeze and cancellation", () => {
  it("freezes, moves the paid end out, gives places back and answers the request", () => {
    const { data } = call("member_freeze", { p_from: today, p_to: addDays(today, 6), p_reason: "travel", p_request_id: "r1" }) as { data: Row };
    expect(data).toMatchObject({ expiry_date: addDays(today, 17), cancelled_bookings: 1, freeze: { active: true } });
    expect(store.class_bookings.map((b) => b.status)).toEqual(["cancelled", "booked"]);
    expect(store.membership_requests[0].status).toBe("approved");
    // Back the same day: nothing was used, so nothing is added.
    expect((call("member_unfreeze") as { data: Row }).data).toMatchObject({ expiry_date: addDays(today, 10), freeze: null, frozen_days: 0 });
    expect(((call("member_history") as { data: Row }).data.events as Row[]).map((e) => e.event).sort()).toEqual(["frozen", "unfrozen"]);
  });

  it("refuses what the database refuses", () => {
    expect(call("member_freeze", { p_from: addDays(today, -1), p_to: today })?.error?.hint).toBe("dates");
    expect(call("member_freeze", { p_from: addDays(today, 11), p_to: addDays(today, 12) })?.error?.hint).toBe("ends_first");
    expect(call("member_unfreeze")?.error?.hint).toBe("not_frozen");
    expect(call("member_cancel_undo")?.error?.hint).toBe("not_cancelled");
    expect(call("member_cancel", { p_when: "immediate", p_request_id: "nope" })?.error?.code).toBe("P0002");
  });

  it("cancels at the end of the period, and counts it only once it has ended", () => {
    expect((call("member_cancel", { p_when: "end_of_period", p_reason: "financial" }) as { data: Row }).data).toMatchObject({ last_day: addDays(today, 10), cancelled_bookings: 1 });
    expect((call("member_cancellation_summary") as { data: Row }).data).toMatchObject({ total: 0, leaving: 1 });
    call("member_cancel_undo");
    call("member_cancel", { p_when: "immediate", p_reason: "financial" });
    expect((call("member_cancellation_summary") as { data: Row }).data).toMatchObject({ total: 1, leaving: 0, reasons: [{ reason: "financial", count: 1 }] });
  });

  it("saves booking rules beside the other settings", () => {
    call("booking_rules_save", { p_rules: { open_days: 7 } });
    expect(store.gym_settings[0].metadata).toEqual({ general: { name: "Gym" }, booking: { open_days: 7 } });
  });
});
