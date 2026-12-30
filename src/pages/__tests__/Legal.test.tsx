import React from "react";
import { describe, it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const h = vi.hoisted(() => ({ language: "en" }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: h.language, changeLanguage: vi.fn() } }),
}));
vi.mock("../../components/LanguageSwitcher", () => ({ default: () => null }));
vi.mock("../../hooks/useRTL", () => ({ useRTL: () => ({ isRTL: h.language === "ar" }) }));

import Legal from "../Legal";

const page = (path: string, tab: "terms" | "privacy" | "refund") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Legal initialTab={tab} />
    </MemoryRouter>,
  );

describe("Legal pages", () => {
  it("privacy: names the real processors, the deletion tools and what is kept", () => {
    h.language = "en";
    page("/privacy", "privacy");
    const text = document.body.textContent ?? "";
    for (const provider of ["Supabase", "Vercel", "Apple", "RevenueCat", "Cloudflare Turnstile"]) expect(text).toContain(provider);
    expect(text).toContain("Settings → Data & privacy");
    expect(text).toMatch(/controller/);
    expect(text).toMatch(/anonymous record/);
    expect(text).toMatch(/do not use advertising cookies/);
    expect(text).toMatch(/GDPR/);
    expect(text).toMatch(/provided by MTDRB, a company established in the Kingdom of Bahrain/);
  });

  it("spells the company's Arabic name right, and says the download needs an active plan while deleting does not", () => {
    for (const [lang, tab, said] of [
      ["en", "terms", ["While the gym's plan is active, a gym admin can download", "delete the gym at any time in MTDRB Go"]],
      ["en", "privacy", ["while the gym's plan is active", "delete the gym at any time in MTDRB Go"]],
      ["ar", "terms", ["منصة إدارة / MTDRB", "ما دام اشتراك النادي سارياً"]],
      ["ar", "privacy", ["ما دام اشتراك النادي سارياً"]],
    ] as const) {
      h.language = lang;
      page(`/${tab}`, tab);
      const text = document.body.textContent ?? "";
      for (const words of said) expect(text, words).toContain(words);
      expect(text).not.toContain("إدراة");
      cleanup();
    }
  });

  it("privacy: tells people who train what is kept, who sees it and how to take or delete it", () => {
    h.language = "en";
    page("/privacy", "privacy");
    const text = document.body.textContent ?? "";
    for (const kept of ["date of birth", "pregnant or nursing", "food, water, workouts", "body measurements"]) expect(text).toContain(kept);
    expect(text).toMatch(/only if you share it with them/);
    expect(text).toMatch(/sent to the company that makes it/);
    expect(text).toMatch(/only its number is sent to Open Food Facts/);
    expect(text).toContain("My account → Account");
  });

  it("privacy: says what is read from Apple Health, and that it goes to no AI app or advertiser", () => {
    for (const [lang, said] of [
      ["en", ["steps, active energy, workouts and weight", "We write nothing to Apple Health", "never sell what comes from it or use it for advertising", "no AI app you connect gets any of it", "only while you share your log with them", "except what came from Apple Health, which is never sent"]],
      ["ar", ["خطواتك وطاقتك النشطة وتمارينك ووزنك", "ولا نكتب شيئًا في تطبيق صحتي", "ولا يصل شيء منه إلى تطبيق ذكاء اصطناعي تربطه", "ما عدا ما جاء من تطبيق صحتي فلا يُرسل أبدًا"]],
    ] as const) {
      h.language = lang;
      page("/privacy", "privacy");
      for (const words of said) expect(document.body.textContent, words).toContain(words);
      cleanup();
    }
  });

  it("privacy: names a phone's notification token and says when it is deleted, for businesses and for people who train", () => {
    for (const [lang, said] of [
      ["en", ["we keep that phone's notification token", "we keep your phone's notification token", "when that person signs out on the phone", "when you sign out on that phone", "nine months after the app was last opened there", "nine months after you last opened the app there"]],
      ["ar", ["برمز الإشعارات الخاص بذلك الهاتف", "برمز الإشعارات الخاص بهاتفك", "عندما يسجّل صاحب الهاتف الخروج عليه", "عندما تسجّل الخروج على ذلك الهاتف", "فبعد تسعة أشهر من آخر مرة فُتح فيها التطبيق عليه", "فبعد تسعة أشهر من آخر مرة فتحت فيها التطبيق عليه"]],
    ] as const) {
      h.language = lang;
      page("/privacy", "privacy");
      for (const words of said) expect(document.body.textContent, words).toContain(words);
      cleanup();
    }
  });

  it("privacy: tells a business that its page and listing are public, contact details included", () => {
    for (const [lang, said] of [["en", "a WhatsApp number or an Instagram name, can be seen by anybody until you switch it off"], ["ar", "ورقم واتساب أو اسم حساب Instagram، يمكن لأي شخص الاطلاع عليه إلى أن توقفه"]] as const) {
      h.language = lang;
      page("/privacy", "privacy");
      expect(document.body.textContent).toContain(said);
      cleanup();
    }
  });

  it("privacy: says that use is counted, and credits Open Food Facts with its licence", () => {
    for (const [lang, counted, licence] of [
      ["en", "we see the number, not who they are", "Open Database License (ODbL)"],
      ["ar", "فنرى العدد لا الأشخاص", "رخصة قاعدة البيانات المفتوحة (ODbL)"],
    ] as const) {
      h.language = lang;
      page("/privacy", "privacy");
      expect(document.body.textContent).toContain(counted);
      expect(screen.getByRole("link", { name: "Open Food Facts" }).getAttribute("href")).toBe("https://world.openfoodfacts.org/");
      expect(screen.getByRole("link", { name: licence }).getAttribute("href")).toBe("https://opendatacommons.org/licenses/odbl/1-0/");
      cleanup();
    }
  });

  it("refund: purchases are refunded by Apple, and no retired gateway is named", () => {
    h.language = "en";
    page("/refund", "refund");
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/Tap Payments|Paddle/);
    expect(text).toMatch(/refunded by Apple/);
    expect(text).toMatch(/reportaproblem\.apple\.com/);
    expect(text).toMatch(/does not cancel an App Store subscription/);
    expect(text).toMatch(/How to request a refund/);
  });

  it("terms: covers sales tax responsibility, account deletion and taxes at checkout", () => {
    h.language = "en";
    page("/terms", "terms");
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/not tax advice/);
    expect(text).toMatch(/Deleting Your Account/);
    expect(text).toMatch(/billed by Apple through the App Store/);
    expect(text).not.toMatch(/Paddle/);
    expect(text).toMatch(/7\. Governing Law/);
    expect(text).toMatch(/operated by MTDRB, a company established in the Kingdom of Bahrain/);
    expect(text).toMatch(/laws of the Kingdom of Bahrain/);
    expect(text).not.toMatch(/Dubai|United Arab Emirates/);
  });

  it("the Arabic refund page says the same", () => {
    h.language = "ar";
    page("/refund", "refund");
    const text = document.body.textContent ?? "";
    expect(text).toContain("تُرد مشتريات App Store من قِبل Apple");
    expect(text).toContain("كيف تطلب الاسترداد");
    expect(text).not.toContain("سياسة عدم الاسترجاع");
  });

  it("the Arabic versions carry the same sections", () => {
    h.language = "ar";
    page("/privacy", "privacy");
    const text = document.body.textContent ?? "";
    for (const provider of ["Supabase", "Vercel", "Apple", "RevenueCat", "Cloudflare Turnstile"]) expect(text).toContain(provider);
    expect(text).toContain("الإعدادات ← البيانات والخصوصية");
    expect(text).toContain("9. من يتدربون");
    expect(text).toContain("10. التواصل");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("سياسة الخصوصية");
  });
});
