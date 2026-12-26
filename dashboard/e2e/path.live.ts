// #49, step 7d, the first half: what of the whole path works before the pages for it are in. Each
// step that a page will do later is marked STAND-IN here and in support/path-kit.ts. See path.config.ts for how
// to run it.
import { notAddedTitle } from "../src/shell/remote-words";
import { connection, expect, passkeyOf, test, type Programs } from "./support/path-kit";

const link = (programs: Programs) => expect.poll(() => programs.tell("link"), { timeout: 30_000 });

test("the phone gets the page from the real relay under its policy and hears that it was not added", async ({ programs, machine, phone }) => {
  // STAND-IN (5b): set up and turned on by requests.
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
  // STAND-IN (5b): the switch.
  expect(await machine.ask({ do: "off" })).toEqual({ ok: true, saved: true });
  expect((await machine.read()).link).toBe("none");
  await expect((await phone.open()).getByRole("heading", { name: notAddedTitle.none })).toBeVisible();
  // Longer than the last words and the first wait for another try.
  await machine.page.waitForTimeout(4_000);
  expect(await programs.tell("link")).toBe("none");
  expect(await machine.ask({ do: "on" })).toEqual({ ok: true });
  await link(programs).toBe("connected");
});

test("Off holds against a relay that is switched off, and nothing connects when it is back", async ({ programs, machine }) => {
  await machine.setUpAndTurnOn();
  await programs.tell("relayOff");
  await link(programs).toBe("waiting");
  // STAND-IN (5b): the switch.
  expect(await machine.ask({ do: "off" })).toEqual({ ok: true, saved: true });
  expect((await machine.read()).link).toBe("none");
  await programs.tell("relayOn");
  await machine.page.waitForTimeout(4_000);
  expect([await programs.tell("link"), (await machine.read()).mode]).toEqual(["none", "off"]);
  // The relay was there all the same.
  expect(await machine.ask({ do: "on" })).toEqual({ ok: true });
  await link(programs).toBe("connected");
});

test("On without a relay keeps trying, says so at the machine, and connects once there is one", async ({ programs, machine }) => {
  await machine.setUpAndTurnOn();
  await machine.ask({ do: "off" });
  await programs.tell("relayOff");
  expect(await machine.ask({ do: "on" })).toEqual({ ok: true });
  await expect.poll(async () => (await machine.read()).link).toBe("waiting");
  // STAND-IN (5d): the dialog offers no link while this is not "connected". Here only what it reads is looked at.
  expect((await machine.read()).open).toBe(true);
  await programs.tell("relayOn");
  await link(programs).toBe("connected");
});

test("a link that cannot be made is told as broken at the machine, and only a restart leads out", async ({ programs, machine }) => {
  await machine.setUpAndTurnOn();
  await machine.ask({ do: "off" });
  await programs.tell("breakLink");
  // STAND-IN (5b): the switch, and the line that will say it.
  expect(await machine.ask({ do: "on" })).toEqual({ ok: true });
  await expect.poll(async () => (await machine.read()).link).toBe("broken");
  await machine.ask({ do: "off" });
  await machine.ask({ do: "on" });
  expect((await machine.read()).link).toBe("broken");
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
  await machine.ask({ do: "off" });
  await programs.restart();
  await machine.page.waitForTimeout(2_000);
  expect(await programs.tell("link")).toBe("none");
});

test("the virtual passkey answers at the address of the practice relay, under its policy", async ({ machine, phone }) => {
  await machine.setUpAndTurnOn();
  const page = await phone.open();
  await expect(page.getByRole("heading", { name: notAddedTitle.none })).toBeVisible();
  const passkey = await passkeyOf(page);
  // STAND-IN (6c): the page itself will ask for these two. The service sees nothing of them here.
  const use = () => page.evaluate(async () => {
    const random = () => crypto.getRandomValues(new Uint8Array(32));
    const made = await navigator.credentials.create({ publicKey: { challenge: random(), rp: { name: "AgentRelay" }, user: { id: random(), name: "x", displayName: "x" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { userVerification: "required", residentKey: "required" }, timeout: 5_000 } }) as PublicKeyCredential;
    const used = await navigator.credentials.get({ publicKey: { challenge: random(), userVerification: "required", allowCredentials: [{ type: "public-key", id: made.rawId }], timeout: 5_000 } }) as PublicKeyCredential;
    const { origin } = JSON.parse(new TextDecoder().decode(used.response.clientDataJSON)) as { origin: string };
    return [origin === location.origin, used.id === made.id];
  });
  expect(await use()).toEqual([true, true]);
  expect((await passkey.list()).map(({ rpId }) => rpId)).toEqual(["localhost"]);
  await passkey.finger(false);
  await expect(use()).rejects.toThrow(/NotAllowedError/);
});
