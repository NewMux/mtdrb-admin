import { describe, expect, it } from "vitest";
import { sanitizeSpreadsheetValue } from "./exportData";
import { importedMemberRow, memberFileRows, memberFileTemplate, readMembersFile, type ImportedMember } from "./importedMember";
import type { MemberRow } from "./memberTableRow";

const base: ImportedMember = { name: "Sara Al Hassan", email: "Sara@x.dev", phone: "", status: "Active", plan: "", joined: "", ends: "", born: "", gender: "", address: "", emergency: "", goals: [], conditions: [], notes: "" };
const ctx = { tenantId: "t1", coachId: null, today: "2026-12-21" };
const file = (rows: Array<Record<string, string>>) => [Object.keys(rows[0]), ...rows.map((r) => Object.values(r))].map((r) => r.map((c) => `"${sanitizeSpreadsheetValue(c)}"`).join(",")).join("\n");

describe("readMembersFile", () => {
  it("reads quoted cells with commas without shifting the columns after them", () => {
    const { members, problems } = readMembersFile(
      'Name,Email,Address,Emergency Contact,Goals,Notes\r\n"Hassan, Sara",sara@x.dev,"Road 12, Block 3",+973 3300,weight_loss; strength,"Mornings, please"\r\n',
    );
    expect(problems).toEqual([]);
    expect(members).toEqual([
      expect.objectContaining({ name: "Hassan, Sara", email: "sara@x.dev", address: "Road 12, Block 3", emergency: "+973 3300", goals: ["weight_loss", "strength"], notes: "Mornings, please", plan: "", gender: "" }),
    ]);
  });

  it("leaves out only the lines it can't use, and says which", () => {
    const { members, problems } = readMembersFile(
      "First Name,Last Name,Email,Phone,Expiry Date\nSara,Hassan,s@x.dev,,\nOmar,,,,\nLina,Aziz,not-an-email,,\nAli,,,33001122,\nNoor,,n@x.dev,,31/02/2027\n",
    );
    expect(members.map((m) => m.name)).toEqual(["Sara Hassan", "Ali"]);
    expect(problems).toEqual([{ line: 3, reason: "missing" }, { line: 4, reason: "email" }, { line: 6, reason: "date" }]);
  });

  it("reads dates day first, unless the file shows it is the other way round", () => {
    const ends = (cells: string) => readMembersFile(`Name,Phone,Expiry Date\n${cells}`).members.map((m) => m.ends);
    expect(ends("A,1,05/06/2027\nB,2,2027-01-31")).toEqual(["2027-06-05", "2027-01-31"]);
    expect(ends("A,1,05/06/2027\nB,2,12/31/2027")).toEqual(["2027-05-06", "2027-12-31"]);
    // One slip in a day-first file does not turn the others round.
    expect(ends("A,1,25/12/2027\nB,2,05/06/2027\nC,3,12/31/2027")).toEqual(["2027-12-25", "2027-06-05"]);
  });

  it("does not add somebody twice", () => {
    const known = [{ first_name: "Sara", last_name: "Hassan", email: "S@x.dev", phone: null }, { first_name: "Ali", last_name: "", email: "", phone: "+973 3300 1122" }];
    const { members, problems } = readMembersFile("Name,Email,Phone\nSara H,s@x.dev,\nAli,,33001122\nMona,m@x.dev,33001122\nMona,M@x.dev,", known);
    expect(members.map((m) => m.name)).toEqual(["Mona"]);
    expect(problems.map((p) => [p.line, p.reason])).toEqual([[2, "exists"], [3, "exists"], [5, "exists"]]);
  });

  it("reads its own template and what Export wrote, in both languages", () => {
    const row = { first_name: "Sara", last_name: "Al Hassan", email: "sara@x.dev", phone: "+973 1", status: "active", plan_id: "p1", membership_type: "Gold", join_date: "2026-01-02", expiry_date: "2027-01-01", metadata: { gender: "Female", staff_notes: "Mornings", health_conditions: ["asthma"] }, member_main_goals: [{ goal_type: "strength", status: "active" }] } as unknown as MemberRow;
    for (const language of ["en", "ar"] as const) {
      expect(readMembersFile(file(memberFileTemplate(language)))).toMatchObject({ problems: [], members: [{ name: "Sara Al Hassan", plan: "Monthly", ends: "2026-12-31" }] });
      expect(readMembersFile(file(memberFileRows([row], language))).members[0]).toMatchObject({
        name: "Sara Al Hassan", phone: "+973 1", plan: "Gold", joined: "2026-01-02", ends: "2027-01-01", gender: "Female", goals: ["strength"], conditions: ["asthma"], notes: "Mornings",
      });
    }
  });
});

describe("importedMemberRow", () => {
  it("writes only columns the members table has, with the required join date", () => {
    const row = importedMemberRow({ ...base, goals: ["Weight Loss"] }, ctx);
    expect(row).not.toHaveProperty("name");
    expect(row).toMatchObject({
      first_name: "Sara", last_name: "Al Hassan", email: "sara@x.dev", join_date: "2026-12-21", expiry_date: null, status: "active", membership_status: "active",
      membership_type: "Standard", plan_id: null, trainer_id: null, metadata: { goals: ["Weight Loss"], gender: null, imported: true },
    });
  });

  it("brings over the plan, by its name, and the day it is paid until", () => {
    expect(importedMemberRow({ ...base, plan: "gold", joined: "2026-01-02", ends: "2027-01-01" }, { ...ctx, plans: [{ id: "p1", name: "Gold" }] })).toMatchObject({
      plan_id: "p1", membership_type: "Gold", join_date: "2026-01-02", expiry_date: "2027-01-01",
    });
    expect(importedMemberRow({ ...base, plan: "Old plan" }, ctx)).toMatchObject({ plan_id: null, membership_type: "Old plan" });
  });

  it("keeps a known status, reads anything else as active, and gives a trainer's client their coach", () => {
    expect(importedMemberRow({ ...base, status: "suspended" }, ctx)).toMatchObject({ status: "suspended", membership_status: "inactive" });
    expect(importedMemberRow({ ...base, status: "vip" }, { ...ctx, coachId: "tr1" })).toMatchObject({ status: "active", trainer_id: "tr1" });
  });
});
