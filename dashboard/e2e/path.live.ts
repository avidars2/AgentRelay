// #49, step 7d, and #52. The whole path of remote access in Chromium, by clicks: at the machine and on the phone. The
// one STAND-IN that stays is breakLink, for a computer whose cryptography fails. See path.config.ts for how
// to run it.
import type { Locator, Page } from "@playwright/test";
import { qrOf } from "../src/shared/qr";
import { sections, type Agent, type IntentBody, type NewTask, type WorkspaceView } from "../src/contracts";
import { notAddedTitle, signOutWords } from "../src/shell/remote-words";
import { sizes } from "../src/live/contracts/channel";
import { add, addPhone, button, connection, expect, goTo, passkeyOf, signIn, signOut, test, through, type Kit, type Machine, type Programs } from "./support/path-kit";

const link = (programs: Programs) => expect.poll(() => programs.tell("link"), { timeout: 30_000 });

test("the phone gets the page from the real relay under its policy and hears that it was not added", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const now = await machine.read();
  expect([now.mode, now.open, now.link, now.browsers]).toEqual(["on", true, "connected", []]);
  const page = await phone.context.newPage();
  const answer = await page.goto(programs.at.page);
  const policy = answer!.headers()["content-security-policy"]!;
  expect(policy).toContain(`connect-src ${programs.at.relayAddress};`);
  expect(policy).toContain("frame-ancestors 'none'");
  await expect(page.getByRole("heading", { name: notAddedTitle.none })).toBeVisible();
  // It has nothing of the workspace, and it stored nothing.
  await expect(page.getByText("Practice workspace")).toHaveCount(0);
  expect(await page.evaluate(async () => [(await indexedDB.databases()).length, localStorage.length, document.cookie])).toEqual([0, 0, ""]);
  // The machine does show it, with the made-up work.
  await expect(machine.page.getByText(/^Practice workspace/).first()).toBeVisible();
});

test("Off and On end and make the link, and the page of the relay stays", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  await machine.turnOff();
  await machine.says("none");
  await expect((await phone.open()).getByRole("heading", { name: notAddedTitle.none })).toBeVisible();
  // Longer than the last words and the first wait for another try.
  await machine.page.waitForTimeout(4_000);
  expect(await programs.tell("link")).toBe("none");
  await machine.turnOn();
  await machine.says("connected");
  await link(programs).toBe("connected");
});

test("Off holds against a relay that is switched off, and nothing connects when it is back", async ({ programs, machine }) => {
  await machine.setUpAndTurnOn();
  await programs.tell("relayOff");
  await machine.says("waiting");
  await machine.turnOff();
  await machine.says("none");
  await programs.tell("relayOn");
  await machine.page.waitForTimeout(4_000);
  expect([await programs.tell("link"), (await machine.read()).mode]).toEqual(["none", "off"]);
  // The relay was there all the same.
  await machine.turnOn();
  await machine.says("connected");
  await link(programs).toBe("connected");
});

test("On without a relay keeps trying, says so at the machine, offers no link, and connects once there is one", async ({ programs, machine }) => {
  await machine.setUpAndTurnOn();
  await expect(button(machine.page, "Add a browser")).toBeVisible();
  await machine.turnOff();
  await expect(button(machine.page, "Add a browser")).toHaveCount(0);
  await programs.tell("relayOff");
  await machine.turnOn();
  await machine.says("waiting");
  await expect(button(machine.page, "Add a browser")).toHaveCount(0);
  expect((await machine.read()).open).toBe(true);
  await programs.tell("relayOn");
  await machine.says("connected");
  await expect(button(machine.page, "Add a browser")).toBeVisible();
});

test("a link that cannot be made is told as broken at the machine, and only a restart leads out", async ({ programs, machine }) => {
  await machine.setUpAndTurnOn();
  await machine.turnOff();
  await programs.tell("breakLink");
  await machine.turnOn();
  await machine.says("broken");
  // Above every page too.
  await expect(machine.page.locator(".remote-line")).toContainText("The connection has stopped because of a fault. Start AgentRelay again.");
  await machine.turnOff();
  await machine.turnOn();
  await machine.says("broken");
  await expect(button(machine.page, "Add a browser")).toHaveCount(0);
  // A page that asks all the same.
  expect(await machine.ask({ do: "enrol", replaces: null })).toEqual({ ok: false, why: "stopped" });
  expect((await programs.tell("told")).log.filter(event => event === "broken")).toEqual(["broken"]);
  await programs.restart();
  await link(programs).toBe("connected");
});

test("after a restart of the service remote access is back by itself, and after one of the relay too", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const before = await machine.read(), { page } = programs.at;
  await programs.tell("relayOff");
  await link(programs).toBe("waiting");
  await programs.tell("relayOn");
  await link(programs).toBe("connected");
  await programs.restart();
  // Nobody has signed in at the machine since.
  await link(programs).toBe("connected");
  expect(programs.at.page).toBe(page);
  await expect((await phone.open()).getByRole("heading", { name: notAddedTitle.none })).toBeVisible();
  await machine.signIn();
  const after = await machine.read();
  expect([after.mode, after.open, after.link, after.workspace, after.epoch]).toEqual(["on", true, "connected", before.workspace, before.epoch]);
  // Off stays off.
  await machine.settings();
  await machine.turnOff();
  await programs.restart();
  await machine.page.waitForTimeout(2_000);
  expect(await programs.tell("link")).toBe("none");
});

test("the QR code holds the link that stands beside it, and a wrong finger adds nobody", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const link = await machine.newLink(), dialog = machine.page.getByRole("dialog");
  expect(link).toMatch(new RegExp(`^${programs.at.page}/#enrol=[A-Za-z0-9_-]+$`));
  // The drawing as it stands in the page, one point in the middle of each module, with its light border.
  const seen = await dialog.getByRole("img", { name: "QR code with the link" }).evaluate(svg => {
    const { width } = (svg as SVGSVGElement).viewBox.baseVal, dark = svg.querySelector("path")!;
    return Array.from({ length: width }, (_, down) => Array.from({ length: width }, (_, right) => dark.isPointInFill(new DOMPoint(right + 0.5, down + 0.5))));
  });
  expect(seen.slice(4, -4).map(row => row.slice(4, -4))).toEqual(qrOf(link));
  expect(seen.flatMap((row, down) => row.filter((_, right) => Math.min(down, right, row.length - 1 - down, row.length - 1 - right) < 4))).not.toContain(true);

  // Pasted into the page this time.
  const page = await phone.open();
  await page.getByLabel("The link from the machine").fill(link);
  await button(page, "Use this link").click();
  const passkey = await passkeyOf(page);
  await button(page, "Add this browser").click();
  await passkey.finger(false);
  await button(page, "Make a passkey for this browser").click();
  await expect(page.getByRole("alert")).toHaveText("No passkey was made. You can try again.");
  await passkey.finger(true);
  await button(page, "Make a passkey for this browser").click();
  await passkey.finger(false);
  await button(page, "Use it once to check").click();
  await expect(page.getByRole("alert")).toHaveText("The passkey was not used. You can try again.");
  expect((await passkey.list()).map(({ rpId }) => rpId)).toEqual(["localhost"]);
  await expect(dialog.getByLabel("Name")).toHaveCount(0);
  await button(page, "Cancel").click();
  await button(dialog, "Cancel").click();
  await expect((await machine.settings()).getByText("None is added.")).toBeVisible();
});

