import { describe, expect, it } from "vitest";
import { classNotes, storedClassNotes } from "./classNotes";

describe("classNotes", () => {
  it("invents nothing for a class nobody wrote about", () => {
    const empty = { difficulty: null, minimum: 0, requirements: [], equipment: [], instructions: "" };
    expect(classNotes(null)).toEqual(empty);
    expect(classNotes({ advanced: { difficulty: "expert", min_attendance: "many", equipment_needed: "mats" } })).toEqual(empty);
  });
  it("reads back what it stored", () => {
    const notes = { difficulty: "advanced" as const, minimum: 4, requirements: ["First aid certified"], equipment: ["Yoga mats"], instructions: "Bring a towel" };
    expect(classNotes({ advanced: storedClassNotes(notes) })).toEqual(notes);
  });
});
