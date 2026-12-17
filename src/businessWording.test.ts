import { afterEach, describe, expect, it } from "vitest";
import i18n, { i18nReady } from "./i18n";
import ar from "./i18n.ar";
import { TRAINER_WORDING, applyBusinessWording, currentBusinessWording } from "./businessWording";

const get = (tree: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), tree);
const placeholders = (s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();

describe("trainer wording", () => {
  afterEach(async () => {
    applyBusinessWording("gym");
    await i18n.changeLanguage("en");
  });

  it("only replaces text that exists in both languages, keeping its placeholders", async () => {
    await i18nReady;
    const en = i18n.getResourceBundle("en", "translation");
    for (const [path, words] of Object.entries(TRAINER_WORDING)) {
      const arOriginal = get(ar.translation, path);
      expect(typeof arOriginal, `${path} in Arabic`).toBe("string");
      expect(placeholders(words.ar), `${path} Arabic placeholders`).toEqual(placeholders(arOriginal as string));
      expect(words.ar.trim()).not.toBe("");
      if (words.en === undefined) {
        // Only Arabic's own plural forms go without English.
        expect(path, `${path} has no English`).toMatch(/_(zero|two|few|many)$/);
        continue;
      }
      const enOriginal = get(en, path);
      expect(typeof enOriginal, `${path} in English`).toBe("string");
      expect(placeholders(words.en), `${path} English placeholders`).toEqual(placeholders(enOriginal as string));
      expect(words.en.trim()).not.toBe("");
    }
  });

  it("says clients, sessions and packages for a trainer's business, and puts the gym words back", async () => {
    await i18nReady;
    expect(i18n.t("sidebar.members")).toBe("Members");
    applyBusinessWording("trainer");
    expect(currentBusinessWording()).toBe("trainer");
    expect(i18n.t("sidebar.members")).toBe("Clients");
    expect(i18n.t("sidebar.classes")).toBe("Sessions");
    expect(i18n.t("plans.title")).toBe("Packages");
    expect(i18n.t("toasts.customerRequestAccepted", { name: "Sara" })).toBe("Request accepted. Sara is now a client.");
    applyBusinessWording("gym");
    expect(i18n.t("sidebar.members")).toBe("Members");
    expect(i18n.t("plans.title")).toBe("Plan management");
  });

  it("gives Arabic the trainer words too, also when Arabic loads after sign-in", async () => {
    await i18nReady;
    applyBusinessWording("trainer");
    await i18n.changeLanguage("ar");
    expect(i18n.t("sidebar.members")).toBe("العملاء");
    expect(i18n.t("classes.title")).toBe("الجلسات");
    applyBusinessWording("gym");
    expect(i18n.t("sidebar.members")).toBe("الأعضاء");
  });

  it("redraws the screens when the words change", async () => {
    await i18nReady;
    let redraws = 0;
    const listener = () => (redraws += 1);
    i18n.on("languageChanged", listener);
    applyBusinessWording("trainer");
    applyBusinessWording("trainer");
    applyBusinessWording("gym");
    i18n.off("languageChanged", listener);
    expect(redraws).toBe(2);
  });
});