test("the whole path by clicks: added, approved with a proof, the relay away and back, revoked, let back in", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const { page, passkey } = await addPhone({ programs, machine, phone });
  await expect(page.getByText("Practice workspace · live through your relay")).toBeVisible();
  await expect((await machine.settings()).getByRole("list", { name: "Remote browsers" }).getByRole("listitem")).toContainText("The phone");

  await test.step("a sign-out by hand, and a sign-in with the passkey", async () => {
    await signOut(page);
    await expect(page.getByRole("heading", { name: "You are signed out" })).toBeVisible();
    await passkey.finger(false);
    await signIn(page);
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(connection(page)).toHaveCount(0);
    await passkey.finger(true);
    await signIn(page);
    await expect(connection(page)).toHaveText("Connected");
  });

  await test.step("the workspace is no wider than the phone", async () => {
    for (const section of sections) {
      await goTo(page, section);
      await expect(page.getByRole("main", { name: section, exact: true })).toBeVisible();
      // A phone makes its window as wide as the page, so that says nothing.
      expect(await page.evaluate(() => document.documentElement.scrollWidth), section).toBe(390);
    }
  });

  const approve = "Start push work for “Publish the harbour map”", tasks = async () => (await programs.tell("view")).approvals.map(({ action }) => action);
  await test.step("an approval costs a proof", async () => {
    await goTo(page, "Approvals");
    await page.getByRole("button", { name: new RegExp(approve) }).click();
    await button(page, "Approve").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("This needs your passkey.")).toBeVisible();
    await dialog.getByLabel("What you checked").fill("I looked at the map.");
    await passkey.finger(false);
    await button(dialog, "Approve").click();
    await expect(dialog.locator(".callout").last()).toBeVisible();
    // The longest it gets, and its buttons are still on the screen. This run stays in the first design.
    await expect(button(dialog, "Approve")).toBeInViewport({ ratio: 1 });
    expect(await tasks()).toContain(approve);
    await passkey.finger(true);
    await button(dialog, "Approve").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Confirmed by the service.")).toBeVisible();
    expect(await tasks()).not.toContain(approve);
  });

  const reason = "Only at the machine. It decides how much agents may do without asking you.", tier = page.getByRole("group", { name: "Tier of Lamp keeper" });
  await test.step("what only the machine may do is off, with its reason", async () => {
    await expect(button(tier, "Tier C")).toBeDisabled();
    await expect(tier).toContainText(reason);
    await expect(button(tier, "Tier A")).toBeEnabled();
  });

  await test.step("the relay goes and comes back", async () => {
    await programs.tell("relayOff");
    await expect(connection(page)).toHaveText("Reconnecting: The connection to the computer was lost. Connecting again.");
    await expect(page.getByText("Old data.")).toBeVisible();
    // It stays readable, and nothing can be sent.
    await expect(page.getByText("Start merge work for “Open the old gate”").first()).toBeVisible();
    for (const name of ["Tier A", "Tier B", "Tier C"]) await expect(button(tier, name)).toBeDisabled();
    await expect(tier).toContainText("Not connected to the workspace service. Nothing can be confirmed.");
    await expect(button(page, "Freeze all").first()).toBeDisabled();
    await machine.says("waiting");
    await programs.tell("relayOn");
    await expect(connection(page)).toHaveText("Connected", { timeout: 60_000 });
    await expect(button(tier, "Tier A")).toBeEnabled();
    await machine.says("connected");
  });

  await test.step("Revoke all at the machine", async () => {
    await through(machine.page, "Revoke all", "Revoke all", dialog => expect(dialog.getByRole("listitem")).toHaveText("The phone"));
    // At once: long before any wait of the page or of the relay.
    await expect(page.getByRole("heading", { name: "Remote access is revoked" })).toBeVisible({ timeout: 1_000 });
    await expect(page.getByText("Practice workspace")).toHaveCount(0);
    expect((await machine.read()).browsers.map(({ state }) => state)).toEqual(["suspended"]);
  });

  await test.step("Let back in, and Try again on the phone", async () => {
    await through(machine.page, "Let back in", "Let back in", dialog => dialog.getByRole("checkbox", { name: /^The phone/ }).check());
    await machine.says("connected");
    // Nothing comes back by itself on the phone.
    await expect(page.getByRole("heading", { name: "Remote access is revoked" })).toBeVisible();
    await button(page, "Try again").click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible({ timeout: 30_000 });
    await signIn(page);
    await expect(connection(page)).toHaveText("Connected");
  });
});

// The relay can hold back what comes from the service. The page asked to be signed out, and the service has done
// it, so the browser must not stay in, whatever of the answer gets lost. The double stands between the page and the
// real relay. It drops only in the connection in which the sign-out was asked for, and from the click on. What was on
// its way then, a beat or a change of the view, comes before the answer. The texts are sealed, so they are known by length.
const sealed = (text: object) => Buffer.byteLength(JSON.stringify(text)) + sizes.smallestFrame;
const signedOut = [sealed({ type: "signed_out", saved: true }), sealed({ type: "bye", reason: "signed_out" })];
for (const [lost, seconds] of [["the last word", 15], ["both words", 15], ["both words and the end of the connection", 90]] as const) {
  test(`a sign-out counts although the relay drops ${lost}`, async ({ programs, machine, phone }) => {
    test.setTimeout(180_000);
    const relay = { sockets: 0, from: 0, words: [] as number[], held: null as string | Buffer | null };
    await phone.context.routeWebSocket(url => url.host === new URL(programs.at.relayAddress).host, socket => {
      const mine = ++relay.sockets, real = socket.connectToServer();
      real.onMessage(word => {
        if (mine !== relay.from) return socket.send(word);
        relay.words.push(Buffer.byteLength(word));
        if (lost !== "the last word") return;
        // Each one goes on when the next one is there, so the last one never does.
        if (relay.held !== null) socket.send(relay.held);
        relay.held = word;
      });
      real.onClose((code, reason) => {
        if (mine !== relay.from || seconds < 60) void socket.close({ code: code ?? 1000, reason: reason ?? "" });
      });
    });
    await machine.setUpAndTurnOn();
    const { page } = await addPhone({ programs, machine, phone });
    await signOut(page, () => { relay.from = relay.sockets; });
    // The answer alone is enough. Without it the page knows only what the next connection says.
    if (lost === "the last word") await expect(page.getByRole("heading", { name: "You are signed out" })).toBeVisible();
    await expect(button(page, "Sign in with your passkey")).toBeVisible({ timeout: seconds * 1_000 });
    await expect(page.getByText("Practice workspace")).toHaveCount(0);
    // The answer, and the goodbye right after it. Nothing follows the goodbye, and there is only one.
    expect(relay.words.slice(-2)).toEqual(signedOut);
    expect(relay.words.filter(length => length === signedOut[1])).toHaveLength(1);
    // It is no matter of this page alone.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await signIn(page);
    await expect(connection(page)).toHaveText("Connected");
  });
}

