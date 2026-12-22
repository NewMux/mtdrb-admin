import { describe, expect, it } from "vitest";
import { importedMemberRow, readMembersFile } from "./importedMember";

const base = { name: "Sara Al Hassan", email: "sara@x.dev", phone: "", status: "Active", membershipType: "" };
const ctx = { tenantId: "t1", coachId: null, today: "2026-12-21" };

describe("readMembersFile", () => {
  it("reads quoted cells with commas without shifting the columns after them", () => {
    const { members, problems } = readMembersFile(
      'Name,Email,Address,Emergency Contact,Goals,Notes\r\n"Hassan, Sara",sara@x.dev,"Road 12, Block 3",+973 3300,weight_loss; strength,"Mornings, please"\r\n',
    );
    expect(problems).toEqual([]);
    expect(members).toEqual([
      expect.objectContaining({
        name: "Hassan, Sara", email: "sara@x.dev", address: "Road 12, Block 3", emergency_contact: "+973 3300",
        goals: ["weight_loss", "strength"], notes: "Mornings, please", status: "active", membershipType: "Standard",
      }),
    ]);
  });

  it("leaves out only the lines it can't use, and says which", () => {
    const { members, problems } = readMembersFile("First Name,Last Name,Email\nSara,Hassan,s@x.dev\nOmar,,\nLina,Aziz,not-an-email\n");
    expect(members.map((m) => m.name)).toEqual(["Sara Hassan"]);
    expect(problems).toEqual([{ line: 3, reason: "missing" }, { line: 4, reason: "email" }]);
  });
});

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
