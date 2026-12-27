import { expect, test, type Page } from "@playwright/test";
import { contrast, cut } from "./support/audit";
import { open, variations, watch } from "./support/cells";

// A working session without an end in a narrow window: the second tick beside the one of
// tier C can be read and reached in every design. The bar and the sections behind the
// dialog are made for a wide window, so the measure here is the dialog.
// Set DASHBOARD_SHOTS to a folder to look at the pages.
const folder = process.env.DASHBOARD_SHOTS;
async function sound(page: Page) {
  const box = await page.getByRole("dialog").evaluate(dialog => {
    const { left, right } = dialog.getBoundingClientRect();
    return { left, right, hidden: dialog.scrollWidth - dialog.clientWidth };
  });
  expect.soft(box.left).toBeGreaterThanOrEqual(0);
  expect.soft(box.right).toBeLessThanOrEqual(390);
  expect.soft(box.hidden, "the dialog scrolls sideways").toBeLessThanOrEqual(0);
  expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
  expect.soft((await contrast(page)).failing, "text below WCAG AA").toEqual([]);
}

for (const design of variations) test(`${design} asks twice for tier C without an end at 390 pixels`, { tag: "@smoke" }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const seen = watch(page);
  const look = (name: string) => folder ? page.screenshot({ path: `${folder}/${design}-${name}.png`, animations: "disabled" }) : undefined;
  await open(page, design, "Agents", "Joined chats");
  await page.getByRole("button", { name: /^Start a working session for client/ }).click();
  const start = page.getByRole("dialog", { name: "Start a working session" });
  await start.getByLabel("Name").fill("Juniper");
  await start.getByLabel("Working session length").selectOption({ label: "No end" });
  await start.getByLabel(/tier/i).first().selectOption({ label: "Tier C" });
  await start.getByRole("checkbox", { name: /tier C for Juniper/ }).check();
  const second = start.getByRole("checkbox", { name: /Juniper may work at tier C without an end/ });
  await second.scrollIntoViewIfNeeded();
  const words = await second.locator("..").boundingBox();
  expect(words!.x).toBeGreaterThanOrEqual(0);
  expect(words!.x + words!.width).toBeLessThanOrEqual(390);
  await sound(page);
  await look("start");
  await second.check();
  await start.getByRole("button", { name: "Start working session" }).click();
  await expect(start).toHaveCount(0);
  await page.getByRole("button", { name: /^Juniper/ }).first().click();
  await expect(page.getByRole("region", { name: "Details of Juniper" })).toContainText("No end");

  await open(page, design, "Machines", "Your own computers");
  await expect(page.locator("li").filter({ has: page.locator(".session-who strong", { hasText: "Wren" }) }).first()).toContainText("No end");
  await page.getByRole("button", { name: "Extend the working session of Wren" }).first().click();
  const extend = page.getByRole("dialog", { name: "Extend the working session of Wren" });
  await expect(extend).toContainText("It has no end now. After this it ends in 8 hours.");
  await extend.getByRole("radio", { name: "No end" }).check();
  await expect(extend).toContainText("“Freeze all” stops it from sending and does not end it.");
  await sound(page);
  await look("extend");
  expect(seen).toEqual({ problems: [], outside: [] });
});

for (const design of variations) test(`${design} shows no end on the page of a remote browser at 390 pixels, and the choice greyed out with the reason`, { tag: "@smoke" }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const seen = watch(page);
  await open(page, design, "Machines", "Your own computers", "remote");
  const wren = page.locator("li").filter({ has: page.locator(".session-who strong", { hasText: "Wren" }) }).first();
  await expect(wren).toContainText("No end");
  await page.getByRole("button", { name: "Extend the working session of Wren" }).first().click();
  const extend = page.getByRole("dialog", { name: "Extend the working session of Wren" }), none = extend.getByRole("radio", { name: "No end" });
  await expect(none).toBeDisabled();
  const reason = extend.getByText("Only at the machine. A working session without an end is given and confirmed there. Here you can choose a length.");
  await reason.scrollIntoViewIfNeeded();
  await expect(reason).toBeInViewport({ ratio: 1 });
  await sound(page);
  if (folder) await page.screenshot({ path: `${folder}/${design}-remote.png`, animations: "disabled" });
  await extend.getByRole("button", { name: "Set to 8 hours" }).click();
  await expect(extend).toHaveCount(0);
  await expect(wren).not.toContainText("No end");
  expect(seen).toEqual({ problems: [], outside: [] });
});
