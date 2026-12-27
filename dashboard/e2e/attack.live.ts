// The attack run of AR11 in Chromium: a relay that is hostile, between the real page and the real service.
// The page must never say that something was done that was not, never show an old view as the view of
// now, and nothing may happen twice. See attack.config.ts for how to run it.
import type { Page } from "@playwright/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { addPhone, button, connection, deeds, expect, goTo, honest, once, test, through, type Kit, type Way } from "./support/attack-kit";

const online = (page: Page) => expect(connection(page)).toHaveAttribute("data-state", "online", { timeout: 90_000 });
const count = async ({ programs }: Pick<Kit, "programs">, title: string) => (await programs.tell("view")).tasks.filter(task => task.title === title).length;
const form = (page: Page) => page.getByRole("form", { name: "New task" });
const doubt = (page: Page) => form(page).getByRole("button", { name: "Retry same request" });
// All but the last click. That one sends it.
async function draft(page: Page, title: string) {
  await goTo(page, "Tasks");
  await button(page, "New task").click();
  await form(page).getByLabel("Title").fill(title);
  await form(page).getByLabel("Instruction").fill("Look at it.");
  await button(form(page), "Review and create").click();
}
const send = (page: Page) => button(page.getByRole("dialog"), "Create task").click();
async function create(page: Page, title: string) {
  await draft(page, title);
  await send(page);
}

test("a relay that listens reads no name, no text, no key and no proof", async ({ programs, machine, phone, wire }) => {
  await machine.setUpAndTurnOn();
  const { page, passkey, link } = await addPhone({ machine, phone });
  await create(page, "A made-up title");
  await expect.poll(() => count({ programs }, "A made-up title")).toBe(1);
  await goTo(page, "Approvals");
  await page.getByRole("button", { name: /Start push work for “Publish the harbour map”/ }).click();
  await button(page, "Approve").click();
  await page.getByRole("dialog").getByLabel("What you checked").fill("I looked at it.");
  await button(page.getByRole("dialog"), "Approve").click();
  await expect(page.getByText("Confirmed by the service.")).toBeVisible();
  const { tasks, agents } = await programs.tell("view"), [credential] = await passkey.list();
  const secrets = ["Practice", "snapshot", "intent", "The phone", "I looked at it", ...tasks.map(({ title }) => title), ...agents.map(({ name }) => name), new URL(link).hash.slice(7, 60)];
  const bytes = [Buffer.from(credential!.credentialId, "base64"), Buffer.from(new URL(link).hash.slice(7), "base64url").subarray(65), ...secrets.map(text => Buffer.from(text))];
  expect(wire.seen.length).toBeGreaterThan(10);
  for (const { word } of wire.seen) for (const secret of bytes) expect(word.includes(secret), secret.toString("latin1").slice(0, 20)).toBe(false);
});

for (const way of ["up", "down"] as const) for (const deed of deeds) {
  const [from, what] = [way === "up" ? "from the phone" : "from the service", { change: "with one changed bit", repeat: "sent twice", swap: "in another order", drop: "lost" }[deed]];
  test(`a message ${from} ${what} makes the page say nothing that is not so`, async ({ programs, machine, phone, wire }) => {
    await machine.setUpAndTurnOn();
    const { page } = await addPhone({ machine, phone }), title = `Look at the ${way} ${deed}`, lines = wire.lines;
    // Only now, so that it meets the task and not a word before it.
    const evil = once(deed);
    await draft(page, title);
    wire[way] = evil.way;
    await send(page);
    await expect.poll(evil.done, { timeout: 40_000 }).toBe(true);
    // The page either says that it is done, or that nobody knows, or that nothing was sent.
    const done = page.getByRole("region", { name: `Task: ${title}` });
    await expect(done.or(doubt(page)).or(form(page).getByText("Nothing was sent.")).first()).toBeVisible({ timeout: 60_000 });
    const said = await done.isVisible() ? "done" : await doubt(page).isVisible() ? "unknown" : "not sent";
    if (said === "done") expect(await count({ programs }, title)).toBe(1);
    if (said === "not sent") expect(await count({ programs }, title)).toBe(0);
    // The seal is broken, so there is another connection, and what the page shows then is so.
    await expect.poll(() => wire.lines, { timeout: 60_000 }).toBeGreaterThan(lines);
    await online(page);
    test.info().annotations.push({ type: "said", description: `${way} ${deed}: ${said}, ${await count({ programs }, title)} there before a retry` });
    if (await doubt(page).isVisible()) {
      await doubt(page).click();
      await expect(done).toBeVisible({ timeout: 30_000 });
    }
    expect(await count({ programs }, title)).toBe(said === "not sent" ? 0 : 1);
  });
}

