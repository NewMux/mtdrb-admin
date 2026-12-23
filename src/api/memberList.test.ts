import { beforeEach, describe, expect, it, vi } from "vitest";

// A query builder that records every call and resolves like PostgREST.
type Call = [string, ...unknown[]];
let calls: Call[] = [];
let result: { data: unknown; error: unknown; count: number | null } = { data: [], error: null, count: 0 };

function builder(): Record<string, unknown> {
  const b: Record<string, unknown> = {};
  for (const name of ["select", "eq", "or", "order", "range", "limit", "in", "gt", "gte", "lte"]) {
    b[name] = (...args: unknown[]) => {
      calls.push([name, ...args]);
      return b;
    };
  }
  b.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return b;
}
vi.mock("../supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      calls.push(["from", table]);
      return builder();
    },
    rpc: (...args: unknown[]) => {
      calls.push(["rpc", ...args]);
      return builder();
    },
  },
}));

import {
  MemberListError,
  fetchMemberCounts,
  fetchMemberPage,
  fetchRecentMembers,
  memberSearchClauses,
} from "./memberList";

const row = (over: Record<string, unknown> = {}) => ({
  id: "m1", first_name: "Ahmed", last_name: "Al-Mansoori", email: "a@x.dev", phone: "+973 1", status: "active",
  join_date: "2026-01-01", created_at: "2026-01-01T00:00:00Z", expiry_date: null, trainer_id: null,
  membership_type: "Standard", membership_status: "active", metadata: {}, ...over,
});
const days = { today: "2026-10-23", monthStart: "2026-10-01" };
const args = (name: string) => calls.filter((c) => c[0] === name).map((c) => c.slice(1));

beforeEach(() => {
  calls = [];
  result = { data: [], error: null, count: 0 };
});

