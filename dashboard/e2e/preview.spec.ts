import { test, expect } from "@playwright/test";

test("preview can show an uncertain outcome without external traffic", { tag: "@smoke" }, async ({ page, baseURL }) => {
  const outside: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).origin !== baseURL) outside.push(request.resourceType());
  });
  await page.goto("/#/A/tasks/laptop-offline");
  await expect(page.getByLabel("Scenario")).toHaveValue("Laptop offline");
  const card = page.getByRole("main", { name: "Tasks" }).getByRole("listitem").filter({ hasText: "Package the canyon map" });
  await expect(card).toContainText("Outcome unknown");
  // Nothing scrolls the page sideways, also with the detail open.
  await card.getByRole("button", { name: "Package the canyon map", exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(outside).toEqual([]);
});

test("a task shows characters that hide or turn text around as escapes", { tag: "@smoke" }, async ({ page }) => {
  await page.goto("/#/A/tasks/normal-day");
  await page.getByRole("button", { name: "New task", exact: true }).click();
  const form = page.getByRole("form", { name: "New task" });
  await form.getByLabel("Title").fill("Open \u202egnp.exe\u200b\u2067");
  await form.getByLabel("Instruction").fill("Look at it.");
  await form.getByRole("button", { name: "Review and create" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Create task" }).click();
  // The page finds the new task by the title as it was typed, and shows it drawn.
  const detail = page.getByRole("region", { name: "Task: Open \\u202egnp.exe\\u200b\\u2067" });
  await expect(detail.getByRole("heading", { level: 2 })).toHaveText("Open \\u202egnp.exe\\u200b\\u2067");
  expect(await page.evaluate(() => /[\u202e\u200b\u2067]/.test(document.body.innerText))).toBe(false);
});
