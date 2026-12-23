import { describe, expect, it } from "vitest";
import { daysUntil, memberStanding, toTableMember, type MemberRow } from "./memberTableRow";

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

describe("toTableMember", () => {
  it("carries the details the profile and the form show, and invents none", () => {
    const row = { id: "m1", first_name: "Sara", last_name: "Hassan", email: "s@x.dev", status: "active", plan_id: null, membership_type: "Standard" };
    const kept = toTableMember({ ...row, metadata: { address: "Road 12, Block 3", date_of_birth: "1990-05-01", tags: ["VIP", 4] } } as unknown as MemberRow);
    expect(kept).toMatchObject({ name: "Sara Hassan", tags: ["VIP"], membership_type: "", details: { address: "Road 12, Block 3", dateOfBirth: "1990-05-01", gender: null } });
    expect(toTableMember({ ...row, metadata: null } as unknown as MemberRow)).toMatchObject({ tags: [], phone: "", details: { address: "" } });
  });
});

describe("a cancellation or a freeze", () => {
  const row = (over: object) => toTableMember({ id: "m", first_name: "A", last_name: "B", email: "a@x.dev", status: "active", ...over } as unknown as MemberRow);

  it("carries the last day and the frozen days the database keeps", () => {
    expect(row({ cancel_at: "2026-06-30" }).endsOn).toBe("2026-06-30");
    expect(row({ freeze_from: "2026-06-10", freeze_until: "2026-06-14" }).freeze).toEqual({ from: "2026-06-10", until: "2026-06-14" });
    expect(row({})).toMatchObject({ endsOn: undefined, freeze: undefined });
  });

  it("is frozen on the days themselves, whatever the status still says", () => {
    const freeze = { from: "2026-06-10", until: "2026-06-14" };
    expect(memberStanding(m({ freeze }), "2026-06-09")).toBe("active");
    expect(memberStanding(m({ freeze, status: "suspended", membership_status: "suspended" }), "2026-06-14")).toBe("frozen");
    expect(memberStanding(m({ freeze, status: "suspended", membership_status: "suspended" }), "2026-06-15")).toBe("active");
    expect(memberStanding(m({ status: "suspended" }), "2026-06-15")).toBe("suspended");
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
