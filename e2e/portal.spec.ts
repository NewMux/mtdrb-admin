import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, useDemoAccount } from "./helpers";

// The customer area at /me: first-run set-up, home, memberships, and who gets it.
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const scan = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });

test.describe("customer set-up", () => {
  test("a new customer answers the questions, sees the plan and lands on home", async ({ page }) => {
    await useDemoAccount(page, "new_customer");
    await openPage(page, "/me");
    await expect(page).toHaveURL(/\/me\/setup$/);
    await expect(heading(page, "Let's set up your plan")).toBeVisible();
    await page.getByRole("button", { name: "Get started" }).click();

    const next = page.getByRole("button", { name: "Continue", exact: true });
    await expect(heading(page, "About you")).toBeFocused();
    await page.getByRole("radio", { name: "Male", exact: true }).check();
    await page.getByLabel("Date of birth").fill("1995-05-20");
    await page.getByLabel("Height (cm)").fill("180");
    await page.getByLabel("Current weight (kg)").fill("88");
    expect(await scan(page)).toEqual([]);
    await next.click();

    await page.getByRole("radio", { name: /Moderately active/ }).check();
    expect(await scan(page)).toEqual([]);
    await next.click();

    await page.getByRole("radio", { name: /Lose weight/ }).check();
    expect(await scan(page)).toEqual([]);
    await next.click();

    await page.getByLabel("Target weight (kg)").fill("50");
    await expect(page.getByText("That's below the healthy range for your height.", { exact: false })).toBeVisible();
    await expect(next).toBeDisabled();
    await page.getByLabel("Target weight (kg)").fill("80");
    expect(await scan(page)).toEqual([]);

    // Back keeps the answers.
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByRole("radio", { name: /Lose weight/ })).toBeChecked();
    await next.click();
    await expect(page.getByLabel("Target weight (kg)")).toHaveValue("80");
    await next.click();

    await page.getByRole("radio", { name: /Beginner/ }).check();
    await page.getByRole("checkbox", { name: "Dumbbells" }).check();
    expect(await scan(page)).toEqual([]);
    await next.click();

    await expect(heading(page, "Your plan")).toBeVisible();
    await expect(page.getByText("Daily calories")).toBeVisible();
    await expect(page.getByText("not medical advice", { exact: false })).toBeVisible();
    expect(await scan(page)).toEqual([]);
    await page.getByRole("button", { name: "Save my plan" }).click();

    await expect(page).toHaveURL(/\/me$/);
    await expect(page.getByRole("heading", { name: "Goal progress" })).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/me$/);
  });

  test("set-up reads right to left in Arabic", async ({ page }) => {
    await useAppearance(page, "dark", "ar");
    await useDemoAccount(page, "new_customer");
    await openPage(page, "/me");
    await expect(heading(page, "لنُعدّ خطتك")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByRole("button", { name: "ابدأ" }).click();
    await expect(heading(page, "عنك")).toBeVisible();
    expect(await scan(page)).toEqual([]);
  });
});

test.describe("customer home", () => {
  test("shows today, the goal, the trend and last week's check-in, which can be answered", async ({ page }) => {
    await useDemoAccount(page, "customer");
    await openPage(page, "/me");
    await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Weight trend from/ })).toBeVisible();
    await page.getByRole("button", { name: "Use the new targets" }).click();
    await expect(page.getByText("You updated your targets.")).toBeVisible();
    await page.getByLabel("Weight (kg)").fill("73.4");
    await page.getByRole("button", { name: /^(Log weight|Update)$/ }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
  });

  test("without personal tracking it is read-only, and sells nothing", async ({ page }) => {
    await useDemoAccount(page, "free");
    await openPage(page, "/me");
    await expect(page.getByText("a subscription in the MTDRB Go app on iPhone", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Log weight|Update)$/ })).toHaveCount(0);
    await expect(page.locator('main a[href*="apple.com"], main a[href*="subscribe"], main a[href*="plans"]')).toHaveCount(0);
  });

  test("the goal editor and the memberships panels are accessible", async ({ page }) => {
    await useDemoAccount(page, "customer");
    await openPage(page, "/me/goal");
    await page.getByRole("button", { name: "Change goal" }).click();
    await expect(page.getByText("Daily calories")).toBeVisible();
    expect(await scan(page)).toEqual([]);
    await openPage(page, "/me/memberships");
    await page.getByRole("button", { name: "Browse classes" }).click();
    await expect(page.getByRole("button", { name: "Book Morning mobility" }).or(page.getByRole("button", { name: "Cancel booking: Morning mobility" })).first()).toBeVisible();
    expect(await scan(page)).toEqual([]);
    await page.getByRole("button", { name: "Ask to renew" }).click();
    expect(await scan(page)).toEqual([]);
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText("Request sent.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Withdraw" })).toBeVisible();
  });
});

