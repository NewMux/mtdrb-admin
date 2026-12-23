import { describe, expect, it } from "vitest";
import {
  GYM_PLAN_PRICE,
  GYM_PLAN_YEARLY_PRICE,
  TRACKER_PRICE,
  TRACKER_YEARLY_PRICE,
  TRAINER_PRO_PRICE,
  TRAINER_PRO_YEARLY_PRICE,
  yearlySaving,
} from "./runtimeConfig";

describe("yearlySaving", () => {
  it("is the same 16% on every plan", () => {
    expect(yearlySaving(GYM_PLAN_PRICE, GYM_PLAN_YEARLY_PRICE)).toBe(16);
    expect(yearlySaving(TRAINER_PRO_PRICE, TRAINER_PRO_YEARLY_PRICE)).toBe(16);
    expect(yearlySaving(TRACKER_PRICE, TRACKER_YEARLY_PRICE)).toBe(16);
  });

  it("never promises more than the year saves, or a saving that is not there", () => {
    expect(yearlySaving(10, 100.1)).toBe(16);
    expect(yearlySaving(10, 120)).toBe(0);
    expect(yearlySaving(10, 150)).toBe(0);
    expect(yearlySaving(0, 50)).toBe(0);
  });
});
