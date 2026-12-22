// Fails when this branch adds (or renames) a migration whose version is not above every
// migration already on the base branch, or when two files share a version. Migrations
// run in filename order and the live database is already past the newest one on main,
// so a lower number either never runs there or runs after migrations that were written
// to follow it (DEPLOYMENT.md, "Live database drift").
//
//   node scripts/check-migrations.mjs [base]     base defaults to origin/main

import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const MIGRATIONS_DIR = "supabase/migrations";
const NAME = /^(\d{14})_[a-z0-9_]+\.sql$/;

/** The problems with `current` file names, given the ones on the base branch. */
export function migrationProblems(base, current) {
  const problems = [];
  const known = new Set(base);
  const highest = base.map((f) => NAME.exec(f)?.[1] ?? "").reduce((a, b) => (b > a ? b : a), "");

  const byVersion = new Map();
  for (const file of current) {
    const version = NAME.exec(file)?.[1];
    if (!version) {
      if (!known.has(file)) problems.push(`${file}: name it <14 digits>_<lower_case_name>.sql`);
      continue;
    }
    if (byVersion.has(version)) problems.push(`${file}: has the same version as ${byVersion.get(version)}`);
    byVersion.set(version, file);
    if (!known.has(file) && version <= highest) {
      problems.push(`${file}: its version must be greater than ${highest}, the newest on the base branch`);
    }
  }

  const present = new Set(current);
  for (const file of base) {
    if (!present.has(file)) problems.push(`${file}: is on the base branch but not here; an applied migration keeps its name`);
  }
  return problems;
}

const sqlOnly = (names) => names.filter((n) => n.endsWith(".sql"));

function filesAt(ref) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  // Compare with where the branch left the base too: a migration merged to main since
  // then is not "missing" here, but its number still counts.
  const list = (r) => sqlOnly(git("ls-tree", "--name-only", `${r}:${MIGRATIONS_DIR}`).split("\n"));
  const mergeBase = git("merge-base", ref, "HEAD").trim();
  return { tip: list(ref), start: list(mergeBase) };
}

function main() {
  const ref = process.argv[2] || "origin/main";
  let base;
  try {
    base = filesAt(ref);
  } catch (err) {
    console.error(`check-migrations: could not read the migrations of ${ref} (${err instanceof Error ? err.message.split("\n")[0] : err}). Run "git fetch origin main" first.`);
    process.exit(1);
  }
  const here = sqlOnly(readdirSync(MIGRATIONS_DIR));
  const started = new Set(base.start);
  const mergedSince = base.tip.filter((f) => !started.has(f) && !here.includes(f));
  const problems = migrationProblems(base.tip, [...here, ...mergedSince].sort());
  if (problems.length > 0) {
    console.error(`check-migrations: compared with ${ref}:`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  const added = here.filter((f) => !base.tip.includes(f)).length;
  console.log(`check-migrations: ${added} new migration${added === 1 ? "" : "s"}, all after the ones on ${ref}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
