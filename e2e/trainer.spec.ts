import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, useDemoKind, type Lang, type Theme } from "./helpers";

// A personal trainer's own business (tenants.kind = 'trainer') on the web: the same
// dashboard as a gym, worded and arranged as in MTDRB Go. Clients, sessions and
// packages; no staff list, front-desk check-in, point of sale, branches or team. The
// demo backend plays a trainer's business with sessionStorage["mtdrb.demoKind"].

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function scan(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return result.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.slice(0, 3).map((n) => `    ${n.target.join(" ")}`).join("\n")}`,
  );
}

test.describe("a personal trainer's business", () => {
  test.beforeEach(async ({ page }) => {
    await useDemoKind(page, "trainer");
  });

  test("says clients, sessions and packages, and has none of a gym's own pages", async ({ page }) => {
    await openPage(page, "/dashboard");
    const nav = page.getByRole("navigation").first();
    for (const name of ["Clients", "Sessions", "Packages"]) {
      await expect(nav.getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
    }
    for (const name of [/^members\b/i, /^classes$/i, /trainers/i, /attendance/i, /point of sale/i, /branches/i]) {
      await expect(nav.getByRole("link", { name })).toHaveCount(0);
    }
    await expect(page.getByRole("banner")).toContainText("Dashboard");
  });

  test("titles each page with the trainer's words, the top bar included", async ({ page }) => {
    for (const [path, title] of [
      ["/dashboard/members", "Clients"],
      ["/dashboard/classes", "Sessions"],
      ["/dashboard/plans", "Packages"],
    ] as const) {
      await openPage(page, path);
      await expect(page.getByRole("heading", { level: 1 }), path).toHaveText(title);
      await expect(page.getByRole("banner"), path).toContainText(title);
    }
  });

  test("sends a gym's own pages back to the dashboard", async ({ page }) => {
    for (const path of [
      "/dashboard/trainers",
      "/dashboard/attendance",
      "/dashboard/attendance/kiosk",
      "/dashboard/pos",
      "/dashboard/branches",
    ]) {
      await openPage(page, path);
      await expect(page, path).toHaveURL(/\/dashboard$/);
    }
  });

  test("has no Team tab in Settings", async ({ page }) => {
    await openPage(page, "/dashboard/settings");
    await expect(page.getByRole("tab", { name: /marketplace/i })).toBeVisible();
    await expect(page.getByRole("tab", { name: /team/i })).toHaveCount(0);
    await openPage(page, "/dashboard/settings?tab=team");
    await expect(page.getByRole("heading", { name: /team/i })).toHaveCount(0);
  });

  test("shows package prices in the business's currency", async ({ page }) => {
    await openPage(page, "/dashboard/plans");
    await expect(page.getByRole("main")).not.toContainText("$");
  });

  test("searches clients from the top bar", async ({ page }) => {
    await openPage(page, "/dashboard");
    const search = page.getByRole("searchbox", { name: "Find a client..." });
    await search.fill("Emily");
    await search.press("Enter");
    await expect(page).toHaveURL(/\/dashboard\/members\?search=Emily$/);
    await expect(page.getByRole("main")).toContainText("Emily Chen");
    await expect(page.getByRole("main")).not.toContainText("Aisha Rahman");
  });

  test("words analytics as clients and sessions, with no branch or staff widgets", async ({ page }) => {
    await openPage(page, "/dashboard/analytics");
    await expect(page.getByRole("main")).toContainText("Active Clients");
    await expect(page.getByRole("main")).not.toContainText("All Branches");
    await page.getByRole("tab", { name: "Sessions" }).click();
    await expect(page.getByRole("main")).not.toContainText("will be displayed here");
    await openPage(page, "/dashboard/tasks");
    await page.getByRole("tab", { name: /analytics/i }).click();
    await page.waitForTimeout(800);
    await expect(page.getByRole("main")).not.toContainText("Staff Productivity");
  });

  test("reads in Arabic too", async ({ page }) => {
    await useAppearance(page, "light", "ar");
    await openPage(page, "/dashboard/members");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("العملاء");
    await expect(page.getByRole("navigation").first().getByRole("link", { name: "الجلسات", exact: true })).toBeVisible();
  });

  const combos: Array<{ theme: Theme; lang: Lang }> = [
    { theme: "light", lang: "en" },
    { theme: "dark", lang: "en" },
    { theme: "light", lang: "ar" },
  ];
  for (const { theme, lang } of combos) {
    test(`passes axe on its own screens (${theme}, ${lang})`, async ({ page }) => {
      await useAppearance(page, theme, lang);
      for (const path of ["/dashboard", "/dashboard/members", "/dashboard/plans", "/dashboard/settings?tab=billing"]) {
        await openPage(page, path);
        expect(await scan(page), path).toEqual([]);
      }
    });
  }
});

test.describe("signing up as a personal trainer", () => {
  test("starts from the landing page's trainer card and makes a trainer's business", async ({ page }) => {
    await openPage(page, "/");
    await page.getByRole("link", { name: "Start as a trainer" }).click();
    await expect(page).toHaveURL(/\/signup\?type=trainer$/);
    await expect(page.getByRole("radio", { name: "I'm a personal trainer" })).toBeChecked();
    await expect(page.getByLabel(/gym name/i)).toHaveCount(0);
    await page.waitForTimeout(900); // the form fades in; measure colours once it has
    expect(await scan(page)).toEqual([]);

    await page.getByLabel(/your name or business name/i).fill("Sara Haddad");
    await page.getByLabel(/where you coach/i).selectOption("BH");
    await expect(page.getByText(/Time zone: Asia\/Bahrain/)).toBeVisible();
    await page.getByLabel(/email/i).fill("sara@example.com");
    await page.getByLabel(/^password/i).fill("Str0ng!Passw0rd#2026");
    await page.locator("#terms").check();
    await page.getByRole("button", { name: /create account/i }).click();
    await expect(page).toHaveURL(/\/(subscribe|dashboard)/);

    await openPage(page, "/dashboard");
    await expect(page.getByRole("navigation").first().getByRole("link", { name: /^Clients/ })).toBeVisible();
  });

  test("still signs up a gym with its name", async ({ page }) => {
    await openPage(page, "/signup");
    await expect(page.getByRole("radio", { name: "A gym" })).toBeChecked();
    await expect(page.getByLabel(/gym name/i)).toBeVisible();
    await expect(page.getByLabel(/where you coach/i)).toHaveCount(0);
  });
});

test.describe("accounts without a business", () => {
  async function as(page: Page, account: "customer" | "trainer_signup" | "no_business") {
    await page.addInitScript((value) => {
      // Once only: setting up a business clears it, as a real account gets its membership.
      if (sessionStorage.getItem("e2e.seeded")) return;
      sessionStorage.setItem("e2e.seeded", "1");
      sessionStorage.setItem("mtdrb.demoAccount", value);
    }, account);
  }

  test("a customer's MTDRB Go account gets its own area, and no gym", async ({ page }) => {
    await as(page, "customer");
    await openPage(page, "/dashboard");
    await expect(page).toHaveURL(/\/me$/);
    await openPage(page, "/welcome");
    await expect(page.getByRole("link", { name: "Open my account" })).toHaveAttribute("href", "/me");
    await expect(page.getByRole("heading", { name: "This is an MTDRB Go account" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    expect(await scan(page)).toEqual([]);
  });

  test("a trainer who signed up in the app finishes setting up here", async ({ page }) => {
    await as(page, "trainer_signup");
    await openPage(page, "/dashboard");
    await expect(page.getByRole("heading", { name: "Your coaching business" })).toBeVisible();
    await expect(page.getByLabel("Your name or business name")).toHaveValue("Sara Haddad");
    expect(await scan(page)).toEqual([]);
    await page.getByLabel("Where you coach").selectOption("SA");
    await page.getByRole("button", { name: "Create my business" }).click();
    await expect(page).toHaveURL(/\/(subscribe|dashboard)/);
    await openPage(page, "/dashboard/members");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Clients");
  });

  test("an account that says neither is asked, in Arabic too", async ({ page }) => {
    await as(page, "no_business");
    await useAppearance(page, "light", "ar");
    await openPage(page, "/dashboard");
    await expect(page.getByRole("heading", { name: "أعدّ عملك" })).toBeVisible();
    expect(await scan(page)).toEqual([]);
    await page.getByRole("button", { name: /أنا مدرب شخصي/ }).click();
    await expect(page.getByRole("heading", { name: "عملك التدريبي" })).toBeVisible();
    expect(await scan(page)).toEqual([]);
  });
});
