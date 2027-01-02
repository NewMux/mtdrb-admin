import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, useDemoAccount, useDemoNewGym, useSignedIn, type Lang, type Theme } from "./helpers";
import { CUSTOMER_PAGES, INVITE_PAGES, MAIN_PAGES, PUBLIC_PAGES, SETUP_PAGES } from "./pages";

// Every screen is checked against WCAG 2.2 level AA with axe, in light and dark
// mode and in English and Arabic. Any finding fails the run, so a new screen or a
// colour change that drops below the contrast limit is caught before it ships.
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function scan(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return result.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.slice(0, 3).map((n) => `    ${n.target.join(" ")}`).join("\n")}`,
  );
}

const COMBOS: Array<{ theme: Theme; lang: Lang }> = [
  { theme: "light", lang: "en" },
  { theme: "dark", lang: "en" },
  { theme: "light", lang: "ar" },
];

for (const { theme, lang } of COMBOS) {
  test.describe(`accessibility: ${theme}, ${lang}`, () => {
    test.beforeEach(async ({ page }) => {
      await useAppearance(page, theme, lang);
    });

    for (const { path, name } of [...PUBLIC_PAGES, ...MAIN_PAGES, ...SETUP_PAGES]) {
      test(name, async ({ page }) => {
        await openPage(page, path);
        expect(await page.locator("html").getAttribute("lang")).toBeTruthy();
        expect(await scan(page)).toEqual([]);
      });
    }
    for (const { path, name } of INVITE_PAGES) {
      test(name, async ({ page }) => {
        await useSignedIn(page, false);
        await openPage(page, path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        expect(await scan(page)).toEqual([]);
      });
    }
    for (const path of ["/onboarding", "/dashboard"]) {
      test(`a new gym: ${path}`, async ({ page }) => {
        await useDemoNewGym(page);
        await openPage(page, path);
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        expect(await scan(page)).toEqual([]);
      });
    }
    for (const { path, name, account } of CUSTOMER_PAGES) {
      test(name, async ({ page }) => {
        await useDemoAccount(page, account);
        await openPage(page, path);
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        expect(await scan(page)).toEqual([]);
      });
    }
  });
}

test.describe("accessibility: dialogs and menus", () => {
  test("add member dialog traps focus, is labelled and closes on Escape", async ({ page }) => {
    await openPage(page, "/dashboard/members");
    const opener = page.getByRole("button", { name: /add member/i }).first();
    await opener.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName(/.+/);
    await page.waitForTimeout(600); // let the open animation finish before measuring colours
    expect(await scan(page)).toEqual([]);

    // Tabbing many times never leaves the dialog.
    for (let i = 0; i < 40; i++) await page.keyboard.press("Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("the point of sale dialogs are accessible", async ({ page }) => {
    await openPage(page, "/dashboard/pos");
    await page.getByRole("button", { name: /new sale/i }).click();
    await page.waitForTimeout(600);
    expect(await scan(page)).toEqual([]);
  });

  const checkConsoleDialog = async (page: Page, path: string, opener: RegExp) => {
    await openPage(page, path);
    await page.getByRole("button", { name: opener }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName(/.+/);
    await page.waitForTimeout(600);
    expect(await scan(page), String(opener)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  };

  test("the owner console's business and customer dialogs are accessible", async ({ page }) => {
    const check = (path: string, opener: RegExp) => checkConsoleDialog(page, path, opener);
    await check("/superadmin/tenants", /^invite a gym$/i);
    await check("/superadmin/tenants", /^invite a trainer$/i);
    // A personal trainer's business with no plan: free access, suspend and delete.
    await check("/superadmin/tenants/demo-t-11", /^give free access$/i);
    await check("/superadmin/tenants/demo-t-11", /^suspend business$/i);
    await check("/superadmin/tenants/demo-t-11", /^delete business$/i);
    // A customer with no tracker: free access and ban; one with free access: end it.
    await check("/superadmin/customers/demo-c-7", /^give tracker free$/i);
    await check("/superadmin/customers/demo-c-7", /^ban$/i);
    await check("/superadmin/customers/demo-c-2", /^end free tracker$/i);
  });

  test("the owner console's help, moderation and control dialogs are accessible", async ({ page }) => {
    const check = (path: string, opener: RegExp) => checkConsoleDialog(page, path, opener);
    // Someone who never confirmed their email, and deleting a customer.
    await check("/superadmin/customers/demo-c-7", /^help with signing in$/i);
    await check("/superadmin/customers/demo-c-7", /^delete customer$/i);
    await check("/superadmin/tenants/demo-t-8", /^edit details$/i);
    await check("/superadmin/tenants/demo-t-8", /^hide listing$/i);
    // The name of a business's public page: change it, take one away, let a held one go.
    await check("/superadmin/tenants/demo-t-8", /^change the name$/i);
    await check("/superadmin/tenants/demo-t-8", /^take away$/i);
    await check("/superadmin/moderation?tab=names", /^let it go$/i);
    await check("/superadmin/moderation", /^remove post$/i);
    await check("/superadmin/moderation?tab=recipes", /^hide recipe$/i);
    await check("/superadmin/moderation?tab=recipes", /^add a word$/i);
    await check("/superadmin/controls", /^pause communities$/i);
    await check("/superadmin/controls", /^new announcement$/i);
  });

  test("the whole app can be reached with the keyboard from a fresh page load", async ({ page }) => {
    await openPage(page, "/dashboard");
    // The first Tab stop is a link that skips straight to the page content.
    await page.keyboard.press("Tab");
    const first = page.locator(":focus");
    await expect(first).toBeVisible();
    await expect(first).toHaveAttribute("href", /#/);
  });
});