for (const way of ["up", "down"] as const) {
  test(`a “Freeze all” ${way === "up" ? "that gets lost" : "whose answer gets lost"} is not told as done`, async ({ programs, machine, phone, wire }) => {
    await machine.setUpAndTurnOn();
    const { page } = await addPhone({ machine, phone });
    await goTo(page, "Approvals");
    wire[way] = () => {};
    await button(page, "Freeze all").first().click();
    await button(page.getByRole("dialog"), "Freeze all").click();
    // It names the machine, where the operator can still do it.
    await expect(page.getByText(/Not confirmed\. Use the computer that runs AgentRelay if you can\./).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Dispatch is running/)).toBeAttached();
    expect((await programs.tell("view")).frozen).toBe(way === "down");
    wire[way] = honest;
    // Until its next word from the service the page may still call the old view live, for a minute at most.
    await expect(page.getByText(way === "down" ? /Dispatch is frozen/ : /Dispatch is running/)).toBeAttached({ timeout: 90_000 });
    await online(page);
  });
}

// What the relay lets the phone see, a moment longer than the page may believe it.
test("a view that the relay holds back is not the view of now for longer than a minute", async ({ programs, machine, phone, wire }) => {
  await machine.setUpAndTurnOn();
  const { page } = await addPhone({ machine, phone }, page => page.clock.install());
  await goTo(page, "Approvals");
  wire.down = () => {};
  await through(machine.page, "Freeze all", "Freeze all");
  expect((await programs.tell("view")).frozen).toBe(true);
  // The page cannot know it yet.
  await expect(page.getByText(/Dispatch is running/)).toBeVisible();
  await expect(connection(page)).toHaveAttribute("data-state", "online");
  // In steps, so that the page goes on sending its beats. After a sleep of a minute another rule ends the line too.
  for (let i = 0; i < 4; i++) {
    await expect(connection(page)).toHaveAttribute("data-state", "online");
    await page.clock.fastForward(15_000);
    await page.waitForTimeout(300);
  }
  await page.clock.fastForward(1_000);
  await expect(connection(page)).not.toHaveAttribute("data-state", "online", { timeout: 2_000 });
  await expect(page.getByText("Old data.")).toBeVisible();
  await expect(button(page, "Freeze all").first()).toBeDisabled();
  // As long as nothing comes it stays so, whatever new connection there is.
  for (let i = 0; i < 6; i++) {
    await page.clock.fastForward(30_000);
    await expect(connection(page)).not.toHaveAttribute("data-state", "online");
  }
  wire.down = honest;
  for (let i = 0; i < 40 && await connection(page).getAttribute("data-state") !== "online"; i++) {
    await page.clock.fastForward(5_000);
    await page.waitForTimeout(250);
  }
  await online(page);
  await expect(page.getByText("Old data.")).toHaveCount(0);
  await expect(page.getByText(/Dispatch is frozen/)).toBeVisible();
});

