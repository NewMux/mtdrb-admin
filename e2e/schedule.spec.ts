import { expect, test } from "@playwright/test";
import { openPage } from "./helpers";

// Scheduling a recurring series: the day buttons store "monday", "wednesday"...,
// and the preview used to compare them with "Mon", "Wed"..., so no session was
// ever previewed and the series could not be created.

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

test("a recurring series previews its sessions for the chosen days", async ({ page }) => {
  await openPage(page, "/dashboard/classes");
  await page.getByRole("button", { name: /schedule class/i }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/start date/i).fill(day(1));
  await dialog.getByLabel(/end date/i).fill(day(14));
  // Picking the date picks its weekday too; choose exactly Monday and Wednesday.
  for (const name of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]) {
    const button = dialog.getByRole("button", { name });
    const wanted = String(name === "Monday" || name === "Wednesday");
    if ((await button.getAttribute("aria-pressed")) !== wanted) await button.click();
    await expect(button).toHaveAttribute("aria-pressed", wanted);
  }
  // Two weeks with two days each: four sessions.
  await expect(dialog.getByText("Classes to create: 4")).toBeVisible();
});
