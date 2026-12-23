import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, useDemoAccount, useDemoKind } from "./helpers";

// The bell, on the dashboard and in the customer's area (/me).

async function expectNoAxe(page: Page) {
  await page.waitForTimeout(500); // the panel fades in
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** The open panel is inside the screen, and the page does not scroll sideways. */
async function expectFits(page: Page, title: string) {
  const box = await page.getByRole("heading", { name: title, level: 2 }).locator("xpath=../..").boundingBox();
  const { width, height } = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test("the front desk opens an enquiry from the bell, and it is no longer new", async ({ page }) => {
  await openPage(page, "/dashboard");
  const bell = page.getByRole("button", { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName(/1 new notification/);
  await bell.click();
  await expectFits(page, "Notifications");
  await expectNoAxe(page);
  await page.getByRole("link", { name: /New enquiry/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/leads$/);
  await expect(bell).not.toHaveAccessibleName(/new notification/);
});

test("a trainer goes from the bell to the client", async ({ page }) => {
  await useDemoKind(page, "trainer");
  await openPage(page, "/dashboard");
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await page.getByRole("link", { name: /Training done/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/members\?search=Emily%20Chen$/);
});

test("the bell reads in Arabic, in the dark", async ({ page }) => {
  await useAppearance(page, "dark", "ar");
  await openPage(page, "/dashboard");
  await page.getByRole("button", { name: /^الإشعارات/ }).click();
  await expect(page.getByRole("link", { name: /استفسار جديد/ })).toBeVisible();
  await expectFits(page, "الإشعارات");
  await expectNoAxe(page);
  await page.getByRole("button", { name: "تحديد الكل كمقروء" }).click();
  await expect(page.getByRole("button", { name: "تحديد الكل كمقروء" })).toBeHidden();
});

for (const lang of ["en", "ar"] as const) {
  test(`a customer sees their place in the class (${lang})`, async ({ page }) => {
    await useDemoAccount(page, "customer");
    await useAppearance(page, "light", lang);
    await openPage(page, "/me");
    const title = lang === "ar" ? "الإشعارات" : "Notifications";
    await page.getByRole("button", { name: new RegExp(`^${title}`) }).click();
    await expectFits(page, title);
    await expectNoAxe(page);
    // A programme is in the app only, so it leads nowhere here.
    await expect(page.getByRole("link", { name: lang === "ar" ? /برنامج جديد/ : /New programme/ })).toHaveCount(0);
    await page.getByRole("link", { name: lang === "ar" ? /أصبح لك مكان/ : /You have a place/ }).click();
    await expect(page).toHaveURL(/\/me\/memberships$/);
  });
}
