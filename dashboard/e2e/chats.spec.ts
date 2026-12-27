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
    await expect(page.getByRole("region", { name: "Waking and chains" })).toContainText("A wake-up starts a new turn in an idle chat");
    await expect(page.locator(".agent-card").filter({ has: page.getByRole("button", { name: "Actions for Iris" }) })).toContainText("1 wake-up in the last hour");
    await sound(page);
    await look(page, `${design}-agents`, true);

    await client.getByRole("button", { name: /^Start a working session/ }).click();
    const dialog = page.getByRole("dialog", { name: "Start a working session" });
    await dialog.getByLabel("Name").fill("Juniper");
    await expect(dialog.getByRole("checkbox", { name: /Wake this chat/ })).toBeChecked();
    await dialog.getByLabel(/Most wake-ups in one hour/).fill("12");
    await sound(page);
    await look(page, `${design}-grant`);
    await look(page, `${design}-grant-full`, true);
    // Off unless chosen. The limit that is there already stays as it is.
    await dialog.getByRole("checkbox", { name: "Reviewers" }).check();
    const limits = dialog.getByRole("list", { name: "Role communication limits" });
    await expect(limits).toContainText("There is already a limit from builder to reviewer with tier A. It stays as it is.");
    await expect(limits).toContainText("Adds a limit from reviewer to builder with tier B.");
    await dialog.getByRole("group", { name: /^Let it write to/ }).scrollIntoViewIfNeeded();
    await sound(page);
    await look(page, `${design}-grant-limits`);
    await look(page, `${design}-grant-limits-full`, true);
    await dialog.getByRole("button", { name: "Start working session" }).click();
    await expect(dialog).toHaveCount(0);
    await goTo(page, "Approvals");
    await expect(page.getByRole("group", { name: "Limit from reviewer to builder" }).getByRole("button", { name: "Tier B" }))
      .toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Limit from builder to reviewer" }).getByRole("button", { name: "Tier A" }))
      .toHaveAttribute("aria-pressed", "true");
    await goTo(page, "Agents");
    await page.getByRole("button", { name: /^Juniper/ }).first().click();
    const detail = page.getByRole("region", { name: "Details of Juniper" });
    await expect(detail).toContainText("Wakes while it listens");
    await expect(detail).toContainText("On, up to 12 wake-ups an hour");
    expect(seen).toEqual({ problems: [], outside: [] });
  });

  test("offers the session of an agent whose chat is away to a new chat with its name", async ({ page }) => {
    const seen = watch(page);
    await open(page, design, "Agents", scenario);
    const clients = page.getByRole("region", { name: "Clients without a working session" });
    await expect(clients).not.toContainText("It says the name of");
    await simulate(page, /^Let Sable come back as a new chat/);
    await expect(clients).toContainText("It says the name of Sable, whose chat is not connected now.");
    await sound(page);
    await look(page, `${design}-offer`, true);

    await clients.getByRole("button", { name: /^Give it the working session of Sable/ }).click();
    const dialog = page.getByRole("dialog", { name: "Give it the working session of Sable" });
    await expect(dialog).toContainText("The two fingerprints differ, and that is right.");
    // In sight in this small window, before anything is scrolled.
    const revoke = dialog.getByRole("checkbox", { name: /^Revoke the old Sable in the same step/ });
    await expect(revoke).toBeChecked();
    await expect(revoke).toBeInViewport();
    await expect(dialog.getByText("The old chat may come back by itself")).toBeInViewport();
    await expect(dialog.getByRole("list", { name: "What happens to the old Sable" })).toBeInViewport({ ratio: 1 });
    const start = dialog.getByRole("button", { name: "Start working session" });
    await expect(start).toHaveAttribute("aria-disabled", "true");
    await sound(page);
    await look(page, `${design}-dialog`);
    await dialog.getByRole("checkbox", { name: /^The chat shows the fingerprint/ }).check();
    await look(page, `${design}-dialog-full`, true);
    await dialog.getByRole("region", { name: "What changes" }).getByText("Approvals you gave").scrollIntoViewIfNeeded();
    await sound(page);
    await look(page, `${design}-dialog-end`);
    await start.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("It says the name of Sable")).toHaveCount(0);
    await sound(page);
    await look(page, `${design}-after`, true);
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
      await expect(dialog.getByRole("list", { name: `Or do it by hand, once on this computer, ${client}` })).toContainText(part);
      await sound(page);
      await look(page, `${design}-add-${client.toLowerCase().replace(" ", "-")}`, true);
    }
    await look(page, `${design}-add`);
    await dialog.getByRole("button", { name: "Copy: Setup prompt" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Set up the connector of AgentRelay for this folder only\./);
    await dialog.getByRole("button", { name: "Copy: Join line" }).click();
    await expect(dialog.getByText("Copied.")).toHaveCount(2);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^Join AgentRelay without a name .* call listen /);
  });

  test("a text that looks like a secret needs its own tick, and is marked afterwards", async ({ page }) => {
    const seen = watch(page);
    await open(page, design, "Messages", scenario);
    // Built here so no file holds anything that looks like a real credential.
    const words = `Use gh${"p_"}${"aBcDeFgHiJkLmNoPqRsTuVwXyZ0123"} for the upload.`;
    await page.getByRole("radio", { name: "One agent" }).check();
    await page.getByRole("combobox", { name: "Agent", exact: true }).selectOption("iris");
    await page.getByRole("textbox", { name: "Message" }).fill(words);
    await page.getByRole("button", { name: "Review and send" }).click();
    const dialog = page.getByRole("dialog", { name: "Send this instruction" });
    await expect(dialog.getByRole("group", { name: "This message looks like it holds a secret" })).toContainText("a GitHub token");
    const confirm = dialog.getByRole("button", { name: "Send to Iris" });
    await expect(confirm).toHaveAttribute("aria-disabled", "true");
    await sound(page);
    await look(page, `${design}-secret`);
    await dialog.getByRole("checkbox", { name: /^Send exactly this message to Iris/ }).check();
    await sound(page);
    await look(page, `${design}-secret-full`, true);
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    const sent = page.getByRole("article").filter({ hasText: words });
    await expect(sent).toContainText("You confirmed that it should be sent.");
    await sound(page);
    await look(page, `${design}-secret-thread`, true);
    await goTo(page, "History");
    await expect(page.getByRole("listitem").filter({ hasText: words })).toContainText("The operator was warned and confirmed that it should be sent.");
    await sound(page);
    await look(page, `${design}-secret-history`);
    expect(seen).toEqual({ problems: [], outside: [] });
  });

  test("one chat wakes, one waits, and a refused wake says why", async ({ page }) => {
    await open(page, design, "Overview", scenario);
    const chats = page.getByRole("region", { name: "Chats that joined" });
    await expect(chats.getByRole("listitem").filter({ hasText: "Iris" })).toContainText("Wakes");
    await expect(chats.getByRole("listitem").filter({ hasText: "Sable" })).toContainText("1 message waits, the oldest from 12 min ago");
    await sound(page);
    await look(page, `${design}-overview`);
    await chats.scrollIntoViewIfNeeded();
    await look(page, `${design}-overview-chats`);

    await simulate(page, /^Send a message from Sable to Iris/);
    await goTo(page, "Messages");
    await page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: /^Iris/ }).click();
    const text = page.getByRole("article").filter({ hasText: "I finished my part" });
    await expect(text).toContainText("Sable");
    await expect(text).toContainText("to Iris");
    await expect(text).toContainText("Delivered");

    await simulate(page, /^Use up the wake-ups of Iris/);
    await expect(page.getByRole("article").last()).toContainText("Waiting to be sent");
    await expect(page.getByRole("article").last()).toContainText("It waits until this agent looks for its messages.");
    await sound(page);
    await look(page, `${design}-messages`);
    await goTo(page, "Agents");
    await page.getByRole("button", { name: /^Iris/ }).first().click();
    const detail = page.getByRole("region", { name: "Details of Iris" });
    await expect(detail).toContainText("On request");
    await expect(detail).toContainText("Not woken for messages of agents: It had 30 wake-ups in the last hour, which is its wake limit.");
    await expect(detail.getByRole("list", { name: "Wake-ups of Iris by day" })).toContainText("14 Sept 30 wake-ups: 30 read, 1 refused");
    await sound(page);
    await look(page, `${design}-refused`, true);
    // One that is not read twice in a row, and one that reached a low limit.
    for (const [name, why] of [["Sable", "Cannot be woken: This chat did not read its last two wake-ups."], ["Flint", "Not woken for messages of agents: It had 2 wake-ups in the last hour"]] as const) {
      await page.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
      await expect(page.getByRole("region", { name: `Details of ${name}` })).toContainText(why);
      await expect(page.getByRole("list", { name: `Wake-ups of ${name} by day` })).toContainText(/2 wake-ups: 2 (not read within an hour|read), 1 refused/);
      await sound(page);
      await look(page, `${design}-${name.toLowerCase()}`, true);
    }
    await goTo(page, "History");
    await expect(page.getByText(/Wake-up refused$/).first()).toBeVisible();
    await expect(page.getByText(/^Iris: Asked for a turn through the Claude Code plugin\./).first()).toBeVisible();
    await sound(page);
    await look(page, `${design}-history`, true);
  });

  test("names the folder of a chat that keeps a program from being started, and removes it after a warning", async ({ page }) => {
    await open(page, design, "Agents", scenario);
    const panel = page.getByRole("region", { name: "Waking and chains" });
    const folders = panel.getByRole("list", { name: "Folders of chats that keep a program from being started" });
    await expect(folders).toContainText("Fern said it worked here.");
    await folders.scrollIntoViewIfNeeded();
    await sound(page);
    await look(page, `${design}-folder`);
    await folders.getByRole("button", { name: "Remove the folder /work/old-tools" }).click();
    const dialog = page.getByRole("dialog", { name: "Remove a folder of a chat" });
    await expect(dialog).toContainText("Look at the program first.");
    await sound(page);
    await look(page, `${design}-folder-remove`);
    await dialog.getByRole("button", { name: "Remove the folder" }).click();
    await expect(folders).toHaveCount(0);
    await expect(panel).not.toContainText("Not started now.");
  });

  test("changes waking and the limit of a chain, and shows a chain that ended", async ({ page }) => {
    await open(page, design, "Agents", scenario);
    await page.getByRole("button", { name: /^Iris/ }).first().click();
    const detail = page.getByRole("region", { name: "Details of Iris" });
    await detail.getByRole("button", { name: "Change waking" }).click();
    const waking = page.getByRole("dialog", { name: "Change waking of Iris" });
    await waking.getByLabel(/Most wake-ups in one hour/).fill("900");
    await waking.getByRole("button", { name: "Save waking" }).click();
    // The service decides, the page only shows its answer.
    await expect(waking.getByRole("alert")).toContainText("Choose at most 120 wake-ups an hour.");
    // Off depends on no number, so the refused one does not matter any more.
    await waking.getByRole("checkbox").uncheck();
    await look(page, `${design}-waking`);
    await waking.getByRole("button", { name: "Save waking" }).click();
    await expect(detail).toContainText("Cannot be woken: You turned waking off for this agent.");

    const panel = page.getByRole("region", { name: "Waking and chains" });
    await panel.getByRole("button", { name: "Change the limit" }).click();
    const limit = page.getByRole("dialog", { name: "Change the limit of a chain" });
    await limit.getByLabel(/Most messages in a row/).fill("1");
    await limit.getByRole("button", { name: "Save the limit" }).click();
    await expect(panel).toContainText("1 message in a row");
    await simulate(page, /^Send a message from Sable to Iris/);
    await simulate(page, /^Ask Iris to look/);
    await simulate(page, /^Send a message from Iris to Sable/);
    await expect(panel).toContainText("A message from Iris to Sable was refused");
    await look(page, `${design}-chain`, true);
    await panel.getByRole("button", { name: "Turn waking off for all" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Turn waking off" }).click();
    await expect(panel).toContainText("Off for the whole workspace");
    // That action did not start the chain again. Only this button does here.
    await expect(panel).toContainText("A message from Iris to Sable was refused");
    await panel.getByRole("button", { name: "Let them go on" }).click();
    const again = page.getByRole("dialog", { name: "Let agents go on writing" });
    await look(page, `${design}-go-on`);
    await again.getByRole("button", { name: "Let them go on" }).click();
    await expect(panel).not.toContainText("was refused");
    await expect(page.locator("#content")).toBeFocused();
  });

  test("changes how long a text may wait and how many one agent may write, and says what each costs", async ({ page }) => {
    const seen = watch(page);
    await open(page, design, "Agents", scenario);
    const panel = page.getByRole("region", { name: "Waking and chains" });
    await expect(panel).toContainText("A message that still waits fails two hours after it was written");
    await panel.getByRole("button", { name: "Change the waiting time" }).click();
    const wait = page.getByRole("dialog", { name: "Change how long messages may wait" });
    const hours = wait.getByLabel(/^Hours that a message may wait/);
    await hours.fill("49");
    await wait.getByRole("button", { name: "Save the time" }).click();
    await expect(wait.getByRole("alert")).toContainText("Choose at most 48 hours.");
    await hours.fill("1");
    await expect(wait.getByRole("status")).toContainText("1 waiting message fails when you save this.");
    await sound(page);
    await look(page, `${design}-wait`, true);
    await wait.getByRole("button", { name: "Save, and let older messages fail" }).click();
    await expect(wait).toHaveCount(0);
    await expect(panel).toContainText("A message that still waits fails one hour after it was written");
    await panel.getByRole("button", { name: "Change the number" }).click();
    const number = page.getByRole("dialog", { name: "Change how many messages one agent may write" });
    await number.getByLabel(/^Most messages of one agent/).fill("2000");
    await expect(number.getByRole("status")).toContainText("Each message can cost a turn of your subscription.");
    await sound(page);
    await look(page, `${design}-number`, true);
    await number.getByRole("button", { name: "Save the number" }).click();
    await expect(panel).toContainText("2000 messages to agents, and as many to you");
    await panel.getByRole("button", { name: "Change the limit" }).click();
    const chain = page.getByRole("dialog", { name: "Change the limit of a chain" });
    await chain.getByLabel(/^Most messages in a row/).fill("500");
    await expect(chain.getByRole("status")).toContainText("Agents can then write 500 messages to each other in a row without you.");
    await chain.getByRole("button", { name: "Save the limit" }).click();
    await expect(panel).toContainText("500 messages in a row");
    await sound(page);
    await look(page, `${design}-limits-raised`, true);
    await goTo(page, "History");
    await expect(page.getByText(/^A message that waits fails after 1 hour\. 1 waiting message failed because of this\./).first()).toBeVisible();
    expect(seen).toEqual({ problems: [], outside: [] });
  });

  test("lets agents work without the operator for some hours, and shows it until it ends", async ({ page }) => {
    const seen = watch(page);
    await open(page, design, "Agents", scenario);
    const panel = page.getByRole("region", { name: "Waking and chains" });
    await expect(panel).toContainText("Off. A chain stops after 50 messages.");
    await panel.getByRole("button", { name: "Let them work until …" }).click();
    const dialog = page.getByRole("dialog", { name: "Let agents work without you" });
    const hours = dialog.getByLabel(/^Hours from now/);
    await hours.fill("25");
    await dialog.getByRole("button", { name: "Let them work", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("Choose at most 24 hours.");
    await hours.fill("8");
    await sound(page);
    await look(page, `${design}-window`, true);
    await dialog.getByRole("button", { name: /^Let them work until/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(panel).toContainText("No chain is stopped.");
    await sound(page);
    await look(page, `${design}-window-runs`, true);
    await goTo(page, "Overview");
    await expect(page.getByRole("region", { name: "Chats that joined" })).toContainText("Agents may work without you until");
    await sound(page);
    await look(page, `${design}-overview-window`, true);
    await page.getByRole("button", { name: "Freeze all" }).first().click();
    await expect(page.getByRole("dialog")).toContainText("The time in which agents may work without you ends.");
    await page.keyboard.press("Escape");
    await goTo(page, "Agents");
    await panel.getByRole("button", { name: "End it now" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "End it now" }).click();
    await expect(panel).toContainText("Off. A chain stops after 50 messages.");
    await goTo(page, "History");
    await expect(page.getByText(/^Agents may write to each other without the limit of a chain for 8 hours\./).first()).toBeVisible();
    expect(seen).toEqual({ problems: [], outside: [] });
  });

  test("the total of the workspace stops all chats, says until when, and is changed here", async ({ page }) => {
    await open(page, design, "Agents", scenario);
    const panel = page.getByRole("region", { name: "Waking and chains" });
    await expect(panel).toContainText("The whole workspace had 3 of its 100 wake-ups in the last hour");
    await expect(panel).toContainText("Found in the Codex extension of VS Code. Version 0.180.0.");
    await simulate(page, /^Use up the wake-ups of the workspace/);
    await simulate(page, /^Send a message from Sable to Iris/);
    await expect(panel).toContainText(/reached its total of wake-ups for this hour\..* There is room again at \d\d:\d\d\. Your own message still wakes its chat/);
    await page.getByRole("button", { name: /^Iris/ }).first().click();
    const detail = page.getByRole("region", { name: "Details of Iris" });
    await expect(detail).toContainText(/No wake-up for a message of an agent now: The whole workspace had 100 wake-ups in the last hour, and its limit is 100\./);
    await sound(page);
    await look(page, `${design}-total`, true);
    await goTo(page, "Messages");
    await page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: /^Iris/ }).click();
    await expect(page.getByRole("article").last()).toContainText("The whole workspace had 100 wake-ups in the last hour");
    await sound(page);
    await look(page, `${design}-total-messages`);
    await goTo(page, "Agents");
    await panel.getByRole("button", { name: "Change the total" }).click();
    const dialog = page.getByRole("dialog", { name: "Change the total of wake-ups" });
    const field = dialog.getByLabel(/Most wake-ups in one hour, all agents together/);
    await field.fill("9000");
    await expect(dialog).toContainText("This total stops nothing now");
    await dialog.getByRole("button", { name: "Save the total" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Choose at most 600 wake-ups an hour for the whole workspace.");
    await field.fill("110");
    await sound(page);
    await look(page, `${design}-total-dialog`);
    await dialog.getByRole("button", { name: "Save the total" }).click();
    await expect(dialog).toHaveCount(0);
    // There is room now, so the text that waited wakes its chat.
    await expect(panel).toContainText("The whole workspace had 101 of its 110 wake-ups in the last hour");
    await expect(panel).not.toContainText("reached its total of wake-ups");
  });

  test("a chat that looks at a limit gets texts once in the time that is set here", async ({ page }) => {
    await open(page, design, "Agents", scenario);
    const panel = page.getByRole("region", { name: "Waking and chains" });
    await expect(panel).toContainText("Once in 10 minutes for each chat");
    await simulate(page, /^Use up the wake-ups of the workspace/);
    for (const [count, waits] of [["101", "None"], ["101", "1 message"]] as const) {
      await simulate(page, /^Send a message from Sable to Iris/);
      await simulate(page, /^Ask Iris to look/);
      await expect(panel).toContainText(`The whole workspace had ${count} of its 100 wake-ups`);
      await page.getByRole("button", { name: /^Iris/ }).first().click();
      if (waits !== "None") await expect(page.getByRole("list", { name: "Messages that wait for Iris" })).toBeVisible();
      else await expect(page.getByRole("list", { name: "Messages that wait for Iris" })).toHaveCount(0);
    }
    await panel.getByRole("button", { name: "Change the time" }).click();
    const dialog = page.getByRole("dialog", { name: "Change the time between looks" });
    const field = dialog.getByLabel(/Minutes between two looks at a limit/);
    await field.fill("61");
    await dialog.getByRole("button", { name: "Save the time" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Choose 5 to 60 minutes between two looks at a limit.");
    await field.fill("30");
    await expect(dialog).toContainText("at most 2 extra times an hour");
    await sound(page);
    await look(page, `${design}-hold-dialog`);
    await dialog.getByRole("button", { name: "Save the time" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(panel).toContainText("Once in 30 minutes for each chat");
    await sound(page);
    await look(page, `${design}-hold`, true);
  });

  test("tells the limits apart, and what the orchestrator has to read", async ({ page }) => {
    await open(page, design, "Agents", scenario);
    const panel = page.getByRole("region", { name: "Waking and chains" });
    await expect(panel).toContainText("200 messages to agents, and as many to you");
    await simulate(page, /^Let Sable write to you too often/);
    await simulate(page, /^Fill the unread copies of Iris/);
    await expect(panel).toContainText("A message from Sable to you was refused");
    await expect(panel).toContainText("It wrote 200 messages to you since you last took part.");
    await sound(page);
    await look(page, `${design}-limits`, true);
    await goTo(page, "Overview");
    await page.getByRole("region", { name: "Chats that joined" }).scrollIntoViewIfNeeded();
    await sound(page);
    await look(page, `${design}-overview-limits`, true);
    await goTo(page, "Agents");
    await panel.getByRole("button", { name: "Let them go on" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Let them go on" }).click();
    await expect(panel).toContainText("Too many unread copies wait for Iris.");
    await expect(panel.getByRole("button", { name: "Let them go on" })).toHaveCount(0);
    await simulate(page, /^Ask Iris to look/);
    await expect(panel).not.toContainText("unread copies wait for Iris");
    await page.getByRole("button", { name: /^Sable/ }).first().click();
    await expect(page.getByRole("region", { name: "Details of Sable" })).toContainText("2 messages of other agents failed");
    await page.getByRole("button", { name: /^Moss/ }).first().click();
    await expect(page.getByRole("region", { name: "Details of Moss" })).toContainText("Another agent names the same Codex chat");
    await sound(page);
    await look(page, `${design}-shared`, true);
  });

  test("a long folder name stays in its place", async ({ page }) => {
    // A folder may have 1,024 characters, and one part of a path has no place to break.
    await page.route("**/*", async route => {
      const answer = await route.fetch();
      const body = await answer.text();
      await route.fulfill({ response: answer, body: body.replaceAll("/work/map-tools", `/work/${"m".repeat(950)}`) });
    });
    await open(page, design, "Agents", scenario);
    const panel = page.getByRole("region", { name: "Clients without a working session" });
    const outside = (selector: string) => page.locator(selector).evaluateAll(all => all.filter(item => {
      const frame = item.closest(".agent-panel, .dialog")!.getBoundingClientRect();
      return item.getBoundingClientRect().right > frame.right + 1;
    }).length);
    await expect(panel).toContainText("mmmmmm");
    expect(await outside(".agent-claims code")).toBe(0);
    await panel.getByRole("button", { name: /^Start a working session/ }).click();
    const dialog = page.getByRole("dialog");
    expect(await outside(".dialog code")).toBe(0);
    await dialog.getByLabel("Name").fill("Juniper");
    await dialog.getByRole("button", { name: "Start working session" }).click();
    await page.getByRole("button", { name: /^Juniper/ }).first().click();
    await expect(page.getByRole("region", { name: "Details of Juniper" })).toContainText("mmmmmm");
    expect(await outside(".agent-detail code")).toBe(0);
  });

  test("Approvals says what a limit does for text", async ({ page }) => {
    await open(page, design, "Approvals", scenario);
    const heading = page.getByRole("heading", { name: "Role communication limits" });
    await heading.scrollIntoViewIfNeeded();
    await expect(page.getByText("For messages between two agents, a limit is also the permission.")).toBeVisible();
    await page.getByLabel("From role").selectOption("reviewer");
    await expect(page.getByText("Tier A refuses messages between agents. For messages choose tier B or C.")).toBeVisible();
    await sound(page);
    await look(page, `${design}-approvals-tier-a`, true);
    await page.getByRole("combobox", { name: "Limit", exact: true }).selectOption("B");
    await sound(page);
    await look(page, `${design}-approvals`, true);
    await page.getByRole("button", { name: "Add limit" }).click();
    await expect(page.getByRole("dialog")).toContainText("The way back needs a limit of its own.");
    await sound(page);
    await look(page, `${design}-limit`);
  });

  test("freeze and resume say what happens to texts and wakes", async ({ page }) => {
    await open(page, design, "Approvals", scenario);
    await page.getByRole("button", { name: "Freeze all" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Messages and wake-ups stop too.");
    await sound(page);
    await look(page, `${design}-freeze`);
    await dialog.getByRole("button", { name: "Freeze all" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: "Resume work" }).first().click();
    await expect(dialog).toContainText(/Waiting now: .*for Flint/);
    await sound(page);
    await look(page, `${design}-resume`);
  });

  test("shows chats of other paired computers, and what this computer cannot do for them", async ({ page }) => {
    const seen = watch(page);
    await open(page, design, "Overview", "Paired computers");
    const chats = page.getByRole("region", { name: "Chats that joined" });
    await expect(chats.getByRole("listitem").filter({ hasText: "Heron" }).filter({ hasText: "On another computer" })).toContainText("Build laptop");
    await expect(chats).toContainText("Another computer says so.");
    await sound(page);
    await look(page, `${design}-paired-overview`);
    await chats.scrollIntoViewIfNeeded();
    await look(page, `${design}-paired-overview-chats`, true);

    await goTo(page, "Agents");
    await page.getByRole("button", { name: /^Heron/ }).first().click();
    const detail = page.getByRole("region", { name: "Details of Heron" });
    await expect(detail).toContainText("Build laptop says it is Claude Code 2.1.357");
    await expect(detail).toContainText("Only Build laptop can wake it");
    await expect(detail).toContainText("Only messages of this computer.");
    await sound(page);
    await look(page, `${design}-paired-agents`, true);

    const client = page.getByRole("region", { name: "Clients without a working session" });
    await expect(client).toContainText("Design PC says it works in a folder named website");
    await client.getByRole("button", { name: /^Start a working session/ }).click();
    const dialog = page.getByRole("dialog", { name: "Start a working session" });
    await dialog.getByLabel("Name").fill("Linden");
    await dialog.getByLabel("Role").selectOption("orchestrator");
    await expect(dialog.getByRole("checkbox", { name: /Wake/ })).toHaveCount(0);
    await expect(dialog).toContainText("Linden starts as supporting orchestrator.");
    await dialog.getByRole("checkbox", { name: "Builders" }).check();
    await expect(dialog).toContainText("These limits count on this computer only.");
    await sound(page);
    await look(page, `${design}-paired-grant`, true);
    await dialog.getByRole("button", { name: "Start working session" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: /^Linden/ }).first().click();
    const linden = page.getByRole("region", { name: "Details of Linden" });
    await expect(linden.getByRole("button", { name: "Make primary orchestrator" })).toHaveAccessibleDescription(/can only be a supporting orchestrator/);
    await linden.getByRole("button", { name: "Change role or position" }).click();
    const role = page.getByRole("dialog", { name: "Change the role of Linden" });
    await expect(role.getByLabel(/^Position/).getByRole("option")).toHaveText(["Supporting"]);
    await sound(page);
    await look(page, `${design}-paired-role`);
    await role.getByLabel("Role").selectOption("builder");
    await expect(role.getByLabel(/^Position/).getByRole("option")).toHaveText(["Supporting"]);
    await role.getByLabel("Role").selectOption("reviewer");
    await role.getByLabel(/^Position/).selectOption("primary");
    await expect(role).toContainText("Messages that agents write to the role reviewer go to this chat on Design PC.");
    await sound(page);
    await look(page, `${design}-paired-reviewer`);
    await role.getByRole("button", { name: "Keep as is" }).click();

    // Its own computer does not list the old chat any more.
    await page.getByRole("button", { name: /^Moss/ }).first().click();
    const moss = page.getByRole("region", { name: "Details of Moss" });
    await expect(moss).toContainText("Design PC does not list this chat any more");
    await sound(page);
    await look(page, `${design}-paired-unlisted`, true);
    await moss.getByRole("button", { name: "Revoke the working session of Moss" }).click();
    const revoke = page.getByRole("dialog", { name: "Revoke the working session of Moss" });
    await expect(revoke).toContainText("It does not come back under this name.");
    await sound(page);
    await look(page, `${design}-paired-revoke`);
    await revoke.getByRole("button", { name: "Revoke working session" }).click();
    await expect(revoke).toHaveCount(0);
    // It has no open task, so it is not on the list any more.
    await expect(moss).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Moss/ })).toHaveCount(0);

    // The service forgets what a computer said once it is away.
    await simulate(page, /^Disconnect Build laptop/);
    await page.getByRole("button", { name: /^Heron/ }).first().click();
    await expect(detail).toContainText("Build laptop says nothing about it now");
    await expect(detail).toContainText("Then revoke this working session in Machines.");
    await sound(page);
    await look(page, `${design}-paired-away`, true);
    await page.getByRole("button", { name: "Add an agent" }).click();
    const add = page.getByRole("dialog", { name: "Add an agent" });
    await add.getByRole("list", { name: "A chat on another paired computer" }).scrollIntoViewIfNeeded();
    await sound(page);
    await look(page, `${design}-paired-add`);
    await add.getByRole("button", { name: "Close" }).click();
    await goTo(page, "Machines");
    await sound(page);
    await look(page, `${design}-paired-machines`, true);
    expect(seen).toEqual({ problems: [], outside: [] });
  });

  test("shows a computer that is marked as the operator's own, and what the mark allows", async ({ page }) => {
    const seen = watch(page);
    await open(page, design, "Overview", "Your own computers");
    const chats = page.getByRole("region", { name: "Chats that joined" });
    await expect(chats.getByRole("listitem").filter({ hasText: "Heron" }).filter({ hasText: "On your other computer" })).toContainText("Build laptop");
    await chats.scrollIntoViewIfNeeded();
    await sound(page);
    await look(page, `${design}-own-overview`, true);

    await goTo(page, "Machines");
    await page.getByRole("button", { name: "Design PC", exact: true }).click();
    await expect(page.getByText("Marked there only").first()).toBeVisible();
    await sound(page);
    await look(page, `${design}-own-machines`, true);
    await page.getByRole("button", { name: "Mark Design PC as my own computer" }).click();
    const mark = page.getByRole("dialog", { name: "Mark Design PC as your own computer" });
    await expect(mark).toContainText("Whoever takes over Design PC can then do this here");
    await sound(page);
    await look(page, `${design}-own-mark`);
    await mark.getByRole("checkbox").check();
    await mark.getByRole("button", { name: "Mark as my own" }).click();
    await expect(mark).toHaveCount(0);

    await goTo(page, "Agents");
    // The chat that waited has a session on the Design PC, so it is an agent here.
    await page.getByRole("button", { name: /^Linden/ }).first().click();
    const linden = page.getByRole("region", { name: "Details of Linden" });
    await expect(linden).toContainText("It comes from Design PC.");
    await expect(linden).toContainText("You can write to it from this page");
    await sound(page);
    await look(page, `${design}-own-agent`, true);
    await page.getByRole("button", { name: "Change how often" }).click();
    const often = page.getByRole("dialog", { name: "Your messages from your other computers" });
    await often.getByRole("checkbox", { name: "No limit" }).check();
    await expect(often).toContainText("Without a limit");
    await sound(page);
    await look(page, `${design}-own-restarts`);
    await often.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("let stopped chains go on and wake chats past the limits on wake-ups every time, without a limit")).toBeVisible();

    await goTo(page, "Messages");
    await page.getByRole("navigation", { name: "Conversations" }).getByRole("button", { name: /^Iris/ }).click();
    await expect(page.getByRole("article", { name: "Human instruction from You, on Build laptop" })).toBeVisible();
    await page.getByRole("combobox", { name: "Agent", exact: true }).selectOption("heron");
    await page.getByRole("textbox", { name: "Message" }).fill("Which levels are they?");
    await page.getByRole("button", { name: "Review and send" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Send to Heron" }).click();
    await expect(page.getByText("Which levels are they?").first()).toBeVisible();
    await sound(page);
    await look(page, `${design}-own-messages`, true);

    await goTo(page, "Machines");
    await page.getByRole("button", { name: "Design PC", exact: true }).click();
    await page.getByRole("button", { name: "Remove the mark of Design PC as my own computer" }).click();
    const remove = page.getByRole("dialog", { name: "Design PC is not my own computer any more" });
    await expect(remove).toContainText("Linden");
    await sound(page);
    await look(page, `${design}-own-remove`);
    await remove.getByRole("button", { name: "Remove the mark" }).click();
    await expect(page.getByText("Is this your own computer?").locator("..")).toContainText("Not marked.");
    expect(seen).toEqual({ problems: [], outside: [] });
  });

  test("hands a task to a builder of an own computer, and says what does not cross", async ({ page }) => {
    const seen = watch(page);
    await open(page, design, "Agents", "Your own computers");
    await page.getByRole("button", { name: /^Flint/ }).first().click();
    await expect(page.getByRole("region", { name: "Details of Flint" })).toContainText("It owns 2 open tasks of Build laptop, 1 of them running.");
    await sound(page);
    await look(page, `${design}-own-works-there`, true);

    await goTo(page, "Machines");
    await page.getByRole("button", { name: "Design PC", exact: true }).click();
    await page.getByRole("button", { name: "Mark Design PC as my own computer" }).click();
    const mark = page.getByRole("dialog", { name: "Mark Design PC as your own computer" });
    await expect(mark).toContainText("Each computer reserves files only for its own tasks");
    await mark.getByRole("checkbox").check();
    await mark.getByRole("button", { name: "Mark as my own" }).click();
    await expect(mark).toHaveCount(0);

    await goTo(page, "Agents");
    await page.getByRole("button", { name: /^Linden/ }).first().click();
    await page.getByRole("region", { name: "Details of Linden" }).getByRole("button", { name: "Hand a task to Linden" }).click();
    const hand = page.getByRole("dialog", { name: "Hand a task to Linden" });
    await expect(hand.getByLabel(/^Task/).locator("option[value=launch-page]")).toHaveCount(0);
    await hand.getByLabel(/^Task/).selectOption("compass-icons");
    await expect(hand).toContainText("Linden works on Design PC. No files go to Design PC with a task.");
    await hand.getByLabel("What you checked before handing over").fill("Read the notes of Flint.");
    await sound(page);
    await look(page, `${design}-own-hand-over`, true);
    await hand.getByRole("button", { name: "Hand over to Linden" }).click();
    await expect(hand).toHaveCount(0);
    await goTo(page, "Tasks");
    await expect(page.getByText("Linden on Design PC").first()).toBeVisible();
    await sound(page);
    await look(page, `${design}-own-task`, true);
    expect(seen).toEqual({ problems: [], outside: [] });
  });

  test("asks whether a chat of this computer stays here only", async ({ page }) => {
    await open(page, design, "Agents", "Joined chats");
    await page.getByRole("button", { name: /^Start a working session for client/ }).click();
    const dialog = page.getByRole("dialog", { name: "Start a working session" });
    await dialog.getByRole("checkbox", { name: "Keep this chat on this computer only" }).check();
    await expect(dialog).toContainText("No other computer is told of this chat");
    await sound(page);
    await look(page, `${design}-own-keep`, true);
  });

  test("ticks the box again for a chat that was kept, and refuses the name of the operator", async ({ page }) => {
    await open(page, design, "Machines", "Your own computers");
    await page.getByRole("button", { name: "Revoke the working session of Wren" }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Revoke working session" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await goTo(page, "Agents");
    await page.getByRole("button", { name: /^Start a working session for client wren/ }).click();
    const dialog = page.getByRole("dialog", { name: "Start a working session" });
    await expect(dialog.getByRole("checkbox", { name: "Keep this chat on this computer only" })).toBeChecked();
    await expect(dialog).toContainText("It is ticked because you kept this chat");
    await dialog.getByLabel("Name").fill("The operator");
    await expect(dialog).toContainText("This one could be read as you, the operator.");
    await sound(page);
    await look(page, `${design}-own-kept`, true);
  });
});