// The relay can also lose the sign-out itself, so the service never hears of it. The page has to ask again until it is
// confirmed, and shows nothing of the workspace meanwhile, also when it is loaded again.
const unconfirmed = signOutWords({ step: "unconfirmed", kept: true }).title;
for (const reload of [false, true]) {
  test(`a sign-out that the relay drops is sent again${reload ? ", also after a reload" : ""}`, async ({ programs, machine, phone }) => {
    test.setTimeout(180_000);
    const relay = { sockets: 0, from: 0, dropped: 0 };
    await phone.context.routeWebSocket(url => url.host === new URL(programs.at.relayAddress).host, socket => {
      const mine = ++relay.sockets, real = socket.connectToServer();
      socket.onMessage(word => {
        if (mine === relay.from) relay.dropped++;
        else real.send(word);
      });
    });
    await machine.setUpAndTurnOn();
    const { page } = await addPhone({ programs, machine, phone });
    // From here on the page tells when the workspace was on the screen, however short.
    await phone.context.addInitScript(() => {
      new MutationObserver(() => {
        if (document.body?.textContent?.includes("Practice workspace")) (window as unknown as { seen?: boolean }).seen = true;
      }).observe(document, { childList: true, subtree: true, characterData: true });
    });
    relay.from = relay.sockets;
    await signOut(page);
    await expect(page.getByText("Practice workspace")).toHaveCount(0);
    await expect.poll(() => relay.dropped).toBeGreaterThan(0);
    // The service has heard nothing, so this browser is still signed in there.
    if (reload) await page.reload();
    else await expect(page.getByRole("heading", { name: unconfirmed })).toBeVisible({ timeout: 40_000 });
    await expect(page.getByRole("heading", { name: "You are signed out" })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText("Practice workspace")).toHaveCount(0);
    if (reload) expect(await page.evaluate(() => (window as unknown as { seen?: boolean }).seen)).toBeUndefined();
    // It is no matter of this page alone, and the sign-in after it stays.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await signIn(page);
    await expect(connection(page)).toHaveText("Connected");
    await page.reload();
    await expect(connection(page)).toHaveText("Connected");
  });
}

test("a sign-out takes the view off the screen although no answer and no new connection comes through", async ({ programs, machine, phone }) => {
  test.setTimeout(180_000);
  const relay = { sockets: 0, from: 0, shut: false, turnedAway: 0 };
  await phone.context.routeWebSocket(url => url.host === new URL(programs.at.relayAddress).host, socket => {
    const mine = ++relay.sockets;
    if (relay.shut) {
      relay.turnedAway++;
      return void socket.close();
    }
    const real = socket.connectToServer();
    real.onMessage(word => { if (mine !== relay.from) socket.send(word); });
    real.onClose((code, reason) => { void socket.close({ code: code ?? 1000, reason: reason ?? "" }); });
  });
  await machine.setUpAndTurnOn();
  const { page } = await addPhone({ programs, machine, phone });
  relay.from = relay.sockets;
  relay.shut = true;
  await signOut(page);
  await expect(page.getByText("Practice workspace")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: unconfirmed })).toBeVisible({ timeout: 40_000 });
  // Still so after the page has tried again and was turned away.
  await expect.poll(() => relay.turnedAway, { timeout: 30_000 }).toBeGreaterThan(1);
  await expect(page.getByText("Practice workspace")).toHaveCount(0);
  // With a connection again, the service says how it stands.
  relay.shut = false;
  await expect(button(page, "Sign in with your passkey")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("Practice workspace")).toHaveCount(0);
});

// The menu says that it signs out every tab. The tab with the press can be the one whose texts get lost.
test("a sign-out in one tab puts the view of the other one away, and goes through its connection", async ({ programs, machine, phone }) => {
  test.setTimeout(180_000);
  const relay = { sockets: 0, from: 0, dropped: 0 };
  await phone.context.routeWebSocket(url => url.host === new URL(programs.at.relayAddress).host, socket => {
    const mine = ++relay.sockets, real = socket.connectToServer();
    socket.onMessage(word => {
      if (mine === relay.from) relay.dropped++;
      else real.send(word);
    });
  });
  await machine.setUpAndTurnOn();
  const { page } = await addPhone({ programs, machine, phone }), mine = relay.sockets;
  const other = await phone.open();
  await expect(connection(other)).toHaveText("Connected");
  expect(relay.sockets).toBe(mine + 1);
  relay.from = mine;
  await signOut(page);
  await expect(other.getByText("Practice workspace")).toHaveCount(0, { timeout: 1_000 });
  await expect(button(other, "Freeze all")).toHaveCount(0);
  // Long before the first tab gives up on its own connection.
  await expect(other.getByRole("heading", { name: "You are signed out" })).toBeVisible({ timeout: 12_000 });
  await expect(page.getByRole("heading", { name: "You are signed out" })).toBeVisible({ timeout: 90_000 });
  expect(relay.dropped).toBeGreaterThan(0);
  await expect(page.getByText("Practice workspace")).toHaveCount(0);
});

// Nobody answers a browser that is out or whose computer lets nobody in, so the page can only name every reason.
async function isTurnedAway(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Service offline", { timeout: 30_000 });
  await expect(page.getByText("or this browser was removed or suspended at the computer.")).toBeVisible();
  await expect(page.getByText("remote access may be switched off there,")).toBeVisible();
  await expect(page.getByText("Practice workspace")).toHaveCount(0);
  for (const name of ["Your password", "The link from the machine"]) await expect(page.getByLabel(name)).toHaveCount(0);
}

// Invented here, for the practice workspace of this test only.
const madeUp = { right: "Kelp lantern, nine maps", wrong: "Kelp lantern, ten maps" } as const;

