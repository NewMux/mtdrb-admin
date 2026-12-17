import { describe, expect, it } from "vitest";
import i18n, { i18nReady } from "./i18n";
import ar from "./i18n.ar";

// Every text key the screens ask for must exist in English and in Arabic. A key
// that exists in neither falls back to whatever default the code passes (English
// on an Arabic screen, Arabic on an English one) or shows the raw key; 107 of
// them had piled up before this test.

const sources = import.meta.glob(["./**/*.{ts,tsx}", "!./**/*.test.{ts,tsx}", "!./mocks/**", "!./i18n.ts", "!./i18n.ar.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const KEY = /\bt\(\s*["'`]([a-zA-Z][\w-]*(?:\.[\w-]+)+)["'`]/g;

function has(tree: unknown, key: string): boolean {
  const parts = key.split(".");
  const last = parts.pop() as string;
  const parent = parts.reduce<unknown>(
    (node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined),
    tree,
  );
  if (!parent || typeof parent !== "object") return false;
  const record = parent as Record<string, unknown>;
  // A plural key ("x" with "x_one", "x_other", ...) counts as present.
  return last in record || Object.keys(record).some((k) => k.startsWith(`${last}_`));
}

describe("text keys", () => {
  it("are all translated, in English and in Arabic", async () => {
    await i18nReady;
    const en = i18n.getResourceBundle("en", "translation");
    const missing: string[] = [];
    let checked = 0;
    for (const [file, text] of Object.entries(sources)) {
      for (const match of text.matchAll(KEY)) {
        const key = match[1];
        checked += 1;
        const where = `${file}: ${key}`;
        if (!has(en, key)) missing.push(`${where} (English)`);
        if (!has(ar.translation, key)) missing.push(`${where} (Arabic)`);
      }
    }
    // The scan itself works: it read the screens and found their keys.
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    expect(checked).toBeGreaterThan(1000);
    expect([...new Set(missing)]).toEqual([]);
  });
});
