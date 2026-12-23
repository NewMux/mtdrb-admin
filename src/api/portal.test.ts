import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));

import {
  EMPTY_PROFILE, PortalError, fetchDay, fetchProgress, fetchTracking, levelFor, logWeight, parsePlan, parseWeek, portalErrorKey, previewGoal, quotePromo, requestChange,
  saveProfile, setGoal, cancelBooking, joinWaitlist, parseOverview, membershipRequests, membershipStanding, requestFreeze, fetchClasses,
} from "./portal";

const answer = (data: unknown) => rpc.mockResolvedValueOnce({ data, error: null });

beforeEach(() => rpc.mockReset());

describe("reading the portal functions", () => {
  it("reads an account that has answered nothing as empty, not as zeros", () => {
    const plan = parsePlan({ onboarded: false, profile: null, missing: ["sex", "height_cm"], goal: null, targets: null, progress: null });
    expect(plan.onboarded).toBe(false);
    expect(plan.profile).toEqual(EMPTY_PROFILE);
    expect(plan.missing).toEqual(["sex", "height_cm"]);
    expect(plan.targets).toBeNull();
    expect(plan.progress).toBeNull();
  });

  it("adds up a day's food and takes numbers sent as text", async () => {
    answer({
      day: "2026-06-01",
      food: [
        { id: "a", meal: "breakfast", name: "Oats", calories: 300, protein_g: "12.5", carbs_g: 50, fat_g: null },
        { id: "b", meal: "lunch", name: "Rice", calories: 450, protein_g: 20, carbs_g: 60, fat_g: 10 },
      ],
    });
    const day = await fetchDay("2026-06-01");
    expect(rpc).toHaveBeenCalledWith("portal_fitness_day", { p_day: "2026-06-01" });
    expect(day.eaten).toEqual({ calories: 750, proteinG: 32.5, carbsG: 110, fatG: 10 });
  });

  it("keeps a weekly goal that was never set apart from zero", async () => {
    answer({ streak: 2, weekly_goal: null, week_workouts: 1, season: { xp: 320 }, badges: [{ badge: "x" }] });
    const progress = await fetchProgress("2026-06-01");
    expect(progress.weeklyGoal).toBeNull();
    expect(progress).toMatchObject({ streak: 2, weekWorkouts: 1, seasonXp: 320, badges: 1 });
  });

  it("treats tracking it can't read as locked", async () => {
    answer({});
    expect((await fetchTracking("2026-06-01")).unlocked).toBe(false);
  });

  it("reads a week with nothing in it without inventing averages", () => {
    const week = parseWeek({ week_start: "2026-06-01", week_end: "2026-06-07", food: { days_logged: 0, avg_calories: null } });
    expect(week.food).toEqual({ daysLogged: 0, avgCalories: null, avgProteinG: null });
    expect(week.checkin).toBeNull();
  });

  it("finds the season level and what is left to the next", () => {
    expect(levelFor(0)).toEqual({ key: "bronze", next: 300 });
    expect(levelFor(300).key).toBe("silver");
    expect(levelFor(99999)).toEqual({ key: "elite", next: null });
  });
});