test("five wrong passwords suspend only this browser, and it comes back only at the machine", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  await through(machine.page, "Set a password", "Save", async dialog => {
    for (const name of ["Password", "The same again"]) await dialog.getByLabel(name, { exact: true }).fill(madeUp.right);
  });
  const { page: other } = await addPhone({ programs, machine, phone });
  const tablets = await phone.another();
  const { page } = await add({ programs, machine, phone: tablets }, "The tablet", async page => {
    await button(page, "Add this browser").click();
    await page.getByRole("button", { name: /^Use the password/ }).click();
  });
  const field = page.getByLabel("Your password"), title = page.getByRole("heading", { level: 1 });
  const typed = async (password: string) => { await field.fill(password); await button(page, "Sign in").click(); };
  const tablet = async () => (await machine.read()).browsers.find(({ name }) => name === "The tablet")!;
  await expect(title).toHaveText("Sign in");
  // Each new connection of the other browser from here on. It has to keep the one that it has.
  let again = 0;
  other.on("websocket", () => { again++; });

  await test.step("a wrong one is told, and the right one still counts after four", async () => {
    for (let wrong = 1; wrong <= 4; wrong++) {
      await typed(madeUp.wrong);
      await expect.poll(async () => (await tablet()).tries).toBe(wrong);
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(field).toHaveValue("");
    }
    await typed(madeUp.right);
    await expect(connection(page)).toHaveText("Connected");
    expect(await tablet()).toMatchObject({ state: "active", tries: 0 });
    await signOut(page);
    await expect(title).toHaveText("You are signed out");
  });

  await test.step("the fifth suspends it, and the other browser goes on", async () => {
    for (let wrong = 1; wrong <= 5; wrong++) {
      await expect(field).toBeVisible();
      await typed(madeUp.wrong);
      await expect.poll(async () => (await tablet()).tries).toBe(wrong);
    }
    await expect(title).toHaveText("This browser is suspended");
    await expect(field).toHaveCount(0);
    for (const stop of ["Freeze all", "Revoke all"]) await expect(button(page, stop)).toHaveCount(0);
    expect((await machine.read()).browsers.map(({ name, state }) => [name, state])).toEqual([["The phone", "active"], ["The tablet", "suspended"]]);
    // It has its view, and an action from it still counts.
    await expect(connection(other)).toHaveText("Connected");
    await through(other, "Freeze all", "Freeze all");
    expect((await programs.tell("view")).frozen).toBe(true);
    expect(again).toBe(0);
  });

  await test.step("a new tab of it and a reload get no further, and cannot tell why", async () => {
    const tab = await tablets.open();
    await isTurnedAway(tab);
    await tab.close();
    await page.reload();
    await isTurnedAway(page);
    expect(await tablet()).toMatchObject({ state: "suspended", tries: 5 });
  });

  await test.step("Let back in at the machine, then the right password", async () => {
    await machine.settings();
    await through(machine.page, "Let The tablet back in", "Let back in");
    await expect.poll(async () => (await tablet()).state).toBe("active");
    await button(page, "Try now").click();
    await expect(field).toBeVisible({ timeout: 30_000 });
    await typed(madeUp.right);
    await expect(connection(page)).toHaveText("Connected");
  });
});

test("a new tab of a removed browser and a reload hear the same as one that is suspended", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const { page } = await addPhone({ programs, machine, phone });
  await machine.settings();
  await through(machine.page, "Remove The phone", "Remove this browser");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This browser was removed");
  await isTurnedAway(await phone.open());
  await page.reload();
  await isTurnedAway(page);
});

test("a new tab and a reload while remote access is switched off hear the same too", async ({ machine, programs, phone }) => {
  await machine.setUpAndTurnOn();
  const { page } = await addPhone({ programs, machine, phone });
  await machine.settings();
  await machine.turnOff();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Remote access is switched off");
  await isTurnedAway(await phone.open());
  await page.reload();
  await isTurnedAway(page);
});

// ---- #52: what can go wrong between a press on the phone and the answer of the machine ----

// Stands between the pages of the phone and the real relay. hold: what comes from the service, also the end of a
// connection, waits here until release. drop: what the phone says is lost, and it cannot know that.
async function gateOf({ programs, phone }: Pick<Kit, "programs" | "phone">) {
  // Words, and the ends of connections. lost: nothing that the service said on the first so many connections arrives any more.
  let words: (() => void)[] = [], ends: (() => void)[] = [], sockets = 0, lost = 0;
  const gate = {
    hold: false, drop: false, dropped: 0,
    get held() { return words.length; },
    release() {
      const waiting = [...words, ...ends];
      gate.hold = false;
      words = [];
      ends = [];
      for (const pass of waiting) pass();
    },
    lose() {
      lost = sockets;
      gate.release();
    }
  };
  await phone.context.routeWebSocket(url => url.host === new URL(programs.at.relayAddress).host, socket => {
    const mine = ++sockets, real = socket.connectToServer();
    socket.onMessage(word => { if (gate.drop) gate.dropped++; else real.send(word); });
    real.onMessage(word => {
      const pass = () => { if (mine > lost) socket.send(word); };
      if (gate.hold) words.push(pass); else pass();
    });
    real.onClose((code, reason) => {
      const pass = () => { void socket.close({ code: code ?? 1000, reason: reason ?? "" }); };
      if (gate.hold) ends.push(pass); else pass();
    });
  });
  return gate;
}
// What the page says in these places from now on, each text once, in the order in which it came. So a word that was
// there for a moment counts too.
async function wordsIn(page: Page, places: string) {
  type Told = { told?: string[] };
  await page.evaluate(places => {
    const told: string[] = (window as unknown as Told).told = [];
    const look = () => { for (const { textContent } of document.querySelectorAll(places)) if (textContent && !told.includes(textContent)) told.push(textContent); };
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
    look();
  }, places);
  return () => page.evaluate(() => (window as unknown as Told).told!);
}
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const states = async (machine: Machine) => (await machine.read()).browsers.map(({ state }) => state);

const revoking = { sent: "Sent, not confirmed yet", open: "Not confirmed", done: "Done. Remote access has ended" } as const;
async function pressRevokeAll(page: Page) {
  await button(page, "This browser").click();
  await page.getByRole("menuitem", { name: /^Revoke all/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /^End remote access only/ }).check();
  const titles = await wordsIn(page, "h1");
  await button(dialog, "Revoke all").click();
  return async () => (await titles()).filter(title => Object.values<string>(revoking).includes(title));
}

test("“Revoke all” on the phone is done at the machine first, and the phone says so only with its answer", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const gate = await gateOf({ programs, phone });
  const { page } = await addPhone({ programs, machine, phone });
  gate.hold = true;
  const titles = await pressRevokeAll(page);
  await expect.poll(() => states(machine)).toEqual(["suspended"]);
  await expect.poll(() => gate.held).toBeGreaterThan(0);
  await expect(heading(page)).toHaveText(revoking.sent);
  await expect(page.getByText("Practice workspace")).toHaveCount(0);
  expect(await titles()).toEqual([revoking.sent]);
  gate.release();
  await expect(heading(page)).toHaveText(revoking.done);
  expect(await titles()).toEqual([revoking.sent, revoking.done]);
  expect((await programs.tell("view")).frozen).toBe(false);
});

