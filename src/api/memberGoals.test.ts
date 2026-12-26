import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import {
  cleanSets,
  fetchMemberProgress,
  importMemberGoals,
  parseGoalSummary,
  parseMemberFitness,
  refusalKey,
  saveMeasurement,
  saveMemberGoal,
  saveMemberWorkout,
} from "./memberGoals";
import en from "../i18n";
import ar from "../i18n.ar";
import { i18nReady } from "../i18n";

beforeEach(() => rpc.mockReset());

describe("saveMemberGoal", () => {
  it("sends the goal to member_main_goal_save and reads it back", async () => {
    rpc.mockResolvedValue({
      data: { id: "g1", goal_type: "lose_weight", start_weight_kg: "90.00", target_weight_kg: 80, status: "active", started_on: "2026-12-21",
              progress: { kind: "weight", status: "on_track", percent: 20 } },
      error: null,
    });
    const goal = await saveMemberGoal("m1", { goalType: "lose_weight", targetWeightKg: 80, notes: "  " });
    expect(rpc).toHaveBeenCalledWith("member_main_goal_save", {
      p_member_id: "m1", p_goal_type: "lose_weight", p_target_weight_kg: 80, p_target_date: null,
      p_weekly_sessions_target: null, p_notes: null, p_start_weight_kg: null,
    });
    expect(goal).toMatchObject({ startWeightKg: 90, targetWeightKg: 80, progress: { status: "on_track", percent: 20 } });
  });

  it("throws the database's refusal with its code", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Pick a goal", code: "22023" } });
    await expect(saveMemberGoal("m1", { goalType: "sport" })).rejects.toMatchObject({ message: "Pick a goal", code: "22023" });
  });
});

describe("measurements and import", () => {
  it("leaves out what was not measured rather than sending zeros", async () => {
    rpc.mockResolvedValue({ data: { id: "x", day: "2026-12-21", weight_kg: 80.5 }, error: null });
    await saveMeasurement("m1", { day: "2026-12-21", weightKg: 80.5 });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_weight_kg: 80.5, p_body_fat_pct: null, p_waist_cm: null, p_source: "manual" });
  });

  it("asks for the goals of the members just imported", async () => {
    rpc.mockResolvedValue({ data: 2, error: null });
    expect(await importMemberGoals(["a", "b"])).toBe(2);
    expect(rpc).toHaveBeenCalledWith("member_main_goal_import", { p_member_ids: ["a", "b"] });
  });
});

