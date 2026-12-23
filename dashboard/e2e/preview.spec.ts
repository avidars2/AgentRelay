import { test, expect } from "@playwright/test";

test("preview can show an uncertain outcome without external traffic", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).hostname !== "127.0.0.1") outside.push(request.resourceType());
  });
  await page.goto("/");
  await page.getByLabel("Scenario").selectOption({ label: "Laptop offline" });
  await expect(page.getByText(/Package the canyon map · uncertain/)).toBeVisible();
  expect(outside).toEqual([]);
});
