import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, startAt, useAppearance, useDemoKind, useDemoNewGym } from "./helpers";

// A business's own page (/go/<name>), from a visitor asking about joining to the lead it
// becomes, the directory (/discover), and "Your page" in Settings.

async function expectNoAxe(page: Page) {
  await page.waitForTimeout(500);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe("a business's page", () => {
  test("asking about a plan becomes a lead that says so", async ({ page }) => {
    await openPage(page, "/go/demo-gym?s=instagram");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // The mark of where they came from leaves the address.
    await expect(page).toHaveURL(/\/go\/demo-gym$/);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/); // the demo's listing is a draft
    await page.getByRole("button", { name: "Ask about it Premium Monthly" }).click();
    await expect(page.getByLabel("What are you interested in?")).toHaveValue(/^plan:/);
    await expect(page.getByLabel("Your name")).toBeFocused();
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Write your name.");
    await page.getByLabel("Your name").fill("Layla Hassan");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Write a phone number or an email address");
    await page.getByLabel("Phone").fill("33");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("This phone number is not complete.");
    await page.getByLabel("Phone").fill("+973 3355 7799");
    await page.getByLabel("Message (optional)").fill("See www.example.com");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Please send the message without links.");
    await expectNoAxe(page);
    await page.getByLabel("Message (optional)").fill("Is there a women's area?");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByTestId("enquiry-sent")).toContainText("has your message and will get back to you");
    await expectNoAxe(page);

    await openPage(page, "/dashboard/leads");
    const lead = page.getByTestId("lead").filter({ hasText: "Layla Hassan" });
    await expect(lead).toContainText("Instagram");
    await expect(lead).toContainText("Premium Monthly");
    await expect(lead).toContainText("Is there a women's area?");
    await expect(page.getByTestId("lead")).toHaveCount(5);
  });

  test("a class can be asked about, and asking twice makes one lead", async ({ page }) => {
    await startAt(page, 8, 0); // before the demo's classes of the day are over
    await openPage(page, "/go/demo-gym");
    const classes = page.getByRole("button", { name: /^Ask to try it / });
    const name = /^Ask to try it (.+?), /.exec((await classes.first().textContent()) ?? "")?.[1] ?? "?";
    for (const message of ["Can I try it?", "I meant for two people"]) {
      await classes.first().click();
      await expect(page.getByLabel("What are you interested in?")).toHaveValue(/^class:/);
      await page.getByLabel("Your name").fill("Fahad");
      await page.getByLabel("Email").fill("fahad@example.com");
      await page.getByLabel("Message (optional)").fill(message);
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await page.getByRole("button", { name: "Send another message" }).click();
    }
    await openPage(page, "/dashboard/leads");
    const lead = page.getByTestId("lead").filter({ hasText: "Fahad" });
    await expect(lead).toHaveCount(1);
    await expect(lead).toContainText(name);
    await expect(lead).toContainText("I meant for two people");
  });

  test("a gym that is full takes no names, and a name nobody has says so", async ({ page }) => {
    await openPage(page, "/go/iron-house");
    await expect(page.getByText("Not taking new people at the moment.")).toBeVisible();
    await expect(page.getByLabel("Your name")).toHaveCount(0);
    await openPage(page, "/go/nobody-here");
    await expect(page.getByRole("heading", { name: "This page isn't here" })).toBeVisible();
    await page.getByRole("link", { name: "Find a gym or a trainer" }).click();
    await expect(page).toHaveURL(/\/discover$/);
  });

  test("on a phone, in Arabic, the buttons stay in reach", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await useAppearance(page, "light", "ar");
    await openPage(page, "/go/coach-sara");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    expect(await fits(page)).toBe(true);
    const ask = page.getByRole("button", { name: "اسأل عن الانضمام" }).last();
    await expect(ask).toBeInViewport();
    await ask.click();
    await expect(page.getByLabel("اسمك")).toBeInViewport();
    await expectNoAxe(page);
    // What the business wrote stays as it wrote it.
    await expect(page.getByText("First session free")).toHaveAttribute("dir", "auto");
  });
});

