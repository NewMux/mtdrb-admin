import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openPage, useAppearance, useDemoKind, type Lang, type Theme } from "./helpers";

// A member's Goals & progress and Training log (members.manage), the goal filter and
// the members-by-goal tile. The demo gym's Fatima is losing weight on track, Mohammed is
// gaining, Youssef has no goal, and Khalid shares his own MTDRB Go log with the gym.

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Opens a member's profile from the list, by a search the list understands. */
async function openProfile(page: Page, name: string, profileLabel: string | RegExp = "View Profile") {
  await openPage(page, `/dashboard/members?search=${encodeURIComponent(name)}`);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: profileLabel }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("member-goals")).toBeVisible();
  await expect(dialog.getByTestId("training-log")).toBeVisible();
  return dialog;
}

const inDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

test.describe("member goals", () => {
  test("shows start, now and target with how it is going, and the earlier goals", async ({ page }) => {
    const dialog = await openProfile(page, "fatima");
    const card = dialog.getByTestId("goal-card");
    await expect(card).toContainText("Lose weight");
    await expect(card.getByTestId("goal-status")).toHaveText("On track");
    await expect(card).toContainText("Start: 78 kg");
    await expect(card).toContainText("Now: 73.2 kg");
    await expect(card).toContainText("Target: 70 kg");
    await expect(card.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "60");
    await expect(card.getByTestId("sessions-this-week")).toContainText("of 3");
    await expect(dialog.getByRole("img", { name: /weight from 78 kg/i })).toBeVisible();
    await expect(dialog.getByTestId("member-goals")).toContainText("General fitness: changed");
  });

  test("sets a goal, refusing an unsafe pace, and finishes it", async ({ page }) => {
    const dialog = await openProfile(page, "youssef");
    await dialog.getByRole("button", { name: "Set a goal" }).click();
    await dialog.getByLabel("Goal", { exact: true }).selectOption("lose_weight");
    await dialog.getByLabel("Starting weight (kg)").fill("90");
    await dialog.getByLabel("Target weight (kg)").fill("80");
    await dialog.getByLabel("Target date").fill(inDays(28));
    await dialog.getByRole("button", { name: "Save goal" }).click();
    await expect(page.getByText(/faster than is safe \(at most 0\.9 kg a week\)/i)).toBeVisible();

    await dialog.getByLabel("Target date").fill(inDays(140));
    await dialog.getByRole("button", { name: "Save goal" }).click();
    const card = dialog.getByTestId("goal-card");
    await expect(card).toContainText("Target: 80 kg");
    await expect(card.getByTestId("goal-status")).toHaveText("Not enough data yet");

    await card.getByRole("button", { name: "Mark as achieved" }).click();
    await expect(dialog.getByText("No goal set for this member yet.")).toBeVisible();
    await expect(dialog.getByTestId("member-goals")).toContainText("Lose weight: achieved");
  });

  test("records measurements, and adding to a measured day keeps what it had", async ({ page }) => {
    const dialog = await openProfile(page, "youssef");
    const goals = dialog.getByTestId("member-goals");
    await goals.getByRole("button", { name: "Add measurement" }).click();
    await goals.getByLabel("Weight (kg)", { exact: true }).fill("90.25");
    await goals.getByRole("button", { name: "Save measurement" }).click();
    const row = goals.locator("tbody tr");
    await expect(row).toHaveCount(1);

    // The waist is measured later the same day: the weight is still there.
    await goals.getByRole("button", { name: "Add measurement" }).click();
    await expect(goals.getByLabel("Weight (kg)", { exact: true })).toHaveValue("90.25");
    await goals.getByLabel("Waist (cm)").fill("95");
    await goals.getByRole("button", { name: "Save measurement" }).click();
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("90.3");
    await expect(row).toContainText("95");

    page.once("dialog", (d) => void d.accept());
    await row.getByRole("button", { name: /delete the measurement/i }).click();
    await expect(goals).toContainText("No measurements recorded yet.");
  });

  test("moving a new measurement to another day keeps what was typed", async ({ page }) => {
    const goals = (await openProfile(page, "youssef")).getByTestId("member-goals");
    await goals.getByRole("button", { name: "Add measurement" }).click();
    await goals.getByLabel("Weight (kg)", { exact: true }).fill("91");
    await goals.getByLabel("Date", { exact: true }).fill(inDays(-3));
    await expect(goals.getByLabel("Weight (kg)", { exact: true })).toHaveValue("91");
  });

  test("another kind of goal starts from the latest weigh-in, and the list shows it", async ({ page }) => {
    const dialog = await openProfile(page, "fatima");
    const goals = dialog.getByTestId("member-goals");
    await goals.getByRole("button", { name: "Edit goal" }).click();
    await goals.getByLabel("Goal", { exact: true }).selectOption("gain_muscle");
    await expect(goals.getByLabel("Starting weight (kg)")).toHaveValue("73.2");
    await expect(goals.getByLabel("Target weight (kg)")).toHaveValue("");
    await goals.getByLabel("Target weight (kg)").fill("75");
    await goals.getByRole("button", { name: "Save goal" }).click();
    await expect(goals.getByTestId("goal-card")).toContainText("Gain muscle");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("member-goal")).toHaveText("Gain muscle");
  });

  test("a set without reps is asked for, not dropped", async ({ page }) => {
    const log = (await openProfile(page, "youssef")).getByTestId("training-log");
    await log.getByRole("button", { name: "Log a session" }).click();
    await log.getByLabel("Exercise, set 1").fill("Bench press");
    await log.getByLabel("Reps, set 1").fill("8");
    await log.getByRole("button", { name: "Add set" }).click();
    await log.getByRole("button", { name: "Save session" }).click();
    await expect(log.getByLabel("Reps, set 2")).toBeFocused();
    await expect(log.getByTestId("log-workout")).toHaveCount(0);
  });

  test("a bike is logged in time and distance, a plank in seconds, and neither asks for a weight", async ({ page }) => {
    const log = (await openProfile(page, "youssef")).getByTestId("training-log");
    await log.getByRole("button", { name: "Log a session" }).click();
    await log.getByLabel("Exercise, set 1").fill("Assault Bike");
    await expect(log.getByLabel("Reps, set 1")).toHaveCount(0);
    await expect(log.getByLabel("Weight in kg, set 1")).toHaveCount(0);
    await log.getByLabel("Minutes, set 1").fill("12:30");
    await log.getByLabel("Distance in km, set 1").fill("6.2");
    await log.getByRole("button", { name: "Add set" }).click();
    await log.getByLabel("Exercise, set 2").fill("Plank");
    await log.getByLabel("Seconds, set 2").fill("45");
    await log.getByRole("button", { name: "Save session" }).click();
    const session = log.getByTestId("log-workout");
    await expect(session).toContainText("Assault Bike: 12:30 min, 6.2 km");
    await expect(session).toContainText("Plank: 45 sec");

    await session.getByRole("button", { name: "Edit" }).click();
    await expect(log.getByLabel("Minutes, set 1")).toHaveValue("12:30");
    await expect(log.getByLabel("Seconds, set 2")).toHaveValue("45");
    await log.getByRole("button", { name: "Save session" }).click();
    await expect(session).toContainText("Assault Bike: 12:30 min, 6.2 km");
  });

  test("logs a match with its score, and opens it again as a sport", async ({ page }) => {
    const log = (await openProfile(page, "youssef")).getByTestId("training-log");
    await log.getByRole("button", { name: "Log a sport" }).click();
    await log.getByLabel("Sport", { exact: true }).selectOption("padel");
    await expect(log.getByLabel("Distance (km)")).toHaveCount(0);
    await log.getByLabel("Minutes").fill("90");
    await log.getByLabel("Score (optional)").fill("6-4 6-3");
    await log.getByLabel("How hard it was").selectOption("hard");
    await log.getByRole("button", { name: "Save sport" }).click();
    const match = log.getByTestId("log-workout");
    await expect(match).toContainText("Padel");
    await expect(match).toContainText("90 min · 6-4 6-3 · Hard");
    await match.getByRole("button", { name: "Edit" }).click();
    await expect(log.getByLabel("Score (optional)")).toHaveValue("6-4 6-3");
    await log.getByRole("button", { name: "Save sport" }).click();
    await expect(match).toHaveCount(1);
  });

  test("logs, changes and deletes a session", async ({ page }) => {
    const dialog = await openProfile(page, "youssef");
    const log = dialog.getByTestId("training-log");
    await expect(log).toContainText("hasn't connected MTDRB Go");
    await log.getByRole("button", { name: "Log a session" }).click();
    await log.getByLabel("Title").fill("Push day");
    await log.getByLabel("Exercise, set 1").fill("Bench press");
    await log.getByLabel("Reps, set 1").fill("8");
    await log.getByLabel("Weight in kg, set 1").fill("61.25");
    await log.getByRole("button", { name: "Save session" }).click();
    const session = log.getByTestId("log-workout");
    await expect(session).toHaveCount(1);
    await expect(session).toContainText("Bench press: 8 reps × 61.25 kg");

    await session.getByRole("button", { name: "Edit" }).click();
    await log.getByLabel("Title").fill("Push day A");
    await log.getByRole("button", { name: "Save session" }).click();
    await expect(session).toContainText("Push day A");

    page.once("dialog", (d) => void d.accept());
    await session.getByRole("button", { name: "Delete" }).click();
    await expect(session).toHaveCount(0);
  });

  test("shows the customer's own profile, goal and weight only when they share", async ({ page }) => {
    const dialog = await openProfile(page, "khalid");
    const shared = dialog.getByTestId("log-shared");
    await expect(shared).toContainText("Body recomposition");
    await expect(shared).toContainText("34");
    await expect(shared).toContainText("not medical advice");
    await expect(dialog.getByTestId("training-log")).toContainText("their own workout");
    // Their own workouts are theirs: no edit or delete on them.
    const own = dialog.getByTestId("log-workout").filter({ hasText: "their own workout" }).first();
    await expect(own.getByRole("button")).toHaveCount(0);
    // So is what their watch recorded, with the steps, and none of it for anyone who doesn't share.
    await expect(shared).toContainText(/Steps: [\d,]+ a day on average/);
    const watch = dialog.getByTestId("watch-workout");
    await expect(watch.filter({ hasText: "Cycling" }).first()).toContainText("14.2 km");
    await expect(watch.filter({ hasText: "Already in the log" }).first()).toBeVisible();
    await expect(watch.first().getByRole("button")).toHaveCount(0);

    const other = await openProfile(page, "fatima");
    await expect(other.getByTestId("log-shared")).toHaveCount(0);
    await expect(other.getByTestId("watch-workout")).toHaveCount(0);
  });

  test("filters the list by goal, from the dashboard tile too", async ({ page }) => {
    await openPage(page, "/dashboard");
    const tile = page.getByTestId("members-by-goal");
    await expect(tile).toContainText("On track: 1");
    await tile.getByRole("link", { name: "Lose weight" }).click();
    await expect(page).toHaveURL(/goal=lose_weight/);
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator("tbody tr").first()).toContainText("Fatima");
    await expect(page.locator("tbody tr").first().getByTestId("member-goal")).toHaveText("Lose weight");

    await page.getByRole("combobox", { name: "Filter by goal" }).selectOption("gain_muscle");
    await expect(page.locator("tbody tr").first()).toContainText("Mohammed");
    await page.getByRole("combobox", { name: "Filter by goal" }).selectOption("");
    await expect(page.locator("tbody tr")).toHaveCount(10);
  });

  test("a goal given when adding a member becomes their first goal", async ({ page }) => {
    await openPage(page, "/dashboard/members");
    await page.getByRole("button", { name: /^add member$/i }).first().click();
    const form = page.getByRole("dialog");
    await form.getByRole("textbox", { name: /full name/i }).fill("Goal Tester");
    await form.getByRole("textbox", { name: /^email/i }).fill("goal.tester@example.com");
    await form.getByRole("textbox", { name: /phone/i }).fill("+973 3600 4321");
    await form.getByRole("combobox", { name: /plan/i }).selectOption({ label: "Basic Monthly" });
    await form.getByLabel("Current Weight (kg)").fill("85");
    await expect(form.getByLabel("Target Weight (kg)")).toHaveCount(0);
    await form.getByLabel("Goal", { exact: true }).selectOption("lose_weight");
    await form.getByLabel("Target Weight (kg)").fill("78");
    await form.getByLabel("Sessions a week").fill("4");
    await form.getByRole("button", { name: /^add member$/i }).click();
    await expect(form).toBeHidden();

    await page.getByPlaceholder(/search members/i).fill("goal tester");
    await page.getByText("Member List", { exact: true }).click();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await page.getByRole("button", { name: "View Profile" }).first().click();
    const card = page.getByRole("dialog").getByTestId("goal-card");
    await expect(card).toContainText("Start: 85 kg");
    await expect(card).toContainText("Target: 78 kg");
    await expect(card.getByTestId("sessions-this-week")).toContainText("of 4");
  });

  test("a CSV import adds the members with their goals", async ({ page }) => {
    await openPage(page, "/dashboard/members");
    await page.getByText("Member List", { exact: true }).click();
    await page.getByRole("button", { name: /^import\b/i }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "members.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Name,Email,Phone,Status,Fitness Level,Goals\nCsv Person,csv.person@example.com,+97336001111,active,beginner,weight_loss;strength\n"),
    });
    await dialog.getByRole("button", { name: /import/i }).last().click();
    await expect(dialog).toBeHidden();
    await openPage(page, "/dashboard/members?goal=lose_weight");
    await expect(page.locator("tbody")).toContainText("Csv Person");
  });
});

