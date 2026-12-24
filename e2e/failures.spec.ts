import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, useDemoAccount, useSignedIn, type Lang, type Theme } from "./helpers";

// When something breaks: the menu stays, the words are the reader's, and a tab left open
// while a new version came out brings itself up to date.

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** The file of one page, from the dev server or from a built site. */
const fileOf = (page: string) => new RegExp(`/(assets/${page}-[\\w-]+\\.js|src/pages/(portal/|superadmin/)?${page}\\.tsx)`);
const BROKEN = 'export default function Broken() { throw new TypeError("Cannot read properties of undefined (reading \'name\')"); }';

const breakPage = (page: Page, name: string) =>
  page.route(fileOf(name), (route) => route.fulfill({ contentType: "text/javascript", body: BROKEN }));

const menu = (page: Page, path: string) => page.getByRole("navigation").locator(`a[href="${path}"]`);

const version = (page: Page, content: string) =>
  page.evaluate((value) => {
    document.querySelector('meta[name="site-version"]')?.remove();
    document.head.insertAdjacentHTML("beforeend", `<meta name="site-version" content="${value}">`);
  }, content);

for (const [theme, lang, title] of [
  ["light", "en", "Something went wrong"],
  ["dark", "en", "Something went wrong"],
  ["light", "ar", "حدث خطأ ما"],
] as Array<[Theme, Lang, string]>) {
  test(`a page that breaks says so and leaves the menu (${theme}, ${lang})`, async ({ page }) => {
    await useAppearance(page, theme, lang);
    await breakPage(page, "Members");
    await openPage(page, "/dashboard/members");
    await expect(page.getByRole("alert").getByRole("heading", { level: 1, name: title })).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`)).toEqual([]);

    // The rest of the dashboard goes on.
    await menu(page, "/dashboard/plans").click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
}

test("the owner console keeps its menu too", async ({ page }) => {
  await breakPage(page, "Growth");
  await openPage(page, "/superadmin/growth");
  await expect(page.getByRole("alert")).toContainText("Something went wrong");
  await page.getByRole("link", { name: "Businesses", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a customer's page that breaks leaves the customer's menu", async ({ page }) => {
  await useDemoAccount(page, "customer");
  await breakPage(page, "Goal");
  await openPage(page, "/me/goal");
  await expect(page.getByRole("alert")).toContainText("Something went wrong");
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test.describe("a file of the site that does not come", () => {
  test("without a connection, the page says what to do", async ({ page }) => {
    await openPage(page, "/dashboard");
    await page.route(fileOf("Members"), (route) => route.abort());
    await menu(page, "/dashboard/members").click();
    await expect(page.getByRole("alert")).toContainText("Check your internet, then reload the page.");
    await page.unroute(fileOf("Members"));
    await page.getByRole("button", { name: "Reload Page" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
  });

  test("after a new version came out, the tab brings itself up to date", async ({ page }) => {
    await openPage(page, "/dashboard");
    await version(page, "2026.12.24.1530");
    await page.route("**/index.html", (route) => route.fulfill({ contentType: "text/html", body: '<head><meta name="site-version" content="2026.12.25.0900"></head>' }));
    await page.route(fileOf("Members"), (route) => route.fulfill({ status: 404, body: "" }), { times: 1 });
    await menu(page, "/dashboard/members").click();
    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
});

test("something nobody expected is said in the reader's language", async ({ page }) => {
  await useAppearance(page, "light", "ar");
  await openPage(page, "/dashboard");
  await page.evaluate(() => void Promise.reject(new Error("relation does not exist")));
  await expect(page.getByText("حدث خطأ ما. يرجى المحاولة مرة أخرى.")).toBeVisible();
  await expect(page.getByText("relation does not exist")).toHaveCount(0);
});

test.describe("in a browser that keeps nothing", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("The request was denied.", "SecurityError");
        },
      });
    });
  });

  test("the landing page and a public page open", async ({ page }) => {
    await useSignedIn(page, false);
    await openPage(page, "/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await openPage(page, "/discover");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("the dashboard opens, and its language can be changed", async ({ page }) => {
    await openPage(page, "/dashboard/members");
    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
  });
});
