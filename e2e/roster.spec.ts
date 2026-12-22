import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, startAt, useAppearance, useDemoKind } from "./helpers";

// The class roster at the front desk (class_roster and its writers; the demo's stand-in is
// src/mocks/classRosterMock.ts). It is 10:20: CrossFit has just started, this evening's
// classes are open for check-in, and tomorrow's boxing class is full with three waiting.
async function openRoster(page: Page, name: string | RegExp) {
  await startAt(page, 10, 20);
  await openPage(page, "/dashboard/classes");
  await page.getByRole("button", { name }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("class-roster")).toBeVisible();
  return dialog;
}

test.describe("class roster", () => {
  test("checks people in, marks a no-show, and takes a mistake back", async ({ page }) => {
    const dialog = await openRoster(page, "Roster for CrossFit WOD");
    const booked = dialog.getByRole("region", { name: /^Booked/ });
    const here = dialog.getByRole("region", { name: /^Here/ });
    await expect(booked).toContainText("Booked (4)");

    const fatima = dialog.getByRole("group", { name: /Actions for Fatima/ });
    await fatima.getByRole("button", { name: "Check in" }).click();
    await expect(here).toContainText("Fatima");
    await expect(here).toContainText(/Checked in \d\d:2\d/);

    await dialog.getByRole("group", { name: /Actions for Mohammed/ }).getByRole("button", { name: "No-show" }).click();
    await expect(dialog.getByRole("region", { name: /^Did not come/ })).toContainText("Mohammed");
    // A no-show frees the place.
    await expect(dialog.getByTestId("class-roster")).toContainText("3 of 18");

    await fatima.getByRole("button", { name: "Undo" }).click();
    await expect(booked).toContainText("Fatima");
  });

  test("finds a member, books them, and warns about an ended membership", async ({ page }) => {
    const dialog = await openRoster(page, "Roster for Evening Pilates");
    await dialog.getByLabel("Add a member").fill("aisha");
    const options = dialog.getByTestId("roster-options");
    await expect(options).toContainText("Membership expired");

    await dialog.getByLabel("Add a member").fill("emily");
    await options.getByRole("button", { name: /^Book Emily/ }).click();
    await expect(dialog.getByRole("region", { name: /^Booked/ })).toContainText("Emily");
    await expect(dialog.getByTestId("class-roster")).toContainText("4 of 12");
    await expect(dialog.getByLabel("Add a member")).toHaveValue("");
  });

  test("gives a cancelled place to the next member who may book, and keeps the waitlist", async ({ page }) => {
    const dialog = await openRoster(page, "Roster for Boxing Fundamentals");
    const waitlist = dialog.getByRole("region", { name: /^Waitlist/ });
    await expect(waitlist.getByRole("listitem")).toHaveText([/Aisha/, /Emily/, /Rania/]);
    // Check-in is not open a day before.
    await expect(dialog.getByRole("button", { name: "Check in" })).toHaveCount(0);

    await dialog.getByRole("group", { name: /Actions for David/ }).getByRole("button", { name: "Cancel booking" }).click();
    await expect(page.getByText(/Emily .*waitlist|waitlist.* Emily|Emily .*place/i).first()).toBeVisible();
    await expect(dialog.getByRole("region", { name: /^Booked/ })).toContainText("From the waitlist");
    await expect(waitlist.getByRole("listitem")).toHaveText([/Aisha/, /Rania/]);

    // Still full, so the next person can only wait.
    await dialog.getByLabel("Add a member").fill("david");
    await dialog.getByRole("button", { name: /^Add David .*waitlist/ }).click();
    await expect(waitlist.getByRole("listitem")).toHaveCount(3);
    await dialog.getByRole("group", { name: /Actions for Rania/ }).getByRole("button", { name: "Remove" }).click();
    await expect(waitlist.getByRole("listitem")).toHaveText([/Aisha/, /David/]);
  });

  // The header, the roster and the footer each say how many are in the class.
  for (const width of [1280, 390]) {
    test(`shows one count everywhere, with the footer apart and dark (${width} px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await useAppearance(page, "dark", "en");
      const dialog = await openRoster(page, "Roster for CrossFit WOD");
      const footer = dialog.getByTestId("class-details-footer");
      const everywhere = async (taken: number) => {
        await expect(dialog.getByTestId("class-roster")).toContainText(`${taken} of 18`);
        await expect(dialog.getByTestId("class-places")).toHaveText(`${taken}/18`);
        await expect(footer).toContainText(`${taken} people booked`);
      };
      await everywhere(4);
      await dialog.getByRole("group", { name: /Actions for Mohammed/ }).getByRole("button", { name: "No-show" }).click();
      await everywhere(3);

      const badge = await footer.getByText(/people booked/).locator("..").boundingBox();
      const edit = await footer.getByRole("button", { name: "Edit Class" }).boundingBox();
      if (!badge || !edit) throw new Error("the footer is not on screen");
      const apart = Math.max(edit.x - (badge.x + badge.width), edit.y - (badge.y + badge.height));
      expect(apart).toBeGreaterThanOrEqual(8);
      for (const name of ["Edit Class", "Close"]) {
        await expect(footer.getByRole("button", { name })).not.toHaveCSS("background-color", "rgb(255, 255, 255)");
      }
      const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  test("opens from the calendar too", async ({ page }) => {
    await openPage(page, "/dashboard/classes");
    await page.getByRole("tab", { name: "Calendar" }).click();
    await page.locator(".fc-event").first().click();
    await expect(page.getByRole("dialog").getByTestId("class-roster")).toBeVisible();
  });

  test("speaks of clients to a personal trainer", async ({ page }) => {
    await useDemoKind(page, "trainer");
    const dialog = await openRoster(page, "Roster for Evening Pilates");
    await expect(dialog.getByLabel("Add a client")).toBeVisible();
    await expect(dialog).not.toContainText(/\bmembers?\b/i);
  });
});

for (const [theme, lang] of [["light", "en"], ["dark", "en"], ["light", "ar"], ["dark", "ar"]] as const) {
  test(`the roster passes axe (${theme}, ${lang})`, async ({ page }) => {
    await useAppearance(page, theme, lang);
    const dialog = await openRoster(page, /Boxing Fundamentals/);
    await dialog.getByRole("searchbox").fill("ra");
    await expect(dialog.getByTestId("roster-options")).toBeVisible();
    // The scan skips what is still transparent.
    await expect.poll(() => dialog.getByTestId("class-roster").evaluate((el) => getComputedStyle(el.parentElement as Element).opacity)).toBe("1");
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(result.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`)).toEqual([]);
  });
}
