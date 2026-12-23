import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, useDemoAccount, useDemoKind } from "./helpers";

// Leads (who asked, who joined, where they come from) and promo codes, from the admin
// making one to a sale and a customer's renewal with it.

async function expectNoAxe(page: Page) {
  await page.waitForTimeout(700); // entrance animations fade in
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const withoutWhatsApp = (page: Page) => page.context().route("https://wa.me/**", (route) => route.fulfill({ body: "ok" }));

test.describe("leads", () => {
  test("someone who asked is written down, and nobody twice", async ({ page }) => {
    await openPage(page, "/dashboard/leads");
    const leads = page.getByTestId("lead");
    await expect(leads).toHaveCount(4);
    await page.getByRole("button", { name: "Add a lead" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Write their first name.");
    await dialog.getByLabel("First name").fill("Mariam");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Write a phone number or an email address");
    await dialog.getByLabel("Phone").fill("+973 3322 4400");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByRole("alert")).toContainText("already on your list");
    await expectNoAxe(page);
    await dialog.getByLabel("Phone").fill("3399 1100");
    await dialog.getByLabel("How they heard about you").selectOption("tiktok");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(leads).toHaveCount(5);
    await expect(leads.filter({ hasText: "Mariam" })).toContainText("TikTok");
    await page.getByRole("searchbox", { name: /Search by name/ }).fill("33991100");
    await expect(leads).toHaveCount(1);
  });

  test("a message on WhatsApp moves them on", async ({ page, context }) => {
    await withoutWhatsApp(page);
    await openPage(page, "/dashboard/leads");
    const noor = page.getByTestId("lead").filter({ hasText: "Noor Al Khalifa" });
    await expect(noor).toContainText("Get back to them");
    const link = noor.getByRole("link", { name: "WhatsApp message to Noor Al Khalifa" });
    // Written the local way, it gets the gym's country code.
    await expect(link).toHaveAttribute("href", /wa\.me\/\d{3}33112200\?text=Hi%20Noor/);
    const opened = context.waitForEvent("page");
    await link.click();
    await (await opened).close();
    await expect(noor.getByLabel(/How far/)).toHaveValue("contacted");
    await expect(noor).not.toContainText("Get back to them");
  });

  test("whoever joins becomes a member and goes on to a plan", async ({ page }) => {
    await openPage(page, "/dashboard/leads");
    await page.getByRole("button", { name: "They joined: Omar Nasser" }).click();
    const dialog = page.getByRole("dialog", { name: "Renew or change plan" });
    await expect(dialog).toContainText("Omar Nasser");
    await dialog.getByLabel("Plan", { exact: true }).selectOption({ label: "Premium Monthly" });
    await dialog.getByRole("button", { name: "Apply plan" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("lead").filter({ hasText: "Omar" })).toHaveCount(0);
    await page.getByRole("button", { name: "Closed" }).click();
    await expect(page.getByTestId("lead").filter({ hasText: "Omar Nasser" })).toContainText("Joined");
  });

  test("one who won't join is closed with the reason, and can come back", async ({ page }) => {
    await openPage(page, "/dashboard/leads");
    await page.getByRole("button", { name: "Not joining: Dana Yusuf" }).click();
    await page.getByLabel("Why not?").selectOption({ label: "Too far away" });
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByTestId("lead").filter({ hasText: "Dana" })).toHaveCount(0);
    await expect(page.getByText(/Why the others didn't:.*Too far away \(1\)/)).toBeVisible();
    await page.getByRole("button", { name: "Closed" }).click();
    await page.getByRole("button", { name: "Open again: Dana Yusuf" }).click();
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await expect(page.getByTestId("lead").filter({ hasText: "Dana Yusuf" })).toBeVisible();
  });

  test("a trainer has the page too, in their words", async ({ page }) => {
    await useDemoKind(page, "trainer");
    await openPage(page, "/dashboard/leads");
    await expect(page.getByText("People who asked about training with you")).toBeVisible();
  });
});

test.describe("promo codes", () => {
  test("an admin makes one, for some plans", async ({ page }) => {
    await openPage(page, "/dashboard/plans");
    await page.getByRole("button", { name: "Add a code" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Code").fill("eid 30");
    await dialog.getByLabel(/^Percent/).fill("130");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByRole("alert")).toContainText("1 to 100 percent");
    await dialog.getByLabel(/^Percent/).fill("30");
    await dialog.getByLabel("Which plans").selectOption("some");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Choose the plans it is for");
    await dialog.getByRole("checkbox", { name: "Basic Monthly" }).check();
    await expectNoAxe(page);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    const code = page.getByTestId("promo-code").filter({ hasText: "EID30" });
    await expect(code).toContainText("30% off");
    await expect(code).toContainText("Basic Monthly");
    await page.getByRole("button", { name: "Who used it: SUMMER50" }).click();
    await expect(page.getByRole("dialog")).toContainText("Youssef Ibrahim");
  });

  test("one a customer sent is filled in when they are put on a plan", async ({ page }) => {
    await openPage(page, "/dashboard/members?tab=requests");
    const request = page.getByRole("listitem").filter({ hasText: "layla@email.demo" });
    await expect(request).toContainText("Promo code: WELCOME20");
    await request.getByRole("button", { name: "Accept" }).click();
    await expect(request).toContainText("Accepted");
    await openPage(page, "/dashboard/members?search=Layla%20Haddad");
    await page.getByRole("row", { name: /Layla Haddad/ }).getByRole("button", { name: /plan/i }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Promo code (optional)")).toHaveValue("WELCOME20");
    await expect(dialog.getByLabel("Plan", { exact: true })).toHaveValue(/0001$/);
    await expect(dialog.getByTestId("promo-quote")).toContainText("59.80");
    await expect(dialog.getByTestId("promo-quote")).toContainText("239.20");
    await expectNoAxe(page);
    await dialog.getByLabel("Promo code (optional)").fill("NATIONALDAY");
    await expect(dialog.getByRole("alert")).toContainText("This code has ended.");
    await dialog.getByLabel("Promo code (optional)").fill("");
    await dialog.getByRole("button", { name: "Apply plan" }).click();
    await expect(dialog).toBeHidden();
  });

  test("a customer sends one with a renewal", async ({ page }) => {
    await useDemoAccount(page, "customer");
    await openPage(page, "/me/memberships");
    await page.getByRole("button", { name: "Ask to renew" }).click();
    await page.getByLabel("Promo code (optional)").fill("nothing");
    await expect(page.getByText("There is no such code here.")).toBeVisible();
    await page.getByLabel("Promo code (optional)").fill("welcome20");
    await expect(page.getByText(/20\.000 instead of .*25\.000/)).toBeVisible();
    await expectNoAxe(page);
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText("Your requests")).toBeVisible();
  });
});

for (const [theme, lang] of [["light", "ar"], ["dark", "en"]] as const) {
  test(`fits a phone, open forms included (${theme}, ${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await useAppearance(page, theme, lang);
    await openPage(page, "/dashboard/leads");
    expect(await fits(page)).toBe(true);
    await page.getByTestId("lead").first().getByRole("button").last().click();
    await expectNoAxe(page);
    expect(await fits(page)).toBe(true);
    await openPage(page, "/dashboard/plans");
    expect(await fits(page)).toBe(true);
    await page.getByTestId("promo-code").first().getByRole("button").last().click();
    await expectNoAxe(page);
  });
}
