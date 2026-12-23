import { describe, expect, it } from "vitest";
import { genderKey, planNameOf, readMemberDetails, splitName, writeMemberDetails } from "./memberDetails";

describe("a member's details", () => {
  it("never guesses what nobody said", () => {
    expect(readMemberDetails(null)).toEqual({
      gender: null, dateOfBirth: "", nationalId: "", emergencyContact: "", address: "", language: "English", conditions: [], injuries: "", medicalNotes: "", notes: "",
    });
    expect(readMemberDetails({ gender: "female" }).gender).toBe("Female");
  });

  it("reads what the older forms, a file and the app kept, once each", () => {
    const d = readMemberDetails({
      health_conditions: ["asthma", "Lupus"], medical_conditions: ["Asthma", "Back Pain", "None"], injuries: ["Knee", "None"],
      staff_notes: "Prefers mornings", coach_notes: "Left shoulder", notes: "Prefers mornings",
    });
    expect(d.conditions).toEqual(["asthma", "Lupus", "back_pain"]);
    expect(d.injuries).toBe("Knee");
    expect(d.notes).toBe("Prefers mornings\n\nLeft shoulder");
  });

  it("saves over the older keys and leaves the rest alone", () => {
    const kept = { goals: ["strength"], source: "mtdrb_go", age: 30, notes: "old", coach_notes: "older", medical_conditions: ["Asthma"] };
    const saved = writeMemberDetails(kept, { ...readMemberDetails(kept), notes: "New", injuries: " Knee, , Hip " });
    expect(saved).toMatchObject({ goals: ["strength"], source: "mtdrb_go", age: 30, staff_notes: "New", injuries: ["Knee", "Hip"], health_conditions: ["asthma"], gender: null });
    expect(saved).not.toHaveProperty("notes");
    expect(saved).not.toHaveProperty("coach_notes");
    expect(readMemberDetails(saved).notes).toBe("New");
  });

  it("does not call having no plan a plan", () => {
    expect(planNameOf({ membership_type: "Standard" })).toBe("");
    expect(planNameOf({ membership_type: "New" })).toBe("");
    expect(planNameOf({ membership_type: "personal_training", plan_id: null })).toBe("");
    expect(planNameOf({ membership_type: "Standard", plan_id: "p1" })).toBe("Standard");
    expect(planNameOf({ membership_type: "Gold" })).toBe("Gold");
  });

  it("keeps every part of a name", () => {
    expect(splitName("  Sara  Al Hassan ")).toEqual({ first_name: "Sara", last_name: "Al Hassan" });
    expect(splitName("Sara")).toEqual({ first_name: "Sara", last_name: "" });
  });

  it("counts somebody whose gender nobody recorded as that, not as other", () => {
    expect([{ gender: "female" }, { gender: "Other" }, { gender: "" }, {}, null].map(genderKey)).toEqual(["female", "other", "notSaid", "notSaid", "notSaid"]);
  });
});
