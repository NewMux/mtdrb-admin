import { describe, expect, it } from "vitest";
import { daysUntil, memberStanding } from "./memberTableRow";

const today = "2026-06-10";
const m = (over: object) => ({ status: "active", membership_status: "active", planEnd: "", ...over });

describe("memberStanding", () => {
  it("is good through the last day of the plan, and expired the day after", () => {
    expect(memberStanding(m({ planEnd: today }), today)).toBe("active");
    expect(memberStanding(m({ planEnd: "2026-06-09" }), today)).toBe("expired");
    expect(memberStanding(m({}), today)).toBe("active");
  });

  it("shows trials, suspensions and people who left as what they are", () => {
    expect(memberStanding(m({ membership_status: "trial" }), today)).toBe("trial");
    expect(memberStanding(m({ status: "suspended", planEnd: "2026-01-01" }), today)).toBe("suspended");
    expect(memberStanding(m({ status: "inactive" }), today)).toBe("inactive");
  });
});

describe("daysUntil", () => {
  it("counts calendar days, and has no answer without a date", () => {
    expect(daysUntil("2026-06-15", today)).toBe(5);
    expect(daysUntil("2026-06-15T23:30:00Z", today)).toBe(5);
    expect(daysUntil("2026-06-09", today)).toBe(-1);
    expect(daysUntil("", today)).toBeNull();
    expect(daysUntil(undefined, today)).toBeNull();
  });
});
