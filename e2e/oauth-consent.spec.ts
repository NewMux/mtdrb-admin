import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  openPage,
  useAppearance,
  useDemoKind,
  useDemoPlan,
  type Lang,
  type Theme,
} from "./helpers";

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

async function as(page: Page, who: "customer" | "free" | "signed-out") {
  await page.addInitScript((account) => {
    if (account === "signed-out")
      sessionStorage.setItem("mock_logged_in", "false");
    else sessionStorage.setItem("mtdrb.demoAccount", account);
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
    page.getByText(
      "Log workouts, food, water and your weight, and change your goal, when you ask it to",
    ),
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

test("a customer without the tracker subscription is sent to subscribe first", async ({
  page,
}) => {
  await as(page, "free");
  await openPage(page, PATH);
  await expect(
    page.getByRole("heading", { name: "Subscribe to your tracker first" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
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

test("a personal trainer allows help with clients, and is told what stays hidden", async ({
  page,
}) => {
  await useDemoKind(page, "trainer");
  await openPage(page, PATH);
  await expect(
    page.getByText("ChatGPT is asking to help you with your clients in Demo Coach."),
  ).toBeVisible();
  await expect(
    page.getByText("It can't see surnames, contact details, waivers"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page).toHaveURL(/demo=approved/);
});

test("a personal trainer without a plan subscribes first", async ({ page }) => {
  await useDemoKind(page, "trainer");
  await useDemoPlan(page, "none");
  await openPage(page, PATH);
  await expect(
    page.getByRole("heading", { name: "Subscribe to MTDRB Go Pro first" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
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

test("a saved login whose account was deleted asks to sign in again, not 'expired'", async ({
  page,
}) => {
  await as(page, "customer");
  // Supabase answers 403 user_not_found for a login whose user no longer exists.
  await page.addInitScript(() =>
    sessionStorage.setItem("mtdrb.demoStaleLogin", "1"),
  );
  await openPage(page, PATH);
  await expect(
    page.getByRole("heading", { name: "Sign in to MTDRB Go" }),
  ).toBeVisible();
  await expect(page.getByText("This link has expired")).toHaveCount(0);
  await expect(page).toHaveURL(/authorization_id=demo/);
  await page.getByLabel("Email").fill("sara@example.com");
  await page.getByLabel("Password").fill("demo-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Connect ChatGPT to MTDRB Go" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/oauth\/consent\?authorization_id=demo/);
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

  test(`accessibility (${theme}, ${lang}): a trainer's approval`, async ({
    page,
  }) => {
    await useAppearance(page, theme, lang);
    await useDemoKind(page, "trainer");
    await openPage(page, PATH);
    await expect(page.getByRole("button", { name: lang === "ar" ? "السماح" : "Allow" })).toBeVisible();
    expect(await scan(page)).toEqual([]);
  });
}

// Gyms subscribe in the MTDRB Go app; the web has no checkout.
test.describe("subscribing", () => {
  for (const { theme, lang } of COMBOS) {
    test(`the subscribe page points to the app (${theme}, ${lang})`, async ({
      page,
    }) => {
      await useAppearance(page, theme, lang);
      await useDemoPlan(page, "none");
      await openPage(page, "/subscribe");
      if (lang === "en") {
        await expect(
          page.getByRole("heading", { name: "Subscribe in the MTDRB Go app" }),
        ).toBeVisible();
        await expect(
          page.getByText(
            "Sign in with the same email and password you use here.",
          ),
        ).toBeVisible();
      }
      expect(await page.locator("script[src*='paddle']").count()).toBe(0);
      expect(await scan(page)).toEqual([]);
    });
  }
});
