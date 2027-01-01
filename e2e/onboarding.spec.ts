import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, useDemoKind, useDemoNewGym, useDemoPlan } from "./helpers";

const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 2, name });
const next = (page: Page) => page.getByRole("button", { name: "Save and continue" }).click();
const skipStep = (page: Page) => page.getByRole("button", { name: "Skip this step" }).click();
const findings = async (page: Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => v.id);

test.describe("gym set-up wizard", () => {
  test("a new gym is set up from start to finish, and what was typed is kept", async ({ page }) => {
    test.setTimeout(90_000);
    await useDemoNewGym(page);
    await openPage(page, "/onboarding");
    await expect(heading(page, "Your gym")).toBeVisible();

    // A name is needed; the first step can't be skipped.
    await expect(page.getByRole("button", { name: "Skip this step" })).toHaveCount(0);
    await page.getByLabel("Gym name").fill("");
    await next(page);
    await expect(page.getByText("Enter your gym's name.")).toBeVisible();
    await page.getByLabel("Gym name").fill("Iron House");
    await next(page);

    // Location: Friday closed, Monday later.
    await expect(heading(page, "Your main location")).toBeFocused();
    await page.getByLabel("Location name").fill("Seef");
    await page.getByRole("checkbox", { name: "Friday" }).uncheck();
    await page.getByLabel("Monday: opens at").fill("09:00");
    await next(page);

    // Team: a real invitation, to an address that was typed.
    await expect(heading(page, "Invite your team")).toBeVisible();
    await page.getByLabel("Email address").fill("coach@example.com");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "coach@example.com" })).toBeVisible();
    await next(page);

    // Plans: only the one that was priced is made.
    await expect(heading(page, "Your first membership plans")).toBeVisible();
    await page.getByLabel(/^Price/).first().fill("25");
    await next(page);
    await expect(heading(page, "Bring your members in")).toBeVisible();
    await expect(page.getByText("No members yet")).toBeVisible();

    // Closed here and opened again: it picks up at the same step, with the plan there.
    await page.goto("/onboarding", { waitUntil: "networkidle" });
    await expect(heading(page, "Bring your members in")).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Monthly" }).filter({ hasText: "25" })).toBeVisible();
    await next(page);
    await skipStep(page);
    await expect(heading(page, "Set up check-in")).toBeVisible();
    await skipStep(page);

    await expect(heading(page, "Your marketplace listing")).toBeVisible();
    await page.getByLabel("Show in the marketplace").check();
    await next(page);
    await expect(page.getByRole("alert")).toBeVisible(); // a published listing needs its headline and city
    await skipStep(page);
    await expect(heading(page, "Connect members to MTDRB Go")).toBeVisible();
    await page.getByRole("button", { name: "Finish set-up" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText("Your gym is set up. Welcome to MTDRB!")).toBeVisible();

    // The hours are the ones Branches edits, and only the priced plan exists.
    await openPage(page, "/dashboard/branches");
    await expect(page.getByText("Seef").first()).toBeVisible();
    await page.getByRole("button", { name: /edit/i }).first().click();
    const edit = page.getByRole("dialog");
    await edit.getByRole("button", { name: "Business Hours" }).click();
    const times = edit.locator('input[type="time"]');
    await expect(times).toHaveCount(12); // six open days
    await expect(times.nth(0)).toHaveValue("06:00"); // Sunday
    await expect(times.nth(2)).toHaveValue("09:00"); // Monday
    await openPage(page, "/dashboard/plans");
    await expect(page.getByText("Monthly").first()).toBeVisible();
    await expect(page.getByText("Quarterly")).toHaveCount(0);
  });

  test("can be skipped, and the checklist leads back to where it was", async ({ page }) => {
    await useDemoNewGym(page);
    await openPage(page, "/onboarding");
    await page.getByLabel("Gym name").fill("Iron House");
    await next(page);
    await expect(heading(page, "Your main location")).toBeVisible();
    await page.getByRole("button", { name: "Skip for now" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    const checklist = page.getByRole("region", { name: "Get your gym set up" });
    await expect(checklist).toContainText("1 of 9 done");
    await expect(checklist.getByRole("listitem")).toHaveCount(8);
    await checklist.getByRole("link", { name: "Open the set-up guide" }).click();
    await expect(heading(page, "Your main location")).toBeVisible();
    await page.getByRole("button", { name: "Back to dashboard" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("a logo chosen in the wizard is shown in the dashboard", async ({ page }) => {
    await openPage(page, "/onboarding?step=gym");
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>';
    await page.locator('input[type="file"]').setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
    await next(page);
    await expect(heading(page, "Your main location")).toBeVisible();
    await page.getByRole("button", { name: "Back to dashboard" }).click();
    await expect(page.getByRole("img", { name: "Your logo" }).first()).toBeVisible();
  });

  test("a wrong file is refused as a logo", async ({ page }) => {
    await useDemoNewGym(page);
    await openPage(page, "/onboarding");
    await page.locator('input[type="file"]').setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") });
    await expect(page.getByText("Choose a PNG, JPG, WebP, GIF or SVG image.")).toBeVisible();
  });

  test("a check-in code is made on the spot for a gym with members", async ({ page }) => {
    await openPage(page, "/onboarding?step=checkIn");
    await page.getByRole("textbox").first().fill("a");
    await page.getByRole("listitem").getByRole("button").filter({ hasText: "@" }).first().click();
    await page.getByRole("button", { name: /qr/i }).first().click();
    await expect(page.getByText(/MTDRB-[0-9A-F]{32}/)).toBeVisible();
  });

  test("the marketplace listing step works in Arabic", async ({ page }) => {
    await useAppearance(page, "dark", "ar");
    await openPage(page, "/onboarding?step=listing");
    await expect(page.locator("main").first()).toHaveAttribute("dir", "rtl");
    await expect(heading(page, "إدراج ناديك في السوق")).toBeVisible();
    expect(await findings(page)).toEqual([]);
  });

  test("is not for a personal trainer", async ({ page }) => {
    await useDemoKind(page, "trainer");
    await openPage(page, "/onboarding");
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("sends a gym without a plan to the plan page", async ({ page }) => {
    await useDemoPlan(page, "none");
    await openPage(page, "/onboarding");
    await expect(page).toHaveURL(/\/subscribe$/);
  });
});

test.describe("a new business's dashboard", () => {
  test("a personal trainer gets their own checklist, without the gym's wizard", async ({ page }) => {
    await useDemoNewGym(page);
    await useDemoKind(page, "trainer");
    await openPage(page, "/dashboard");
    const checklist = page.getByRole("region", { name: /set up/i }).first();
    await expect(checklist.getByRole("listitem")).toHaveCount(4);
    await expect(checklist.getByRole("link", { name: "Open the set-up guide" })).toHaveCount(0);
  });

  for (const viewport of [{ width: 1280, height: 800 }, { width: 393, height: 760 }]) {
    test(`the tour is offered once and points at each thing (${viewport.width}px)`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await useDemoNewGym(page);
      await openPage(page, "/dashboard");
      await page.getByRole("button", { name: "Start the tour" }).click();
      const card = page.getByRole("dialog");
      await expect(card).toHaveAccessibleName("Members");
      await page.waitForTimeout(700);
      expect(await findings(page)).toEqual([]);

      const box = (await card.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      const link = (await page.locator('[data-tour="/dashboard/members"]:visible').first().boundingBox())!;
      expect(link.x).toBeGreaterThanOrEqual(0); // the phone's sidebar is open for it

      await card.getByRole("button", { name: "Next" }).click();
      await expect(card).toHaveAccessibleName("Classes");
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);

      // Asked once: not after a reload, but Profile still has it.
      await openPage(page, "/dashboard");
      await expect(page.getByRole("button", { name: "Start the tour" })).toHaveCount(0);
      await openPage(page, "/dashboard/profile");
      await page.getByRole("button", { name: "Start the tour" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    });
  }
});
