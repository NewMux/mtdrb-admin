import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { SPORTS as CONNECTOR } from "../../supabase/functions/mtdrb-mcp/sports";
import { EFFORTS, SPORTS, effortOf } from "./sports";

describe("the sports people can log", () => {
  it("are the database's, in its order, here and in the AI connector", () => {
    const sql = readFileSync("supabase/migrations/20270129090000_sports.sql", "utf8");
    const rows = [...sql.matchAll(/^ {4}\('(\w+)',\s*'([^']*)',\s*'(\w+)',\s*(NULL|\d+)/gm)].map(([, key, name, shape, fastest]) => ({
      key, name, shape, ...(fastest === "NULL" ? null : { fastest: Number(fastest) }),
    }));
    expect(rows.length).toBeGreaterThan(30);
    expect(SPORTS).toEqual(rows);
    expect(CONNECTOR).toEqual(rows.map(({ key, name, shape }) => ({ key, name, shape })));
  });

  it("keep how hard it was as one of four", () => {
    for (const [word, rpe] of Object.entries(EFFORTS)) expect(effortOf(rpe)).toBe(word);
    expect([effortOf(null), effortOf(10), effortOf(4.5)]).toEqual([null, "all_out", "moderate"]);
  });
});
