// #48, step 6. The built page as a relay serves it, in Chromium, with the relay's own policy.
// Relay and service are a double on loopback. See remote.config.ts for how to run it.
import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { remoteText } from "../src/live/remote/source";
import { notAddedText } from "../src/shell/remote-words";
import { knock, sealedFiles, serve, workspace, type Served, type Text } from "./support/remote-kit";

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
