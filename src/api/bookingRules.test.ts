import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));

import { invalidClassRules, parseBookingRules, parseRuleNumber, readClassRules, writeClassRules } from "../utils/bookingRules";
import { saveBookingRules } from "./bookingRules";

beforeEach(() => rpc.mockReset());

describe("the business's rules", () => {
  it("restrict nothing until something is saved", () => {
    expect(parseBookingRules(undefined)).toEqual({
      openDays: 0, closeHours: 0, cancelHours: 0, perDay: 0, waitlist: true, waitlistMax: 0, promoteHours: 0, strikeLimit: 0, strikeDays: 30, blockDays: 7,
    });
  });

  it("read a mistake the way the database does", () => {
    expect(parseBookingRules({ open_days: "7", close_hours: -2, per_day: 999, strike_days: 0, waitlist: "no" }))
      .toMatchObject({ openDays: 0, closeHours: 0, perDay: 20, strikeDays: 1, waitlist: true });
  });

  it("are sent whole, and read back as saved", async () => {
    const rules = { ...parseBookingRules(null), openDays: 7, strikeLimit: 3 };
    rpc.mockResolvedValue({ data: { open_days: 7, strike_limit: 3, strikes_from: 1 }, error: null });
    await expect(saveBookingRules(rules)).resolves.toEqual(rules);
    expect(rpc).toHaveBeenCalledWith("booking_rules_save", { p_rules: {
      open_days: 7, close_hours: 0, cancel_hours: 0, per_day: 0, waitlist: true, waitlist_max: 0, promote_hours: 0, strike_limit: 3, strike_days: 30, block_days: 7,
    } });
    rpc.mockResolvedValue({ data: null, error: { message: "Only an admin can change the booking rules" } });
    await expect(saveBookingRules(rules)).rejects.toThrow("Only an admin");
  });

  it("take whole numbers within the limits only", () => {
    expect(parseRuleNumber("openDays", "14")).toBe(14);
    expect(parseRuleNumber("openDays", "366")).toBeNull();
    expect(parseRuleNumber("blockDays", "0")).toBeNull();
    expect(parseRuleNumber("closeHours", "1.5")).toBeNull();
    expect(parseRuleNumber("closeHours", "")).toBeNull();
  });
});

describe("a class's own rules", () => {
  it("keep only what differs, and nothing at all when nothing does", () => {
    expect(writeClassRules(readClassRules(undefined))).toBeNull();
    const own = { cancel_hours: 24, open_days: 0, waitlist: false };
    expect(readClassRules(own)).toEqual({ openDays: "0", closeHours: "", cancelHours: "24", waitlistMax: "", waitlist: "off" });
    expect(writeClassRules(readClassRules(own))).toEqual(own);
  });

  it("point out what cannot be a rule", () => {
    expect(invalidClassRules({ ...readClassRules(null), closeHours: "200", cancelHours: "12" })).toEqual(["closeHours"]);
  });
});
