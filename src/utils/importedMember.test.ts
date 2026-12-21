import { describe, expect, it } from "vitest";
import { importedMemberRow } from "./importedMember";

const base = { name: "Sara Al Hassan", email: "sara@x.dev", phone: "", status: "Active", membershipType: "" };
const ctx = { tenantId: "t1", coachId: null, today: "2026-12-21" };

describe("importedMemberRow", () => {
  it("writes only columns the members table has, with the required join date", () => {
    const row = importedMemberRow({ ...base, goals: ["Weight Loss"] }, ctx);
    expect(row).not.toHaveProperty("name");
    expect(row).toMatchObject({
      first_name: "Sara", last_name: "Al Hassan", join_date: "2026-12-21",
      status: "active", membership_status: "active", membership_type: "Standard",
      metadata: { goals: ["Weight Loss"] },
    });
    expect(row).not.toHaveProperty("trainer_id");
  });

  it("keeps a known status, reads anything else as active, and gives a trainer's client their coach", () => {
    expect(importedMemberRow({ ...base, status: "suspended" }, ctx)).toMatchObject({ status: "suspended", membership_status: "inactive" });
    expect(importedMemberRow({ ...base, status: "vip" }, { ...ctx, coachId: "tr1" })).toMatchObject({ status: "active", trainer_id: "tr1" });
  });
});
