import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { openPage } from "./helpers";

test.describe("billing", () => {
  test("creates a paid invoice, adds VAT and lists it", async ({ page }) => {
    await openPage(page, "/dashboard/billing");
    await page.getByRole("button", { name: /add invoice/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(600); // let the open animation finish before measuring colours
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0].target.join(" ")}`)).toEqual([]);

    await dialog.getByLabel(/description \/ service/i).fill("E2E monthly fee");
    await dialog.getByLabel(/unit price/i).fill("100");
    await dialog.getByLabel(/client \/ member/i).selectOption({ label: "David Miller" });
    await dialog.getByLabel(/^status/i).selectOption({ label: "Paid" });
    await dialog.getByLabel(/payment method/i).selectOption({ label: "Cash" });
    await dialog.getByRole("button", { name: /^add invoice$/i }).click();
    await expect(dialog).toBeHidden();

    // The list refreshes by itself: one more invoice, for the chosen member, paid.
    await page.getByText("Invoices", { exact: true }).first().click();
    const row = page.locator("tbody tr").filter({ hasText: "David Miller" }).filter({ hasText: "SAR 105.00" }); // 100 plus 5% VAT
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Paid");
  });

  test("the invoice form will not save without the required details", async ({ page }) => {
    await openPage(page, "/dashboard/billing");
    await page.getByRole("button", { name: /add invoice/i }).click();
    const dialog = page.getByRole("dialog");
    // Saving says what is missing instead, and nothing is saved until it is there.
    await dialog.getByRole("button", { name: /^add invoice$/i }).click();
    await expect(dialog.getByText("This is required")).toHaveCount(2);
    await expect(dialog.getByText("Enter a price")).toBeVisible();
    await expect(dialog).toBeVisible();
  });

  test("records an expense", async ({ page }) => {
    await openPage(page, "/dashboard/billing");
    await page.getByText("Expenses", { exact: true }).first().click();
    await page.getByRole("button", { name: /add expense/i }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(600); // let the open animation finish before measuring colours
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0].target.join(" ")}`)).toEqual([]);

    await dialog.getByLabel(/what it was for/i).fill("E2E towels");
    await dialog.getByLabel(/amount paid/i).fill("40");
    await dialog.getByLabel(/category/i).selectOption({ index: 1 });
    await dialog.getByRole("button", { name: /^add expense$/i }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/expense (added|created|saved)/i).first()).toBeVisible();
  });
});