test("what a watch recorded is in the log, and is stopped and deleted from the account page", async ({ page }) => {
  await useDemoAccount(page, "customer");
  await openPage(page, "/me/log");
  await expect(page.getByRole("heading", { name: "Steps", exact: true })).toBeVisible();
  const walk = page.getByTestId("watch-workout").filter({ hasText: "Walk" });
  await expect(walk).toContainText("Too short to count as a workout.");
  page.on("dialog", (d) => void d.accept());
  await walk.getByRole("button", { name: "Remove Walk" }).click();
  await expect(walk).toHaveCount(0);

  await openPage(page, "/me/account");
  await expect(page.getByRole("heading", { name: "Apple Health" })).toBeVisible();
  expect(await scan(page)).toEqual([]);
  await page.getByRole("button", { name: "Stop, and keep what came in" }).click();
  await expect(page.getByText("Stopped, so nothing new comes in.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Delete what came in" }).click();
  await expect(page.getByRole("heading", { name: "Apple Health" })).toHaveCount(0);
  await openPage(page, "/me/log");
  await expect(page.getByRole("heading", { name: "Weight" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Steps", exact: true })).toHaveCount(0);
});

test("a customer logs a sport, changes it and sees what it adds up to", async ({ page }) => {
  await useDemoAccount(page, "customer");
  await openPage(page, "/me/log");
  await page.getByRole("button", { name: "Log a sport" }).click();
  const form = page.getByRole("form", { name: "Log a sport" });
  await expect(form.getByRole("button", { name: "Save sport" })).toBeDisabled();
  await form.getByLabel("Sport", { exact: true }).selectOption("kayak");
  await expect(form.getByLabel("Score (optional)")).toHaveCount(0);
  await form.getByLabel("Minutes").fill("60");
  await form.getByLabel("Distance (km)").fill("6");
  await expect(form).toContainText("10:00 per 1 km");
  expect(await scan(page)).toEqual([]);
  await form.getByLabel("How hard it was").selectOption("hard");
  await form.getByRole("button", { name: "Save sport" }).click();
  const kayak = page.getByTestId("sport").filter({ hasText: "Kayaking" });
  await expect(kayak).toContainText("60 min, 6 km · 10:00 per 1 km · Hard");
  await expect(page.getByTestId("sport-totals")).toContainText("1 time this month · 1 h · 6 km");

  await kayak.getByRole("button", { name: "Edit Kayaking" }).click();
  await page.getByLabel("Minutes").fill("50");
  await page.getByRole("button", { name: "Save sport" }).click();
  await expect(kayak).toContainText("50 min, 6 km");
  expect(await scan(page)).toEqual([]);
  page.once("dialog", (d) => void d.accept());
  await kayak.getByRole("button", { name: "Delete Kayaking" }).click();
  await expect(kayak).toHaveCount(0);
});

test("without the tracker a sport can be read but not added", async ({ page }) => {
  await useDemoAccount(page, "free");
  await openPage(page, "/me/log");
  await expect(page.getByTestId("sport-totals")).toContainText("Padel");
  await expect(page.getByRole("button", { name: "Log a sport" })).toHaveCount(0);
});

test("a customer downloads their own data from the account page", async ({ page }) => {
  await useDemoAccount(page, "customer");
  await openPage(page, "/me/account");
  const started = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download my data" }).click();
  const download = await started;
  expect(download.suggestedFilename()).toMatch(/^mtdrb-my-export-\d{4}-\d{2}-\d{2}\.json$/);
  const data = JSON.parse(readFileSync(await download.path(), "utf8")) as Record<string, unknown>;
  expect(Object.keys(data)).toEqual(expect.arrayContaining(["account", "fitness", "businesses", "community"]));
  await expect(page.getByText("Your data is in your downloads.")).toBeVisible();
});

test("an expired sign-in link says so on the sign-in page", async ({ page }) => {
  await useDemoAccount(page, "customer");
  await page.addInitScript(() => sessionStorage.setItem("mock_logged_in", "false"));
  await openPage(page, "/me#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText("That sign-in link has expired or was already used.", { exact: false })).toBeVisible();
  expect(await scan(page)).toEqual([]);
});

test("staff keep the dashboard", async ({ page }) => {
  await openPage(page, "/me");
  await expect(page).toHaveURL(/\/(dashboard|superadmin)/);
});
