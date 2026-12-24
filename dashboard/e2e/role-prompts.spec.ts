import { expect, test, type Page } from "@playwright/test";
import { defaultPrompts } from "../src/shared/role-prompts";
import { contrast, cut, sideways } from "./support/audit";
import { goTo, open, variations, watch } from "./support/cells";

const line = defaultPrompts.builder.split("\n").filter(Boolean)[3]!;

// Set DASHBOARD_SHOTS to a folder to look at the pages. A normal run takes no picture.
const folder = process.env.DASHBOARD_SHOTS;
async function look(page: Page, name: string, height = 800) {
  if (!folder) return;
  await page.mouse.move(0, 0);
  if (height !== 800) await page.setViewportSize({ width: 1280, height });
  await page.screenshot({ path: `${folder}/${name}.png`, animations: "disabled" });
  if (height !== 800) await page.setViewportSize({ width: 1280, height: 800 });
}
async function sound(page: Page) {
  expect.soft(await sideways(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
  expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
  expect.soft((await contrast(page)).failing, "text below WCAG AA").toEqual([]);
}

for (const design of variations) test(`${design} finds, reads and changes a role prompt and its reminder`, { tag: "@smoke" }, async ({ page }) => {
  const seen = watch(page);
  await open(page, design, "Agents", "Joined chats");
  await look(page, `${design}-1-agents`);
  // In sight without scrolling, where each role is named.
  const link = page.getByRole("region", { name: "Roles", exact: true }).getByRole("button", { name: "Role prompt of the builder" });
  await expect(link).toBeInViewport();
  await link.click();
  const panel = page.getByRole("region", { name: "Role prompts" });
  const builder = panel.getByRole("listitem", { name: "Builder" });
  await expect(builder.getByText("Read the role prompt")).toBeFocused();
  await expect(builder.getByText("Read the role prompt")).toBeInViewport();
  await expect(builder.locator("pre")).toHaveText(defaultPrompts.builder);
  await sound(page);
  await look(page, `${design}-2-read`);
  await panel.evaluate(element => element.scrollIntoView());
  await look(page, `${design}-3-panel`, 2_000);

  await builder.getByRole("button", { name: "Edit the role prompt of the builder" }).click();
  const edit = page.getByRole("dialog", { name: "Edit the role prompt of the builder" });
  const text = edit.getByRole("textbox", { name: "Role prompt" });
  await expect(text).toBeInViewport();
  await text.fill((await text.inputValue()).replace(line, "Ask the orchestrator when a request is unclear."));
  await expect(edit.getByRole("list", { name: "Changed lines" })).toContainText("Ask the orchestrator when a request is unclear.");
  await sound(page);
  await look(page, `${design}-4-edit`);
  await look(page, `${design}-5-edit-full`, 1_400);
  await edit.getByRole("button", { name: "Save the role prompt" }).click();
  await expect(edit).toHaveCount(0);
  await expect(builder.getByText("Edited")).toBeVisible();

  await builder.getByRole("button", { name: "Change the reminder of the builder" }).click();
  const reminder = page.getByRole("dialog", { name: "Change the reminder of the builder" });
  await look(page, `${design}-6-reminder`, 1_000);
  await reminder.getByRole("radio", { name: /^Off/ }).check();
  await expect(reminder.getByText("This text is kept for when you turn the reminder on again.")).toBeVisible();
  await sound(page);
  await look(page, `${design}-7-reminder-off`);
  await reminder.getByRole("button", { name: "Save the reminder" }).click();
  await expect(reminder).toHaveCount(0);
  await expect(builder).toContainText("Reminder: Off");
  await sound(page);

  await builder.getByRole("button", { name: "Restore the default role prompt of the builder" }).click();
  const restore = page.getByRole("dialog", { name: "Restore the default role prompt of the builder" });
  await sound(page);
  await look(page, `${design}-8-restore`);
  await restore.getByRole("button", { name: "Restore the default" }).click();
  await expect(restore).toHaveCount(0);
  await expect(builder.getByText("Default", { exact: true })).toBeVisible();

  await goTo(page, "History");
  for (const words of ["Changed the role prompt of the builder.", "The builder gets no reminder of its role prompt.", "The builder has the default role prompt again."]) {
    await expect(page.getByRole("main").getByText(words).first()).toBeVisible();
  }
  await sound(page);
  await look(page, `${design}-9-history`);
  expect(seen).toEqual({ problems: [], outside: [] });
});
