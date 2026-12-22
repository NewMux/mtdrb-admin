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

describe("a membership cancelled at the end of its period", () => {
  const row = (over: object) =>
    toTableMember({ id: "m", first_name: "A", last_name: "B", email: "a@x.dev", status: "active", expiry_date: "2026-06-30",
      metadata: { cancellation: { type: "end_of_period", ends_on: "2026-06-30" } }, ...over } as unknown as MemberRow).endsOn;

  it("says its last day until it is renewed or over", () => {
    expect(row({})).toBe("2026-06-30");
    expect(row({ expiry_date: "2026-07-30" })).toBeUndefined();
    expect(row({ status: "inactive" })).toBeUndefined();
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
