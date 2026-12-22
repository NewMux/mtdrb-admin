import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, startAt, useAppearance, useDemoAccount, useDemoKind } from "./helpers";

// Freezing and cancelling a membership, the booking rules and the customer's side of the
// waitlist. The demo's stand-ins are src/mocks/memberLifecycleMock.ts, classRosterMock.ts
// and portalMock.ts; the rules themselves are checked in supabase/tests/member_freeze and
// booking_rules.

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoAxe(page: Page, only?: string) {
  await page.waitForTimeout(700); // entrance animations fade in
  const axe = new AxeBuilder({ page }).withTags(TAGS);
  const { violations } = await (only ? axe.include(only) : axe).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.html.slice(0, 120)).join(" || ")}`)).toEqual([]);
}

async function findMember(page: Page, name: string) {
  await openPage(page, `/dashboard/members?search=${encodeURIComponent(name)}`);
  const row = page.locator("tbody tr");
  await expect(row).toHaveCount(1);
  return row;
}

test.describe("freezing a membership", () => {
  test("freeze from today, see it in the list and the history, and end it early", async ({ page }) => {
    const row = await findMember(page, "David Miller");
    await row.getByRole("button", { name: "Freeze membership" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "1 week" }).click();
    await expect(dialog).toContainText("Frozen for 7 days");
    await expect(dialog).toContainText("The paid period moves from");
    await expectNoAxe(page);
    await dialog.getByLabel("Reason").selectOption({ label: "Travel" });
    await dialog.getByRole("button", { name: "Freeze", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText("Frozen until");

    await row.getByRole("button", { name: /^view/i }).click();
    await expect(page.getByRole("dialog")).toContainText("Membership history");
    await expect(page.getByRole("dialog")).toContainText("Travel");
    await page.keyboard.press("Escape");

    await row.getByRole("button", { name: "Manage freeze" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "End the freeze now" }).click();
    await expect(row).not.toContainText("Frozen until");
    await expect(row).toContainText("Active");
  });

  test("a cancellation at the end of the period can be taken back", async ({ page }) => {
    const row = await findMember(page, "David Miller");
    await row.getByRole("button", { name: "Cancel Membership" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /end of (the )?(billing )?period/i }).click();
    await dialog.getByLabel(/reason/i).selectOption({ label: "Cost" });
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: /confirm/i }).click();
    await expect(row).toContainText("Cancelled: the last day is");
    await row.getByRole("button", { name: "Cancel Membership" }).click();
    await expectNoAxe(page);
    await page.getByRole("dialog").getByRole("button", { name: "Take the cancellation back" }).click();
    await expect(row).not.toContainText("Cancelled: the last day is");
  });

  test("the reasons people leave are counted on the analytics tab", async ({ page }) => {
    const row = await findMember(page, "David Miller");
    await row.getByRole("button", { name: "Cancel Membership" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/reason/i).selectOption({ label: "Moving away" });
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: /confirm/i }).click();
    await expect(dialog).toBeHidden();
    await page.getByText("Analytics", { exact: true }).last().click();
    const card = page.getByTestId("cancellation-reasons");
    await expect(card).toContainText("1 cancelled");
    await expect(card).toContainText("Moving away");
    await expectNoAxe(page, '[data-testid="cancellation-reasons"]');
  });

  for (const [theme, lang] of [["dark", "en"], ["light", "ar"]] as const) {
    test(`the freeze form passes axe (${theme}, ${lang})`, async ({ page }) => {
      await useAppearance(page, theme, lang);
      const row = await findMember(page, "David Miller");
      await row.getByRole("button", { name: lang === "ar" ? "تجميد العضوية" : "Freeze membership" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectNoAxe(page);
    });
  }
});

test.describe("booking rules", () => {
  test("a limit on missed classes reaches the roster, where the desk can excuse one", async ({ page }) => {
    await startAt(page, 10, 20);
    await openPage(page, "/dashboard/settings?tab=business");
    const card = page.getByTestId("booking-rules");
    await card.getByLabel("Pause booking after").fill("1");
    await card.getByLabel("Free cancellation until, hours before").fill("12");
    await expectNoAxe(page);
    await card.getByRole("button", { name: "Save booking rules" }).click();
    await expect(page.getByText("Booking rules saved.")).toBeVisible();

    await openPage(page, "/dashboard/classes");
    await page.getByRole("button", { name: "Roster for CrossFit WOD" }).first().click();
    const roster = page.getByRole("dialog").getByTestId("class-roster");
    await roster.getByText("Booking rules for customers").click();
    await expect(roster).toContainText("Cancelling is free until 12 hours before the start.");
    const mohammed = roster.getByRole("group", { name: /Actions for Mohammed/ });
    await mohammed.getByRole("button", { name: "No-show" }).click();
    const missed = roster.getByRole("region", { name: /^Did not come/ });
    await expect(missed).toContainText("Late or missed: 1 of 1");
    await expect(missed).toContainText("Booking paused until");
    await expectNoAxe(page);
    await mohammed.getByRole("button", { name: "Excuse" }).click();
    await expect(missed).toContainText("Excused");
    await expect(missed).not.toContainText("Booking paused until");
  });

  test("a class can have its own rules, and changing them leaves the rest of it alone", async ({ page }) => {
    await startAt(page, 10, 20);
    await openPage(page, "/dashboard/classes");
    const settings = () => page.getByRole("row").filter({ hasText: "Evening Pilates" }).first().getByRole("button", { name: "Class Settings" });
    await settings().click();
    const dialog = page.getByRole("dialog");
    const capacity = await dialog.getByLabel(/capacity/i).first().inputValue();
    await dialog.getByRole("button", { name: "Advanced" }).click();
    await dialog.getByLabel("Booking closes, hours before").fill("500");
    await expect(dialog).toContainText("A whole number from 0 to 168.");
    await dialog.getByLabel("Booking closes, hours before").fill("2");
    await dialog.getByLabel("Customers can join the waitlist of a full class").selectOption("off");
    await expectNoAxe(page);
    await dialog.getByRole("button", { name: "Save Settings" }).click();
    await expect(dialog).toBeHidden();

    await settings().click();
    await expect(dialog.getByLabel(/capacity/i).first()).toHaveValue(capacity);
    await dialog.getByRole("button", { name: "Advanced" }).click();
    await expect(dialog.getByLabel("Booking closes, hours before")).toHaveValue("2");
    await expect(dialog.getByLabel("Customers can join the waitlist of a full class")).toHaveValue("off");
  });

  test("a branch no longer has a form for rules nothing applied", async ({ page }) => {
    await openPage(page, "/dashboard/branches");
    await page.getByRole("button", { name: /^add branch/i }).first().click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Business Hours" })).toBeVisible();
    await expect(page.getByRole("dialog").getByText("Booking Policies")).toHaveCount(0);
  });

  test("a trainer sets the rules in their own words", async ({ page }) => {
    await useDemoKind(page, "trainer");
    await openPage(page, "/dashboard/settings?tab=business");
    await expect(page.getByTestId("booking-rules")).toContainText("Sessions a day, per client");
    await expect(page.getByTestId("booking-rules")).not.toContainText(/\bclass/i);
  });
});

test.describe("the customer's side", () => {
  for (const [theme, lang] of [["light", "en"], ["dark", "en"], ["light", "ar"]] as const) {
    test(`classes, the waitlist and a freeze request pass axe (${theme}, ${lang})`, async ({ page }) => {
      const words = lang === "ar"
        ? { browse: "تصفح الحصص", join: /^انضم إلى قائمة الانتظار/, cancel: /^إلغاء الحجز: Evening stretch/, late: /إلغاءً متأخرًا/, freeze: "طلب التجميد" }
        : { browse: "Browse classes", join: /^Join waitlist/, cancel: "Cancel booking: Evening stretch", late: /late cancellation/, freeze: "Ask to freeze" };
      await useAppearance(page, theme, lang);
      await useDemoAccount(page, "customer");
      await openPage(page, "/me/memberships");
      await page.getByRole("button", { name: words.cancel }).first().click();
      await expect(page.getByText(words.late).first()).toBeVisible();
      await page.getByRole("button", { name: words.browse }).click();
      await page.getByRole("button", { name: words.join }).click();
      await expectNoAxe(page);
      await page.getByRole("button", { name: words.freeze }).click();
      await expect(page.locator('input[type="date"]')).toHaveCount(2);
      await expectNoAxe(page);
    });
  }

  test("the classes list fits a phone", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await useDemoAccount(page, "customer");
    await openPage(page, "/me/memberships");
    await page.getByRole("button", { name: "Browse classes" }).click();
    await expect(page.getByRole("button", { name: /^Join waitlist/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });
});
