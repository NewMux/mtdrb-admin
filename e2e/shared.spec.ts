import { expect, test } from "@playwright/test";

// The unit test has both languages loaded already; only a browser shows whether a
// page sent in Arabic waits for the Arabic text on an English device.
test("a page sent in Arabic is in Arabic on an English device", async ({ page }) => {
  await page.goto("/s/demo-month-ar");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("شهر Sara");
  await expect(page.getByText("أُرسلت عبر MTDRB")).toBeVisible();
});
