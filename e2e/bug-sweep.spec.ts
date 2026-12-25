import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, startAt, useAppearance, useDemoAccount, useDemoKind, type Lang, type Theme } from "./helpers";

// Screens that showed something untrue or did nothing when used: each test here failed
// before its fix.

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoAxe(page: Page) {
  await page.waitForTimeout(700); // entrance animations fade in
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.html.slice(0, 90)).join(" || ")}`)).toEqual([]);
}

const inDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function searchMember(page: Page, name: string) {
  await openPage(page, `/dashboard/members?search=${encodeURIComponent(name)}`);
  const row = page.locator("tbody tr");
  await expect(row).toHaveCount(1);
  return row;
}

test.describe("navigation", () => {
  test("a gym reaches Membership Plans from the sidebar", async ({ page }) => {
    await openPage(page, "/dashboard");
    await page.getByRole("navigation").getByRole("link", { name: "Membership Plans" }).click();
    await expect(page).toHaveURL(/\/dashboard\/plans$/);
  });

  test("old addresses lead to the screens that replaced them", async ({ page }) => {
    await openPage(page, "/dashboard/reports");
    await expect(page).toHaveURL(/\/dashboard\/analytics$/);
    await expect(page.getByRole("tab", { name: "Insights" })).toHaveCount(0);
    await openPage(page, "/dashboard/analytics?tab=insights");
    await expect(page).toHaveURL(/\/dashboard\/insights$/);
  });

  test("requests from the app show on the bell, the sidebar and the tab until they are answered", async ({ page }) => {
    await openPage(page, "/dashboard");
    const link = page.getByRole("navigation").getByRole("link", { name: /^Members \d+ requests? waiting$/ });
    const waiting = Number((await link.innerText()).match(/\d+/)![0]);
    expect(waiting).toBeGreaterThan(0);

    await page.getByRole("button", { name: /^Notifications/ }).click();
    await expectNoAxe(page);
    await page.getByRole("link", { name: /asked to join|membership request/i }).first().click();
    await expect(page).toHaveURL(/tab=requests/);
    await page.getByRole("main").getByRole("button", { name: /^(decline|reject)/i }).first().click();
    await expect(page.getByRole("navigation").getByRole("link", { name: waiting === 1 ? "Members" : new RegExp(`^Members ${waiting - 1} request`) })).toBeVisible();
  });
});

test.describe("dashboard cards", () => {
  test.use({ viewport: { width: 1100, height: 800 } });

  test("show their titles in full, with one place to set the targets", async ({ page }) => {
    await openPage(page, "/dashboard");
    for (const title of ["Total Revenue", "Active Members"]) {
      const label = page.getByRole("main").getByText(title, { exact: true }).first();
      await expect(label).toBeVisible();
      expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).textOverflow !== "ellipsis")).toBe(true);
    }
    await expect(page.getByRole("button", { name: "Set Dashboard Targets" })).toHaveCount(1);
  });
});

test.describe("billing", () => {
  test("shows the tax the gym really charges, with no switches that do nothing", async ({ page }) => {
    await openPage(page, "/dashboard/billing");
    await page.getByRole("tab", { name: "Tax and currency" }).click();
    await expect(page.getByRole("main")).toContainText("VAT 5%");
    await expect(page.getByRole("switch")).toHaveCount(0);
    await expectNoAxe(page);
    await page.getByRole("link", { name: "Change in Settings" }).click();
    await expect(page).toHaveURL(/settings\?tab=business/);
  });

  test("the exported money report counts what was paid, as Billing does", async ({ page }) => {
    // Late in a quarter, so the demo's invoices of the last weeks are all in it.
    await page.clock.setFixedTime(new Date("2026-12-22T12:00:00Z"));
    await openPage(page, "/dashboard/analytics");
    await page.getByRole("button", { name: /export/i }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: /^Money/ }).check();
    await dialog.getByRole("combobox", { name: /^Period/ }).selectOption({ label: "This quarter" });
    await dialog.getByRole("combobox", { name: /^Format/ }).selectOption({ label: "CSV" });
    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download" }).click();
    const csv = readFileSync(await (await download).path(), "utf8");
    const [head, row] = csv.trim().split(/\r?\n/).map((line) => [...line.matchAll(/(?:^|,)(?:"([^"]*)"|([^,"]*))/g)].map((m) => m[1] ?? m[2]));
    const cell = (name: string) => Number(row[head.indexOf(name)]);
    expect(cell("Of those, paid")).toBeGreaterThan(0);
    expect(cell("Of those, paid")).toBeLessThan(cell("Invoices sent"));
    // Billing shows SAR 3,120.60 received. The VAT in it is part of it, not on top.
    expect(cell("Revenue, VAT included")).toBeCloseTo(3120.6, 2);
    expect(cell("VAT in it")).toBeLessThan(cell("Revenue, VAT included"));
  });

  test("an invoice opens with what it holds, and the search and status narrow the list", async ({ page }) => {
    await openPage(page, "/dashboard/billing");
    await page.getByRole("tab", { name: "Invoices", exact: true }).click();
    const rows = page.locator("tbody tr");
    const before = await rows.count();
    const main = page.getByRole("main");
    await main.getByRole("combobox", { name: "Status" }).selectOption("overdue");
    await expect.poll(() => rows.count()).toBeLessThan(before);
    for (const text of await rows.allInnerTexts()) expect(text).toContain("Overdue");
    await main.getByRole("combobox", { name: "Status" }).selectOption("all");
    const client = (await rows.first().locator("td").nth(1).innerText()).trim();
    await main.getByPlaceholder(/search/i).fill(client);
    await expect.poll(() => rows.count()).toBeLessThan(before);
    await main.getByRole("button", { name: /^Edit / }).first().click();
    await expect(page.getByRole("dialog").getByRole("combobox").filter({ hasText: client }).first()).not.toHaveValue("");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoAxe(page);
  });
});

test.describe("tasks", () => {
  test("name the person a task is for, and can be given to a colleague", async ({ page }) => {
    await openPage(page, "/dashboard/tasks");
    await expect(page.locator("tbody")).toContainText("Sara Hassan");
    await page.getByRole("button", { name: /^add task$/i }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/task title/i).fill("Order towels");
    const person = dialog.getByLabel(/assign/i);
    const name = await person.locator("option").nth(1).innerText();
    expect(name).not.toMatch(/@/);
    await person.selectOption({ index: 1 });
    await dialog.getByLabel(/due date/i).fill(inDays(2));
    await expectNoAxe(page);
    await dialog.getByRole("button", { name: /create/i }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("tbody tr").filter({ hasText: "Order towels" })).toContainText(name);
  });
});

test.describe("classes", () => {
  test("a class every two weeks is created on those days only", async ({ page }) => {
    await openPage(page, "/dashboard/classes");
    await page.getByRole("button", { name: /^add class$/i }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/class name/i).fill("Fortnight Flow");
    await dialog.getByLabel(/class type/i).selectOption({ label: "Yoga" });
    await dialog.getByLabel(/trainer/i).first().selectOption({ index: 1 });
    await dialog.getByLabel(/repeat|recurrence/i).selectOption("biweekly");
    await dialog.getByLabel(/start date/i).fill(inDays(1));
    await dialog.getByLabel(/start time/i).fill("18:30");
    await dialog.getByLabel(/end time/i).fill("19:30");
    await dialog.getByLabel(/end date/i).fill(inDays(29));
    // Days 1, 15 and 29: a weekly class would make five.
    await expect(dialog.getByText("Classes to create: 3")).toBeVisible();
    await expectNoAxe(page);
    await dialog.getByLabel(/repeat|recurrence/i).selectOption("monthly");
    await dialog.getByLabel(/end date/i).fill(inDays(70));
    await expect(dialog.getByText("Classes to create: 3")).toBeVisible();
    await dialog.getByRole("button", { name: /create/i }).last().click();
    await expect(dialog).toBeHidden();
    // The full list: "Now and Next" has room for five, and early in the day today's classes fill it.
    await page.getByRole("tab", { name: "Class Management" }).click();
    await page.getByPlaceholder(/search classes/i).fill("Fortnight Flow");
    await expect(page.locator("tbody tr").filter({ hasText: "Fortnight Flow" })).toHaveCount(3);
  });

  test("a tab shows what was typed while it was opening", async ({ page }) => {
    // The first tab lists only the classes that are not over yet, and Sunrise Yoga ends at 9:30.
    await startAt(page, 8, 0);
    await openPage(page, "/dashboard/classes");
    await expect(page.getByText("Sunrise Yoga").first()).toBeVisible();
    // Typed at the very end of the first fade. While a tab waited for the old one to fade out, that
    // left the box saying "Sunrise" over a list with every class in it.
    await page.evaluate(async () => {
      const box = document.querySelector<HTMLInputElement>('input[placeholder^="Search classes"]');
      const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.includes("Class Management"));
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (!box || !tab || !setValue) throw new Error("The search box or the tab is missing");
      tab.click();
      const until = performance.now() + 2000;
      while (performance.now() < until) {
        const fade = tab.closest('[role="tablist"]')?.nextElementSibling?.getAnimations()[0];
        if (fade) {
          await new Promise((done) => fade.addEventListener("finish", done, { once: true }));
          setValue.call(box, "Sunrise");
          box.dispatchEvent(new Event("input", { bubbles: true }));
          return;
        }
        await new Promise(requestAnimationFrame);
      }
      throw new Error("Nothing faded, so nothing was typed");
    });
    await expect(page.getByPlaceholder(/search classes/i)).toHaveValue("Sunrise");
    await expect(page.locator("tbody tr")).toHaveCount(1);
  });
});

test.describe("members", () => {
  test("cancelling at the end of the period keeps the member until then", async ({ page }) => {
    const row = await searchMember(page, "David Miller");
    await row.getByRole("button", { name: "Cancel Membership" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /end of (the )?(billing )?period/i }).click();
    await dialog.getByLabel(/reason/i).selectOption({ label: "Moving away" });
    await dialog.getByRole("checkbox").check();
    await expectNoAxe(page);
    await dialog.getByRole("button", { name: /confirm/i }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText("Cancelled: the last day is");
    await expect(row).toContainText("Active");
  });

  test("cancelling now ends the membership today", async ({ page }) => {
    await startAt(page, 10, 20); // the demo ends it on the browser's day; late in the evening the gym's day is already the next one
    const row = await searchMember(page, "David Miller");
    await row.getByRole("button", { name: "Cancel Membership" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/reason/i).selectOption({ label: "Cost" });
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: /confirm/i }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText(/inactive/i);
    await expect(row.getByRole("button", { name: "Cancel Membership" })).toHaveCount(0);
  });

  test("a CSV with commas inside quotes keeps its columns, and names the lines it leaves out", async ({ page }) => {
    await openPage(page, "/dashboard/members");
    await page.getByText("Member List", { exact: true }).click();
    await page.getByRole("button", { name: /^import\b/i }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "members.csv",
      mimeType: "text/csv",
      buffer: Buffer.from('Name,Address,Email,Phone\n"Comma, Carla","Road 12, Block 3",carla@example.com,+97336002222\nNo Email,Road 1,,\n'),
    });
    await expect(dialog).toContainText("Line 3: the name is missing, or there is no email or phone");
    await expectNoAxe(page);
    await dialog.getByRole("button", { name: /import/i }).last().click();
    await expect(dialog).toBeHidden();

    // The address is on the member, and changing something else keeps it.
    const row = await searchMember(page, "carla");
    await expect(row).toContainText("Comma, Carla");
    await row.getByRole("button", { name: /^edit/i }).click();
    await expect(page.getByRole("dialog").getByLabel("Address")).toHaveValue("Road 12, Block 3");
  });

  test("the profile names the trainer and the weight chart can be read", async ({ page }) => {
    const row = await searchMember(page, "fatima");
    await row.getByRole("button", { name: "View Profile" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByTestId("member-goals")).toBeVisible();
    await expect(dialog).not.toContainText(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    const chart = dialog.getByTestId("weight-chart");
    await expect(chart).toContainText("Weight in kg, by date.");
    expect(await chart.locator(".recharts-yAxis .recharts-cartesian-axis-tick").count()).toBeGreaterThan(1);
    expect(await chart.locator(".recharts-xAxis .recharts-cartesian-axis-tick").count()).toBeGreaterThan(1);
  });

  test("the page-size number is clear of the arrow", async ({ page }) => {
    await openPage(page, "/dashboard/members");
    await page.getByText("Member List", { exact: true }).click();
    const select = page.getByRole("combobox", { name: /show/i });
    // The arrow is drawn in the last 2rem or so of the box.
    expect(await select.evaluate((el) => parseFloat(getComputedStyle(el).paddingInlineEnd))).toBeGreaterThanOrEqual(32);
  });
});

test("the set-up wizard's eight steps fit on one row of a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, "/onboarding?step=gym");
  const steps = page.getByRole("list").filter({ has: page.locator('[aria-current="step"]') }).getByRole("button");
  await expect(steps).toHaveCount(8);
  const boxes = await steps.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(1);
  for (const b of boxes) expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(24);
  await expect(page.getByText("Step 1 of 8")).toBeVisible();
});

test.describe("a sign-up that never finished, opening the customer area", () => {
  test("is shown the way to finish setting up", async ({ page }) => {
    await useDemoAccount(page, "trainer_signup");
    await openPage(page, "/me/account");
    await expect(page.getByRole("heading", { name: "You signed up as a personal trainer" })).toBeVisible();
    await expectNoAxe(page);
    await page.getByRole("link", { name: "Finish setting up" }).click();
    await expect(page).toHaveURL(/\/welcome/);
  });

  test("an ordinary customer is not", async ({ page }) => {
    await useDemoAccount(page, "customer");
    await openPage(page, "/me/account");
    await expect(page.getByRole("link", { name: "Finish setting up" })).toHaveCount(0);
  });
});

const COMBOS: Array<{ theme: Theme; lang: Lang }> = [
  { theme: "dark", lang: "en" },
  { theme: "light", lang: "ar" },
  { theme: "dark", lang: "ar" },
];
for (const { theme, lang } of COMBOS) {
  test(`the rebuilt dialogs pass axe (${theme}, ${lang})`, async ({ page }) => {
    test.setTimeout(120_000);
    await useAppearance(page, theme, lang);
    const say = (en: string, ar: string) => (lang === "ar" ? ar : en);

    const row = await searchMember(page, "David Miller");
    await row.getByRole("button", { name: say("Cancel Membership", "إلغاء العضوية") }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoAxe(page);

    await openPage(page, "/dashboard/billing");
    await page.getByRole("tab", { name: say("Tax and currency", "الضريبة والعملة") }).click();
    await expectNoAxe(page);

    await openPage(page, "/dashboard/tasks");
    await page.getByRole("tab").last().click(); // analytics
    await expectNoAxe(page);
  });
}

test("a personal trainer's sidebar still says packages", async ({ page }) => {
  await useDemoKind(page, "trainer");
  await openPage(page, "/dashboard");
  await expect(page.getByRole("navigation").getByRole("link", { name: "Membership Plans" })).toHaveCount(0);
  await expect(page.getByRole("navigation").getByRole("link", { name: "Packages" })).toBeVisible();
});
