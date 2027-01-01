import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { openPage, startAt, useAppearance, useDemoKind, useDemoPlan } from "./helpers";

// Who comes and who has gone quiet (member_activity, members_in_segment, member_attention).
// In the demo Fatima comes all the time, Mohammed far less than last month, Emily has not
// come for three weeks and Rania is new and came once (DEMO_PAST_VISITS).

test.describe("member activity", () => {
  test("the dashboard says who needs attention, and each count opens its list", async ({ page }) => {
    await openPage(page, "/dashboard");
    const card = page.getByTestId("needs-attention");
    await expect(card).toContainText("Emily");
    await expect(card).not.toContainText("Fatima");
    const quiet = card.getByRole("link", { name: /14/ }).first();
    const count = Number((await quiet.innerText()).match(/\d+/)?.[0]);
    expect(count).toBeGreaterThan(0);
    await quiet.click();
    await expect(page).toHaveURL(/segment=no_visit&days=14/);
    await expect(page.locator("tbody tr")).toHaveCount(count);
    await expect(page.locator("tbody")).toContainText("Emily");
  });

  test("tags only the members who gave a reason, with their last visit", async ({ page }) => {
    await openPage(page, "/dashboard/members?segment=at_risk");
    const row = (name: string) => page.locator("tbody tr").filter({ hasText: name });
    await expect(row("Emily").getByTestId("member-tags")).toContainText(/No visit in 2\d days/);
    await expect(row("Mohammed").getByTestId("member-tags")).toContainText("Coming much less");
    await expect(row("Rania").getByTestId("member-tags")).toContainText("New, hardly coming");
    await expect(row("Fatima")).toHaveCount(0);

    // The list survives a reload, and clearing shows everyone again.
    await page.reload({ waitUntil: "networkidle" });
    await expect(row("Emily")).toHaveCount(1);
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page).not.toHaveURL(/segment/);
    await expect(row("Fatima")).toHaveCount(1);
    await expect(row("Fatima").getByTestId("member-tags")).toContainText("Regular");
  });

  test("filters by plan from the filter panel", async ({ page }) => {
    await openPage(page, "/dashboard/members?segment=at_risk");
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.getByRole("button", { name: /filter/i }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Plan").selectOption({ label: "VIP Annual" });
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(result.violations.map((v) => v.id)).toEqual([]);
    await dialog.getByRole("button", { name: /apply/i }).click();
    await expect(page).toHaveURL(/plan=/);
    await expect(page.locator("tbody")).toContainText("Emily");
    await expect(page.locator("tbody")).not.toContainText("Khalid");
  });

  test("the live strip counts today's visitors and the classes on now", async ({ page }) => {
    await startAt(page, 10, 20);
    await openPage(page, "/dashboard");
    const live = page.getByTestId("live-activity");
    await expect(live).toContainText(/3 .*today/i);
    await expect(live).toContainText(/Classes running/i);
  });

  test("today's classes and what is owed are on the first page", async ({ page }) => {
    await startAt(page, 10, 20);
    await openPage(page, "/dashboard");
    await expect(page.getByTestId("todays-classes")).toContainText("CrossFit WOD");
    await expect(page.getByTestId("todays-classes")).not.toContainText("Morning HIIT Blast"); // over by now
    await expect(page.getByTestId("todays-classes")).toContainText("On now");
    const owed = page.getByTestId("money-owed");
    await expect(owed).toContainText("overdue");
    await owed.getByRole("link").click();
    await expect(page).toHaveURL(/\/dashboard\/billing$/);
  });

  test("is there on Starter, which has no analytics", async ({ page }) => {
    await useDemoPlan(page, "starter");
    await openPage(page, "/dashboard");
    await expect(page.getByTestId("needs-attention")).toContainText("Emily");
  });

  test("speaks of clients to a personal trainer", async ({ page }) => {
    await useDemoKind(page, "trainer");
    await openPage(page, "/dashboard");
    await expect(page.getByTestId("needs-attention")).toContainText("Emily");
    await expect(page.getByTestId("needs-attention")).not.toContainText(/\bmembers?\b/i);
  });

  for (const [theme, lang] of [["dark", "en"], ["light", "ar"]] as const) {
    test(`the list passes axe (${theme}, ${lang})`, async ({ page }) => {
      await useAppearance(page, theme, lang);
      await openPage(page, "/dashboard/members?segment=at_risk");
      await expect(page.getByTestId("member-tags").first()).toBeVisible();
      const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      expect(result.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`)).toEqual([]);
    });
  }
});
