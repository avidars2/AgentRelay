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

for (const design of variations) test(`${design} takes the end of a working session away and gives it back on the page of a remote browser at 390 pixels`, { tag: "@smoke" }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const seen = watch(page);
  await open(page, design, "Machines", "Your own computers", "remote");
  const wren = page.locator("li").filter({ has: page.locator(".session-who strong", { hasText: "Wren" }) }).first();
  const extend = page.getByRole("dialog", { name: "Extend the working session of Wren" }), opener = page.getByRole("button", { name: "Extend the working session of Wren" }).first();
  await expect(wren).toContainText("No end");
  await opener.click();
  await expect(extend).not.toContainText("This needs your passkey.");
  await extend.getByRole("button", { name: "Set to 8 hours" }).click();
  await expect(extend).toHaveCount(0);
  await expect(wren).not.toContainText("No end");
  await opener.click();
  await extend.getByRole("radio", { name: "No end" }).check();
  const proof = extend.getByText("This needs your passkey. The working session would go on until you end it.");
  await proof.scrollIntoViewIfNeeded();
  await expect(proof).toBeInViewport({ ratio: 1 });
  await sound(page);
  if (folder) await page.screenshot({ path: `${folder}/${design}-remote.png`, animations: "disabled" });
  await extend.getByRole("button", { name: "Set to no end" }).click();
  await expect(extend).toHaveCount(0);
  await expect(wren).toContainText("No end");
  expect(seen).toEqual({ problems: [], outside: [] });
});

for (const design of variations) test(`${design} removes an old chat from the list on the page of a remote browser at 390 pixels, and names every task that closes`, { tag: "@smoke" }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const seen = watch(page);
  await open(page, design, "Machines", "Overnight", "remote");
  const dialog = page.getByRole("dialog");
  const revoke = async (name: string) => {
    await page.getByRole("button", { name: `Revoke the working session of ${name}` }).first().click();
    await dialog.getByRole("button", { name: "Revoke working session" }).click();
    await expect(dialog).toHaveCount(0);
  };
  await page.getByRole("button", { name: "Studio Mac" }).first().click();
  await revoke("Sable");
  await page.getByRole("button", { name: "Design PC" }).first().click();
  // It directs the task of Sable.
  await revoke("Rowan");
  await page.getByRole("button", { name: "Studio Mac" }).first().click();
  await page.getByRole("button", { name: "Remove Sable from the list" }).first().click();
  const closing = dialog.getByRole("list", { name: "Tasks that close" }).getByRole("listitem");
  await expect(closing).toHaveCount(1);
  await expect(closing).toContainText("“Write the canyon launch page”, which it owns and Rowan");
  await expect(dialog).toContainText("1 open task closes as replaced:");
  await closing.scrollIntoViewIfNeeded();
  await expect(closing).toBeInViewport({ ratio: 1 });
  const box = await closing.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await sound(page);
  if (folder) await page.screenshot({ path: `${folder}/${design}-remove.png`, animations: "disabled" });
  const proof = dialog.getByText("This needs your passkey. Its open tasks close, and that cannot be undone.");
  await proof.scrollIntoViewIfNeeded();
  await expect(proof).toBeInViewport({ ratio: 1 });
  await sound(page);
  await dialog.getByRole("button", { name: "Remove from the list" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Sable from the list" })).toHaveCount(0);
  // Its client is still connected, so it is listed again as a new one.
  await expect(page.locator(".session-who strong").getByText("Sable", { exact: true })).toHaveCount(0);
  expect(seen).toEqual({ problems: [], outside: [] });
});
