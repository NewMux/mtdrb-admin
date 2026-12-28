import { describe, expect, it } from "vitest";
import { effortText, measureOf, measureOfSet, minutesText, parseMinutes } from "./exerciseMeasure";

const t = (key: string, v: Record<string, string>) => (key.endsWith("and") ? ", " : `${v.value} ${key.split(".")[1]}`);

describe("what an exercise is counted in", () => {
  // The same examples as mtdrb-go/tests/measure.test.ts.
  it("comes from its name, in either language", () => {
    for (const name of ["Rowing Machine", "Assault Bike", "Treadmill Run", "Indoor Walking", "Incline Walking", "Elliptical", "Stair Climber", "Stationary Bike", "Recumbent Bike", "Spin Bike", "Ski Erg", "Jump Rope", "bike", "Run 5 km", "swimming", "دراجة", "ركض", "مشي"]) expect(measureOf(name), name).toBe("cardio");
    for (const name of ["Battle Ropes", "Plank", "Side Plank", "Couch Stretch", "90/90 Hip Stretch", "Dead Hang", "Quad Stretch", "Wall sit", "بلانك"]) expect(measureOf(name), name).toBe("hold");
    for (const name of ["Farmer's Carry", "Suitcase Carry"]) expect(measureOf(name), name).toBe("carry");
    for (const name of ["Back Squat", "Walking lunges", "Hang clean", "Hanging leg raise", "Bent over row", "Cable row", "Bicycle crunch", "تجديف بالبار", ""]) expect(measureOf(name), name).toBe("reps");
  });

  it("comes from the figures of a set that was saved", () => {
    const set = { exercise: "Assault Bike", weightKg: null };
    expect(measureOfSet(set)).toBe("reps");
    expect(measureOfSet({ ...set, seconds: 600 })).toBe("cardio");
    expect(measureOfSet({ exercise: "Plank", weightKg: 10, seconds: 45 })).toBe("carry");
    expect(measureOfSet({ exercise: "My finisher", weightKg: null, seconds: 45 })).toBe("hold");
    expect(measureOfSet({ exercise: "Sled", weightKg: null, metres: 40 })).toBe("cardio");
  });

  it("reads and writes times and distances", () => {
    expect([600, 630, 20].map(minutesText)).toEqual(["10", "10:30", "0:20"]);
    expect(["10", "10:30", "10.5", ":45"].map(parseMinutes)).toEqual([600, 630, 630, 45]);
    for (const bad of ["", "0", "abc", "1:75", "700"]) expect(parseMinutes(bad), bad).toBeNull();
    expect(effortText({ seconds: 750, metres: 6200 }, t, String)).toBe("12:30 minutes, 6.2 km");
    expect(effortText({ seconds: 45 }, t, String)).toBe("45 seconds");
    expect(effortText({ metres: 500 }, t, String)).toBe("500 metres");
  });

  it("counts a sport typed as an exercise in minutes, and leaves lifts alone", () => {
    for (const name of ["Padel", "soccer", "Kayaking", "Table tennis", "Kickboxing", "كرة القدم", "بادل"]) expect(measureOf(name), name).toBe("cardio");
    for (const name of ["Mountain Climber", "Box Jump", "Tennis ball squeeze", "Barbell rowing", "Yoga ball pass"]) expect(measureOf(name), name).toBe("reps");
  });
});
