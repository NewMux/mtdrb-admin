import { afterEach, describe, expect, it } from "vitest";
import i18n from "../i18n";
import { marketWord, marketWords } from "./marketWords";

describe("what a business typed about itself", () => {
  afterEach(async () => {
    await i18n.changeLanguage("en");
  });

  it("is shown in the reader's language, whichever it was typed in", async () => {
    expect(marketWords(["العربية", "إنجليزي", "تدريب القوة", "يوغا"])).toEqual(["Arabic", "English", "Strength", "Yoga"]);
    await i18n.changeLanguage("ar");
    expect(marketWords(["English", "arabic ", "Weight loss", "Boxing"])).toEqual(["الإنجليزية", "العربية", "إنقاص الوزن", "الملاكمة"]);
  });

  it("is left as it was typed when it already is, or when it is their own word", async () => {
    expect(marketWords(["strength", "Pre and postnatal", "ريفورمر"])).toEqual(["strength", "Pre and postnatal", "ريفورمر"]);
    await i18n.changeLanguage("ar");
    expect(marketWord(" Animal flow ")).toBe("Animal flow");
    expect(marketWord("قوة")).toBe("قوة");
  });
});
