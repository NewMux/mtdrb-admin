import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance } from "./helpers";

// The gym side of the MTDRB Go customer app: the marketplace listing, the inbox of
// requests customers send from the app, and the one-time code that connects a
// member's app account. All run against the demo backend (src/mocks/customersMock.ts).

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
async function scan(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return result.violations.map((v) => `${v.id}: ${v.help} ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}

async function openRequests(page: Page) {
  await openPage(page, "/dashboard/members");
  await page.getByRole("tab", { name: /^requests/i }).click();
  await expect(page.getByRole("heading", { name: /join requests from the app/i })).toBeVisible();
}

test.describe("customer app: marketplace listing", () => {
  test("publishing needs a headline, then the listing is saved and kept", async ({ page }) => {
    await openPage(page, "/dashboard/settings?tab=marketplace");
    await expect(page.getByRole("heading", { name: /marketplace listing/i })).toBeVisible();

    await page.getByRole("checkbox", { name: /show in the marketplace/i }).check();
    await page.getByRole("button", { name: /save listing/i }).click();
    await expect(page.getByRole("alert")).toContainText(/add a headline before publishing/i);

    await page.getByRole("textbox", { name: /^headline$/i }).fill("Strength gym in the city centre");
    await page.getByRole("textbox", { name: /^city$/i }).fill("Riyadh");
    await page.getByRole("textbox", { name: /^specialties$/i }).fill("Strength, HIIT, strength, Yoga");
    await page.getByRole("checkbox", { name: /online coaching/i }).check();
    await page.getByRole("button", { name: /save listing/i }).click();
    await expect(page.getByText(/marketplace listing saved/i)).toBeVisible();

    await openPage(page, "/dashboard/settings?tab=marketplace");
    await expect(page.getByRole("textbox", { name: /^headline$/i })).toHaveValue("Strength gym in the city centre");
    await expect(page.getByRole("textbox", { name: /^specialties$/i })).toHaveValue("Strength, HIIT, Yoga");
    await expect(page.getByRole("checkbox", { name: /show in the marketplace/i })).toBeChecked();
  });

  test("photos, an offer and the members' ratings", async ({ page }) => {
    await openPage(page, "/dashboard/settings?tab=marketplace");
    const preview = page.getByTestId("marketplace-preview");
    await expect(preview).toContainText(/no cover photo/i);

    await page.getByRole("textbox", { name: /^offer$/i }).fill("First week free");
    await expect(preview).toContainText("First week free");

    // A wrong file type is refused before upload; a PNG is shown in the preview.
    await page.getByLabel(/upload cover photo/i).setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await expect(page.getByRole("alert")).toContainText(/jpeg, png or webp/i);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    await page.getByLabel(/upload cover photo/i).setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: png });
    await expect(preview.getByRole("img", { name: /cover photo/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /remove cover photo/i })).toBeVisible();

    await expect(page.getByRole("heading", { name: /ratings from your members/i })).toBeVisible();
    await expect(page.getByText(/4\.6 out of 5/)).toBeVisible();

    await page.getByRole("button", { name: /save listing/i }).click();
    await expect(page.getByText(/marketplace listing saved/i)).toBeVisible();
    await openPage(page, "/dashboard/settings?tab=marketplace");
    await expect(page.getByRole("textbox", { name: /^offer$/i })).toHaveValue("First week free");
  });

  test("a format must be chosen", async ({ page }) => {
    await openPage(page, "/dashboard/settings?tab=marketplace");
    await page.getByRole("checkbox", { name: /^in person$/i }).uncheck();
    await page.getByRole("button", { name: /save listing/i }).click();
    await expect(page.getByRole("alert")).toContainText(/in person, online, or both/i);
  });
});

test.describe("customer app: requests inbox", () => {
  test("accepting a join request makes the person a member", async ({ page }) => {
    await openRequests(page);
    const row = page.getByRole("listitem").filter({ hasText: "Layla Haddad" });
    await expect(row).toContainText(/waiting/i);
    await expect(row).toContainText(/plan: basic monthly/i);
    await row.getByRole("textbox", { name: /reply to layla haddad/i }).fill("See you Monday!");
    await row.getByRole("button", { name: /^accept$/i }).click();
    await expect(page.getByText(/request accepted\. layla haddad is now a member/i)).toBeVisible();
    await expect(row).toContainText(/accepted/i);
    await expect(row.getByRole("button")).toHaveCount(0);

    await page.getByText("Member List", { exact: true }).click();
    await page.getByPlaceholder(/search members/i).fill("layla");
    await expect(page.locator("tbody tr")).toHaveCount(1);
  });

  test("answering a membership request records the answer", async ({ page }) => {
    await openRequests(page);
    const row = page.getByRole("listitem").filter({ hasText: /freeze · mohammed/i });
    await expect(row).toContainText(/travelling for two weeks/i);
    // Approving a freeze is the freeze: the days they asked for are already filled in.
    await row.getByRole("button", { name: "Freeze and approve" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Frozen for 14 days");
    await dialog.getByLabel("Reason").selectOption({ label: "Travel" });
    await dialog.getByRole("button", { name: "Freeze", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText(/approved/i);
  });

  for (const lang of ["en", "ar"] as const) {
    test(`the inbox is accessible (${lang})`, async ({ page }) => {
      await useAppearance(page, "light", lang);
      await openPage(page, "/dashboard/members");
      await page.getByRole("tab").last().click();
      await page.waitForTimeout(600);
      expect(await scan(page)).toEqual([]);
    });
  }

  test("the inbox is accessible in dark mode", async ({ page }) => {
    await useAppearance(page, "dark", "en");
    await openRequests(page);
    await page.waitForTimeout(600);
    expect(await scan(page)).toEqual([]);
  });
});

test.describe("customer app: connecting a member", () => {
  test("a member's profile gives a one-time app code", async ({ page }) => {
    await openPage(page, "/dashboard/members");
    await page.getByText("Member List", { exact: true }).click();
    await page.getByRole("button", { name: /view profile/i }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: /mtdrb go app/i })).toBeVisible();
    await dialog.getByRole("button", { name: /create an invite/i }).click();
    await expect(dialog.getByTestId("app-invite-code")).toHaveText(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    await expect(dialog).toContainText(/it works once/i);
    await page.waitForTimeout(400);
    expect(await scan(page)).toEqual([]);
  });
});
