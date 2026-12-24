import { describe, expect, it } from "vitest";
import { createMockSupabaseClient } from "./mockSupabaseClient";
import { addDays, DEMO_SHARED_MEMBER_ID, isoDay } from "./memberGoalsMock";
import { DEMO_MEMBERS } from "./demoData";
import { parseGoalSummary, parseMemberFitness, parseMemberProgress } from "../api/memberGoals";

// The demo backend answers the goal functions the way the database does, so the
// screens (and the e2e tests) see the same statuses and refusals.
const client = createMockSupabaseClient();
// rpc() is typed as an answer or a query builder; these functions always answer.
const rpc = client.rpc as unknown as (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
const today = isoDay(new Date());

describe("demo member goals", () => {
  it("reads a member's progress, history and weeks", async () => {
    const p = parseMemberProgress((await rpc("member_progress", { p_member_id: DEMO_MEMBERS[0].id })).data);
    expect(p.goal).toMatchObject({ goalType: "lose_weight", progress: { kind: "weight", status: "on_track", startKg: 78, currentKg: 73.2, targetKg: 70 } });
    expect(p.history).toHaveLength(1);
    expect(p.weeks).toHaveLength(8);
  });

  it("refuses an unsafe pace in the database's words", async () => {
    const { error } = await rpc("member_main_goal_save", {
      p_member_id: DEMO_MEMBERS[5].id, p_goal_type: "lose_weight", p_start_weight_kg: 90, p_target_weight_kg: 70, p_target_date: addDays(today, 28),
    });
    expect(error?.message).toMatch(/^That pace is faster than is safe \(at most 0\.9 kg a week\)/);
  });

  it("returns the customer's own side only for the member who shares it", async () => {
    const range = { p_from: addDays(today, -29), p_to: today };
    const shared = parseMemberFitness((await rpc("member_fitness", { p_member_id: DEMO_SHARED_MEMBER_ID, ...range })).data);
    expect(shared).toMatchObject({ shared: true, profile: { age: 34 }, stepsTarget: 9000 });
    expect(shared.watchWorkouts.map((w) => w.kind)).toContain("cycle");
    const other = parseMemberFitness((await rpc("member_fitness", { p_member_id: DEMO_MEMBERS[0].id, ...range })).data);
    expect(other).toMatchObject({ shared: false, profile: null, weights: [], watchWorkouts: [], stepsTarget: null });
    expect(other.workouts.length).toBeGreaterThan(0);
  });

  it("counts members by goal", async () => {
    const s = parseGoalSummary((await rpc("member_main_goal_summary")).data);
    expect(s.withGoal).toBe(s.byGoal.reduce((n, g) => n + g.members, 0));
    expect(s.withGoal).toBeLessThanOrEqual(s.activeMembers);
  });
});