test("“Revoke all” that is lost with the relay is never shown as done, and is sent again and done once the relay is back", async ({ programs, machine, phone }) => {
  test.setTimeout(180_000);
  await machine.setUpAndTurnOn();
  const gate = await gateOf({ programs, phone });
  const { page } = await addPhone({ programs, machine, phone });
  gate.drop = true;
  const titles = await pressRevokeAll(page);
  await expect.poll(() => gate.dropped).toBeGreaterThan(0);
  await programs.tell("relayOff");
  await expect(heading(page)).toHaveText(revoking.open, { timeout: 30_000 });
  await expect(page.getByText(/^Remote access may still be open\./)).toBeVisible();
  expect(await states(machine)).toEqual(["active"]);
  expect(await titles()).not.toContain(revoking.done);
  gate.drop = false;
  await programs.tell("relayOn");
  // Nobody presses anything.
  await expect(heading(page)).toHaveText(revoking.done, { timeout: 60_000 });
  expect(await states(machine)).toEqual(["suspended"]);
  expect((await titles()).at(-1)).toBe(revoking.done);
});

test("“Revoke all” whose answer is lost with the relay is done at the machine, and the phone does not say so", async ({ programs, machine, phone }) => {
  test.setTimeout(180_000);
  await machine.setUpAndTurnOn();
  const gate = await gateOf({ programs, phone });
  const { page } = await addPhone({ programs, machine, phone });
  gate.hold = true;
  const titles = await pressRevokeAll(page);
  await expect.poll(() => states(machine)).toEqual(["suspended"]);
  await programs.tell("relayOff");
  gate.lose();
  await expect(heading(page)).toHaveText(revoking.open, { timeout: 30_000 });
  let again = 0;
  page.on("websocket", () => { again++; });
  await programs.tell("relayOn");
  // It is out, so nobody answers it any more. The page can only go on saying that it does not know.
  await expect.poll(() => again, { timeout: 90_000 }).toBeGreaterThan(1);
  await expect(heading(page)).toHaveText(revoking.open);
  expect(await titles()).not.toContain(revoking.done);
  await expect(page.getByText("Practice workspace")).toHaveCount(0);
  expect(await states(machine)).toEqual(["suspended"]);
});

const frozen = (programs: Programs) => programs.tell("view").then(view => view.frozen);
const flag = (page: Page) => page.locator(".ap-flag").first(), notices = (page: Page) => page.getByRole("region", { name: "Results of your actions" });
async function pressFreezeAll(page: Page) {
  await button(page, "Freeze all").first().click();
  const words = await wordsIn(page, ".ap-flag, [aria-label='Results of your actions']");
  await button(page.getByRole("dialog"), "Freeze all").click();
  // Every word with which the page says that it is done.
  return async () => (await words()).filter(text => /Frozen|Confirmed/.test(text));
}

test("“Freeze all” on the phone is done at the machine first, and the phone says so only with its answer", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const gate = await gateOf({ programs, phone });
  const { page, passkey } = await addPhone({ programs, machine, phone }), dialog = page.getByRole("dialog"), touches = await passkey.touches();
  gate.hold = true;
  const done = await pressFreezeAll(page);
  await expect.poll(() => frozen(programs)).toBe(true);
  await expect.poll(() => gate.held).toBeGreaterThan(0);
  await expect(button(dialog, "Waiting for confirmation")).toBeVisible();
  await expect(flag(page)).toHaveCount(0);
  expect(await done()).toEqual([]);
  gate.release();
  await expect(dialog).toHaveCount(0);
  await expect(flag(page)).toBeVisible();
  await expect(button(page, "Resume work").first()).toBeVisible();
  expect(await passkey.touches()).toBe(touches);
});

test("“Freeze all” that is lost with the relay is never shown as done, and the same request freezes once the relay is back", async ({ programs, machine, phone }) => {
  test.setTimeout(180_000);
  await machine.setUpAndTurnOn();
  const gate = await gateOf({ programs, phone });
  const { page } = await addPhone({ programs, machine, phone }), dialog = page.getByRole("dialog");
  gate.drop = true;
  const done = await pressFreezeAll(page);
  await expect.poll(() => gate.dropped).toBeGreaterThan(0);
  await programs.tell("relayOff");
  await expect(dialog.getByRole("alert")).toContainText("No answer. It may have happened.", { timeout: 60_000 });
  expect([await done(), await frozen(programs)]).toEqual([[], false]);
  await button(dialog, "Close").click();
  gate.drop = false;
  await programs.tell("relayOn");
  await expect(connection(page)).toHaveText("Connected", { timeout: 60_000 });
  await expect(button(page, "Freeze all").first()).toBeEnabled();
  expect([await done(), await frozen(programs)]).toEqual([[], false]);
  await button(notices(page), "Retry same request").click();
  await expect(flag(page)).toBeVisible();
  expect(await frozen(programs)).toBe(true);
});

test("“Freeze all” whose answer is lost with the relay shows as frozen only with the next view, and a retry does nothing twice", async ({ programs, machine, phone }) => {
  test.setTimeout(180_000);
  await machine.setUpAndTurnOn();
  const gate = await gateOf({ programs, phone });
  const { page } = await addPhone({ programs, machine, phone }), dialog = page.getByRole("dialog");
  gate.hold = true;
  const done = await pressFreezeAll(page);
  await expect.poll(() => frozen(programs)).toBe(true);
  const { policyVersion } = await programs.tell("view");
  await programs.tell("relayOff");
  gate.lose();
  await expect(dialog.getByRole("alert")).toContainText("No answer. It may have happened.", { timeout: 60_000 });
  await button(dialog, "Close").click();
  await expect(flag(page)).toHaveCount(0);
  expect(await done()).toEqual([]);
  await programs.tell("relayOn");
  await expect(flag(page)).toBeVisible({ timeout: 90_000 });
  await button(notices(page), "Retry same request").click();
  await expect(button(notices(page), "Retry same request")).toHaveCount(0);
  const after = await programs.tell("view");
  expect([after.frozen, after.policyVersion]).toEqual([true, policyVersion]);
});

// ---- #52: what each move costs on the phone ----

type Passkey = Awaited<ReturnType<typeof passkeyOf>>;
const ownProof = "This needs your passkey.", noTouch = /^No touch is needed\. Your last proof counts for this until /;
// Goes through the dialog that is open now. fact: what the move changes, read at the machine.
// free: nothing is asked. minutes: the last proof counts. proof: a touch of its own. Without the right finger the first
// two have to work, and with the third nothing may change.
async function costs(way: "free" | "minutes" | "proof", { programs, page, passkey }: { programs: Programs; page: Page; passkey: Passkey }, confirm: string, fact: (view: WorkspaceView) => unknown) {
  const dialog = page.getByRole("dialog"), read = async () => fact(await programs.tell("view"));
  const before = await read(), touches = await passkey.touches();
  await expect(dialog.getByText(ownProof)).toHaveCount(way === "proof" ? 1 : 0);
  await expect(dialog.getByText(noTouch)).toHaveCount(way === "minutes" ? 1 : 0);
  await passkey.finger(false);
  await button(dialog, confirm).click();
  if (way === "proof") {
    await expect(dialog.getByRole("alert")).toContainText("Nothing was done.");
    expect(await read()).toEqual(before);
    await passkey.finger(true);
    await button(dialog, confirm).click();
  }
  await expect(dialog).toHaveCount(0);
  await passkey.finger(true);
  expect(await read()).not.toEqual(before);
  expect(await passkey.touches()).toBe(touches + (way === "proof" ? 1 : 0));
}
const strip = (page: Page) => page.getByRole("group", { name: "Time of your last proof" });
const isFrozen = (view: WorkspaceView) => view.frozen;
type Hand = Parameters<typeof costs>[1];
async function freezeAndResume(hand: Hand) {
  await button(hand.page, "Freeze all").first().click();
  await costs("free", hand, "Freeze all", isFrozen);
  await expect(strip(hand.page)).toHaveCount(0);
  await button(hand.page, "Resume work").first().click();
  await costs("proof", hand, "Resume work", isFrozen);
}
const task = (title: string, instruction: string, more: Partial<NewTask> = {}): IntentBody => ({ kind: "create", task: { title, instruction, work: "documentation",
  repository: null, milestone: null, priority: null, requires: [], resources: [], ...more } });
