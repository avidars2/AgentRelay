import { expect, test } from "@playwright/test";
import { address, goTo, open, ready, scenarios, sections, slug, variations, watch } from "./support/cells";

for (const design of variations) test(`${design} keeps section and scenario on every switch and reload`, async ({ page }) => {
  const seen = watch(page);
  const switchTo = (next: string) => page.getByRole("group", { name: "Design" }).locator("label").filter({ has: page.locator(`input[value=${next}]`) }).click();
  for (const [index, scenario] of scenarios.entries()) {
    // All sections come up once for each design, and all scenarios.
    const section = sections[index % sections.length]!;
    await open(page, design, section, scenario);
    for (const other of variations.filter(item => item !== design)) {
      await switchTo(other);
      await ready(page, other, section, scenario);
      expect(new URL(page.url()).hash).toBe(address(other, section, scenario).slice(1));
      await switchTo(design);
      await ready(page, design, section, scenario);
    }
    await page.reload();
    await ready(page, design, section, scenario);
    expect(new URL(page.url()).hash).toBe(address(design, section, scenario).slice(1));
    // Another scenario leaves the operator where they are.
    const next = scenarios[(index + 1) % scenarios.length]!;
    await page.getByLabel("Scenario").selectOption(next);
    await ready(page, design, section, next);
    expect(new URL(page.url()).hash).toBe(`#/${design}/${slug(section)}/${slug(next)}`);
  }
  expect(seen).toEqual({ problems: [], outside: [] });
});

test("selection, filter and unfinished text survive a round through all designs", async ({ page }) => {
  await open(page, "A", "Tasks", "Normal day");
  await page.getByRole("searchbox").first().fill("canyon");
  await page.getByRole("button", { name: "Package the canyon map", exact: true }).click();
  await goTo(page, "Messages");
  await page.getByRole("textbox", { name: "Message" }).fill("Unfinished words");
  for (const design of ["B", "C", "D", "A"] as const) {
    await page.locator(`.designs label:has(input[value=${design}])`).click();
    await ready(page, design, "Messages", "Normal day");
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("Unfinished words");
    await goTo(page, "Tasks");
    await expect(page.getByRole("searchbox").first()).toHaveValue("canyon");
    await expect(page.getByRole("region", { name: "Task: Package the canyon map" })).toBeVisible();
    await goTo(page, "Messages");
  }
});

test("Reset brings back the seeded scenario and keeps the place", async ({ page }) => {
  await open(page, "B", "Approvals", "Approvals pending");
  // The section has the same control again, so take the one of the bar.
  const bar = page.locator(".shell-bar");
  await bar.getByRole("button", { name: "Freeze all" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Freeze all" }).click();
  await expect(bar.getByRole("button", { name: "Resume work" })).toBeVisible();
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(bar.getByRole("button", { name: "Freeze all" })).toBeVisible();
  await ready(page, "B", "Approvals", "Approvals pending");
});