describe("memberSearchClauses", () => {
  it("makes one clause per word, each matching name, email or phone", () => {
    expect(memberSearchClauses("ahmed mans")).toEqual([
      "first_name.ilike.%ahmed%,last_name.ilike.%ahmed%,email.ilike.%ahmed%,phone.ilike.%ahmed%",
      "first_name.ilike.%mans%,last_name.ilike.%mans%,email.ilike.%mans%,phone.ilike.%mans%",
    ]);
  });

  it("is empty for blank input", () => {
    expect(memberSearchClauses("   ")).toEqual([]);
    expect(memberSearchClauses("")).toEqual([]);
  });

  it("removes characters that would change the filter's meaning", () => {
    const clauses = memberSearchClauses('x),email.eq.a@b.co,(y "q" \\ 100% *');
    const joined = clauses.join("|");
    // Nothing the person typed can add a condition of its own.
    expect(joined).not.toMatch(/\)\s*,email\.eq/);
    for (const clause of clauses) {
      const outside = clause.replace(/%[^%,]*%/g, "");
      expect(outside).toBe("first_name.ilike.,last_name.ilike.,email.ilike.,phone.ilike.");
      expect(clause.split(",")).toHaveLength(4);
      expect(clause).not.toMatch(/[()"\\*]/);
    }
  });

  it("keeps emails and phone numbers searchable", () => {
    expect(memberSearchClauses("sara+gym@x.dev")[0]).toContain("%sara+gym@x.dev%");
    expect(memberSearchClauses("+973")[0]).toContain("phone.ilike.%+973%");
  });

  it("caps the number of words and the length", () => {
    expect(memberSearchClauses("a b c d e f g h")).toHaveLength(5);
    expect(memberSearchClauses("x".repeat(500))[0]).not.toContain("x".repeat(101));
  });
});

describe("fetchMemberPage", () => {
  it("asks for one page, in name order, scoped to the gym, and returns the total", async () => {
    result = { data: [row(), row({ id: "m2" })], error: null, count: 1234 };
    const page = await fetchMemberPage({ tenantId: "t1", page: 3, pageSize: 25, search: "", filter: "all", ...days });
    expect(args("eq")).toEqual([["tenant_id", "t1"], ["member_main_goals.status", "active"]]);
    expect(args("select")).toEqual([["*, member_main_goals(goal_type, status)", { count: "exact" }]]);
    expect(args("range")).toEqual([[50, 74]]);
    expect(args("order")).toEqual([["first_name", { ascending: true }], ["last_name", { ascending: true }], ["id", { ascending: true }]]);
    expect(page.total).toBe(1234);
    expect(page.rows).toHaveLength(2);
    expect(page.rows[0]).toMatchObject({ id: "m1", name: "Ahmed Al-Mansoori", planEnd: "" });
  });

  it("puts the search in the database, one condition per word", async () => {
    await fetchMemberPage({ tenantId: "t1", page: 1, pageSize: 10, search: "sara hass", filter: "all", ...days });
    expect(args("or")).toHaveLength(2);
  });

  it("filters by status and by 'new this month' in the database", async () => {
    await fetchMemberPage({ tenantId: "t1", page: 1, pageSize: 10, search: "", filter: "active", ...days });
    expect(args("eq")).toContainEqual(["status", "active"]);
    expect(args("or")).toEqual([["membership_status.is.null,membership_status.in.(active,trial)"], ["expiry_date.is.null,expiry_date.gte.2026-10-23"]]);
    calls = [];
    await fetchMemberPage({ tenantId: "t1", page: 1, pageSize: 10, search: "", filter: "inactive", ...days });
    expect(args("or")).toEqual([["status.neq.active,membership_status.not.in.(active,trial),expiry_date.lt.2026-10-23"]]);
    calls = [];
    await fetchMemberPage({ tenantId: "t1", page: 1, pageSize: 10, search: "", filter: "new", ...days });
    expect(args("gte")).toEqual([["join_date", "2026-10-01"]]);
  });

  it("filters by the active goal, keeping only members who hold it", async () => {
    result = { data: [row({ member_main_goals: [{ goal_type: "lose_weight", status: "active" }] })], error: null, count: 1 };
    const page = await fetchMemberPage({ tenantId: "t1", page: 1, pageSize: 10, search: "", filter: "all", ...days, goal: "lose_weight" });
    expect(args("select")).toEqual([["*, member_main_goals!inner(goal_type, status)", { count: "exact" }]]);
    expect(args("eq")).toContainEqual(["member_main_goals.goal_type", "lose_weight"]);
    expect(page.rows[0].fitnessGoal).toBe("lose_weight");
  });

  it("reads an activity list through the database's own list, with everything else on top", async () => {
    result = { data: [row()], error: null, count: 31 };
    const page = await fetchMemberPage({ tenantId: "t1", page: 2, pageSize: 10, search: "sara", filter: "all", ...days, segment: "no_visit", days: 30 });
    expect(args("rpc")).toEqual([["members_in_segment", { p_segment: "no_visit", p_days: 30 }, { count: "exact" }]]);
    expect(args("from")).toEqual([]);
    expect(args("eq")).toContainEqual(["tenant_id", "t1"]);
    expect(args("or")).toHaveLength(1);
    expect(args("range")).toEqual([[10, 19]]);
    expect(page.total).toBe(31);
  });

  it("asks for a list's usual number of days when none is given, and none where it has no days", async () => {
    await fetchMemberPage({ tenantId: "t1", page: 1, pageSize: 10, search: "", filter: "all", ...days, segment: "expiring" });
    await fetchMemberPage({ tenantId: "t1", page: 1, pageSize: 10, search: "", filter: "all", ...days, segment: "lapsed", days: 9 });
    expect(args("rpc").map((a) => a[1])).toEqual([{ p_segment: "expiring", p_days: 30 }, { p_segment: "lapsed", p_days: null }]);
  });

  it("filters by plan and by trainer", async () => {
    await fetchMemberPage({ tenantId: "t1", page: 1, pageSize: 10, search: "", filter: "all", ...days, planId: "p1", trainerId: "c1" });
    expect(args("eq")).toContainEqual(["plan_id", "p1"]);
    expect(args("eq")).toContainEqual(["trainer_id", "c1"]);
  });

  it("clamps silly page sizes and pages", async () => {
    await fetchMemberPage({ tenantId: "t1", page: -4, pageSize: 99999, search: "", filter: "all", ...days });
    expect(args("range")).toEqual([[0, 199]]);
    calls = [];
    await fetchMemberPage({ tenantId: "t1", page: 2, pageSize: Number.NaN, search: "", filter: "all", ...days });
    expect(args("range")).toEqual([[10, 19]]);
  });

  it("raises the database's error", async () => {
    result = { data: null, error: { message: "boom" }, count: null };
    await expect(fetchMemberPage({ tenantId: "t1", page: 1, pageSize: 10, search: "", filter: "all", ...days })).rejects.toBeInstanceOf(MemberListError);
  });

  it("treats a missing count as zero", async () => {
    result = { data: null, error: null, count: null };
    expect(await fetchMemberPage({ tenantId: "t1", page: 1, pageSize: 10, search: "", filter: "all", ...days })).toEqual({ rows: [], total: 0 });
  });
});

describe("fetchRecentMembers", () => {
  it("returns the newest members first", async () => {
    result = { data: [row()], error: null, count: null };
    expect(await fetchRecentMembers("t1", 5)).toHaveLength(1);
    expect(args("order")[0]).toEqual(["created_at", { ascending: false }]);
    expect(args("limit")).toEqual([[5]]);
  });
});

describe("fetchMemberCounts", () => {
  const counted = { tenantId: "t1", ...days, lastMonthEnd: "2026-09-30" };

  it("runs head-only counts; whoever is not active is inactive", async () => {
    result = { data: null, error: null, count: 7 };
    expect(await fetchMemberCounts(counted)).toEqual({ total: 7, active: 7, inactive: 0, newThisMonth: 7, previousTotal: 7, previousActive: 7 });
    expect(args("select").every((a) => (a[1] as { head?: boolean }).head === true)).toBe(true);
    expect(args("select")).toHaveLength(5);
  });

  it("does not count a plan that has ended, now or at the end of last month", async () => {
    await fetchMemberCounts(counted);
    const ors = args("or").map((a) => a[0]);
    expect(ors).toContain("expiry_date.is.null,expiry_date.gte.2026-10-23");
    expect(ors).toContain("expiry_date.is.null,expiry_date.gte.2026-09-30");
    expect(args("lte")).toEqual([["join_date", "2026-09-30"], ["join_date", "2026-09-30"]]);
  });

  it("raises when any count fails", async () => {
    result = { data: null, error: { message: "denied" }, count: null };
    await expect(fetchMemberCounts(counted)).rejects.toThrow("denied");
  });
});
