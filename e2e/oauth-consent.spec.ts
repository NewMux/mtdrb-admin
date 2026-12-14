import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, type Lang, type Theme } from "./helpers";

// The page ChatGPT, Claude and other AI apps send people to when they add the
// MTDRB Go connector (Supabase Auth's OAuth 2.1 server). The demo backend stands
// in for Supabase Auth (src/mocks/oauthMock.ts); the demo user is a gym admin,
// and sessionStorage["mtdrb.demoAccount"] = "customer" makes it a personal account.
const PATH = "/oauth/consent?authorization_id=demo";
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function scan(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return result.violations.map(
    (v) =>
      `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
}

async function as(page: Page, who: "customer" | "signed-out") {
  await page.addInitScript((account) => {
    if (account === "customer")
      sessionStorage.setItem("mtdrb.demoAccount", "customer");
    else sessionStorage.setItem("mock_logged_in", "false");
  }, who);
}

test("a personal account sees who is asking and what it can do", async ({
  page,
}) => {
  await as(page, "customer");
  await openPage(page, PATH);
  await expect(
    page.getByRole("heading", { name: "Connect ChatGPT to MTDRB Go" }),
  ).toBeVisible();
  await expect(page.getByText("Signed in as sara@example.com")).toBeVisible();
  await expect(
    page.getByText("Log workouts and food for you when you ask it to"),
  ).toBeVisible();
  await expect(
    page.getByText("After you choose, you'll go back to chatgpt.com."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page).toHaveURL(/demo=approved/);
});

test("cancel sends the person back with a refusal", async ({ page }) => {
  await as(page, "customer");
  await openPage(page, PATH);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/demo=denied/);
});

test("a gym staff login is refused and can only cancel", async ({ page }) => {
  await openPage(page, PATH);
  await expect(
    page.getByRole("heading", { name: "Use a personal account" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
});

test("signed out: sign in on the page, staying on it", async ({ page }) => {
  await as(page, "signed-out");
  await openPage(page, PATH);
  await expect(
    page.getByRole("heading", { name: "Sign in to MTDRB Go" }),
  ).toBeVisible();
  await page.getByLabel("Email").fill("admin@demo.gym");
  await page.getByLabel("Password").fill("demo-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // The demo signs in its gym admin, so the page moves on to the staff refusal, not the dashboard.
  await expect(
    page.getByRole("heading", { name: "Use a personal account" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/oauth\/consent/);
});

test("an expired or missing request says so", async ({ page }) => {
  await as(page, "customer");
  await openPage(page, "/oauth/consent?authorization_id=expired");
  await expect(
    page.getByRole("heading", { name: "This link has expired" }),
  ).toBeVisible();
  await openPage(page, "/oauth/consent");
  await expect(
    page.getByRole("heading", { name: "This link has expired" }),
  ).toBeVisible();
});

const COMBOS: Array<{ theme: Theme; lang: Lang }> = [
  { theme: "light", lang: "en" },
  { theme: "dark", lang: "en" },
  { theme: "light", lang: "ar" },
];
for (const { theme, lang } of COMBOS) {
  test(`accessibility (${theme}, ${lang}): approval and sign-in`, async ({
    page,
  }) => {
    await useAppearance(page, theme, lang);
    await as(page, "customer");
    await openPage(page, PATH);
    expect(await scan(page)).toEqual([]);
    await page.evaluate(() =>
      sessionStorage.setItem("mock_logged_in", "false"),
    );
    await openPage(page, PATH);
    await expect(page.locator("#consent-email")).toBeVisible();
    expect(await scan(page)).toEqual([]);
  });
}