test.describe("finding one", () => {
  test("by name, by kind and by city, kept in the address", async ({ page }) => {
    await openPage(page, "/discover");
    const cards = page.getByTestId("discover-card");
    await expect(cards).toHaveCount(4);
    await page.getByRole("button", { name: "Trainers" }).click();
    await expect(cards).toHaveCount(2);
    await page.getByLabel("City").selectOption({ label: "Doha" });
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("Hamad PT");
    await expect(page).toHaveURL(/kind=trainer/);
    await page.reload();
    await expect(cards).toHaveCount(1);
    await page.getByRole("searchbox").fill("yoga for cats");
    await expect(page.getByText("Nobody matches")).toBeVisible();
    await page.getByRole("button", { name: "Clear the search" }).click();
    await expect(cards).toHaveCount(4);
    await cards.filter({ hasText: "Coach Sara" }).getByRole("link").click();
    await expect(page).toHaveURL(/\/go\/coach-sara$/);
  });

  test("clearing a search keeps the old filters away, and a page opened while typing stays open", async ({ page }) => {
    await openPage(page, "/discover?kind=trainer&city=Doha&q=nobody");
    await page.getByRole("button", { name: "Clear the search" }).click();
    // Longer than the wait after typing.
    await page.waitForTimeout(700);
    await expect(page).toHaveURL(/\/discover$/);
    await expect(page.getByTestId("discover-card")).toHaveCount(4);
    await page.getByRole("searchbox").fill("coach");
    await page.getByTestId("discover-card").filter({ hasText: "Coach Sara" }).getByRole("link").click();
    await page.waitForTimeout(700);
    await expect(page).toHaveURL(/\/go\/coach-sara$/);
  });
});

test.describe("your page", () => {
  test("the address changes and the old one still opens it", async ({ page }) => {
    await openPage(page, "/dashboard/settings?tab=marketplace");
    const card = page.getByTestId("page-card");
    await expect(card.getByTestId("page-link")).toContainText("/go/demo-gym");
    await expect(card.getByRole("img", { name: /QR code that opens/ })).toBeVisible();
    await card.getByRole("button", { name: "Change the address" }).click();
    const name = card.getByLabel("The page's address");
    await name.fill("Coach Sara");
    await expect(name).toHaveValue("coach-sara"); // tidied while typing
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(card.getByRole("alert")).toContainText("Somebody already has this address");
    await expectNoAxe(page);
    await name.fill("fit-riyadh");
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(card.getByTestId("page-link")).toContainText("/go/fit-riyadh");
    await openPage(page, "/go/demo-gym");
    await expect(page).toHaveURL(/\/go\/fit-riyadh$/);
  });

  test("what it shows is the admin's choice, and off means gone", async ({ page }) => {
    await openPage(page, "/dashboard/settings?tab=marketplace");
    const card = page.getByTestId("page-card");
    await card.getByLabel("WhatsApp number").fill("5500");
    await card.getByRole("button", { name: "Save the page" }).click();
    await expect(card.getByRole("alert")).toContainText("with its country code");
    // Written the local way, it gets the gym's country code: without it a stranger gets the messages.
    await card.getByLabel("WhatsApp number").fill("055 000 0000");
    await card.getByLabel(/This week's group classes/).uncheck();
    await card.getByRole("button", { name: "Save the page" }).click();
    await expect(card.getByRole("alert")).toHaveCount(0);
    await openPage(page, "/go/demo-gym");
    await expect(page.getByRole("heading", { name: "Classes this week" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /on WhatsApp/ }).first()).toHaveAttribute("href", /wa\.me\/966550000000/);
    await openPage(page, "/dashboard/settings?tab=marketplace");
    await card.getByLabel(/The page is on/).uncheck();
    await card.getByRole("button", { name: "Save the page" }).click();
    await expect(card.getByText("The page is off, so nobody can open it.")).toBeVisible();
    await openPage(page, "/go/demo-gym");
    await expect(page.getByRole("heading", { name: "This page isn't here" })).toBeVisible();
  });

  test("a trainer sees their own words, and a new gym makes its page here", async ({ page, browser }) => {
    await useDemoKind(page, "trainer");
    await openPage(page, "/dashboard/settings?tab=marketplace");
    await expect(page.getByTestId("page-card").getByLabel(/This week's group classes/)).toHaveCount(0);

    const other = await browser.newPage();
    await useDemoNewGym(other);
    await openPage(other, "/onboarding");
    await other.getByRole("button", { name: "Skip for now" }).click();
    await expect(other).toHaveURL(/\/dashboard$/);
    await openPage(other, "/dashboard/settings?tab=marketplace");
    const card = other.getByTestId("page-card");
    await card.getByRole("button", { name: "Make my page" }).click();
    await expect(card.getByTestId("page-link")).toBeVisible();
    await other.close();
  });
});
