import { afterEach, describe, expect, it } from "vitest";
import i18n from "../i18n";
import { listed, splitTyped } from "./listText";

describe("lists on the screen", () => {
  afterEach(() => i18n.changeLanguage("en"));

  it("uses the comma of the language", async () => {
    expect(listed(["Boxing", "Yoga"])).toBe("Boxing, Yoga");
    await i18n.changeLanguage("ar");
    expect(listed(["ملاكمة", "يوغا"])).toBe("ملاكمة، يوغا");
    expect(listed([])).toBe("");
  });

  it("takes apart what was typed on either keyboard", async () => {
    expect(splitTyped(" Knee, , Hip ")).toEqual(["Knee", "Hip"]);
    expect(splitTyped("الركبة، الورك\nالكتف")).toEqual(["الركبة", "الورك", "الكتف"]);
    await i18n.changeLanguage("ar");
    expect(splitTyped(listed(["الركبة", "الورك"]))).toEqual(["الركبة", "الورك"]);
  });
});
