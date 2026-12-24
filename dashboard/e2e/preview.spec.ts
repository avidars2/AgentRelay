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