test("an action that the relay holds back runs once, or not at all when it comes too late", async ({ programs, machine, phone, wire }) => {
  await machine.setUpAndTurnOn();
  const { page } = await addPhone({ machine, phone });
  // Everything from the phone waits, in its order.
  const held: (() => void)[] = [];
  const hold: Way = (word, pass) => { held.push(() => pass(word)); };
  const release = () => { wire.up = honest; for (const pass of held.splice(0)) pass(); };
  wire.up = hold;
  await create(page, "Late, but in time");
  await page.waitForTimeout(8_000);
  expect(await count({ programs }, "Late, but in time")).toBe(0);
  await expect(page.getByRole("region", { name: "Task: Late, but in time" })).toHaveCount(0);
  release();
  await expect(page.getByRole("region", { name: "Task: Late, but in time" })).toBeVisible();
  expect(await count({ programs }, "Late, but in time")).toBe(1);

  // More than a minute. This is real time, because the clock of the service counts here.
  wire.up = hold;
  await create(page, "Too late");
  await expect(doubt(page)).toBeVisible({ timeout: 40_000 });
  await expect(form(page).getByText("No answer yet about “Too late”.")).toBeVisible();
  const started = Date.now();
  while (Date.now() - started < 50_000) {
    await page.waitForTimeout(1_000);
    await expect(page.getByRole("region", { name: "Task: Too late" })).toHaveCount(0);
  }
  release();
  await online(page);
  await page.waitForTimeout(1_000);
  expect(await count({ programs }, "Too late")).toBe(0);
  await doubt(page).click();
  await expect(page.getByRole("region", { name: "Task: Too late" })).toBeVisible({ timeout: 30_000 });
  expect(await count({ programs }, "Too late")).toBe(1);
});

test("a page that slept in the background does not wake up with an old view as the view of now", async ({ programs, machine, phone, wire }) => {
  await machine.setUpAndTurnOn();
  const { page } = await addPhone({ machine, phone });
  await goTo(page, "Approvals");
  const chrome = await phone.context.newCDPSession(page);
  // Each state of the line and of the freeze that was ever on the screen together.
  await page.evaluate(() => {
    const seen = (window as unknown as { seen: string[] }).seen = [] as string[];
    const look = () => {
      const now = `${document.querySelector(".connection")?.getAttribute("data-state")} ${document.body.textContent!.includes("Dispatch is frozen") ? "frozen" : "running"}`;
      if (seen.at(-1) !== now) seen.push(now);
    };
    look();
    // Whether it really slept.
    Object.assign(window, { ticks: 0 });
    setInterval(() => { (window as unknown as { ticks: number }).ticks++; }, 1_000);
    new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  });
  // What the service sends meanwhile, the relay keeps for later.
  const held: (() => void)[] = [];
  wire.down = (word, pass) => { held.push(() => pass(word)); };
  // Stopped in its debugger. Its clocks go on, no timer runs, and it hears of nothing. The state "frozen" that
  // Chromium offers for this did not stop a page here.
  await chrome.send("Debugger.enable");
  await chrome.send("Debugger.pause");
  await through(machine.page, "Freeze all", "Freeze all");
  await machine.page.waitForTimeout(63_000);
  wire.down = honest;
  for (const pass of held.splice(0)) pass();
  await chrome.send("Debugger.resume");
  await expect(page.getByText(/Dispatch is frozen/)).toBeVisible({ timeout: 60_000 });
  await online(page);
  const { seen, ticks } = await page.evaluate(() => { const { seen, ticks } = window as unknown as { seen: string[]; ticks: number }; return { seen, ticks }; });
  expect(ticks, "it slept").toBeLessThan(30);
  test.info().annotations.push({ type: "said", description: `${ticks} ${seen.join(", ")}` });
  // Live and running only before the sleep.
  expect(seen[0]).toBe("online running");
  expect(seen.slice(1)).not.toContain("online running");
  expect(seen.at(-1)).toBe("online frozen");
  expect((await programs.tell("view")).frozen).toBe(true);
});

