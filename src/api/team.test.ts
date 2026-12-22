import { describe, expect, it } from "vitest";
import { parseTeam } from "./team";

describe("parseTeam", () => {
  it("reads people and drops what it can't name a login for", () => {
    expect(parseTeam([{ user_id: "u1", name: "Noor", role: "admin" }, { name: "?" }, null])).toEqual([{ userId: "u1", name: "Noor", role: "admin" }]);
    expect(parseTeam(null)).toEqual([]);
  });
});
