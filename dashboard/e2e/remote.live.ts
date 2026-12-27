// #48, step 6. The built page as a relay serves it, in Chromium, with the relay's own policy.
// Relay and service are a double on loopback. See remote.config.ts for how to run it.
import { test as base, expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { remoteText } from "../src/live/remote/source";
import { sections, variations } from "../src/contracts";
import { fixture } from "../src/fixtures";
import { plainSent } from "../src/shared/remote-view";
import { earlyText, endedWords, lockedWords, notAddedText, stopsAfterSignIn, stopsAgain } from "../src/shell/remote-words";
import { contrast, cut, isFree, sideways } from "./support/audit";
import { goTo, needsYou } from "./support/cells";
import { knock, sealedFiles, serve, workspace, type Served, type Tab, type Text } from "./support/remote-kit";

type Watched = { problems: string[]; console: string[] };
const test = base.extend<{ start: (options?: Parameters<typeof serve>[0]) => Promise<Served>; watched: Watched }>({
  start: async ({}, use) => {
    const running: Served[] = [];
    await use(async options => {
      const served = await serve(options);
      running.push(served);
      return served;
    });
    for (const served of running) await served.stop();
  },
  // Whatever the policy stops, a script that fails, a request to elsewhere, and what a page tells other tabs.
  watched: async ({ context }, use) => {
    const problems: string[] = [];
    const lines: string[] = [];
    await context.exposeBinding("tellTest", (_, what: string) => { problems.push(what); });
    await context.addInitScript(() => {
      const tell = (what: string) => { void (window as unknown as { tellTest(what: string): void }).tellTest(what); };
      addEventListener("securitypolicyviolation", event => tell(`policy ${event.violatedDirective} ${event.blockedURI}`));
      const { postMessage } = BroadcastChannel.prototype;
      BroadcastChannel.prototype.postMessage = function (data) { tell("a message to other tabs"); postMessage.call(this, data); };
    });
    context.on("page", page => {
      page.on("pageerror", error => problems.push(error.message));
      page.on("console", message => lines.push(message.text()));
    });
    await use({ problems, console: lines });
    expect(problems).toEqual([]);
    for (const secret of [knock, workspace]) expect(lines.join("\n")).not.toContain(secret);
  }
});
const status = (page: Page) => page.locator(".shell-bar .connection");
async function online(served: Served, context: BrowserContext) {
  const page = await context.newPage();
  await page.goto(served.origin);
  await expect(status(page)).toHaveText("Connected");
  return page;
}

test("an enrolled browser gets the view through the sealed channel under the relay's policy", async ({ start, context, watched }) => {
  const served = await start({ first: false });
  const key = await served.enrol(context);
  const page = await context.newPage();
  const response = await page.goto(served.origin);
  const policy = response!.headers()["content-security-policy"]!;
  expect(policy).toContain(`connect-src ws://${served.name};`);
  expect(policy).toContain("frame-ancestors 'none'");
  expect(await page.locator("meta[http-equiv=Content-Security-Policy]").getAttribute("content")).toBe(policy.replace("; frame-ancestors 'none'", ""));
  await expect(page.getByText("Connected. Waiting for the view.")).toBeVisible();
  // The connection stands, so there is nothing to try.
  await expect(page.getByRole("button", { name: "Try now" })).toHaveCount(0);
  // The service knows this browser by the key that lies in its storage.
  expect(served.tabs.map(tab => tab.browserKey)).toEqual([key]);
  served.snapshot(served.tabs[0]!);
  await expect(status(page)).toHaveText("Connected");
  await expect(page.getByText(/^River Studio/)).toBeVisible();
  // Every section draws, and nothing in it needs what the policy forbids.
  const sections = page.getByRole("navigation").first().getByRole("link");
  for (let i = 0; i < await sections.count(); i++) {
    await sections.nth(i).click();
    await expect(page.locator("#content")).toBeVisible();
  }
  expect(served.asked.filter(path => !path.startsWith("/assets/"))).toEqual(["/blank", "/"]);
  expect(await page.evaluate(() => [localStorage.length, { ...sessionStorage }, document.cookie])).toEqual([0, { "agentrelay.window.here": "1" }, ""]);
  expect(watched.problems).toEqual([]);
});

test("the policy of the page stops a connection to another address", async ({ start, context }) => {
  const served = await start({ first: false });
  await served.enrol(context);
  const page = await context.newPage();
  await page.goto(served.origin);
  const stopped = await page.evaluate(() => new Promise<string>(done => {
    addEventListener("securitypolicyviolation", event => done(event.effectiveDirective));
    try { new WebSocket("ws://127.0.0.1:9"); } catch { /* the event tells */ }
  }));
  expect(stopped).toBe("connect-src");
});

test("the private key of the record cannot be exported in the browser", async ({ start, context }) => {
  const served = await start();
  await served.enrol(context);
  const page = await online(served, context);
  const exported = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>(done => {
      const opening = indexedDB.open("agentrelay-remote");
      opening.onsuccess = () => done(opening.result);
    });
    const record = await new Promise<{ privateKey: CryptoKey }>(done => {
      const reading = database.transaction("browser").objectStore("browser").get("this");
      reading.onsuccess = () => done(reading.result);
    });
    const results = await Promise.allSettled((["pkcs8", "jwk", "raw"] as const).map(format => crypto.subtle.exportKey(format as "jwk", record.privateKey)));
    return [record.privateKey.extractable, ...results.map(result => result.status)];
  });
  expect(exported).toEqual([false, "rejected", "rejected", "rejected"]);
});