describe("reading answers", () => {
  it("survives an empty answer", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await fetchMemberProgress("m1")).toMatchObject({ goal: null, measurements: [], weeks: [], shared: false });
    expect(parseGoalSummary(null)).toEqual({ activeMembers: 0, withGoal: 0, byGoal: [] });
  });

  it("drops anything private when the log is not shared, whatever arrives", () => {
    const answer = {
      linked: true, shared: false, profile: { sex: "male", age: 30 }, goal: { goal_type: "lose_weight" },
      goal_progress: { status: "behind" }, weights: [{ day: "2026-12-01", weight_kg: 80 }],
      workouts: [{ id: "w", day: "2026-12-01", title: "Legs", source: "Gym", editable: true, sets: [] }],
    };
    const hidden = parseMemberFitness(answer);
    expect(hidden).toMatchObject({ profile: null, goal: null, goalProgress: null, weights: [] });
    expect(hidden.workouts).toHaveLength(1);
    expect(parseMemberFitness({ ...answer, shared: true })).toMatchObject({ profile: { age: 30 }, goal: { goalType: "lose_weight" } });
  });

  it("shows a watch's steps and workouts only while the log is shared", () => {
    const answer = {
      linked: true, days: [{ day: "2026-12-20", calories: 0, steps: 8120 }],
      health: { steps_target: 9000, workouts: [{ id: "h1", day: "2026-12-20", kind: "padel", source: "Apple Watch", duration_min: 55, calories: null, distance_m: null, same_session: false, counts: true }] },
    };
    expect(parseMemberFitness({ ...answer, shared: false })).toMatchObject({ watchWorkouts: [], stepsTarget: null, days: [{ steps: null }] });
    // A kind of workout only a newer app knows is still a workout.
    expect(parseMemberFitness({ ...answer, shared: true })).toMatchObject({
      stepsTarget: 9000, days: [{ steps: 8120 }], watchWorkouts: [{ kind: "other", minutes: 55, source: "Apple Watch", counts: true }],
    });
  });

  it("keeps the calories the app logged when a session is edited", async () => {
    const [w] = parseMemberFitness({ workouts: [{ id: "w1", day: "2026-12-20", editable: true, calories_burned: 320, sets: [{ exercise: "Row", reps: 10 }] }] }).workouts;
    rpc.mockResolvedValue({ data: "w1", error: null });
    await saveMemberWorkout("m1", { ...w, title: "Rowing" });
    expect(rpc).toHaveBeenCalledWith("member_workout_save", expect.objectContaining({ p_id: "w1", p_title: "Rowing", p_calories_burned: 320 }));
  });

  it("drops blank rows from a session", () => {
    expect(cleanSets([
      { exercise: " Squat ", reps: 5, weightKg: 100 },
      { exercise: "", reps: 5, weightKg: null },
      { exercise: "Plank", reps: 0, weightKg: null },
    ])).toEqual([{ exercise: "Squat", reps: 5, weight_kg: 100 }]);
  });

  it("keeps a time and a distance, so an edit never loses them", () => {
    const sets = [{ exercise: "Assault Bike", reps: 1, weight_kg: null, seconds: 750, distance_m: 6200 }];
    const read = parseMemberFitness({ workouts: [{ id: "w", day: "2026-12-20", sets: [...sets, { exercise: "Squat", reps: 5, weight_kg: 100, seconds: null, distance_m: null }] }] }).workouts[0]!.sets;
    expect(read).toEqual([{ exercise: "Assault Bike", reps: 1, weightKg: null, seconds: 750, metres: 6200 }, { exercise: "Squat", reps: 5, weightKg: 100 }]);
    expect(cleanSets(read)).toEqual([...sets, { exercise: "Squat", reps: 5, weight_kg: 100 }]);
  });
});

describe("refusals", () => {
  // The exact sentences in 20270101090000_member_goals.sql and the fitness functions it uses.
  const sentences = Object.values(
    import.meta.glob("../../supabase/migrations/20270101090000_member_goals.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>,
  ).join("");

  it("translates every range and goal check the migration words", async () => {
    await i18nReady;
    const worded = [...sentences.matchAll(/RAISE EXCEPTION '([^']+)'[^;]*USING ERRCODE = '22023'/g)]
      .map((m) => m[1].replace("%%", "%").replace("most % kg", "most 0.9 kg"))
      // Sent only by a client that bypasses the screens.
      .filter((m) => !["A goal ends as achieved or abandoned", "Unknown source", "Up to 500 members at a time"].includes(m));
    expect(worded.length).toBeGreaterThan(10);
    for (const message of worded) {
      const known = refusalKey(new Error(message));
      expect(known, message).not.toBeNull();
      expect(en.exists(known!.key), known!.key).toBe(true);
      const leaf = known!.key.split(".").pop()!;
      expect((ar.translation as unknown as { memberGoals: { errors: Record<string, string> } }).memberGoals.errors[leaf]).toBeTruthy();
    }
  });

  it("carries the safe pace into the sentence, and passes anything unknown over", () => {
    expect(refusalKey("That pace is faster than is safe (at most 0.9 kg a week); pick a later target date")).toEqual({
      key: "memberGoals.errors.unsafePace", values: { max: "0.9" },
    });
    expect(refusalKey(new Error("boom"))).toBeNull();
  });
});
