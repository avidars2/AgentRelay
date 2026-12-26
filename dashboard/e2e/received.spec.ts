import { expect, test } from "@playwright/test";
import { contrast, cut, sideways, walk } from "./support/audit";
import { open, sections, variations, watch } from "./support/cells";

const scenario = "Your own computers";
for (const width of [1280, 390]) for (const design of variations) {
  test(`${design} · the received folder is moved, repaired and switched off · ${width}`, { tag: width === 1280 && design === "A" ? "@smoke" : [] }, async ({ page }) => {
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
    await open(page, design, "Files", scenario);
    const part = page.getByRole("group", { name: "The received folder" }), dialog = page.getByRole("dialog");
    await expect(part.getByText(/^Ready\. The last test worked at/)).toBeVisible();
    await sound("received");
    if (width === 1280) {
      const keyboard = await walk(page);
      expect.soft(keyboard.stops).toBeGreaterThan(sections.length);
      expect.soft([keyboard.missed, keyboard.hidden, keyboard.unmarked]).toEqual([[], [], []]);
    }

    // The keyboard goes on in this part when the row with its button is gone.
    await part.getByRole("button", { name: "Try again: canyon-tools" }).focus();
    await page.keyboard.press("Enter");
    await expect(part.getByText("4 transfers, 1.3 GB")).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.closest("[aria-label='The received folder']") !== null)).toBe(true);

    await part.getByRole("textbox", { name: /Full path of the received folder/ }).fill("/work/old-cloud");
    await part.getByRole("button", { name: "Look at this folder" }).click();
    await part.getByRole("button", { name: "Use this folder" }).click();
    await expect(dialog).toContainText("Files in the old folder stay there.");
    await sound("move");
    await dialog.getByRole("checkbox", { name: /Something is in this folder/ }).check();
    await dialog.getByRole("button", { name: "Use this folder" }).click();
    await expect(part.getByRole("heading", { name: "/work/old-cloud" })).toBeVisible();

    await simulate("Fill the drive of the received folder");
    await expect(part.getByText("20 GB have to stay free. 8 GB are missing. Free some space, or lower the reserve.")).toBeVisible();
    await sound("space");
    await part.getByRole("button", { name: "Change the reserve" }).click();
    await dialog.getByRole("textbox").fill("5");
    await sound("reserve");
    await dialog.getByRole("button", { name: "Save the reserve" }).click();
    await expect(part.getByText(/^Ready\./)).toBeVisible();

    // A folder that cannot be written stands among what needs him, and leads here.
    await simulate("Lock the received folder");
    await open(page, design, "Overview", scenario);
    await page.getByText("No files can arrive on this computer").first().waitFor();
    // Design A cuts its narrow overview into parts that scroll, with and without this alert.
    await sound("overview", width === 1280);
    const alert = page.locator("button, li, article").filter({ hasText: "No files can arrive on this computer" }).first();
    await (await alert.evaluate(node => node.tagName) === "BUTTON" ? alert : alert.getByRole("button").first()).press("Enter");
    await expect(page.getByRole("heading", { name: "Files", level: 1 })).toBeVisible();

    await open(page, design, "Machines", scenario);
    await page.getByRole("button", { name: "Build laptop", exact: true }).first().click();
    const files = page.getByRole("region", { name: "Files from Build laptop" });
    await expect(files.getByText(/^Nothing can arrive now\./)).toBeVisible();
    await sound("machine");
    await files.getByRole("button", { name: "Stop receiving files from Build laptop" }).click();
    await dialog.getByRole("button", { name: "Switch receiving off" }).click();
    await simulate("Let the received folder work again");
    await files.getByRole("button", { name: "Receive files from this computer: Build laptop" }).click();
    await expect(dialog).toContainText("If the test fails, receiving stays off.");
    await sound("switch");
    await dialog.getByRole("button", { name: "Switch receiving on" }).click();
    await expect(files.getByText("On", { exact: true })).toBeVisible();
    expect(seen).toEqual({ problems: [], outside: [] });
  });
}
