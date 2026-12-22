import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, useDemoAccount, useDemoKind } from "./helpers";

// Settings > Automations, the Follow-ups list, the reminders switch on a member and the
// member's own side (/me and the link in an email).

async function expectNoAxe(page: Page) {
  await page.waitForTimeout(700); // entrance animations fade in
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}
/** WhatsApp itself is not part of the test: the page it opens in stays empty. */
const withoutWhatsApp = (page: Page) => page.context().route("https://wa.me/**", (route) => route.fulfill({ body: "ok" }));

test.describe("automations", () => {
  test("an admin turns one on, in their own words", async ({ page }) => {
    await openPage(page, "/dashboard/settings?tab=automations");
    const card = page.getByTestId("automation-expired");
    const save = card.getByRole("button", { name: "Save: Membership ended" });
    await expect(save).toBeDisabled();
    await card.getByRole("switch").check();
    await expect(card.getByRole("status")).toContainText(/Once saved, this goes to \d+ (person|people) now/);

    await card.getByLabel("Days after it ended").fill("0");
    await expect(card).toContainText("A whole number from 1 to 60.");
    await expect(save).toBeDisabled();
    await card.getByLabel("Days after it ended").fill("5");

    await card.getByText("Change the message").click();
    await card.getByLabel("English message").fill("Hi {first_name}, you owe {amount}");
    await expect(card).toContainText("This message can't fill in: {amount}");
    await expect(save).toBeDisabled();
    await card.getByLabel("English message").fill("Hi {first_name}, come back to {gym}!");
    await expect(card).toContainText("Hi Sara, come back to");
    await expectNoAxe(page);
    await save.click();
    await expect(page.getByText("Automation saved.")).toBeVisible();

    await openPage(page, "/dashboard/settings?tab=automations");
    await expect(page.getByTestId("automation-expired").getByRole("switch")).toBeChecked();
    await expect(page.getByTestId("automation-expired").getByLabel("Days after it ended")).toHaveValue("5");
  });

  test("one with no way to send it cannot be saved", async ({ page }) => {
    await openPage(page, "/dashboard/settings?tab=automations");
    const card = page.getByTestId("automation-renewal");
    for (const box of await card.getByRole("group").getByRole("checkbox").all()) await box.uncheck();
    await expect(card).toContainText("Choose at least one way to send it.");
    await expect(card.getByRole("button", { name: /^Save/ })).toBeDisabled();
  });
});

test.describe("follow-ups", () => {
  test("a message is sent on WhatsApp, marked, and can be put back", async ({ page, context }) => {
    await withoutWhatsApp(page);
    await openPage(page, "/dashboard/follow-ups");
    const items = page.getByTestId("follow-up");
    const before = await items.count();
    expect(before).toBeGreaterThan(1);
    const first = items.first();
    const link = first.getByRole("link", { name: /Send on WhatsApp to/ });
    const href = (await link.getAttribute("href")) ?? "";
    expect(href).toMatch(/^https:\/\/wa\.me\/\d+\?text=/);
    expect(decodeURIComponent(href)).not.toContain("{");

    const opened = context.waitForEvent("page");
    await link.click();
    await (await opened).close();
    await expect(page.getByText(/Marked as sent to/)).toBeVisible();
    await expect(items).toHaveCount(before - 1);

    await page.getByRole("button", { name: "Last 30 days" }).click();
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText("Sent by staff");
    await expectNoAxe(page);
    await items.first().getByRole("button", { name: /Put back/ }).click();
    await expect(page.getByText("Nothing in the last 30 days")).toBeVisible();
    await page.getByRole("button", { name: "To send" }).click();
    await expect(items).toHaveCount(before);
  });

  test("one that is not needed goes, and the sidebar's number follows", async ({ page }) => {
    await openPage(page, "/dashboard/follow-ups");
    const nav = page.getByRole("navigation").getByRole("link", { name: /Follow-ups/ }).first();
    const before = await page.getByTestId("follow-up").count();
    await expect(nav).toContainText(String(before));
    await page.getByRole("button", { name: /Not needed for/ }).first().click();
    await expect(page.getByText(/Skipped for/)).toBeVisible();
    await expect(nav).toContainText(String(before - 1));
  });

  test("a member with reminders off leaves the list", async ({ page }) => {
    await openPage(page, "/dashboard/follow-ups");
    const items = page.getByTestId("follow-up");
    const name = (await items.first().getByRole("link").first().textContent()) ?? "";
    await items.first().getByRole("link", { name, exact: true }).click();
    const row = page.getByRole("row", { name: new RegExp(name) });
    await row.getByRole("button", { name: "Edit Member" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/Send them reminders/).uncheck();
    const age = dialog.getByPlaceholder("Enter age");
    if (!(await age.inputValue())) await age.fill("30");
    await dialog.getByRole("button", { name: "Update Member" }).click();
    await expect(dialog).toBeHidden();
    await openPage(page, "/dashboard/follow-ups");
    await expect(items.filter({ hasText: name })).toHaveCount(0);
  });

  test("a trainer has clients and packages", async ({ page }) => {
    await useDemoKind(page, "trainer");
    await openPage(page, "/dashboard/settings?tab=automations");
    await expect(page.getByTestId("automation-renewal")).toContainText("Package ending soon");
    await openPage(page, "/dashboard/follow-ups");
    await expect(page.getByRole("heading", { name: "Follow-ups" })).toBeVisible();
  });
});

test.describe("the member's say", () => {
  test("in their account", async ({ page }) => {
    await useDemoAccount(page, "customer");
    await openPage(page, "/me/memberships");
    await expect(page.getByText("Welcome to Pulse Fitness Club!")).toBeVisible();
    const allow = page.getByRole("checkbox", { name: "Reminders from Pulse Fitness Club" });
    await allow.uncheck();
    await expect(page.getByText("Reminders are off.")).toBeVisible();
    await expect(allow).not.toBeChecked();
    await expectNoAxe(page);
  });

  test("from the link in an email, in its language, and only when they say so", async ({ page }) => {
    await openPage(page, "/reminders?m=00000000-0000-4000-8000-00000000a001&lang=en");
    await expect(page.getByRole("status")).toContainText("sends you reminders");
    await page.getByRole("button", { name: "Stop the reminders" }).click();
    await expect(page.getByRole("status")).toContainText("will not send you reminders");
    await openPage(page, "/reminders?m=00000000-0000-4000-8000-00000000a001&lang=ar");
    await expect(page.getByRole("heading", { name: "التذكيرات" })).toBeVisible();
    await expectNoAxe(page);
    await openPage(page, "/reminders?m=nonsense&lang=en");
    await expect(page.getByRole("status")).toContainText("This link is not complete");
  });
});

for (const [theme, lang] of [["light", "ar"], ["dark", "en"]] as const) {
  test(`open messages have no axe findings and fit a phone (${theme}, ${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await useAppearance(page, theme, lang);
    await openPage(page, "/dashboard/settings?tab=automations");
    await page.getByTestId("automation-overdue_invoice").locator("summary").click();
    await expectNoAxe(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await openPage(page, "/dashboard/follow-ups");
    await expectNoAxe(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