test("without a record the page says so, makes no connection and leaves no database behind", async ({ start, context, watched }) => {
  const served = await start();
  const page = await context.newPage();
  await page.goto(`${served.origin}/#launch=abc`);
  await expect(page.getByText(notAddedText.none)).toBeVisible();
  await expect(page.getByRole("heading", { name: "This browser has not been added yet" })).toBeVisible();
  // Longer than the first wait for a new attempt.
  await page.waitForTimeout(2_000);
  expect([served.offers, served.asked.filter(path => path === "/")]).toEqual([[], ["/"]]);
  expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
  expect(watched.problems).toEqual([]);
});

test("inside a frame of another page nothing starts, with the headers and without them", async ({ start, context }) => {
  for (const frameable of [false, true]) {
    const served = await start({ frameable });
    await served.enrol(context);
    const outer = createServer((_, response) => response.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html><iframe width="900" height="600" src="${served.origin}"></iframe>`));
    await new Promise<void>(done => { outer.listen(0, "127.0.0.1", done); });
    try {
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${(outer.address() as AddressInfo).port}`);
      await expect.poll(() => served.asked).toContain("/");
      if (frameable) await expect(page.frameLocator("iframe").getByText(remoteText.framed)).toBeVisible();
      await page.waitForTimeout(1_000);
      expect(served.offers, `${frameable}`).toEqual([]);
      await page.close();
    } finally { outer.close(); outer.closeAllConnections(); }
  }
});

test("a connection that is cut is made again with a new handshake, and brings the view of now", async ({ start, context }) => {
  const served = await start();
  await served.enrol(context);
  const page = await online(served, context);
  served.change({ name: "Lake Studio" });
  served.cut();
  await expect(status(page)).toContainText("Reconnecting");
  await expect(page.getByText("Lake Studio").first()).toBeVisible();
  await expect(status(page)).toHaveText("Connected");
  expect(served.tabs.length).toBe(2);
});

test("two tabs have a connection each", async ({ start, context, watched }) => {
  const served = await start();
  await served.enrol(context);
  await online(served, context);
  await online(served, context);
  expect([served.tabs.length, new Set(served.offers).size]).toEqual([2, 1]);
  expect(watched.problems).toEqual([]);
});

