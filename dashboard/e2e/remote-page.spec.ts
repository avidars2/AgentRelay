// What the page of a remote browser shows instead of the workspace, on a phone and in the four designs.
// Every screen of the preview's double, with invented data. The small run has two of these:
//
//   npx playwright test -c e2e/full.config.ts e2e/remote-page.spec.ts
import { expect, test } from "@playwright/test";
import { contrast, cut, sideways, walk } from "./support/audit";
import { variations, watch } from "./support/cells";

const sizes = [{ width: 360, height: 740 }, { width: 1280, height: 800 }];
for (const design of variations) for (const size of sizes) {
  test(`${design} at ${size.width}: every screen fits, can be read and is reached with the keyboard`, design === "A" && size.width === 360 ? { tag: "@smoke" } : {}, async ({ page }) => {
    const seen = watch(page);
    await page.setViewportSize(size);
    await page.goto(`/?remote&screen=not-added#/${design}/overview`);
    const chooser = page.getByLabel(/^Only in the preview/), main = page.getByRole("main");
    await expect(main).toBeVisible();
    const names = await chooser.locator("option").allTextContents();
    expect(names.length).toBeGreaterThan(40);
    for (const name of names.filter(item => item !== "The workspace")) {
      await chooser.selectOption(name);
      await expect(chooser).toHaveValue(name);
      const looks = [await sideways(page), await cut(page), (await contrast(page)).failing];
      expect(looks, name).toEqual([expect.any(Number), [], []]);
      expect(looks[0], name).toBeLessThanOrEqual(0);
      // Large enough for a finger.
      for (const control of await main.locator("button, input").all()) expect((await control.boundingBox())!.height, name).toBeGreaterThanOrEqual(44);
    }
    for (const name of ["Not added", "Make a passkey", "Compare", "Password", "Revoked"]) {
      await chooser.selectOption(name);
      const { missed, hidden, unmarked } = await walk(page);
      expect([missed, hidden, unmarked], name).toEqual([[], [], []]);
    }
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}

test("the five groups stand on a phone without a break in one, and a screen is kept on while they do", { tag: "@smoke" }, async ({ page }) => {
  await page.addInitScript(() => {
    const kept = { asked: 0, released: 0 };
    Object.assign(window, { kept });
    Object.defineProperty(navigator, "wakeLock", { value: { request: async () => {
      kept.asked++;
      return Object.assign(new EventTarget(), { release: async () => { kept.released++; } });
    } } });
  });
  const kept = () => page.evaluate(() => (window as unknown as { kept: { asked: number; released: number } }).kept);
  await page.setViewportSize(sizes[0]!);
  await page.goto("/?remote&screen=compare#/A/overview");
  const groups = page.getByRole("group", { name: "Five groups to compare" }).locator("span");
  await expect(groups).toHaveCount(5);
  for (const group of await groups.all()) expect((await group.boundingBox())!.height).toBeLessThan(40);
  await expect(page.getByText("This page keeps the screen on.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This browser was not added");
  const { asked, released } = await kept();
  expect([asked > 0, released]).toEqual([true, asked]);
});
