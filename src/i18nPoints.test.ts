import { describe, expect, it } from "vitest";

import i18n from "./i18n";

/** A change in points reads right for the number, up or down: 3 نقاط, but 12 نقطة. */
describe("points on the period before", () => {
  const say = (lng: string, count: number) => i18n.getFixedT(lng)("classActivity.changePoints", { value: `${count > 0 ? "+" : ""}${count}`, count });

  it("in Arabic", async () => {
    // Arabic is loaded when somebody chooses it.
    await i18n.changeLanguage("ar");
    for (const count of [3, -3, 10, 103]) expect(say("ar", count)).toContain(" نقاط ");
    for (const count of [0, 1, 2, 11, 25, -12, 100]) expect(say("ar", count)).toContain(" نقطة ");
  });

  it("in English", () => {
    expect(say("en", 1)).toBe("+1 point on the period before");
    expect(say("en", -4)).toBe("-4 points on the period before");
  });
});
