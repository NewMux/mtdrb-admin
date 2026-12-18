import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ar from "../../i18n.ar";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: "en", changeLanguage: vi.fn() } }),
  // Lets the last test load the real English text (src/i18n.ts plugs this in).
  initReactI18next: { type: "3rdParty", init: () => undefined },
}));
vi.mock("../../components/LanguageSwitcher", () => ({ default: () => null }));

// runtimeConfig reads VITE_SUPPORT_EMAIL when it loads, so each test loads the page afresh.
async function renderSupport() {
  vi.resetModules();
  const { default: Support } = await import("../Support");
  return render(
    <MemoryRouter>
      <Support />
    </MemoryRouter>,
  );
}

describe("Support page (mtdrb.net/support, MTDRB Go's App Store Support URL)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("always shows an address to write to: the one the legal pages publish by default", async () => {
    vi.stubEnv("VITE_SUPPORT_EMAIL", "");
    await renderSupport();
    const mail = screen.getByRole("link", { name: /legal@mtdrb\.net/ });
    expect(mail).toHaveAttribute("href", "mailto:legal@mtdrb.net");
    expect(screen.getByRole("heading", { level: 1, name: "supportPage.title" })).toBeInTheDocument();
  });

  it("uses VITE_SUPPORT_EMAIL when it is set", async () => {
    vi.stubEnv("VITE_SUPPORT_EMAIL", "support@mtdrb.net");
    await renderSupport();
    expect(screen.getByRole("link", { name: /support@mtdrb\.net/ })).toHaveAttribute("href", "mailto:support@mtdrb.net");
    expect(screen.queryByRole("link", { name: /legal@mtdrb\.net/ })).toBeNull();
  });

  it("links to Apple for refunds, password reset, the dashboard and the policies", async () => {
    await renderSupport();
    const refund = screen.getByRole("link", { name: "supportPage.subscriptionsLink" });
    expect(refund).toHaveAttribute("href", "https://reportaproblem.apple.com");
    expect(refund).toHaveAttribute("target", "_blank");
    expect(refund).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(screen.getByRole("link", { name: "supportPage.signInLink" })).toHaveAttribute("href", "/forgot-password");
    expect(screen.getByRole("link", { name: "supportPage.businessLink" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "supportPage.accountLink" })).toHaveAttribute("href", "/privacy");
    for (const [name, href] of [
      ["supportPage.terms", "/terms"],
      ["supportPage.privacy", "/privacy"],
      ["supportPage.refund", "/refund"],
    ]) {
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
    }
  });

  it("says, in both languages, that deleting doesn't cancel an App Store subscription and that nothing is sold outside it", async () => {
    const { default: i18n, i18nReady } = await vi.importActual<typeof import("../../i18n")>("../../i18n");
    await i18nReady;
    const en = i18n.getResourceBundle("en", "translation").supportPage as Record<string, string>;
    const arabic = ar.translation.supportPage as Record<string, string>;
    expect(en.accountBody).toMatch(/doesn't cancel an App Store subscription/);
    expect(en.subscriptionsBody).toMatch(/bought in the MTDRB Go app through the App Store/);
    expect(en.subscriptionsBody).toMatch(/Refunds are made by Apple/);
    expect(arabic.accountBody).toMatch(/لا يُلغي الحذف اشتراك App Store/);
    expect(arabic.subscriptionsBody).toMatch(/عبر App Store/);
    // The same keys in both languages.
    expect(Object.keys(arabic).sort()).toEqual(Object.keys(en).sort());
  });
});
