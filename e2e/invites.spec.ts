import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Page } from "@playwright/test";
import { goWithin, openPage, useAppearance, useDemoAccount, useSignedIn } from "./helpers";

// Invites (/j/<code>), each from opening the link to the end of it; the staff side on Members;
// and inviting friends from /me. The demo's codes are in src/mocks/invitesMock.ts.

async function expectNoAxe(page: Page) {
  await page.waitForTimeout(500);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

const GYM = "Pulse Fitness Club";

async function makeAccount(page: Page, email: string) {
  await page.getByLabel("First name").fill("Maha");
  await page.getByLabel("Last name").fill("Saif");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Strong#Pass2027");
  await page.getByRole("button", { name: "Create my account" }).click();
}

test.describe("opening an invite", () => {
  test("a new account comes back to the gym's link, and somebody not on its list asks", async ({ page }) => {
    await useSignedIn(page, false);
    await openPage(page, "/j/gymlnk22");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Connect with ${GYM}`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.getByTestId("invite-code")).toHaveText("GYML-NK22");
    await page.getByLabel("First name").fill("Maha");
    await page.getByLabel("Email", { exact: true }).fill("maha@example.com");
    await page.getByLabel("Password", { exact: true }).fill("short");
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expectNoAxe(page);

    await makeAccount(page, "maha@example.com");
    // The account carries the invite, so it goes on without another press.
    const ask = page.getByTestId("invite-ask");
    await expect(ask).toContainText(`Tell ${GYM} who you are`);
    await expect(ask.getByLabel("First name")).toHaveValue("Maha");
    await expectNoAxe(page);
    await ask.getByLabel("Phone").fill("+973 3355 7799");
    await ask.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("invite-done")).toContainText(`${GYM} has your request`);
    await expectNoAxe(page);

    // Opened again, it says where things stand, and nothing sends them back here.
    await goWithin(page, "/me/account");
    await goWithin(page, "/j/GYML-NK22");
    await expect(page.getByTestId("invite-state")).toContainText(`${GYM} has your request`);
    await page.getByRole("link", { name: "Open my account" }).click();
    await expect(page).toHaveURL(/\/me\//);
  });

  test("somebody on the gym's list is connected with one press", async ({ page }) => {
    await useDemoAccount(page, "no_business");
    await useSignedIn(page, true);
    await openPage(page, "/j/GYML-NK22");
    await expect(page.getByText(/^Signed in as /)).toBeVisible();
    await page.getByRole("button", { name: `Connect to ${GYM}` }).click();
    await expect(page.getByTestId("invite-done")).toContainText(`You're connected to ${GYM}`);
    await page.getByRole("link", { name: "Open my account" }).click();
    await expect(page).toHaveURL(/\/me\/memberships$/);
    await expect(page.getByRole("heading", { name: GYM })).toBeVisible();
  });

  test("a friend's link starts free days, and the account says until when", async ({ page }) => {
    await useSignedIn(page, false);
    await openPage(page, "/j/FRND-DAYS");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("A friend gives you 14 days free");
    await makeAccount(page, "friend@example.com");
    await expect(page.getByTestId("invite-done")).toContainText("Your 14 free days have started");
    await expectNoAxe(page);
    await goWithin(page, "/me/account");
    await expect(page.getByText(/On, with your free days, until/)).toBeVisible();
    await expect(page.getByText(/Your free days run until/)).toBeVisible();
    // One for each person.
    await goWithin(page, "/j/FRND-DAYS");
    await expect(page.getByTestId("invite-state")).toContainText("You've used a friend's invite already");
  });

  test("a code nobody made asks for another, and a whole link can be typed", async ({ page }) => {
    await useSignedIn(page, false);
    await openPage(page, "/j/NBDY-HERE");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("We can't find this invite");
    await page.getByLabel("Code").fill("https://mtdrb.net/j/memb-er22");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/j\/MEMB-ER22$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${GYM} invited you`);
  });

  test("a work login is told to use a personal account, and can change here", async ({ page }) => {
    await useSignedIn(page, true);
    await openPage(page, "/j/MEMB-ER22");
    await expect(page.getByTestId("invite-work")).toContainText("Memberships belong to a personal account");
    await expectNoAxe(page);
    await page.getByRole("button", { name: "Use another account" }).click();
    await expect(page.getByRole("button", { name: "Create my account" })).toBeVisible();
    await expect(page).toHaveURL(/\/j\/MEMB-ER22$/);
  });

  test("a community is for the app, so a computer gives the code", async ({ page }) => {
    await useSignedIn(page, false);
    await openPage(page, "/j/CLUB-RUN2");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Join Seef Run Club");
    await expect(page.getByText("Manama · 48 members")).toBeVisible();
    await expect(page.getByTestId("invite-code")).toHaveText("CLUB-RUN2");
    await expect(page.getByRole("button", { name: "Create my account" })).toHaveCount(0);
  });

  test("an iPhone gets the app first, and the browser when there is none", async ({ browser, baseURL }) => {
    const phone = await browser.newContext({ ...devices["iPhone 13"], baseURL, locale: "en-GB" });
    const page = await phone.newPage();
    await useSignedIn(page, false);
    await openPage(page, "/j/MEMB-ER22");
    await expect(page.getByRole("link", { name: "Open in MTDRB Go" })).toHaveAttribute("href", "mtdrbgo://j/MEMB-ER22");
    await expect(page.getByRole("button", { name: "Create my account" })).toHaveCount(0);
    await expectNoAxe(page);
    await page.getByRole("button", { name: "No app? Continue in your browser" }).click();
    await makeAccount(page, "sara@example.com");
    await expect(page.getByTestId("invite-done")).toContainText(`You're connected to ${GYM}`);
    await phone.close();
  });
});

test.describe("inviting", () => {
  test("a gym shares one link for all its members, turns it off and makes a new one", async ({ page }) => {
    await openPage(page, "/dashboard/members");
    const card = page.getByTestId("invite-everyone");
    await expect(card).toContainText(/\d+ of \d+ members use MTDRB Go/);
    await card.getByRole("button", { name: "Show the link" }).click();
    await expect(card.getByTestId("invite-link")).toHaveText(/\/j\/GYML-NK22$/);
    await expect(card.getByRole("link", { name: "Send on WhatsApp" })).toHaveAttribute("href", /wa\.me.*GYML-NK22/);
    await expect(card.getByRole("img", { name: /QR code/i })).toBeVisible();
    await expectNoAxe(page);
    const poster = page.waitForEvent("download");
    await card.getByRole("button", { name: "Poster for the front desk" }).click();
    expect((await poster).suggestedFilename()).toBe("mtdrb-invite-GYMLNK22.png");
    await card.getByLabel("The link is on").uncheck();
    await expect(card).toContainText("The link is off, so nobody can connect with it.");
    page.on("dialog", (dialog) => void dialog.accept());
    await card.getByRole("button", { name: "Make a new link" }).click();
    await expect(card.getByTestId("invite-link")).not.toHaveText(/GYML-NK22/);

    // The old one is no use to anybody now.
    await goWithin(page, "/j/GYML-NK22");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link isn't in use any more");
  });

  test("staff find who asked on their list and connect them", async ({ page }) => {
    await openPage(page, "/dashboard/members?tab=requests");
    const request = page.getByRole("listitem").filter({ hasText: "rania.s@email.demo" });
    await expect(request).toContainText("they say they're a member already");
    const who = request.getByTestId("who-asked");
    await expect(who).toContainText("Is this one of your members?");
    await expect(who).toContainText("same phone, same name");
    await expectNoAxe(page);
    // Somebody else can be looked for by name.
    await who.getByRole("button", { name: "It's somebody else" }).click();
    await who.getByLabel("Member's name, email or phone").fill("david");
    await expect(who.getByRole("button", { name: "Connect: Rania Saleh is David Miller" })).toBeVisible();
    await expectNoAxe(page);
    await who.getByRole("button", { name: "Connect: Rania Saleh is Rania Saleh" }).click();
    await expect(request).toContainText("Accepted");

    // Connected to the member already there: nobody is on the list twice.
    await goWithin(page, "/dashboard/members?search=Rania");
    await expect(page.locator("tbody tr")).toHaveCount(1);
  });

  for (const lang of ["en", "ar"] as const) {
    test(`a customer sends a friend their link and starts their saved days (${lang})`, async ({ page }) => {
      await useDemoAccount(page, "free");
      await useAppearance(page, "light", lang);
      await openPage(page, "/me/account");
      await expect(page.getByTestId("friend-link")).toHaveText(/\/j\/SARA-GO22$/);
      await expect(page.getByRole("link", { name: lang === "ar" ? /واتساب/ : "Send on WhatsApp" })).toHaveAttribute("href", /wa\.me.*SARA-GO22/);
      await expect(page.getByTestId("saved-days")).toContainText("30");
      await expectNoAxe(page);
      await page.getByTestId("saved-days").getByRole("button").click();
      await expect(page.getByTestId("saved-days")).toHaveCount(0);
      await expect(page.getByText(lang === "ar" ? /أيامك المجانية مستمرة|حتى/ : /Your free days run until/).first()).toBeVisible();
      await expectNoAxe(page);
    });
  }

  test("one's own link says whose it is", async ({ page }) => {
    await useDemoAccount(page, "customer");
    await useSignedIn(page, true);
    await openPage(page, "/j/SARA-GO22");
    await expect(page.getByTestId("invite-state")).toContainText("This is your own invite");
    await page.getByRole("link", { name: "Open my account" }).click();
    await expect(page).toHaveURL(/\/me\/account$/);
  });
});

test.describe("the owner's side", () => {
  test("the friend offer is changed with a reason, paused, and written down", async ({ page }) => {
    await openPage(page, "/superadmin/controls");
    await expect(page.getByText("Bought the tracker")).toBeVisible();
    await page.getByLabel("Free days for the friend").fill("7");
    await page.getByRole("button", { name: "Save the offer" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Free days for the friend: 14 → 7");
    await dialog.getByLabel(/reason/i).fill("Ramadan offer");
    await expectNoAxe(page);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel("Free days for the friend")).toHaveValue("7");
    await goWithin(page, "/superadmin/activity");
    await expect(page.getByText("Changed the friend offer: 7 days for the friend, 30 back after 3 days logged, 12 times a year")).toBeVisible();
  });
});