describe("writing through the portal functions", () => {
  it("saves the whole profile, so nothing left out is wiped", async () => {
    answer({ onboarded: true });
    await saveProfile({ ...EMPTY_PROFILE, sex: "female", heightCm: 165 });
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe("portal_fitness_profile_save");
    expect(args).toMatchObject({ p_sex: "female", p_height_cm: 165, p_activity_level: null });
  });

  it("lets the database work out targets unless own numbers are given", async () => {
    answer({});
    await setGoal({ goalType: "maintain", targetWeightKg: null, weeklyRateKg: null });
    expect(rpc.mock.calls[0]).toEqual(["portal_goal_set", expect.objectContaining({ p_goal_type: "maintain", p_mode: "auto" })]);
    answer({});
    await setGoal(
      { goalType: "maintain", targetWeightKg: null, weeklyRateKg: null },
      { own: { calories: 2000, proteinG: null, carbsG: null, fatG: null } },
    );
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_mode: "manual" });
  });

  it("names an answer that was cleared instead of planning with the saved one", async () => {
    const preview = await previewGoal(
      { goalType: "maintain", targetWeightKg: null, weeklyRateKg: null },
      { ...EMPTY_PROFILE, sex: "female", birthDate: "1994-03-12", heightCm: 168, activityLevel: "light" },
    );
    expect(preview).toMatchObject({ complete: false, missing: ["weight_kg"], targets: null });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sends a plan and a promo code only with a renewal", async () => {
    answer(null);
    await requestChange("m1", "freeze", "  ", "plan-1", "NEW10");
    expect(rpc).toHaveBeenCalledWith("portal_request_change", { p_member_id: "m1", p_kind: "freeze", p_note: null, p_plan_id: null, p_promo_code: null });
    answer(null);
    await requestChange("m1", "renew", "", "plan-1", " new10 ");
    expect(rpc).toHaveBeenLastCalledWith("portal_request_change", { p_member_id: "m1", p_kind: "renew", p_note: null, p_plan_id: "plan-1", p_promo_code: "new10" });
  });

  it("asks what a promo code does", async () => {
    answer({ code: "NEW10", price: 25, off: 2.5, final: 22.5, currency: "BHD" });
    expect(await quotePromo("t1", "plan-1", " new10 ")).toEqual({ price: 25, off: 2.5, final: 22.5 });
    expect(rpc).toHaveBeenLastCalledWith("portal_promo_quote", { p_tenant_id: "t1", p_plan_id: "plan-1", p_code: "new10" });
    answer({ problem: "promo_ended" });
    expect(await quotePromo("t1", "plan-1", "old")).toEqual({ problem: "promo_ended" });
    answer({ problem: "something_new" });
    expect(await quotePromo("t1", "plan-1", "old")).toEqual({ problem: "promo_unknown" });
  });
});

