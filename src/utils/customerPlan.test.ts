import { describe, expect, it } from "vitest";
import {
  ageOn, fastestLossKg, goalProblem, inLimits, LIMITS, lowestHealthyKg, maintenanceReason, paceOptions, setupSteps, type BodyFacts,
} from "./customerPlan";

const body = (over: Partial<BodyFacts> = {}): BodyFacts => ({
  sex: "male", birthDate: "1990-06-15", heightCm: 180, weightKg: 80, pregnantOrNursing: false, ...over,
});

describe("customer plan rules", () => {
  it("counts whole years on the day", () => {
    expect(ageOn("2008-12-21", "2026-12-21")).toBe(18);
    expect(ageOn("2008-12-22", "2026-12-21")).toBe(17);
    expect(ageOn(null, "2026-12-21")).toBeNull();
    expect(ageOn("2008-1", "2026-12-21")).toBeNull();
  });

  it("keeps empty fields valid and refuses text and out-of-range numbers", () => {
    expect(inLimits(null, LIMITS.weightKg)).toBe(true);
    expect(inLimits(NaN, LIMITS.weightKg)).toBe(false);
    expect(inLimits(29.9, LIMITS.weightKg)).toBe(false);
    expect(inLimits(300, LIMITS.weightKg)).toBe(true);
  });

  it("holds minors and pregnant or nursing women at maintenance", () => {
    expect(maintenanceReason(body({ birthDate: "2010-01-01" }), "2026-12-21")).toBe("under_18");
    expect(maintenanceReason(body({ sex: "female", pregnantOrNursing: true }), "2026-12-21")).toBe("pregnant_or_nursing");
    expect(maintenanceReason(body({ pregnantOrNursing: true }), "2026-12-21")).toBeNull();
    expect(maintenanceReason(body(), "2026-12-21")).toBeNull();
  });

  it("spots the goals the calculator refuses", () => {
    expect(goalProblem("lose_weight", null, body({ weightKg: 55 }))).toBe("underweight");
    expect(goalProblem("lose_weight", 80, body())).toBe("target_not_below");
    expect(goalProblem("lose_weight", 58, body())).toBe("target_below_healthy_bmi");
    expect(goalProblem("lose_weight", lowestHealthyKg(180), body())).toBeNull();
    expect(goalProblem("gain_muscle", 79, body())).toBe("target_not_above");
    expect(goalProblem("maintain", 10, body())).toBeNull();
  });

  it("only offers paces inside the safe range", () => {
    for (const weight of [38, 55, 80, 140]) {
      for (const o of paceOptions("lose_weight", weight)) expect(o.rateKg).toBeLessThanOrEqual(fastestLossKg(weight));
      for (const o of paceOptions("gain_muscle", weight)) {
        expect(o.rateKg).toBeGreaterThanOrEqual(weight * 0.0025 - 1e-9);
        expect(o.rateKg).toBeLessThanOrEqual(weight * 0.005 + 1e-9);
      }
    }
    expect(paceOptions("lose_weight", 80).map((o) => o.rateKg)).toEqual([0.25, 0.5, 0.75]);
    expect(paceOptions("lose_weight", 45).map((o) => o.rateKg)).toEqual([0.25, 0.45]);
    expect(paceOptions("maintain", 80)).toEqual([]);
    expect(paceOptions("lose_weight", null)).toEqual([]);
  });

  it("keeps a saved pace that is not one of the choices", () => {
    expect(paceOptions("lose_weight", 80, 0.4).at(-1)).toEqual({ key: "current", rateKg: 0.4, recommended: false });
    expect(paceOptions("lose_weight", 80, 0.5)).toHaveLength(3);
  });

  it("leaves the pace step out for goals without a target weight", () => {
    expect(setupSteps("lose_weight")).toContain("pace");
    expect(setupSteps("maintain")).not.toContain("pace");
    expect(setupSteps(null)).not.toContain("pace");
  });
});