test("an action is handed over and its outcome shown, and a refusal too", async ({ start, context, watched }) => {
  const outcomes = [
    { status: 403, body: { status: "denied", code: "forbidden", message: "This action is not allowed from here. This attempt did nothing." } },
    { status: 200, body: { status: "confirmed", duplicate: false, version: 9, summary: "All work is frozen." } }
  ];
  const got: Text[] = [];
  const served: Served = await start({ onText(tab, text) {
    if (text.type !== "intent") return;
    got.push(text);
    served.say(tab, { type: "reply", id: text.id, ...outcomes[got.length - 1] });
  } });
  await served.enrol(context);
  const page = await online(served, context);
  await page.getByRole("button", { name: "Freeze all", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const send = dialog.getByRole("button", { name: "Freeze all", exact: true });
  // By the stylesheet of the page, because the policy stops the style of the dialog library.
  expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).toBe("hidden");
  await send.click();
  await expect(dialog.getByText("This action is not allowed from here. This attempt did nothing.")).toBeVisible();
  // A refusal leaves the dialog open, so the next press is in it.
  await send.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("region", { name: "Results of your actions" }).getByText("All work is frozen.")).toBeVisible();
  const [first, second] = got.map(text => JSON.parse(text.body) as { kind: string; enabled: boolean; operationId: string });
  expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).toBe("visible");
  expect(first).toMatchObject({ kind: "freeze", enabled: true });
  expect(first!.operationId).toMatch(/^relay:[0-9a-f-]{36}$/);
  expect(second!.operationId).not.toBe(first!.operationId);
  // The dialog library adds a style that keeps the page behind from scrolling. The policy stops
  // it, as that of the local service does. This one dialog gives two such lines and nothing else.
  expect(watched.problems).toEqual(Array(2).fill("policy style-src-elem inline"));
  watched.problems.length = 0;
});

test("the page of this computer loads no file of the sealed channel, and the remote page does", async ({ start, context }) => {
  const sealed = sealedFiles();
  expect(sealed.length).toBe(1);
  const local = await start({ local: true });
  const page = await context.newPage();
  await page.goto(local.origin);
  await expect(page.getByRole("heading", { name: "Sign in from the terminal" }).or(page.getByRole("heading", { name: "Reconnecting" }))).toBeVisible();
  const loaded = local.asked.filter(path => path.startsWith("/assets/"));
  expect(loaded.some(path => /\/transport-/.test(path))).toBe(true);
  for (const file of sealed) expect(loaded).not.toContain(file);
  expect(local.offers).toEqual([]);
  const remote = await start();
  await remote.enrol(context);
  await online(remote, context);
  for (const file of sealed) expect(remote.asked).toContain(file);
  // What a page of this computer loads is the whole difference.
  expect(remote.asked.filter(path => path.startsWith("/assets/") && !sealed.includes(path)).sort()).toEqual([...loaded].sort());
});

