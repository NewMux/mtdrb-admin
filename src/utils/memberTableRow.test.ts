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
  it("carries what the profile shows and the edit form would otherwise clear", () => {
    const row = toTableMember({
      id: "m1", first_name: "Sara", last_name: "Hassan", email: "s@x.dev", status: "active", trainer_id: "tr1", join_date: "2026-01-01",
      metadata: { address: "Road 12, Block 3", staff_notes: "Call first", injuries: ["knee"], medical_conditions: ["asthma"], health_conditions: ["asthma", "back_pain"] },
    } as unknown as MemberRow);
    expect(row).toMatchObject({
      address: "Road 12, Block 3", staffNotes: "Call first", injuries: ["knee"], health_conditions: ["asthma", "back_pain"], assignedTrainerId: "tr1",
    });
    expect(toTableMember({ id: "m2", first_name: "A", last_name: "", email: "a@x.dev", metadata: null } as unknown as MemberRow).address).toBeUndefined();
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
