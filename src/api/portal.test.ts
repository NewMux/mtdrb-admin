import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));

import {
  EMPTY_PROFILE, PortalError, fetchDay, fetchProgress, fetchTracking, levelFor, logWeight, parsePlan, parseWeek, portalErrorKey, previewGoal, requestChange,
  saveProfile, setGoal,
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

  it("sends a plan only with a renewal", async () => {
    answer(null);
    await requestChange("m1", "freeze", "  ", "plan-1");
    expect(rpc).toHaveBeenCalledWith("portal_request_change", { p_member_id: "m1", p_kind: "freeze", p_note: null, p_plan_id: null });
  });
});

describe("refusals", () => {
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