const agentOf = (view: WorkspaceView, name: string): Agent => view.agents.find(agent => agent.name === name)!;
// One more chat with a working session of eight hours. It says where it works, and only such a chat can work without an end.
const hand = "Rope hand";
async function takeOn({ programs, machine }: Pick<Kit, "programs" | "machine">, role: "builder" | "orchestrator" = "builder") {
  const chat = await programs.tell("visit");
  await expect.poll(async () => (await programs.tell("view")).clients.map(({ fingerprint }) => fingerprint)).toContain(chat.fingerprint);
  await machine.act(({ clients, policyVersion }) => ({ kind: "grant", clientId: clients.find(({ fingerprint }) => fingerprint === chat.fingerprint)!.id,
    name: hand, role, tier: "B", confirmed: false, durationMs: 28_800_000, policyVersion }));
  return chat;
}

test("a resume needs the passkey, the minutes after it need no touch, and “End now” and each freeze end them", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const at = { programs, ...await addPhone({ programs, machine, phone }) }, { page } = at;
  const approve = async (way: "minutes" | "proof", what: string) => {
    await goTo(page, "Approvals");
    await page.getByRole("button", { name: new RegExp(what) }).click();
    await button(page, "Approve").click();
    await page.getByRole("dialog").getByLabel("What you checked").fill("I looked at it.");
    await costs(way, at, "Approve", ({ approvals }) => approvals.some(({ action }) => action === what));
  };
  await expect(strip(page)).toHaveCount(0);
  await freezeAndResume(at);
  await expect(strip(page)).toContainText("No touch for most actions until");
  await approve("minutes", "Start push work for “Publish the harbour map”");
  await button(strip(page), "End now").click();
  await expect(strip(page)).toHaveCount(0);
  await approve("proof", "Start merge work for “Open the old gate”");
  // Inside the minutes of that approval. The freeze ends them, so the resume needs a touch again.
  await expect(strip(page)).toBeVisible();
  await freezeAndResume(at);
});

test("an approval without a note costs the same proof, a rejection is free and has its words, and no result is confirmed without a note", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const at = { programs, ...await addPhone({ programs, machine, phone }) }, { page } = at, dialog = page.getByRole("dialog");
  const waits = (what: string) => ({ approvals }: WorkspaceView) => approvals.some(({ action }) => action === what);
  const open = async (what: string, press: string) => {
    await page.getByRole("button", { name: new RegExp(what) }).click();
    await button(page, press).click();
  };
  await goTo(page, "Approvals");
  const gate = "Start merge work for “Open the old gate”", map = "Start push work for “Publish the harbour map”";
  await open(gate, "Reject");
  await expect(dialog.getByLabel("Reason for the rejection")).toHaveValue("Rejected for now.");
  await costs("free", at, "Reject", waits(gate));
  expect((await programs.tell("view")).tasks.find(({ title }) => title === "Open the old gate")!.evidence).toContain("Rejected for now.");

  await open(map, "Approve");
  await expect(dialog.getByLabel("What you checked")).toHaveValue("");
  await costs("proof", at, "Approve", waits(map));
  await button(strip(page), "End now").click();
  await expect(strip(page)).toHaveCount(0);

  // The made-up agent reports after half a minute.
  const lights = ({ tasks }: WorkspaceView) => tasks.find(({ title }) => title === "Repaint the harbour lights")!.phase;
  await expect.poll(async () => lights(await programs.tell("view")), { timeout: 60_000 }).toBe("verification");
  await goTo(page, "Tasks");
  await page.getByRole("button", { name: /Repaint the harbour lights/ }).first().click();
  await button(page, "Confirm result").first().click();
  const note = dialog.getByLabel("What you checked");
  for (const nothing of ["", "   "]) {
    await note.fill(nothing);
    await expect(button(dialog, "Confirm result")).toBeDisabled();
    await expect(button(dialog, "Confirm result")).toHaveAccessibleDescription(/Complete the required fields first\./);
  }
  expect(lights(await programs.tell("view"))).toBe("verification");
  await note.fill("I looked at the lights.");
  await costs("proof", at, "Confirm result", lights);
});

test("a later end and no end of a working session need a proof of their own, also inside the minutes, and an earlier end is free", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  await takeOn({ programs, machine });
  const at = { programs, ...await addPhone({ programs, machine, phone }) }, { page } = at;
  const end = (view: WorkspaceView) => agentOf(view, hand).session!.expires, left = async () => {
    const view = await programs.tell("view");
    return Math.round((end(view)! - view.now) / 3_600_000);
  };
  const set = async (way: "free" | "proof", length: string) => {
    await button(page, `Extend the working session of ${hand}`).click();
    await page.getByRole("dialog").getByRole("radio", { name: length }).check();
    await costs(way, at, `Set to ${length === "No end" ? "no end" : length}`, end);
  };
  await goTo(page, "Machines");
  await set("proof", "24 hours");
  expect(await left()).toBe(24);
  await freezeAndResume(at);
  await expect(strip(page)).toBeVisible();
  await set("proof", "7 days");
  await set("proof", "No end");
  expect(end(await programs.tell("view"))).toBe(null);
  await set("free", "2 hours");
  expect(await left()).toBe(2);
});

