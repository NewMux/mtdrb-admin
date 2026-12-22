import { beforeEach, describe, expect, it } from "vitest";
import { addDays, isoDay, weekStart } from "./memberGoalsMock";
import { DEMO_ACCOUNT_KEY } from "./oauthMock";
import { demoTargets, mockPortalRpc, resetDemoPortal } from "./portalMock";
import { parseOverview, parsePlan, parseWeek } from "../api/portal";

const as = (who: string) => {
  resetDemoPortal();
  sessionStorage.setItem(DEMO_ACCOUNT_KEY, who);
};
const rpc = (name: string, args?: Record<string, unknown>) => mockPortalRpc(name, args)!;
const today = isoDay(new Date());

beforeEach(() => as("customer"));

describe("the demo's calculator", () => {
  const man = {
    sex: "male", birth_date: `${Number(today.slice(0, 4)) - 30}-01-01`, height_cm: 180, weight_kg: 80, activity_level: "moderate", experience: null,
    training_days: null, session_minutes: null, equipment: [], location: null, units: "metric", pregnant_or_nursing: false,
  };

  // The worked figures of supabase/tests/fitness_profile_and_goals.test.sql's reference
  // person: BMR 10*80 + 6.25*180 - 5*30 + 5 = 1780, TDEE 1780 * 1.55 = 2759.
  it("follows fitness_targets()", () => {
    expect(demoTargets(man, "maintain", null, null)).toMatchObject({ bmr: 1780, tdee: 2759, calories: 2760, adjustment: 0, protein_g: 128, water_ml: 2800 });
    expect(demoTargets(man, "lose_weight", 0.5, 75)).toMatchObject({ calories: 2210, protein_g: 160, weekly_rate_kg: 0.5, weeks_to_target: 10 });
    expect(demoTargets(man, "lose_weight", 2, null)).toMatchObject({ rate_capped: true, deficit_capped: true });
    expect(demoTargets(man, "lose_weight", 0.5, 55)).toMatchObject({ allowed: false, reason: "target_below_healthy_bmi" });
    expect(demoTargets({ ...man, birth_date: `${Number(today.slice(0, 4)) - 16}-01-01` }, "lose_weight", 0.5, 75)).toMatchObject({
      maintenance_reason: "under_18", adjustment: 0, weekly_rate_kg: 0,
    });
    expect(demoTargets({ ...man, height_cm: null }, "maintain", null, null)).toBeNull();
  });
});

describe("the demo customer", () => {
  it("has a plan, a falling trend and something to answer in last week's check-in", () => {
    const plan = parsePlan(rpc("portal_fitness_profile").data);
    expect(plan.onboarded).toBe(true);
    expect(plan.missing).toEqual([]);
    expect(plan.goal?.goalType).toBe("lose_weight");
    expect(plan.progress?.status).toMatch(/on_track|behind/);
    expect(plan.progress?.projectedDate).not.toBeNull();

    const last = addDays(weekStart(today), -7);
    const week = parseWeek(rpc("portal_week_summary", { p_week_start: last }).data);
    expect(week.checkin?.available).toBe(true);
    const answered = parseWeek(rpc("portal_week_checkin_decide", { p_week_start: last, p_accept: true }).data);
    expect(answered.checkin).toMatchObject({ decided: true, accepted: true });
    expect(parsePlan(rpc("portal_fitness_profile").data).goal?.calories).toBe(week.checkin?.suggestedCalories);
    expect(rpc("portal_week_checkin_decide", { p_week_start: last, p_accept: false }).error?.message).toMatch(/already answered/);
  });

  it("refuses a new entry without personal tracking, but lets a day be corrected", () => {
    as("free");
    expect(rpc("portal_weight_log", { p_day: addDays(today, 1), p_weight_kg: 74 }).error).toMatchObject({ code: "42501", hint: "tracking_locked" });
    expect(rpc("portal_water_add", { p_day: today, p_delta_ml: 250 }).error).toBeNull();
    expect(rpc("portal_food_add", { p_day: today, p_meal: "snack", p_name: "Apple", p_calories: 80 }).error?.hint).toBe("tracking_locked");
  });

  it("starts empty for a new customer, and connects with a code", () => {
    as("new_customer");
    expect(parsePlan(rpc("portal_fitness_profile").data).onboarded).toBe(false);
    expect(parseOverview(rpc("portal_overview").data).memberships).toEqual([]);
    expect(rpc("portal_claim_invite", { p_code: "wrong" }).error?.message).toMatch(/not valid/);
    rpc("portal_claim_invite", { p_code: "ABCD1234" });
    expect(parseOverview(rpc("portal_overview").data).memberships).toHaveLength(1);
  });

  it("leaves other functions to the rest of the demo, and says when one is missing", () => {
    expect(mockPortalRpc("platform_overview")).toBeUndefined();
    expect(rpc("portal_not_there").error?.code).toBe("42883");
  });
});

describe("the demo's bookings", () => {
  const list = () => rpc("portal_classes", { p_member_id: "demo-portal-member" }).data as Array<Record<string, unknown>>;
  const full = () => list().find((c) => c.spots_left === 0) as Record<string, unknown>;

  it("queues for a full class and leaves again", () => {
    const id = full().class_id;
    expect(rpc("portal_book_class", { p_class_id: id }).error?.hint).toBe("class_full");
    expect(rpc("portal_waitlist_join", { p_class_id: id }).data).toEqual({ position: 3 });
    expect(full().waitlist_position).toBe(3);
    expect(parseOverview(rpc("portal_overview").data).waitlists).toHaveLength(1);
    rpc("portal_waitlist_leave", { p_class_id: id });
    expect(full().waitlist_position).toBeNull();
    expect(rpc("portal_waitlist_join", { p_class_id: list().find((c) => c.spots_left !== 0)?.class_id }).error?.hint).toBe("has_places");
  });

  it("counts a cancellation as late only after the free time", () => {
    const [soon, later] = parseOverview(rpc("portal_overview").data).upcoming;
    expect(rpc("portal_cancel_booking", { p_booking_id: later.id }).data).toMatchObject({ late: false, strikes: 0 });
    expect(rpc("portal_cancel_booking", { p_booking_id: soon.id }).data).toMatchObject({ late: true, strikes: 1, strike_limit: 3 });
    expect(rpc("portal_cancel_booking", { p_booking_id: soon.id }).error?.hint).toBe("booking_gone");
  });

  it("keeps the days of a freeze request", () => {
    rpc("portal_request_freeze", { p_member_id: "demo-portal-member", p_from: addDays(today, 3), p_to: addDays(today, 9) });
    expect(parseOverview(rpc("portal_overview").data).requests[0]).toMatchObject({ kind: "freeze", status: "pending", freezeFrom: addDays(today, 3) });
    expect(rpc("portal_request_freeze", { p_from: addDays(today, -3), p_to: today }).error?.hint).toBe("dates");
  });
});
