import { expect, test } from "@playwright/test";
import { open, variations } from "./support/cells";

// The browser itself repeats a held key and scrolls, so these two are not in the unit tests.
for (const design of variations) test(`${design}: a held or doubled Enter answers no question, and a long dialog scrolls by keyboard`, { tag: "@smoke" }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await open(page, design, "Approvals", "Your own computers");
  await page.getByRole("button", { name: /river\.png/ }).first().click();
  const question = page.getByRole("article", { name: /river\.png/ }), dialog = page.getByRole("dialog");
  for (const name of ["Refuse", "Allow and add the folder"]) {
    await question.getByRole("button", { name }).focus();
    // Each down after the first is a repeat.
    for (let press = 0; press < 8; press++) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await question.getByRole("button", { name }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(question.getByRole("button", { name })).toBeVisible();
  }
  await question.getByRole("button", { name: "Allow and add the folder" }).press("Enter");
  await expect(dialog.getByText("Folder to add")).toBeInViewport();
  const text = dialog.getByRole("group", { name: "What this does" });
  await expect(dialog.getByRole("button", { name: "Keep as is" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(text).toBeFocused();
  await page.keyboard.press("End");
  await expect.poll(() => text.evaluate(item => item.scrollTop)).toBeGreaterThan(0);
});
