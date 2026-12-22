import { describe, expect, it } from "vitest";
import { parseTeam, personName } from "./team";

describe("parseTeam", () => {
  it("reads people and drops what it can't name a login for", () => {
    expect(parseTeam([{ user_id: "u1", name: "Noor", role: "admin" }, { name: "?" }, null])).toEqual([{ userId: "u1", name: "Noor", role: "admin" }]);
    expect(parseTeam(null)).toEqual([]);
  });
});

describe("personName", () => {
  const t = (key: string) => key;
  it("says someone has left only when the team is known", () => {
    const team = [{ userId: "u1", name: "Noor", role: "admin" }];
    expect(personName(team, "u1", t)).toBe("Noor");
    expect(personName(team, "u2", t)).toBe("tasks.formerStaff");
    expect(personName([], "u1", t)).toBe("tasks.nameUnknown");
  });
});
