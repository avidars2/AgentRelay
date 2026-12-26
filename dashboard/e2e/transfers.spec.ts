import { expect, test } from "@playwright/test";
import { contrast, cut, sideways, walk } from "./support/audit";
import { open, sections, variations, watch } from "./support/cells";

const scenario = "Files on the way";
for (const width of [1280, 390]) for (const design of variations) {
  test(`${design} · transfers are read, cancelled and loaded in parts · ${width}`, { tag: width === 1280 && design === "A" ? "@smoke" : [] }, async ({ page }) => {
    const seen = watch(page);
    await page.setViewportSize({ width, height: 900 });
    await open(page, design, "Settings", scenario);
    // At 390 the bar of the preview is wider than the window. The page may not add to that.
    const frame = await sideways(page);
    await open(page, design, "Files", scenario);
    const sound = async (what: string) => {
      expect.soft(await sideways(page), what).toBeLessThanOrEqual(width === 390 ? Math.max(0, frame) : 0);
      expect.soft(await cut(page), what).toEqual([]);
      expect.soft((await contrast(page)).failing, what).toEqual([]);
      if (process.env.LOOK) await page.screenshot({ path: `${process.env.LOOK}/${design}-${width}-${what}.png`, animations: "disabled", fullPage: true });
    };
    const now = page.getByRole("list", { name: "Transfers on their way" }), record = page.getByRole("list", { name: "Record of transfers, newest first" });
    await expect(now.getByRole("listitem")).toHaveCount(7);
    await sound("list");

    const maps = now.getByRole("listitem").filter({ hasText: "Folder, 26 files" });
    await maps.getByRole("button", { name: /^Details/ }).click();
    await expect(maps.getByText("/work/example-game/maps", { exact: true })).toBeVisible();
    await expect(maps.getByText("All 29 entries of the list are shown.")).toBeVisible();
    await sound("details");

    // The keyboard opens the dialog, sends once, and goes on in this part of the page.
    const cancel = maps.getByRole("button", { name: /^Cancel/ });
    await cancel.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toContainText("The original stays.");
    await sound("dialog");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel this transfer" }).press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(now.getByRole("listitem")).toHaveCount(6);
    await expect(page.getByText("It was cancelled on this computer.").first()).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.closest("#content") !== null)).toBe(true);

    // The notice would lie over the next button at 390. Trying to reach it moves the page sideways, and then the
    // part of the bar that is wider than the window counts as text on white.
    await page.getByRole("button", { name: "Dismiss" }).click();
    await page.getByRole("button", { name: "Load older lines" }).click();
    expect.soft(await page.evaluate(() => scrollX)).toBe(0);
    await expect(page.getByText(/^Showing all \d+ lines\.$/)).toBeVisible();
    const tools = record.getByRole("listitem").filter({ hasText: "canyon-tools" });
    await tools.getByRole("button", { name: /^Details/ }).click();
    await tools.getByRole("button", { name: "Show more files" }).click();
    await expect(tools.getByText("The first 1,000 of 1,260 entries are shown.")).toBeVisible();
    await sound("record");
    if (width === 1280) {
      const keyboard = await walk(page);
      expect.soft(keyboard.stops).toBeGreaterThan(sections.length);
      expect.soft([keyboard.missed, keyboard.hidden, keyboard.unmarked]).toEqual([[], [], []]);
    }

    await page.getByRole("button", { name: "Clear the record" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Clear the record" }).click();
    await expect(record.getByText("Waits for you", { exact: true })).toBeVisible();
    await expect(record.getByText("Arrived", { exact: true })).toHaveCount(0);
    await expect(page.getByText(/^You cleared the record on /)).toBeVisible();
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}