describe("booking, the waitlist and a freeze", () => {
  it("says where a membership stands by its dates, and offers only what can be answered", () => {
    const today = { member_id: "m1", tenant_name: "Gym", status: "active", membership_status: "active", can_book: true, days_left: 12 };
    const of = (over: object) => {
      const [m] = parseOverview({ memberships: [{ ...today, ...over }] }).memberships;
      return [membershipStanding(m), membershipRequests(m).join(" ")];
    };
    expect(of({})).toEqual(["active", "renew freeze cancel"]);
    expect(of({ membership_status: "trial" })).toEqual(["trial", "renew freeze cancel"]);
    expect(of({ pending_requests: ["renew"] })).toEqual(["active", "freeze cancel"]);
    // The record still says active, but the plan has run out.
    expect(of({ can_book: false, days_left: -2 })).toEqual(["expired", "renew"]);
    expect(of({ can_book: false, days_left: null })).toEqual(["notStarted", "renew cancel"]);
    expect(of({ status: "pending", membership_status: "inactive", can_book: false, days_left: null })).toEqual(["pending", "renew"]);
    expect(of({ status: "inactive", can_book: false })).toEqual(["inactive", "renew"]);
    expect(of({ status: "suspended", can_book: false, freeze: { from: "2026-12-01", until: "2027-01-05", active: true } })).toEqual(["frozen", "renew cancel"]);
    expect(of({ cancel_at: "2027-01-01" })).toEqual(["active", "renew"]);
    expect(of({ tenant_active: false })[1]).toBe("");
  });

  it("reads a frozen, leaving or paused membership and the place in the queue", () => {
    const o = parseOverview({
      memberships: [{
        member_id: "m1", tenant_name: "Gym", freeze: { from: "2026-06-01", until: "2026-06-14", active: true }, cancel_at: "2026-07-01",
        booking_rules: { cancel_hours: 12, strike_limit: 3 }, strikes: 2, booking_blocked_until: "2026-06-20T08:00:00Z",
      }, { member_id: "m2" }],
      upcoming: [{ booking_id: "b1", start_time: "2026-06-20T08:00:00Z", from_waitlist: true, cancel_free_until: "2026-06-19T20:00:00Z" }],
      waitlists: [{ member_id: "m1", class_id: "c1", name: "Yoga", start_time: "2026-06-21T08:00:00Z", position: 2 }],
      cancelled: [{ booking_id: "b9", name: "Pilates", start_time: "2026-06-22T08:00:00Z", tenant_name: "Gulf Fit" }, { booking_id: null }],
      requests: [{ id: "r1", kind: "freeze", status: "pending", freeze_from: "2026-06-01", freeze_until: "2026-06-14" }],
    });
    expect(o.memberships[0]).toMatchObject({
      freeze: { from: "2026-06-01", until: "2026-06-14", active: true }, cancelAt: "2026-07-01", strikes: 2, blockedUntil: "2026-06-20T08:00:00Z",
      rules: { cancelHours: 12, strikeLimit: 3 },
    });
    expect(o.memberships[1]).toMatchObject({ freeze: null, cancelAt: null, strikes: 0, blockedUntil: null });
    expect(o.upcoming[0]).toMatchObject({ fromWaitlist: true, cancelFreeUntil: "2026-06-19T20:00:00Z" });
    expect(o.cancelled).toEqual([{ id: "b9", name: "Pilates", start: "2026-06-22T08:00:00Z", business: "Gulf Fit" }]);
    expect(o.waitlists).toEqual([{ memberId: "m1", classId: "c1", name: "Yoga", start: "2026-06-21T08:00:00Z", room: null, business: "", position: 2 }]);
    expect(o.requests[0]).toMatchObject({ freezeFrom: "2026-06-01", freezeUntil: "2026-06-14" });
  });

  it("reads a class's times and its waitlist", async () => {
    answer([{ class_id: "c1", start_time: "2026-06-20T08:00:00Z", opens_at: "2026-06-13T00:00:00Z", waitlist_open: true, waitlist_position: null }]);
    expect((await fetchClasses("m1"))[0]).toMatchObject({ opensAt: "2026-06-13T00:00:00Z", closesAt: null, waitlistOpen: true, waitlistPosition: null });
  });

  it("tells a late cancellation and where it leaves them", async () => {
    answer({ late: true, strikes: 3, strike_limit: 3, blocked_until: "2026-06-27T08:00:00Z" });
    await expect(cancelBooking("b1")).resolves.toEqual({ late: true, strikes: 3, strikeLimit: 3, blockedUntil: "2026-06-27T08:00:00Z" });
    answer(null); // a database without the rules yet
    await expect(cancelBooking("b1")).resolves.toEqual({ late: false, strikes: 0, strikeLimit: 0, blockedUntil: null });
  });

  it("joins a waitlist and asks for a freeze with its days", async () => {
    answer({ position: 3 });
    await expect(joinWaitlist("m1", "c1")).resolves.toBe(3);
    answer("r1");
    await requestFreeze("m1", "2026-06-01", "2026-06-14", " ");
    expect(rpc).toHaveBeenLastCalledWith("portal_request_freeze", { p_member_id: "m1", p_from: "2026-06-01", p_to: "2026-06-14", p_note: null });
  });
});

describe("refusals", () => {
  it("tells the booking refusals apart by their hint", () => {
    expect(portalErrorKey(new PortalError("Whatever", "55000", "not_open"))).toBe("portal.errors.notOpen");
    expect(portalErrorKey(new PortalError("Whatever", "55000", "waitlist_full"))).toBe("portal.errors.waitlistFull");
  });

  it("knows the tracking gate by its hint, whatever the message says", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Anything", code: "42501", hint: "tracking_locked" } });
    const error = await logWeight("2026-06-01", 70, null).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PortalError);
    expect(portalErrorKey(error)).toBe("portal.errors.trackingLocked");
  });

  it("names the refusals it knows and no others", () => {
    expect(portalErrorKey(new PortalError("This class is full"))).toBe("portal.errors.classFull");
    expect(portalErrorKey(new PortalError("relation does not exist"))).toBeNull();
  });
});