test("after a restart the phone is back by itself and only its minutes are over, and a working session that is over starts again without an end only with a proof", async ({ programs, machine, phone }) => {
  test.setTimeout(180_000);
  await machine.setUpAndTurnOn();
  await takeOn({ programs, machine });
  const at = { programs, ...await addPhone({ programs, machine, phone }) }, { page, passkey } = at;
  await freezeAndResume(at);
  await expect(strip(page)).toBeVisible();
  const before = await machine.read(), keys = async () => (await passkey.list()).map(({ credentialId, signCount }) => [credentialId, signCount]), had = await keys();
  await goTo(page, "Overview");
  const titles = await wordsIn(page, "h1");
  await programs.restart(async () => {
    await expect(connection(page)).not.toHaveText("Connected");
    await programs.tell("sessionsEnd");
  });
  // The sign-in is kept at the machine, so nobody presses anything and no passkey is asked for.
  await expect(connection(page)).toHaveText("Connected", { timeout: 60_000 });
  await expect(page.getByText("Old data.")).toHaveCount(0);
  await expect(strip(page)).toHaveCount(0);
  expect([await titles(), await keys()]).toEqual([["Overview"], had]);
  // The one at the machine is over, as the older test says. Its list has the same browser, and no other.
  await machine.signIn();
  const ids = (now: typeof before) => now.browsers.map(({ id, state }) => [id, state]);
  expect(ids(await machine.read())).toEqual(ids(before));

  await programs.tell("visit");
  await freezeAndResume(at);
  await goTo(page, "Machines");
  const row = page.getByRole("listitem").filter({ hasText: hand }).filter({ has: button(page, `Extend the working session of ${hand}`) });
  await expect(row).toContainText("Extend the working session to continue.");
  await button(row, `Extend the working session of ${hand}`).click();
  await page.getByRole("dialog").getByRole("radio", { name: "No end" }).check();
  await costs("proof", at, "Set to no end", view => agentOf(view, hand).session!.expires);
  expect(agentOf(await programs.tell("view"), hand).session!.expires).toBe(null);
});

// The view that a phone starts in. Nothing here goes to another page.
const needsYou = (page: Page) => page.getByRole("main", { name: "Needs you", exact: true });
test("a phone starts in “Needs you” after it was added, and approves, freezes and resumes straight from there", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const at = { programs, ...await addPhone({ programs, machine, phone }) }, { page } = at, view = needsYou(page);
  await expect(view).toBeVisible();
  await expect(page).toHaveURL(/#\/A\/needs-you$/);
  const waits = (what: string) => ({ approvals }: WorkspaceView) => approvals.some(({ action }) => action === what);
  const approve = async (way: "proof" | "minutes", what: string) => {
    await button(view, `Approve: ${what}`).click();
    await costs(way, at, "Approve", waits(what));
    await expect(button(view, `Approve: ${what}`)).toHaveCount(0);
    expect(waits(what)(await programs.tell("view"))).toBe(false);
  };
  await approve("proof", "Start push work for “Publish the harbour map”");
  await expect(view.getByRole("group", { name: "Time of your last proof" })).toContainText("No touch for most actions until");
  await approve("minutes", "Start merge work for “Open the old gate”");
  await button(page, "Freeze all").click();
  await costs("free", at, "Freeze all", isFrozen);
  await expect(view.getByRole("region", { name: "Everything is frozen" })).toContainText(/ in flight/);
  await expect(strip(page)).toHaveCount(0);
  await button(page, "Resume work").click();
  await costs("proof", at, "Resume work", isFrozen);
  await expect(view.getByRole("region", { name: "Everything is frozen" })).toHaveCount(0);
  await expect(button(page, "Freeze all")).toBeEnabled();
  await expect(view).toBeVisible();
});

test("“Needs you” stays through a restart of the service, tells of the past meanwhile, and comes back without a press", async ({ programs, machine, phone }) => {
  test.setTimeout(180_000);
  await machine.setUpAndTurnOn();
  const { page, passkey } = await addPhone({ programs, machine, phone }), view = needsYou(page), touches = await passkey.touches();
  const now = /(wait for|waits for|need|needs) you$/, past = /(waited for|needed) you at \d\d:\d\d$/;
  await expect(heading(page)).toHaveText(now);
  const titles = await wordsIn(page, "h1");
  await programs.restart(async () => {
    await expect(connection(page)).not.toHaveText("Connected");
    await expect(view).toContainText("Old data.");
    await expect(heading(page)).toHaveText(past);
    // It stays readable, and nothing can be sent.
    await expect(button(view, "Approve: Start push work for “Publish the harbour map”")).toBeDisabled();
    await expect(button(page, "Freeze all")).toBeDisabled();
  });
  await expect(connection(page)).toHaveText("Connected", { timeout: 60_000 });
  await expect(heading(page)).toHaveText(now);
  await expect(page.getByText("Old data.")).toHaveCount(0);
  await expect(view).toBeVisible();
  // No other page and no sign-in stood there for a moment.
  expect((await titles()).filter(title => !now.test(title) && !past.test(title))).toEqual([]);
  expect(await passkey.touches()).toBe(touches);
});

test("tier B to A is free, and A to B needs a proof of its own, also inside the minutes", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const at = { programs, ...await addPhone({ programs, machine, phone }) }, { page } = at;
  const set = async (way: "free" | "proof", tier: "A" | "B") => {
    await button(page.getByRole("group", { name: "Tier of Lamp keeper" }), `Tier ${tier}`).click();
    await costs(way, at, `Set tier ${tier}`, view => agentOf(view, "Lamp keeper").tier);
    expect(agentOf(await programs.tell("view"), "Lamp keeper").tier).toBe(tier);
  };
  await goTo(page, "Approvals");
  await set("free", "A");
  await set("proof", "B");
  await freezeAndResume(at);
  await expect(strip(page)).toBeVisible();
  await set("free", "A");
  await set("proof", "B");
});

test("an old chat leaves the list with a proof, and inside the minutes without another one", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  const at = { programs, ...await addPhone({ programs, machine, phone }) }, { page } = at;
  const lead = (name: string) => ({ agents, policyVersion }: WorkspaceView) => ({ kind: "role", agentId: agents.find(agent => agent.name === name)!.id, role: "orchestrator", primary: true, policyVersion } as const);
  // It directs an open task, and that alone keeps it on the list once it has gone.
  const old = async () => {
    await takeOn({ programs, machine }, "orchestrator");
    await machine.act(lead(hand), () => task("Coil the spare rope", "Left to right."), lead("Harbour lead"));
    await programs.tell("leave");
    await machine.act(({ agents, policyVersion }) => ({ kind: "revoke", agentId: agents.find(({ name }) => name === hand)!.id, policyVersion }));
  };
  const remove = async (way: "minutes" | "proof") => {
    await button(page, `Remove ${hand} from the list`).click();
    await expect(page.getByRole("list", { name: "Tasks that close" })).toContainText("Coil the spare rope");
    await costs(way, at, "Remove from the list", ({ agents, tasks }) => [agents.some(({ name }) => name === hand), tasks.filter(({ title, phase }) => title === "Coil the spare rope" && phase === "created").length]);
    expect(agentOf(await programs.tell("view"), hand)).toBeUndefined();
  };
  await old();
  await goTo(page, "Machines");
  await remove("proof");
  await expect(strip(page)).toBeVisible();
  await old();
  await remove("minutes");
});

