import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PAGE_SOURCES } from "./businessPage";
import { inviteName, noticeName, problemForDeveloper, problemVersions, sourceName } from "./platformLoops";
import { chartPoints, formatShare, shareOf } from "./platformMetrics";
import type { AppProblem } from "../types/platformAdmin";

describe("words for the owner's newest screens", () => {
  it("has a name for every kind of notice the database makes", () => {
    const sql = readFileSync("supabase/migrations/20270122090000_invites_and_friends.sql", "utf8");
    const kinds = [...sql.matchAll(/^\s+\('([a-z_]+)', '(?:customer|business)', '[a-z]+', \d/gm)].map(([, kind]) => kind);
    expect(kinds.length).toBeGreaterThan(30);
    expect(kinds.filter((kind) => noticeName(kind) === kind)).toEqual([]);
    expect(noticeName("something_new")).toBe("something_new");
  });

  it("has a name for every place a visit comes from, and every kind of invite", () => {
    expect(PAGE_SOURCES.filter((source) => sourceName(source) === source)).toEqual([]);
    expect((["friend", "business", "member", "community"] as const).map(inviteName)).toEqual(["Friends", "A business’s own link", "One member’s invite", "Communities"]);
  });
});

describe("a problem for a developer", () => {
  const problem: AppProblem = {
    id: "p1", app: "web", kind: "error", message: "x is undefined", screen: null, stack: null, first_version: "2026.12.1.900", last_version: "2026.12.20.1108",
    last_system: null, last_language: null, first_seen_at: "2026-12-01T10:00:00Z", last_seen_at: "2026-12-20T10:00:00Z", status: "open", closed_at: null, closed_version: null,
    came_back_at: null, reports_7d: 2, reports_30d: 9, days: [],
  };

  it("leaves out what no report said", () => {
    const text = problemForDeveloper(problem);
    expect(text).toMatch(/^Website: something failed\nx is undefined\n\nVersions: 2026\.12\.1\.900 to 2026\.12\.20\.1108\nReports: 2 in 7 days, 9 in 30 days\n/);
    expect(text).not.toMatch(/Page|Last seen on|Where in the code|Came back|null|undefined:/);
  });

  it("says when it came back after it was fixed", () => {
    const text = problemForDeveloper({ ...problem, came_back_at: "2026-12-19T10:00:00Z", closed_version: "2026.12.10.800" });
    expect(text).toContain("Marked fixed after: 2026.12.10.800");
    expect(text).toMatch(/Came back: .*2026/);
  });

  it("writes one version once", () => {
    expect(problemVersions({ first_version: "1.0.0 (3)", last_version: "1.0.0 (3)" })).toBe("1.0.0 (3)");
    expect(problemVersions({ first_version: null, last_version: "1.0.0 (3)" })).toBe("1.0.0 (3)");
    expect(problemVersions({ first_version: null, last_version: null })).toBeNull();
  });
});

describe("figures", () => {
  const days = (n: number, views = 2) => Array.from({ length: n }, (_, i) => ({ day: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), views }));

  it("draws each day up to a month, and whole weeks back from today beyond it", () => {
    expect(chartPoints(days(30))).toHaveLength(30);
    expect(chartPoints(days(30))[0]).toEqual({ label: "Jan 1", value: 2 });
    const weeks = chartPoints(days(90));
    expect(weeks).toHaveLength(12);
    // 90 days are 12 weeks and 6 days: the odd days at the start are left out.
    expect(weeks[0]).toEqual({ label: "Week of Jan 7", value: 14 });
    expect(chartPoints(days(365))).toHaveLength(52);
    expect(chartPoints([])).toEqual([]);
  });

  it("shares: one decimal under 10%, none without a whole", () => {
    expect(formatShare(shareOf(1, 40))).toBe("2.5%");
    expect(formatShare(shareOf(31, 100))).toBe("31%");
    expect(formatShare(shareOf(3, 0))).toBe("—");
    expect(shareOf(12, 10)).toBe(100);
  });
});
