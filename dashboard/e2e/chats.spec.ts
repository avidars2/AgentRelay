import { expect, test, type Page } from "@playwright/test";
import { contrast, cut, sideways } from "./support/audit";
import { goTo, open, variations, watch } from "./support/cells";

const scenario = "Joined chats";

// Set DASHBOARD_SHOTS to a folder to look at the pages. A normal run takes no picture.
const folder = process.env.DASHBOARD_SHOTS;
async function look(page: Page, name: string, full = false) {
  if (!folder) return;
  await page.mouse.move(0, 0);
  if (full) await page.setViewportSize({ width: 1280, height: 1900 });
  await page.screenshot({ path: `${folder}/${name}.png`, animations: "disabled" });
  if (full) await page.setViewportSize({ width: 1280, height: 800 });
}
async function sound(page: Page) {
  expect.soft(await sideways(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
  expect.soft(await cut(page), "text is cut without a sign").toEqual([]);
  expect.soft((await contrast(page)).failing, "text below WCAG AA").toEqual([]);
}
async function simulate(page: Page, item: RegExp) {
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

for (const design of variations) test.describe(`${design} with chats that joined`, { tag: "@smoke" }, () => {
  test("shows the client before a session, and starts one with a choice about waking", async ({ page }) => {
    const seen = watch(page);
    await open(page, design, "Agents", scenario);
    const client = page.getByRole("region", { name: "Clients without a working session" });
    await expect(client).toContainText("c62e-0f94-ab71");
    await expect(client).toContainText("Says it is Antigravity 1.6.4");
    await expect(client).toContainText("Says it works in /work/map-tools");
    await sound(page);
    await look(page, `${design}-agents`, true);

    await client.getByRole("button", { name: /^Start a working session/ }).click();
    const dialog = page.getByRole("dialog", { name: "Start a working session" });
    await dialog.getByLabel("Name").fill("Juniper");
    await expect(dialog.getByRole("checkbox", { name: /Wake this chat/ })).toBeChecked();
    await dialog.getByLabel(/Most wakes in one hour/).fill("12");
    await sound(page);
    await look(page, `${design}-grant`);
    await look(page, `${design}-grant-full`, true);
    await dialog.getByRole("button", { name: "Start working session" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: /^Juniper/ }).first().click();
    const detail = page.getByRole("region", { name: "Details of Juniper" });
    await expect(detail).toContainText("Wakes while it listens");
    await expect(detail).toContainText("On, up to 12 wakes an hour");
    expect(seen).toEqual({ problems: [], outside: [] });
  });

  test("has the steps for each client, with text to copy", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, design, "Agents", scenario);
    await page.getByRole("button", { name: "Add an agent" }).click();
    const dialog = page.getByRole("dialog", { name: "Add an agent" });
    await expect(dialog).toContainText("AgentRelay starts no chat by itself.");
    for (const [client, part] of [["Claude Code", "claude mcp add"], ["Codex", "codex mcp add"], ["Antigravity", "background"]] as const) {
      await dialog.getByText(client, { exact: true }).click();
      await expect(dialog.getByRole("list", { name: `Steps for ${client}` })).toContainText(part);
      await sound(page);
      await look(page, `${design}-add-${client.toLowerCase().replace(" ", "-")}`, true);
    }
    await look(page, `${design}-add`);
    await dialog.getByRole("button", { name: "Copy: Join line" }).click();
    await expect(dialog.getByText("Copied.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Join AgentRelay with the name <name>.* call listen /);
  });

  test("one chat wakes, one waits, and a refused wake says why", async ({ page }) => {
    await open(page, design, "Overview", scenario);
    const chats = page.getByRole("region", { name: "Chats that joined" });
    await expect(chats.getByRole("listitem").filter({ hasText: "Iris" })).toContainText("Wakes");
    await expect(chats.getByRole("listitem").filter({ hasText: "Sable" })).toContainText("1 text waits, the oldest from 12 min ago");
    await sound(page);
    await look(page, `${design}-overview`);
    await chats.scrollIntoViewIfNeeded();
    await look(page, `${design}-overview-chats`);

    await simulate(page, /^Send a text from Sable to Iris/);
    await goTo(page, "Messages");
    await page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: /^Iris/ }).click();
    const text = page.getByRole("article").filter({ hasText: "I finished my part" });
    await expect(text).toContainText("Sable");
    await expect(text).toContainText("to Iris");
    await expect(text).toContainText("Delivered");

    await simulate(page, /^Refuse a wake of Iris/);
    await expect(page.getByRole("article").last()).toContainText("Waiting to be sent");
    await expect(page.getByRole("article").last()).toContainText("Its client did not allow the last wake.");
    await sound(page);
    await look(page, `${design}-messages`);
    await goTo(page, "Agents");
    await page.getByRole("button", { name: /^Iris/ }).first().click();
    const detail = page.getByRole("region", { name: "Details of Iris" });
    await expect(detail).toContainText("On request");
    await expect(detail).toContainText("Cannot be woken: Its client did not allow the last wake.");
    await expect(detail.getByRole("list", { name: "Wakes of Iris by day" })).toContainText("14 Sept 7 wakes: 5 read, 2 refused");
    await sound(page);
    await look(page, `${design}-refused`, true);
  });

  test("changes waking and the limit of a chain, and shows a chain that ended", async ({ page }) => {
    await open(page, design, "Agents", scenario);
    await page.getByRole("button", { name: /^Iris/ }).first().click();
    const detail = page.getByRole("region", { name: "Details of Iris" });
    await detail.getByRole("button", { name: "Change waking" }).click();
    const waking = page.getByRole("dialog", { name: "Change waking of Iris" });
    await waking.getByLabel(/Most wakes in one hour/).fill("900");
    await waking.getByRole("button", { name: "Save waking" }).click();
    // The service decides, the page only shows its answer.
    await expect(waking.getByRole("alert")).toContainText("Choose between 1 and 60 wakes an hour.");
    await waking.getByRole("checkbox").uncheck();
    await waking.getByLabel(/Most wakes in one hour/).fill("5");
    await look(page, `${design}-waking`);
    await waking.getByRole("button", { name: "Save waking" }).click();
    await expect(detail).toContainText("Cannot be woken: You turned waking off for this agent.");

    const panel = page.getByRole("region", { name: "Waking and chains" });
    await panel.getByRole("button", { name: "Change the limit" }).click();
    const limit = page.getByRole("dialog", { name: "Change the limit of a chain" });
    await limit.getByLabel(/Most texts in a row/).fill("1");
    await limit.getByRole("button", { name: "Save the limit" }).click();
    await expect(panel).toContainText("1 text in a row");
    await simulate(page, /^Send a text from Sable to Iris/);
    await simulate(page, /^Ask Iris to look/);
    await simulate(page, /^Send a text from Iris to Sable/);
    await expect(panel).toContainText("A text from Iris to Sable was refused");
    await look(page, `${design}-chain`, true);
    await panel.getByRole("button", { name: "Turn waking off for all" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Turn waking off" }).click();
    await expect(panel).toContainText("Off for the whole workspace");
    // Any action of the operator starts the chains again.
    await expect(panel).not.toContainText("was refused");
  });
});