test("a message and the next step of a task go from the phone without a touch", async ({ programs, machine, phone }) => {
  await machine.setUpAndTurnOn();
  await takeOn({ programs, machine });
  const at = { programs, ...await addPhone({ programs, machine, phone }) }, { page } = at;
  await goTo(page, "Messages");
  const text = "Please look at the third lamp.", composer = page.getByRole("region", { name: "Write a message" });
  const agents = composer.getByRole("combobox", { name: "Agent", exact: true });
  await agents.selectOption(await agents.getByRole("option", { name: new RegExp(`^${hand}, builder`) }).getAttribute("value"));
  await composer.getByRole("textbox", { name: "Message", exact: true }).fill(text);
  await button(composer, "Review and send").click();
  await costs("free", at, `Send to ${hand}`, ({ messages }) => messages.filter(message => message.text === text).map(({ sender }) => sender));
  const seen = (await programs.tell("view")).messages.filter(message => message.text === text);
  expect(seen.map(({ sender }) => sender)).toEqual(["operator"]);

  await goTo(page, "Tasks");
  await page.getByRole("button", { name: /Tidy the rope store/ }).first().click();
  await button(page, "Send to builder").first().click();
  await costs("free", at, "Send to builder", ({ tasks }) => tasks.find(({ title }) => title === "Tidy the rope store")!.phase === "created");
});

// ---- #52: what the phone gets to see ----

// Looks like a key and is none. In pieces, so that no check of this repository takes it for one.
const madeUpKey = ["sk", "practiceonlypracticeonly"].join("-");
// A list of History stays as it is once older entries were loaded, so there a new view alone would take nothing away.
for (const [what, section, opener] of [["folder", "Agents", null], ["secret", "Tasks", /Oil the winch/], ["secret", "History", null]] as const) {
  test(`the stricter view takes a ${what} in ${section} off the screen of the phone without a reload`, async ({ programs, machine, phone }) => {
    await machine.setUpAndTurnOn();
    const { folder } = await programs.tell("visit"), wide = what === "folder" ? folder : madeUpKey;
    // One page of History is 20 entries.
    if (section === "History") await machine.act(...Array.from({ length: 20 }, (_, count) => () => task(`Old note ${count + 1}`, "By year.")));
    await machine.act(() => task("Oil the winch", `The old note says ${madeUpKey} and nothing else.`), () => task("Sort the old notes", "By year."),
      ({ tasks }) => {
        const { id, version } = tasks.find(({ title }) => title === "Sort the old notes")!;
        return { kind: "retire", outcome: "superseded", evidence: `One of them says ${madeUpKey}.`, taskId: id, taskVersion: version };
      });
    const { page } = await addPhone({ programs, machine, phone });
    let loads = 0;
    page.on("load", () => { loads++; });
    await goTo(page, "History");
    await expect(page.getByRole("searchbox", { name: "Search activity" })).toBeVisible();
    await goTo(page, section);
    if (opener) await page.getByRole("button", { name: opener }).first().click();
    if (section === "History") {
      await button(page, "Load older activity").click();
      await expect(page.getByText("This is the start of the recorded activity.")).toBeVisible();
    }
    await expect(page.getByText(wide).first()).toBeVisible();

    await machine.settings();
    await through(machine.page, "Change what they see", "Save", dialog => dialog.getByRole("radio", { name: /^Stricter view/ }).check());
    // Nobody touches the phone.
    await expect(page.getByText(wide)).toHaveCount(0);
    const words = await wordsIn(page, "body");
    await expect(connection(page)).toHaveText("Connected", { timeout: 30_000 });
    for (const each of sections) {
      await goTo(page, each);
      await expect(page.getByRole("main", { name: each, exact: true })).toBeVisible();
      if (each === "Tasks") {
        await page.getByRole("button", { name: /Oil the winch/ }).first().click();
        await expect(page.getByText("The old note says [redacted] and nothing else.").first()).toBeVisible();
      }
    }
    await goTo(page, "History");
    await expect(page.getByText("the history can be searched only at the machine")).toBeVisible();
    await expect(page.getByRole("searchbox")).toHaveCount(0);
    const all = (await words()).join("\n");
    expect([folder, madeUpKey].filter(word => all.includes(word))).toEqual([]);
    expect(loads).toBe(0);
  });
}

test("a workspace near the largest message still reaches the phone, with its newest work and every open task", async ({ programs, machine, phone }) => {
  test.setTimeout(240_000);
  await machine.setUpAndTurnOn();
  // Three bytes for each letter, as long as the fields allow, and as many as the workspace takes.
  const long = (start: string, most: number) => start.padEnd(most, "灯"), most = 983_040;
  const open = 200 - (await programs.tell("view")).tasks.length;
  await machine.act(...Array.from({ length: open }, (_, count) => ({ tasks }: WorkspaceView) => task(long(`Lamp ${count + 1} `, 120), long("", 240),
    { repository: long("", 80), milestone: long("", 80), requires: tasks.slice(0, 8).map(({ id }) => id), resources: Array.from({ length: 8 }, (_, part) => `lamp-${count + 1}-part-${part + 1}`) })));
  await machine.act(...Array.from({ length: 100 }, (_, count) => ({ agents }: WorkspaceView) => ({ kind: "message", to: { kind: "agent", id: agentOf({ agents } as WorkspaceView, count % 2 ? "Lamp keeper" : "Harbour lead").id },
    text: long(`Note ${count + 1} `, 1_600), taskId: null, replyTo: null, ackRequested: false } as const)));
  const now = await programs.tell("view"), bytes = Buffer.byteLength(JSON.stringify(now));
  // The service had to leave out the oldest messages, so more does not go into one view.
  expect(now.omitted.messages).toBeGreaterThan(0);
  expect(now.messages.length + now.omitted.messages).toBe(100);
  expect(bytes).toBeLessThanOrEqual(most);
  expect(bytes).toBeGreaterThan(most - 10_000);
  // What the relay hands to the phone. It comes sealed and in pieces, and this is the most of one connection.
  let taken = 0;
  phone.context.on("page", page => page.on("websocket", socket => {
    let got = 0;
    socket.on("framereceived", ({ payload }) => { taken = Math.max(taken, got += payload.length); });
  }));
  const { page } = await addPhone({ programs, machine, phone });
  const whole = async () => {
    await goTo(page, "Tasks");
    for (const count of [1, open]) await expect(page.getByRole("button", { name: new RegExp(`^Lamp ${count} `) }).first()).toBeAttached();
    await goTo(page, "Messages");
    await expect(page.getByRole("main")).toContainText("Note 100");
  };
  await whole();
  expect(taken).toBeGreaterThan(bytes);
  await test.step("a change after it arrives too, and so does the whole view after a reload", async () => {
    await machine.act(({ agents }) => ({ kind: "message", to: { kind: "group", ids: agents.map(({ id }) => id) }, text: "The last one.", taskId: null, replyTo: null, ackRequested: false }));
    await expect(page.getByRole("main")).toContainText("The last one.");
    await page.reload();
    await expect(connection(page)).toHaveText("Connected", { timeout: 30_000 });
    await expect(page.getByRole("main")).toContainText("The last one.");
    await whole();
  });
});
