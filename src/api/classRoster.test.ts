import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { bookMember, excuseBooking, memberWarning, parseRoster, promoteFromWaitlist, rosterErrorKey } from "./classRoster";

const cls = { id: "c1", name: "Yoga", status: "scheduled", start_time: "s", end_time: "e", capacity: 2, taken: 1, spots_left: 1 };

beforeEach(() => rpc.mockReset());

describe("parseRoster", () => {
  it("reads the class, the bookings and who is waiting", () => {
    const r = parseRoster({
      class: cls,
      bookings: [
        { id: "b1", member_id: "m1", first_name: "Sara", last_name: null, status: "booked", from_waitlist: true, can_book: true },
        { id: "b2", member_id: "m2", first_name: "X", status: "unheard_of" },
      ],
      waitlist: [{ id: "w1", member_id: "m3", first_name: "Omar", last_name: "Ali", can_book: false }],
    });
    expect(r).toMatchObject({ taken: 1, spotsLeft: 1, capacity: 2 });
    expect(r.bookings).toHaveLength(1);
    expect(r.bookings[0]).toMatchObject({ name: "Sara", fromWaitlist: true, checkInTime: null });
    expect(r.waitlist[0]).toMatchObject({ name: "Omar Ali", canBook: false });
  });

  it("reads the class's rules and what counts against someone", () => {
    const r = parseRoster({
      class: { ...cls, rules: { cancel_hours: 12, strike_limit: 3 } },
      bookings: [{ id: "b1", member_id: "m1", first_name: "Sara", status: "cancelled", late_cancel: true, excused: false, strikes: 3, blocked_until: "2026-07-01T00:00:00Z" }],
    });
    expect(r.rules).toMatchObject({ cancelHours: 12, strikeLimit: 3, waitlist: true });
    expect(r.bookings[0]).toMatchObject({ lateCancel: true, excused: false, strikes: 3, blockedUntil: "2026-07-01T00:00:00Z" });
    // An older answer without them changes nothing.
    expect(parseRoster({ class: cls }).rules.strikeLimit).toBe(0);
  });

  it("refuses anything that is not a roster", () => {
    expect(() => parseRoster(null)).toThrow();
    expect(() => parseRoster({ bookings: [] })).toThrow();
  });
});

describe("refusals", () => {
  it("use the function's hint, then the permission code", () => {
    expect(rosterErrorKey({ hint: "class_full", code: "55000" })).toBe("class_full");
    expect(rosterErrorKey({ hint: "drop table", code: "42501" })).toBe("not_allowed");
    expect(rosterErrorKey({ hint: null, code: "XX000" })).toBe("failed");
  });

  it("reach the screen as a RosterError", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "full", hint: "class_full" } });
    await expect(bookMember("c1", "m1")).rejects.toMatchObject({ name: "RosterError", key: "class_full" });
  });
});

it("asks for the next person when nobody is named", async () => {
  rpc.mockResolvedValue({ data: { class: cls }, error: null });
  await promoteFromWaitlist("c1");
  expect(rpc).toHaveBeenCalledWith("class_waitlist_promote", { p_class_id: "c1", p_entry_id: null });
});

it("excuses a strike, or counts it again", async () => {
  rpc.mockResolvedValue({ data: { class: cls }, error: null });
  await excuseBooking("b1", false);
  expect(rpc).toHaveBeenCalledWith("class_booking_excuse", { p_booking_id: "b1", p_excused: false });
});

describe("memberWarning", () => {
  const today = "2026-06-10";
  it("says when they are frozen, both ends included", () => {
    const frozen = { status: "suspended", membership_status: "active", expiry_date: "2026-08-01", freeze_from: "2026-06-01", freeze_until: today };
    expect(memberWarning(frozen, today)).toBe("frozen");
    expect(memberWarning({ ...frozen, status: "active" }, "2026-06-11")).toBeNull();
  });

  it("follows the rule the database books by", () => {
    expect(memberWarning({ status: "active", membership_status: "active", expiry_date: today }, today)).toBeNull();
    expect(memberWarning({ status: "active", membership_status: "trial", expiry_date: null }, today)).toBeNull();
    expect(memberWarning({ status: "active", membership_status: "active", expiry_date: "2026-06-09" }, today)).toBe("expired");
    expect(memberWarning({ status: "suspended", membership_status: "suspended", expiry_date: null }, today)).toBe("not_active");
  });
});
