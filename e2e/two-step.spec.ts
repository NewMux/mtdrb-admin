import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, useDemoStaffMfa } from "./helpers";

const scan = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations.map(
    (v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.html.slice(0, 120)).join(" || ")}`,
  );

test.describe("two-step sign-in for staff", () => {
  test("the dashboard opens only after the right code", async ({ page }) => {
    await useDemoStaffMfa(page);
    await openPage(page, "/dashboard/members");
    await expect(page.getByRole("heading", { level: 1, name: "Two-step sign-in" })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    const code = page.getByLabel("6-digit code");
    await code.fill("111111");
    await page.getByRole("button", { name: "Turn on and continue" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await code.fill("123456");
    await page.getByRole("button", { name: "Turn on and continue" }).click();
    await expect(page.getByText("Member List", { exact: true }).first()).toBeVisible();
  });

  for (const theme of ["light", "dark"] as const) {
    for (const lang of ["en", "ar"] as const) {
      test(`the code screen is accessible (${theme}, ${lang})`, async ({ page }) => {
        await useAppearance(page, theme, lang);
        await useDemoStaffMfa(page);
        await openPage(page, "/dashboard");
        await expect(page.locator('input[autocomplete="one-time-code"]')).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("dir", lang === "ar" ? "rtl" : "ltr");
        expect(await scan(page)).toEqual([]);
      });
    }

    test(`an admin turns it on in Settings with their own code first (${theme})`, async ({ page }) => {
      await useAppearance(page, theme, "en");
      await openPage(page, "/dashboard/settings?tab=security");
      const toggle = page.getByRole("switch", { name: /two-step sign-in/i });
      await expect(toggle).toBeEnabled();
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByLabel("6-digit code")).toBeVisible();
      await page.waitForTimeout(500);
      expect(await scan(page)).toEqual([]);
      await dialog.getByLabel("6-digit code").fill("123456");
      await dialog.getByRole("button", { name: "Turn on and continue" }).click();
      await expect(toggle).toBeChecked();
      await expect(dialog).toHaveCount(0);
      // Already proved in this session, so turning it off asks for nothing.
      await toggle.click();
      await expect(toggle).not.toBeChecked();
    });
  }
});