test("“Revoke all” from the menu lasts through a cut and a reload, and is done only at the sealed answer", async ({ start, context, watched }) => {
  const served = await start({ first: false });
  await served.enrol(context);
  const page = await context.newPage();
  await page.goto(served.origin);
  const asked = () => served.tabs.flatMap(tab => tab.texts as unknown as { type: string; request: string; epoch: number; freeze: boolean }[]).filter(({ type }) => type === "revoke_all");
  const signedIn = async (count: number, epoch: number) => {
    await expect.poll(() => served.tabs.length).toBe(count);
    const tab = served.tabs.at(-1)!;
    served.say(tab, { type: "account", now: 1_000, epoch, state: "signed_in", expires: 90_000_000, why: null, needs: "passkey", window: null });
    served.snapshot(tab);
    return tab;
  };
  await signedIn(1, 5);
  await page.setViewportSize({ width: 360, height: 740 });
  const menu = page.getByRole("button", { name: "This browser" });
  await menu.click();
  await page.getByRole("menuitem", { name: /^Revoke all/ }).click();
  const dialog = page.getByRole("dialog", { name: "Revoke all remote access" });
  await expect(dialog.getByRole("button", { name: "Keep as is" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeFocused();
  expect(asked()).toEqual([]);
  await menu.click();
  await page.getByRole("menuitem", { name: /^Revoke all/ }).click();
  await dialog.getByRole("radio", { name: /freeze all work/ }).check();
  await dialog.getByRole("button", { name: "Revoke all" }).click();
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("Sent, not confirmed yet");
  await expect.poll(asked).toHaveLength(1);
  served.cut();
  await expect(title).toHaveText("Not confirmed");
  await signedIn(2, 5);
  await expect.poll(asked).toHaveLength(2);
  await page.reload();
  await expect(title).toHaveText("Not confirmed");
  const tab = await signedIn(3, 5);
  await expect.poll(asked).toHaveLength(3);
  const [first, ...more] = asked();
  expect(first).toMatchObject({ epoch: 5, freeze: true });
  expect(more).toEqual([first, first]);
  served.say(tab, { type: "revoke_result", request: first!.request, saved: true, frozen: false });
  await expect(title).toHaveText("Remote access has ended, but work is not frozen");
  tab.end.goodbye("revoked");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(title).toHaveText("Remote access has ended, but work is not frozen");
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  // Only the style of the dialog library, as above.
  expect(watched.problems.filter(problem => problem !== "policy style-src-elem inline")).toEqual([]);
  watched.problems.length = 0;
});

// --- What the page does without a view of now (#50) ---

const phone = { width: 390, height: 844 }, desk = { width: 1280, height: 800 };
const day = 86_400_000, stops = ["Freeze all", "Revoke all"];
// The account as the service tells it, first on each connection. Only then the page knows whether he is signed in.
const account = (served: Served, tab: Tab, more: object = {}) =>
  served.say(tab, { type: "account", now: Date.now(), epoch: 5, state: "signed_in", expires: Date.now() + day, why: null, needs: "passkey", window: null, ...more });
const locked = { state: "locked", expires: null, why: "no_proof" };
// The next connection of the page. Nothing is said on it yet.
async function next(served: Served, count: number) {
  await expect.poll(() => served.tabs.length, { timeout: 15_000 }).toBe(count);
  return served.tabs.at(-1)!;
}
// The page gets the view that a remote browser gets, not the one of the machine.
async function begin(start: (options?: Parameters<typeof serve>[0]) => Promise<Served>, context: BrowserContext, address = "/", options: Parameters<typeof serve>[0] = {}, size?: { width: number; height: number }) {
  const served = await start({ ...options, first: false });
  served.change(plainSent.view({ ...fixture("Normal day"), mode: "live", name: "River Studio" }));
  await served.enrol(context);
  const page = await context.newPage();
  // From the start, because only the start asks for the width.
  if (size) await page.setViewportSize(size);
  await page.goto(served.origin + address);
  return { served, page, tab: await next(served, 1) };
}
const intents = (tab: Tab) => tab.texts.filter(({ type }) => type === "intent").map(({ body }) => JSON.parse(body) as { kind: string; enabled?: boolean });
// The dialogs and menus of the library each add a style that the policy stops. Nothing else may be stopped.
function onlyStyles(watched: Watched) {
  expect(watched.problems.filter(problem => problem !== "policy style-src-elem inline")).toEqual([]);
  watched.problems.length = 0;
}
const isWhole = async (page: Page, dialog: Locator) => {
  const { x, y, width, height } = (await dialog.boundingBox())!, { width: right, height: bottom } = page.viewportSize()!;
  expect([x >= 0, y >= 0, x + width <= right, y + height <= bottom]).toEqual([true, true, true, true]);
};
const button = (place: Page | Locator, name: string) => place.getByRole("button", { name, exact: true });

for (const size of [desk, phone]) test(`“Freeze all” is there before the first view at ${size.width}, but only once this connection has said that he is signed in`, async ({ start, context, watched }) => {
  const { served, page, tab } = await begin(start, context, "/", { onText(tab, text) {
    if (text.type === "intent") served.say(tab, { type: "reply", id: text.id, status: 200, body: { status: "confirmed", duplicate: false, version: 9, summary: "All work is frozen." } });
  } });
  await page.setViewportSize(size);
  await expect(page.getByText("Connected. Waiting for the view.")).toBeVisible();
  // Not signed in as far as this page knows, so it has no stop, not even one that is off.
  await expect(page.getByText(earlyText.later)).toBeVisible();
  for (const name of stops) await expect(button(page, name)).toHaveCount(0);
  account(served, tab);
  await expect(page.getByText(earlyText.offer)).toBeVisible();
  for (const name of stops) await isFree(button(page, name));
  await button(page, "Freeze all").click();
  const dialog = page.getByRole("dialog", { name: "Freeze all" });
  await isWhole(page, dialog);
  await expect(button(dialog, "Keep as is")).toBeFocused();
  expect(intents(tab)).toEqual([]);
  await button(dialog, "Freeze all").click();
  await expect(dialog.getByText(earlyText.frozen)).toBeVisible();
  expect(intents(tab)).toEqual([expect.objectContaining({ kind: "freeze", enabled: true })]);
  await button(dialog, "Close").click();
  // No view has come, and none is shown.
  await expect(page.getByText("River Studio")).toHaveCount(0);
  onlyStyles(watched);
});

test("a browser that is not signed in has no stop, before a view and after one", async ({ start, context, watched }) => {
  const { served, page, tab } = await begin(start, context), title = page.getByRole("heading", { level: 1 });
  account(served, tab, locked);
  await expect(title).toHaveText(lockedWords({ why: "no_proof", needs: "passkey" }).title);
  await expect(page.getByText(stopsAfterSignIn)).toBeVisible();
  for (const name of stops) await expect(button(page, name)).toHaveCount(0);
  // Signed in, with a view. Then the sign-in runs out, and what stood there goes with both stops.
  account(served, tab);
  served.snapshot(tab);
  await expect(status(page)).toHaveText("Connected");
  await expect(button(page, "Freeze all").first()).toBeVisible();
  account(served, tab, { ...locked, why: "expired" });
  await expect(title).toHaveText("Your sign-in has ended");
  await expect(page.getByText("River Studio")).toHaveCount(0);
  await expect(page.getByText(stopsAfterSignIn)).toBeVisible();
  for (const name of stops) await expect(button(page, name)).toHaveCount(0);
  expect(tab.texts.filter(({ type }) => type === "intent" || type === "revoke_all")).toEqual([]);
  onlyStyles(watched);
});

for (const size of [desk, phone]) test(`an old view says from when it is at ${size.width}, and only what takes something away can be sent`, async ({ start, context, watched }) => {
  const { served, page, tab } = await begin(start, context, "/#/A/agents");
  await page.setViewportSize(size);
  account(served, tab);
  served.snapshot(tab);
  await expect(status(page)).toHaveText("Connected");
  const bar = page.locator(".stale"), freeze = button(page, "Freeze all").first();
  await expect(bar).toHaveCount(0);
  served.cut();
  // The time of the invented day, as the page read it with the view.
  await expect(bar).toContainText("Old data. The workspace below is as it was at 08:30.");
  const at = "08:30";
  const again = await next(served, 2);
  await expect(bar).toContainText(`Updating. What you see is from ${at}. Actions wait until the machine has confirmed that you are signed in.`);
  await expect(freeze).toHaveAttribute("aria-disabled", "true");
  await expect(freeze).toHaveAccessibleDescription("Wait until the machine has confirmed that you are signed in.");
  account(served, again);
  await expect(bar).toContainText(`Updating. What you see is from ${at}. You can already freeze all work`);
  await expect(freeze).not.toHaveAttribute("aria-disabled", "true");
  await page.evaluate(() => scrollTo(0, 0));
  await isFree(freeze);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  expect([await cut(page), (await contrast(page)).failing]).toEqual([[], []]);
  await freeze.click();
  await button(page.getByRole("dialog"), "Freeze all").click();
  await expect.poll(() => intents(again)).toEqual([expect.objectContaining({ kind: "freeze", enabled: true })]);
  await page.keyboard.press("Escape");
  await goTo(page, "Tasks");
  const task = button(page, "New task");
  await expect(task).toHaveAttribute("aria-disabled", "true");
  await expect(task).toHaveAccessibleDescription("Wait until the view is up to date.");
  served.snapshot(again);
  await expect(task).not.toHaveAttribute("aria-disabled", "true");
  await expect(bar).toHaveCount(0);
  await expect(status(page)).toHaveText("Connected");
  onlyStyles(watched);
});

test("each goodbye has its screen without a view and without a stop, and only some let the page come back by itself", async ({ start, context, watched }) => {
  // The first group waits for the operator. After the second the page connects again and hears how it stands.
  const ends = [...(["locked", "revoked", "removed", "off", "idle"] as const).map(reason => ({ reason, title: endedWords[reason].title, text: endedWords[reason].text[0]!, stays: true })),
    { reason: "expired", title: "Your session has ended", text: stopsAfterSignIn, stays: false }, { reason: "signed_out", title: "You are signed out", text: stopsAfterSignIn, stays: false },
    { reason: "view_changed", title: "The view was changed", text: stopsAgain, stays: false }] as const;
  for (const { reason, title, text, stays } of ends) await test.step(reason, async () => {
    const { served, page, tab } = await begin(start, context), heading = page.getByRole("heading", { level: 1 });
    await page.setViewportSize(phone);
    account(served, tab);
    served.snapshot(tab);
    await expect(status(page)).toHaveText("Connected");
    tab.end.goodbye(reason);
    await expect(heading).toHaveText(title);
    await expect(page.getByText(text)).toBeVisible();
    await expect(page.getByText("River Studio")).toHaveCount(0);
    await expect(status(page)).toHaveCount(0);
    for (const name of stops) await expect(button(page, name)).toHaveCount(0);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    if (stays) {
      // Longer than the first wait for a new attempt.
      await page.waitForTimeout(2_000);
      expect(served.tabs).toHaveLength(1);
      const { again } = endedWords[reason];
      if (again) {
        await button(page, again).click();
        await next(served, 2);
      } else await expect(page.getByLabel("The link from the machine")).toBeVisible();
    } else {
      const back = await next(served, 2);
      // A view before the account brings nothing back.
      served.snapshot(back);
      await expect(heading).toHaveText(title);
      await expect(page.getByText("River Studio")).toHaveCount(0);
      // The account comes after it on the same line. So once the page shows that it has the account, it has read that view too.
      account(served, back);
      await expect(page.getByText(earlyText.offer)).toBeVisible();
      await expect(page.getByText("River Studio")).toHaveCount(0);
      served.snapshot(back);
      await expect(status(page)).toHaveText("Connected");
    }
    await page.close();
  });
  onlyStyles(watched);
});

test("after a goodbye that says nothing about the sign-in the old view stays, and says so", async ({ start, context, watched }) => {
  for (const [reason, text] of [["shutdown", "AgentRelay was stopped at the computer."], ["slow", "This page was too slow for the updates of the workspace."],
    ["tabs", "Too many tabs of this browser are open."], ["busy", "The computer is busy with other pages."]] as const) await test.step(reason, async () => {
    const { served, page, tab } = await begin(start, context);
    account(served, tab);
    served.snapshot(tab);
    await expect(status(page)).toHaveText("Connected");
    tab.end.goodbye(reason);
    await expect(status(page)).toContainText(text);
    await expect(page.locator(".stale")).toContainText("Old data.");
    await expect(page.getByText(/^River Studio/)).toBeVisible();
    await expect(button(page, "Freeze all").first()).toHaveAttribute("aria-disabled", "true");
    await page.close();
  });
  onlyStyles(watched);
});

for (const size of [desk, phone]) test(`“End now” at ${size.width} asks the machine for the end of the minutes, and only its answer takes them away`, async ({ start, context, watched }) => {
  const { served, page, tab } = await begin(start, context);
  await page.setViewportSize(size);
  account(served, tab, { window: { until: Date.now() + 240_000, count: 2 } });
  served.snapshot(tab);
  const strip = page.getByRole("group", { name: "Time of your last proof" }), end = button(strip, "End now");
  // This page has no value for it. Another tab got it with its proof.
  await expect(strip).toContainText("This page asks for a touch. Another tab may need none until");
  await expect(strip).toContainText("2 actions so far.");
  for (const section of sections) {
    await goTo(page, section);
    await page.evaluate(() => scrollTo(0, 0));
    await isFree(end);
    await isFree(button(page, "Freeze all").first());
    expect(await sideways(page), section).toBeLessThanOrEqual(0);
  }
  const asked = () => tab.texts.filter(({ type }) => type as string === "end_window").length;
  expect(asked()).toBe(0);
  await end.click();
  await expect.poll(asked).toBe(1);
  await expect(strip).toContainText("Ending the time of your last proof.");
  await expect(end).toHaveAttribute("aria-disabled", "true");
  account(served, tab);
  await expect(strip).toHaveCount(0);
  // It tells the other tabs that it is over, once.
  expect(watched.problems).toEqual(["a message to other tabs"]);
  watched.problems.length = 0;
});

for (const design of variations) for (const size of [desk, phone]) {
  test(`${design} at ${size.width}: every page fits, a dialog and the menu are drawn whole without the styles that the policy stops`, async ({ start, context, watched }) => {
    const { served, page, tab } = await begin(start, context, `/#/${design}/overview`);
    await page.setViewportSize(size);
    account(served, tab);
    served.snapshot(tab);
    await expect(page.locator(".frame")).toHaveAttribute("data-design", design);
    for (const section of sections) {
      await goTo(page, section);
      expect(await sideways(page), section).toBeLessThanOrEqual(0);
      expect(await cut(page), section).toEqual([]);
    }
    const freeze = button(page, "Freeze all").first(), dialog = page.getByRole("dialog");
    await freeze.focus();
    await page.keyboard.press("Enter");
    await isWhole(page, dialog);
    expect(await dialog.evaluate(item => [getComputedStyle(item).position, getComputedStyle(document.body).overflow, item.contains(document.activeElement)])).toEqual(["fixed", "hidden", true]);
    for (const name of ["Keep as is", "Freeze all"]) await isFree(button(dialog, name));
    expect([await cut(page), (await contrast(page)).failing]).toEqual([[], []]);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(freeze).toBeFocused();
    await button(page, "This browser").click();
    for (const name of [/^Sign out/, /^Revoke all/]) await isFree(page.getByRole("menuitem", { name }));
    await page.getByRole("menuitem", { name: /^Revoke all/ }).click();
    await isWhole(page, dialog);
    await expect(button(dialog, "Keep as is")).toBeFocused();
    await page.keyboard.press("Escape");
    expect(tab.texts.filter(({ type }) => type as string === "revoke_all")).toEqual([]);
    onlyStyles(watched);
  });
}

for (const size of [{ width: 360, height: 560 }, phone]) test(`a phone of ${size.width}x${size.height} starts in “Needs you” and stays there while the connection goes and comes back`, async ({ start, context, watched }) => {
  const { served, page, tab } = await begin(start, context, "/", {}, size), view = needsYou(page), title = page.getByRole("heading", { level: 1 });
  account(served, tab);
  served.snapshot(tab);
  await expect(view).toBeVisible();
  await expect(page).toHaveURL(/#\/A\/needs-you$/);
  await expect(view.getByText("River Studio · live through your relay")).toBeVisible();
  await expect(title).toHaveText("One decision waits for you");
  const whole = async (what: string) => {
    for (const end of [false, true]) {
      await view.evaluate((item, end) => { item.scrollTop = end ? item.scrollHeight : 0; }, end);
      for (const name of ["Freeze all", "This browser"]) await isFree(button(page, name));
    }
    expect([await sideways(page), await cut(page), (await contrast(page)).failing], what).toEqual([0, [], []]);
  };
  await whole("connected");
  const dialog = page.getByRole("dialog", { name: "Approve this request" });
  await page.getByRole("button", { name: /^Approve: / }).click();
  await isWhole(page, dialog);
  for (const name of ["Keep as is", "Approve"]) await isFree(button(dialog, name));
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  served.cut();
  await expect(view).toContainText("Old data.");
  await expect(title).toHaveText(/^One decision waited for you at /);
  const again = await next(served, 2);
  account(served, again);
  await expect(view).toContainText("Updating.");
  // A stop goes out before the view of now is there.
  await button(page, "Freeze all").click();
  await button(page.getByRole("dialog"), "Freeze all").click();
  await expect.poll(() => intents(again)).toEqual([expect.objectContaining({ kind: "freeze", enabled: true })]);
  await page.keyboard.press("Escape");
  await whole("updating");
  served.snapshot(again);
  await expect(title).toHaveText("One decision waits for you");
  await expect(page.locator(".stale")).toHaveCount(0);
  expect(intents(tab)).toEqual([]);
  onlyStyles(watched);
});
