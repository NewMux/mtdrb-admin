import { describe, expect, it } from "vitest";
import { ageOn, memberProfile, type ProfiledMember } from "./memberProfile";

const today = "2026-12-23";
const member = (more: Partial<ProfiledMember> = {}): ProfiledMember => ({
  status: "active", membership_status: "active", join_date: "2026-01-10", expiry_date: null, membership_type: "Monthly", metadata: {}, ...more,
});

describe("ageOn", () => {
  it("counts whole years, and falls back to the age typed in", () => {
    expect(ageOn(today, { date_of_birth: "2008-12-24" })).toBe(17);
    expect(ageOn(today, { date_of_birth: "2008-12-23" })).toBe(18);
    expect(ageOn(today, { age: 30 })).toBe(30);
    expect(ageOn(today, {})).toBeNull();
    expect(ageOn(today, null)).toBeNull();
  });
});

describe("memberProfile", () => {
  const p = memberProfile(
    [
      member({ metadata: { gender: "Female", date_of_birth: "2010-05-01" } }),
      member({ metadata: { gender: "male", age: 60 }, membership_type: null, join_date: "2026-12-02" }),
      member({ expiry_date: "2026-12-10" }), // ran out this month
      member({ expiry_date: "2026-12-10", status: "inactive", join_date: "2026-08-15" }),
      member({ expiry_date: "2026-09-30", status: "inactive" }),
    ],
    today,
    ["2026-09", "2026-10", "2026-11", "2026-12"],
  );

  it("is about the members who are active today", () => {
    expect(p.active).toBe(2);
    expect(p.genders).toEqual([{ key: "female", count: 1 }, { key: "male", count: 1 }]);
    expect(p.plans).toEqual([{ key: "Monthly", count: 1 }, { key: "", count: 1 }]);
    expect(p.ages.filter((a) => a.count > 0).map((a) => a.key)).toEqual(["under18", "55+"]);
    expect(p.noAge).toBe(0);
  });
  it("counts who joined and who left in the last 30 days", () => {
    expect([p.joined, p.ended]).toEqual([1, 2]);
  });
  it("shows how many there were at the end of each month", () => {
    expect(p.growth.map((g) => g.count)).toEqual([4, 3, 3, 2]);
  });
});
