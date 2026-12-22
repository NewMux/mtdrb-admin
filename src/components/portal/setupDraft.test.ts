import { describe, expect, it } from "vitest";
import { EMPTY_PROFILE } from "../../api/portal";
import { parseNumber } from "./parseNumber";
import { goalInput } from "./setupDraft";

const profile = { ...EMPTY_PROFILE, sex: "female" as const, birthDate: "1994-03-12", heightCm: 168, weightKg: 74 };
const today = "2026-12-22";

describe("goalInput", () => {
  const saved = { goalType: "lose_weight" as const, targetWeightKg: 66, weeklyRateKg: 0.25 };

  it("sends the pace shown as chosen when none was picked", () => {
    expect(goalInput({ ...saved, weeklyRateKg: null }, profile, today)?.weeklyRateKg).toBe(0.5);
  });

  it("keeps a saved target through a pregnancy, and sends no new one", () => {
    const held = { ...profile, pregnantOrNursing: true };
    expect(goalInput(saved, held, today, saved)).toEqual(saved);
    expect(goalInput(saved, held, today, null)).toEqual({ goalType: "lose_weight", targetWeightKg: null, weeklyRateKg: null });
    // One the database would refuse now is not sent: nothing on the screen could explain it.
    expect(goalInput(saved, { ...held, weightKg: 65 }, today, saved)?.targetWeightKg).toBeNull();
  });
});

describe("parseNumber", () => {
  it("reads a thousands comma in a whole number and a decimal comma elsewhere", () => {
    expect(parseNumber("1,200", true)).toBe(1200);
    expect(parseNumber("١٬٢٠٠", true)).toBe(1200);
    expect(parseNumber("72,5")).toBe(72.5);
    expect(parseNumber("٧٢٫٥")).toBe(72.5);
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("abc")).toBeNaN();
  });
});
