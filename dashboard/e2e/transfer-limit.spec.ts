import { expect, test } from "@playwright/test";
import { contrast, cut, sideways, walk } from "./support/audit";
import { open, sections, variations, watch } from "./support/cells";

const scenario = "Your own computers";
for (const width of [1280, 390]) for (const design of variations) {
  test(`${design} · the limit of transfers stops chats, is named and lets them go on · ${width}`, { tag: width === 1280 && design === "A" ? "@smoke" : [] }, async ({ page }) => {
    const seen = watch(page);
    await page.setViewportSize({ width, height: 900 });
    await open(page, design, "Settings", scenario);
    // At 390 the bar of the preview is wider than the window. The page may not add to that.
    const frame = await sideways(page);
    const sound = async (what: string, whole = true) => {
      expect.soft(await sideways(page), what).toBeLessThanOrEqual(width === 390 ? Math.max(0, frame) : 0);
      if (whole) expect.soft(await cut(page), what).toEqual([]);
      expect.soft((await contrast(page)).failing, what).toEqual([]);
      if (process.env.LOOK) await page.screenshot({ path: `${process.env.LOOK}/${design}-${width}-${what}.png`, animations: "disabled", fullPage: true });
    };
    const simulate = async (event: string) => {
      await page.getByRole("button", { name: "Simulate" }).click();
      await page.getByRole("menuitem", { name: event }).click();
    };
    const panel = page.getByRole("region", { name: "Waking and chains" }), dialog = page.getByRole("dialog");
    await open(page, design, "Agents", scenario);
    await expect(panel.getByText("37 of 100 transfers in a row")).toBeVisible();
    await expect(page.getByRole("button", { name: "Show it" })).toHaveCount(0);

    await simulate("Reach the limit of transfers here");
    await simulate("Reach the limit of transfers on the other computer");
    await open(page, design, "Overview", scenario);
    await page.getByText("Transfers stopped by the limit of this computer").first().waitFor();
    // Design A cuts its narrow overview into parts that scroll, with and without this alert.
    await sound("overview", width === 1280);
    const alert = page.locator("button, li, article").filter({ hasText: "Transfers stopped by the limit of this computer" }).first();
    await (await alert.evaluate(node => node.tagName) === "BUTTON" ? alert : alert.getByRole("button").first()).press("Enter");

    await page.getByRole("button", { name: "Show it" }).press("Enter");
    await expect(panel).toBeFocused();
    await expect(panel).toBeInViewport();
    await expect(panel.getByText(/^A folder from Sable to Heron, stopped by the limit of this computer/)).toBeVisible();
    await expect(panel.getByText(/stopped by the limit on Build laptop/)).toBeVisible();
    await expect(panel.getByText("Reached", { exact: true })).toBeVisible();
    await sound("stopped");
    if (width === 1280) {
      const keyboard = await walk(page);
      expect.soft(keyboard.stops).toBeGreaterThan(sections.length);
      expect.soft([keyboard.missed, keyboard.hidden, keyboard.unmarked]).toEqual([[], [], []]);
    }

    await panel.getByRole("button", { name: "Change the limit of transfers" }).click();
    await dialog.getByRole("textbox").fill("50");
    await expect(dialog.getByRole("status")).toContainText("100 transfers are counted already.");
    await sound("lower");
    await dialog.getByRole("textbox").fill("150");
    await expect(dialog).toContainText("Those that the limit of this computer stopped can ask again.");
    await sound("higher");
    await dialog.getByRole("button", { name: "Save the limit" }).click();
    await expect(panel.getByText("100 of 150 transfers in a row")).toBeVisible();
    await expect(panel.getByText(/stopped by the limit of this computer/)).toHaveCount(0);

    // What the other computer stopped stays, and the button for messages clears both.
    await simulate("Reach the limit of transfers here");
    await panel.getByRole("button", { name: "Let them go on" }).click();
    await expect(dialog).toContainText("The count of transfers starts at 0 too.");
    await sound("go-on");
    await dialog.getByRole("button", { name: "Let them go on" }).click();
    await expect(panel.getByText("0 of 150 transfers in a row")).toBeVisible();
    await expect(page.getByRole("button", { name: "Show it" })).toHaveCount(0);
    await sound("after");
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}