test("a “Revoke all” that the relay swallows is never told as done, and is sent until it is", async ({ machine, phone, wire }) => {
  await machine.setUpAndTurnOn();
  const { page } = await addPhone({ machine, phone });
  wire.up = () => {};
  await button(page, "This browser").click();
  await page.getByRole("menuitem", { name: /^Revoke all/ }).click();
  await button(page.getByRole("dialog"), "Revoke all").click();
  await expect(page.getByText("Sent, not confirmed yet").first()).toBeVisible();
  await expect(page.getByText(/Done\. Remote access has ended/)).toHaveCount(0);
  await expect(page.getByText("Not confirmed", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Remote access may still be open/).first()).toBeVisible();
  await expect(page.getByText(/Done\. Remote access has ended/)).toHaveCount(0);
  expect((await machine.read()).mode).toBe("on");
  // The relay lets it through, and keeps the answer.
  const from = wire.lines;
  wire.up = honest;
  wire.down = (word, pass, line) => { if (line <= from || wire.seen.filter(item => item.line === line && item.way === "up").length < 3) pass(word); };
  await expect.poll(async () => (await machine.read()).mode, { timeout: 90_000 }).toBe("revoked");
  await expect(page.getByText(/Done\. Remote access has ended/)).toHaveCount(0);
});

test("a whole connection that the relay plays again does nothing", async ({ programs, machine, phone, wire }) => {
  await machine.setUpAndTurnOn();
  const { page } = await addPhone({ machine, phone });
  // One of its own from the first message on.
  await page.reload();
  await online(page);
  const mine = wire.lines, title = "Only once";
  await create(page, title);
  await expect(page.getByRole("region", { name: `Task: ${title}` })).toBeVisible();
  const recorded = wire.seen.filter(({ line, way }) => line === mine && way === "up").map(({ word }) => word);
  expect(recorded.length).toBeGreaterThan(2);
  // The next connection of the page carries the words of the one before.
  let at = 0;
  wire.up = (_, pass, line) => { if (line > mine && at === 0) for (const word of recorded) { at++; pass(word); } };
  await page.reload();
  await expect.poll(() => at, { timeout: 60_000 }).toBe(recorded.length);
  await page.waitForTimeout(2_000);
  expect(await count({ programs }, title)).toBe(1);
  await expect(page.getByText("Practice workspace")).toHaveCount(0);
  // The page has its own words again on the next one.
  wire.up = honest;
  await online(page);
  expect(await count({ programs }, title)).toBe(1);
  test.info().annotations.push({ type: "said", description: `the machine: ${JSON.stringify([(await machine.read()).link, (await machine.read()).events?.map(({ event }) => event)])}` });
});

test("the real page comes with its headers, and no other page can show it", async ({ programs, machine, phone, browser }) => {
  await machine.setUpAndTurnOn();
  const page = await phone.context.newPage(), answers: { path: string; headers: Record<string, string> }[] = [];
  page.on("response", answer => { answers.push({ path: new URL(answer.url()).pathname, headers: answer.headers() }); });
  await page.goto(programs.at.page);
  await expect(page.getByRole("heading").first()).toBeVisible();
  expect(answers.length).toBeGreaterThan(2);
  for (const { path, headers } of answers) {
    expect(headers["content-security-policy"], path).toBe(`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; worker-src 'none'; connect-src ${programs.at.relayAddress}; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    expect([headers["x-frame-options"], headers["x-content-type-options"], headers["referrer-policy"]], path).toEqual(["DENY", "nosniff", "no-referrer"]);
    expect(headers["cache-control"], path).toBe(/^\/assets\/[^/]+$/.test(path) ? "private, max-age=31536000, immutable" : "no-store");
  }
  // The page itself starts no worker, so nothing of its own outlives it.
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);

  const other = createServer((_, answer) => { answer.setHeader("Content-Type", "text/html").end(`<iframe src="${programs.at.page}/"></iframe>`); });
  await new Promise<void>(done => { other.listen(0, "127.0.0.1", done); });
  const context = await browser.newContext(), outside = await context.newPage();
  try {
    await outside.goto(`http://127.0.0.1:${(other.address() as AddressInfo).port}/`);
    await outside.waitForTimeout(500);
    const [, inner] = outside.frames();
    expect(await inner!.evaluate(() => document.querySelector("#root") === null).catch(() => true)).toBe(true);
    expect(inner!.url()).not.toBe(`${programs.at.page}/`);
  } finally {
    await context.close();
    other.close();
    other.closeAllConnections();
  }
});
