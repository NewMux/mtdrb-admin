import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrationProblems } from "./check-migrations.mjs";

const A = "20270101090000_a.sql";
const B = "20270102090000_b.sql";

describe("migrationProblems", () => {
  it("accepts new migrations after the newest one", () => {
    expect(migrationProblems([A, B], [A, B, "20270103090000_c.sql"])).toEqual([]);
    expect(migrationProblems([], [A])).toEqual([]);
  });

  it("refuses one that is older than, or shares, an existing version", () => {
    expect(migrationProblems([A, B], [A, B, "20270101120000_late.sql"])[0]).toContain("must be greater than 20270102090000");
    const same = migrationProblems([A, B], [A, B, "20270102090000_other.sql"]);
    expect(same.some((p) => p.includes("same version"))).toBe(true);
    expect(migrationProblems([], ["20270103090000_x.sql", "20270103090000_y.sql"])).toHaveLength(1);
  });

  it("refuses renaming or removing one that is already there", () => {
    expect(migrationProblems([A, B], [A, "20270102090000_renamed.sql"]).join()).toMatch(/must be greater[\s\S]*not here/);
    expect(migrationProblems([A, B], [B])[0]).toContain("not here");
  });

  it("refuses a name the database tools cannot order", () => {
    expect(migrationProblems([A], [A, "fix_things.sql"])[0]).toContain("name it");
  });
});

describe("the command", () => {
  let repo = "";
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  const file = (name: string) => join(repo, "supabase/migrations", name);
  const commit = () => {
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "x");
  };
  const run = (base = "main") => {
    try {
      return { ok: true, out: execFileSync("node", [resolve("scripts/check-migrations.mjs"), base], { cwd: repo, encoding: "utf8", stdio: "pipe" }) };
    } catch (err) {
      return { ok: false, out: String((err as { stderr?: string }).stderr) };
    }
  };

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "migrations-"));
    git("init", "-q", "-b", "main");
    mkdirSync(join(repo, "supabase/migrations"), { recursive: true });
    writeFileSync(file(A), "");
    writeFileSync(file(B), "");
    commit();
    git("checkout", "-qb", "feature");
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("passes for a later migration and fails for an earlier or renamed one", () => {
    writeFileSync(file("20270103090000_c.sql"), "");
    expect(run()).toMatchObject({ ok: true });
    writeFileSync(file("20261231090000_early.sql"), "");
    expect(run().out).toContain("20261231090000_early.sql");
    rmSync(file("20261231090000_early.sql"));
    renameSync(file(B), file("20270102090000_better_name.sql"));
    expect(run().ok).toBe(false);
  });

  it("counts what was merged to main after the branch started", () => {
    git("checkout", "-q", "main");
    writeFileSync(file("20270105090000_merged.sql"), "");
    commit();
    git("checkout", "-q", "feature");
    expect(run().ok).toBe(true);
    writeFileSync(file("20270103090000_c.sql"), "");
    expect(run().out).toContain("must be greater than 20270105090000");
  });

  it("fails, saying what to do, when the base branch is not there", () => {
    expect(run("origin/main")).toMatchObject({ ok: false, out: expect.stringContaining("git fetch origin main") });
  });
});
