import { describe, expect, it } from "vitest";
import { isMemberActive, retentionRate, wasMemberActiveOn, type MemberActivityRow } from "./memberActivity";

const today = "2026-12-23";
const member = (more: Partial<MemberActivityRow> = {}): MemberActivityRow => ({ status: "active", membership_status: "active", join_date: "2026-01-10", expiry_date: null, ...more });

describe("isMemberActive", () => {
  it("counts a plan through its last day, and not after it, whatever the status says", () => {
    expect(isMemberActive(member(), today)).toBe(true);
    expect(isMemberActive(member({ expiry_date: today }), today)).toBe(true);
    expect(isMemberActive(member({ expiry_date: "2026-12-22" }), today)).toBe(false);
  });
  it("counts a trial, and nobody away, suspended or not started", () => {
    expect(isMemberActive(member({ membership_status: "trial" }), today)).toBe(true);
    expect(isMemberActive(member({ membership_status: null }), today)).toBe(true);
    for (const more of [{ status: "inactive" }, { status: "suspended" }, { membership_status: "expired" }, { freeze_from: "2026-12-20", freeze_until: "2026-12-30" }])
      expect(isMemberActive(member(more), today)).toBe(false);
  });
  it("does not count someone still pending", () => {
    expect(isMemberActive(member({ status: "pending", membership_status: "inactive" }), today)).toBe(false);
  });
});

it("wasMemberActiveOn goes by the day they joined and the day the plan ended", () => {
  expect(wasMemberActiveOn(member({ join_date: "2026-06-01" }), "2026-05-31")).toBe(false);
  expect(wasMemberActiveOn(member({ join_date: "2026-06-01" }), "2026-06-01")).toBe(true);
  expect(wasMemberActiveOn(member({ expiry_date: "2026-06-30" }), "2026-06-30")).toBe(true);
  expect(wasMemberActiveOn(member({ expiry_date: "2026-06-30" }), "2026-07-01")).toBe(false);
});

it("retentionRate is about those who joined three months ago or more", () => {
  expect(retentionRate([member(), member({ status: "inactive" }), member({ join_date: "2026-12-01" })], today)).toBe(50);
  expect(retentionRate([member({ join_date: "2026-12-01" })], today)).toBeNull();
});