test("a trainer's business says client", async ({ page }) => {
  await useDemoKind(page, "trainer");
  await openPage(page, "/dashboard");
  await expect(page.getByTestId("members-by-goal")).toContainText("Clients by goal");
  await openProfile(page, "youssef");
  await expect(page.getByRole("dialog")).toContainText("No goal set for this client yet.");
});

const COMBOS: Array<{ theme: Theme; lang: Lang; profile: string }> = [
  { theme: "light", lang: "en", profile: "View Profile" },
  { theme: "dark", lang: "en", profile: "View Profile" },
  { theme: "light", lang: "ar", profile: "عرض الملف الشخصي" },
  { theme: "dark", lang: "ar", profile: "عرض الملف الشخصي" },
];
for (const { theme, lang, profile } of COMBOS) {
  test(`the profile's goals and training log pass axe (${theme}, ${lang})`, async ({ page }) => {
    await useAppearance(page, theme, lang);
    for (const name of ["fatima", "khalid"]) {
      const dialog = await openProfile(page, name, profile);
      const goals = dialog.getByTestId("member-goals");
      const log = dialog.getByTestId("training-log");
      const scan = async (what: string) => {
        await page.waitForTimeout(500);
        const result = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(TAGS).analyze();
        expect(result.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join(" | ")}`), `${name}: ${what}`).toEqual([]);
      };
      await scan("reading");
      // With the goal, measurement and session forms open.
      await goals.getByTestId("goal-card").getByRole("button").first().click();
      await goals.getByRole("button", { name: /add measurement|إضافة قياس/i }).click();
      await log.getByRole("button", { name: /log a session|تسجيل جلسة/i }).click();
      await scan("editing");
    }
  });
}
