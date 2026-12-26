// #49, step 7d. The whole path of remote access in Chromium, by clicks: at the machine and on the phone. The
// one STAND-IN that stays is breakLink, for a computer whose cryptography fails. See path.config.ts for how
// to run it.
import type { Page } from "@playwright/test";
import { qrOf } from "../src/shared/qr";
import { sections } from "../src/contracts";
import { notAddedTitle, signOutWords } from "../src/shell/remote-words";
import { button, connection, expect, goTo, passkeyOf, test, through, type Kit, type Programs } from "./support/path-kit";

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

// From the link in the dialog to the browser that is in. Every step is a click or typed.
async function add<Made>({ programs, machine, phone }: Pick<Kit, "programs" | "machine"> & { phone: Pick<Kit["phone"], "open"> }, name: string, prove: (page: Page) => Promise<Made>) {
  const link = await machine.newLink(), dialog = machine.page.getByRole("dialog");
  const page = await phone.open(new URL(link).hash);
  const made = await prove(page);
  const shown = page.getByRole("group", { name: "Five groups to compare" });
  await expect(shown).toBeVisible();
  const groups = (await shown.innerText()).trim().split(/\s+/);
  expect(groups).toHaveLength(5);
  // The machine shows three of them. The other two are only on the phone.
  await expect(dialog.locator(".add-browser-groups")).toHaveText(groups.slice(0, 3).join(" "));
  for (const group of groups.slice(3)) await expect(dialog).not.toContainText(group);
  await dialog.getByLabel("The last 2 groups that the browser shows").fill(groups.slice(3).join(" "));
  await dialog.getByLabel("Name").fill(name);
  await button(dialog, "Add").click();
  await expect(dialog.getByRole("alert")).toHaveText(`${name} is added.`);
  await button(dialog, "Close").click();
  expect(new URL(link).origin).toBe(programs.at.page);
  return { page, link, made };
}
async function addPhone(kit: Parameters<typeof add>[0], name = "The phone") {
  const { made: passkey, ...more } = await add(kit, name, async page => {
    const passkey = await passkeyOf(page);
    await button(page, "Add this browser").click();
    await button(page, "Make a passkey for this browser").click();
    await button(page, "Use it once to check").click();
    return passkey;
  });
  // The passkey that was just used counts as the sign-in. A password is typed for the first time after this.
  await expect(connection(more.page)).toHaveText("Connected");
  return { ...more, passkey };
}
const signIn = (page: Page) => button(page, "Sign in with your passkey").click();
async function signOut(page: Page) {
  await button(page, "This browser").click();
  await page.getByRole("menuitem", { name: /^Sign out/ }).click();
}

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
    // The longest it gets, and its buttons are still on the screen. The design "Catch-up" is wider than a phone in the
    // workspace. That is work of its own, so this run stays in the first design.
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
// real relay. It drops only in the connection in which the sign-out was asked for.
for (const [lost, seconds] of [["the last word", 15], ["both words", 15], ["both words and the end of the connection", 90]] as const) {
  test(`a sign-out counts although the relay drops ${lost}`, async ({ programs, machine, phone }) => {
    test.setTimeout(180_000);
    const relay = { sockets: 0, from: 0, words: 0, held: null as string | Buffer | null };
    await phone.context.routeWebSocket(url => url.host === new URL(programs.at.relayAddress).host, socket => {
      const mine = ++relay.sockets, real = socket.connectToServer();
      real.onMessage(word => {
        if (mine !== relay.from) return socket.send(word);
        relay.words++;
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
    relay.from = relay.sockets;
    await signOut(page);
    // The answer alone is enough. Without it the page knows only what the next connection says.
    if (lost === "the last word") await expect(page.getByRole("heading", { name: "You are signed out" })).toBeVisible();
    await expect(button(page, "Sign in with your passkey")).toBeVisible({ timeout: seconds * 1_000 });
    await expect(page.getByText("Practice workspace")).toHaveCount(0);
    // The answer, and the goodbye.
    expect(relay.words).toBe(2);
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
