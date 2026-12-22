import { describe, expect, it } from "vitest";
import { cmToFeet, feetToCm, lengthInUnits, lengthToCm, weightInUnits, weightToKg } from "./bodyUnits";

describe("body units", () => {
  it("leaves metric values alone", () => {
    expect(weightInUnits(72.44, "metric")).toBe(72.4);
    expect(weightToKg(72.4, "metric")).toBe(72.4);
    expect(lengthInUnits(80.5, "metric")).toBe(80.5);
  });

  it("converts pounds and inches both ways without moving what was typed", () => {
    expect(weightInUnits(80, "imperial")).toBe(176.4);
    expect(weightToKg(176.4, "imperial")).toBe(80.01);
    for (const lb of [66.5, 150, 176.4, 220.1]) expect(weightInUnits(weightToKg(lb, "imperial"), "imperial")).toBe(lb);
    for (const inches of [30, 32.5, 41]) expect(lengthInUnits(lengthToCm(inches, "imperial"), "imperial")).toBe(inches);
  });

  it("splits a height into feet and inches, carrying twelve inches into a foot", () => {
    expect(cmToFeet(180)).toEqual({ feet: 5, inches: 11 });
    expect(cmToFeet(182.9)).toEqual({ feet: 6, inches: 0 });
    expect(feetToCm(5, 11)).toBe(180.3);
    expect(cmToFeet(feetToCm(6, 2))).toEqual({ feet: 6, inches: 2 });
  });
});
