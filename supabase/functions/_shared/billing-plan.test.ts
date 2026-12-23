import { describe, expect, it } from "vitest";
import { isAnnualProduct, planForProduct } from "./billing-plan";

describe("planForProduct", () => {
  it("reads the plan and the billing period from MTDRB Go's product ids", () => {
    expect(planForProduct("mtdrb_gym_month")).toEqual({ plan: "gym", billing_period: "month" });
    expect(planForProduct("mtdrb_go_pro_annual")).toEqual({ plan: "trainer_pro", billing_period: "year" });
    expect(planForProduct("mtdrb_go_pro_month")).toEqual({ plan: "trainer_pro", billing_period: "month" });
    expect(planForProduct("mtdrb_gym_annual")).toEqual({ plan: "gym", billing_period: "year" });
    expect(planForProduct("mtdrb_tracking_month")).toEqual({ plan: "tracking", billing_period: "month" });
    expect(planForProduct("mtdrb_tracking_annual")).toEqual({ plan: "tracking", billing_period: "year" });
  });

  it("puts a gym product under gym even when its id also says pro", () => {
    expect(planForProduct("mtdrb_gym_pro_3")).toEqual({ plan: "gym", billing_period: "month" });
    expect(planForProduct("MTDRB_GYM_YEARLY")).toEqual({ plan: "gym", billing_period: "year" });
  });

  it("has no plan for an unknown or missing product", () => {
    expect(planForProduct("")).toEqual({ plan: null, billing_period: "month" });
    expect(planForProduct(null)).toEqual({ plan: null, billing_period: "month" });
    expect(planForProduct(undefined)).toEqual({ plan: null, billing_period: "month" });
    expect(planForProduct("something_else")).toEqual({ plan: null, billing_period: "month" });
  });
});

describe("isAnnualProduct", () => {
  it("matches the yearly spellings", () => {
    for (const id of ["x_annual", "x_year", "x_yearly", "x_12m", "x_1y"]) expect(isAnnualProduct(id)).toBe(true);
    expect(isAnnualProduct("mtdrb_go_pro_month")).toBe(false);
  });
});
