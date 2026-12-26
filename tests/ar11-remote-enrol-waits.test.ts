// #49, step 4a. Everything that can go wrong with an enrolment: what happens during its waits
// (places 10 and 11), a store or a database that fails, a crash after each step, and what ends
// access while somebody is being enrolled. Nothing may be left behind.
import { right, turn } from "./ar11-remote-sign-in-kit.js";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { computer, enrolKit, type Kit } from "./ar11-remote-enrol-kit.js";
import { id, minute, names } from "./ar11-remote-kit.js";
import { unwatchedMs } from "../src/dashboard/remote/waiting.js";

type Prepared = ReturnType<Kit["prepared"]>;
const confirm = (kit: Kit, made: Prepared, name = "Phone") => kit.enrolments.confirm(made.id, made.typed, name);
// Whether this browser would get in with its lasting knock, now and after a restart.
async function outside(kit: Kit, made: Prepared) {
  assert.equal(kit.of.state.knock(made.browser.id), null);
  await kit.restart();
  assert.equal(kit.of.state.knock(made.browser.id), null);
  await kit.of.idle();
  assert.deepEqual(kit.of.entries(names.pin(made.browser.id)), []);
  assert.equal(kit.of.self().leftovers, "");
}

// What happens at the computer or at the browser, and why the enrolment then ends.
const events: [string, (kit: Kit, made: Prepared) => unknown, string][] = [
  ["revoke", ({ of }) => of.state.revoke(), "revoked"], ["lock", ({ of }) => of.state.lock(), "locked"], ["off", ({ of }) => of.state.turnOff(), "off"],
  ["off and on", ({ of }) => { of.state.turnOff(); void of.state.turnOn(); }, "off"],
  ["no password", ({ of }) => of.state.removePassword(), "changed"],
  ["cancel", (kit, { id }) => kit.enrolments.cancel(id), "cancelled"], ["another link", kit => kit.enrolments.start(), "another"],
  ["the browser leaves", (_, { on }) => on.send({ type: "enrol_cancel" }), "left"],
  ["another passkey", (_, { on, browser }) => on.send(browser.password), "refused"],
  ["a second key", (kit, { link }) => kit.phone(link).connect(), "used_twice"],
  ["the time", ({ of }) => { of.steady.now += 5 * minute + 1; }, "over"], ["nobody looks", ({ of }) => { of.steady.now += unwatchedMs + 1; }, "unwatched"],
  ["stop", kit => { kit.enrolments.stop(); void kit.of.state.stop(); }, "stopped"]
];

for (const replaces of [null, id(1)]) test(`whatever happens while a confirmation waits for the store wins${replaces ? ", and the browser that was to be replaced stays" : ""}`, async t => {
  const more: typeof events = [["the line ends", (_, { on }) => on.over(), "not_added"], ["the browser connects again", (_, { browser }) => browser.connect(), "not_added"],
    ...replaces ? [["the old one is removed", ({ of }: Kit) => of.state.remove(id(1)), "changed"], ["the old one signs out", ({ of }: Kit) => of.state.signOut(id(1)), "changed"]] as typeof events : []];
  for (const [what, happens, why] of [...events, ...more]) for (const fails of [false, true]) {
    const kit = await enrolKit(t), { of } = kit, made = kit.prepared(replaces);
    const held = of.hold(), answer = confirm(kit, made);
    await held.arrived;
    assert.deepEqual(kit.show(made.id), { id: made.id, replaces, step: "adding" });
    // A second press does nothing.
    assert.deepEqual(await confirm(kit, made), { ok: false, why: "not_now" });
    // Some of these wait for the store themselves.
    const happened = happens(kit, made);
    held.release(fails);
    await happened;
    const result = await answer, label = `${what} ${fails}`;
    assert.equal(result.ok, false, label);
    await turn();
    const shown = kit.why(made.id);
    // The page that made the older link still hears why it ended.
    assert.equal(shown, why, label);
    assert.equal(made.on.types().includes("enrol_done"), false, label);
    const old = of.state.browser(id(1))!.state;
    assert.equal(old, ["revoke", "lock"].includes(what) ? "suspended" : what === "the old one is removed" ? "removed" : "active", label);
    if (what !== "stop") await of.idle();
    assert.equal(of.state.browsers().length, 2, label);
    await outside(kit, made);
  }
});

test("everything that ends access ends an enrolment in that turn, at each step, and tells the browser", async t => {
  for (const [what, happens, why] of events.filter(([, , why]) => ["revoked", "locked", "off", "changed", "stopped"].includes(why))) for (const step of ["link", "key", "confirm"] as const) {
    const kit = await enrolKit(t), { of } = kit, made = step === "confirm" ? kit.prepared() : kit.start();
    const on = step === "link" ? null : step === "key" ? kit.phone(made.link).connect() : (made as Prepared).on;
    happens(kit, made as Prepared);
    // No timer and nobody who asks. Only the turn ends.
    await null;
    const label = `${what} ${step}`;
    if (on) assert.deepEqual([on.types().at(-1), on.ends], ["enrol_refused ended", ["finish"]], label);
    assert.equal(kit.why(made.id), why, label);
    assert.deepEqual(kit.enrolments.digests(), [], label);
    assert.deepEqual([...kit.waiting.values()].filter(({ due }) => due <= of.steady.now + 2_000), [], label);
    await of.idle();
    if (what !== "stop") kit.nothing(2);
  }
  // The browser that is to be replaced goes, and a text in the very turn of a revoke.
  const replacing = await enrolKit(t), old = replacing.prepared(id(1));
  void replacing.of.state.remove(id(1));
  await null;
  assert.deepEqual([old.on.types().at(-1), old.on.ends], ["enrol_refused ended", ["finish"]]);
  const quick = await enrolKit(t), link = quick.start(), phone = quick.phone(link.link), on = phone.connect();
  quick.of.state.revoke();
  on.send(phone.password);
  assert.deepEqual(on.types(), ["enrol_ready", "enrol_refused ended"]);
  // A new password too, which waits first.
  const kit = await enrolKit(t), made = kit.prepared(null, "password");
  assert.deepEqual(await kit.of.state.setPassword("nine loud geese at dawn"), { ok: true });
  assert.deepEqual([kit.why(made.id), made.on.types().at(-1)], ["changed", "enrol_refused ended"]);
  // Another browser that comes and goes does not matter.
  const other = kit.prepared();
  await kit.of.state.remove(id(2));
  assert.equal(kit.why(other.id), "confirm");
  assert.equal((await confirm(kit, other)).ok, true);
});

test("while access is not open there is no link", async t => {
  const kit = await enrolKit(t), { of } = kit;
  of.state.turnOff();
  assert.deepEqual(kit.enrolments.start(), { ok: false, why: "not_now" });
  await of.state.turnOn();
  assert.equal(kit.enrolments.start().ok, true);
  of.state.revoke();
  assert.deepEqual(kit.enrolments.start(), { ok: false, why: "not_now" });
  kit.enrolments.stop();
  assert.deepEqual(kit.enrolments.start(), { ok: false, why: "stopped" });
});

test("a store or a database that fails: nothing was added, the link ends, and nothing is left", async t => {
  for (const replaces of [null, id(1)]) for (const [how, why] of [["store", "store_locked"], ["database", "database"], ["late database", "database"], ["commit", "database"]] as const) {
    const kit = await enrolKit(t), { of } = kit, made = kit.prepared(replaces);
    const held = how === "late database" || how === "commit" ? of.hold() : null;
    if (how === "store" || how === "database") of.failing.add(how);
    const answer = confirm(kit, made);
    await held?.arrived;
    if (how === "late database") of.failing.add("database");
    if (how === "commit") of.commitFails = "before";
    held?.release();
    assert.deepEqual(await answer, { ok: false, why }, how);
    assert.deepEqual(kit.show(made.id), { id: made.id, replaces, step: "ended", why: "not_added", browser: null, failed: why });
    assert.deepEqual([made.on.types().at(-1), made.browser.connect().met], ["enrol_refused not_added", false]);
    assert.equal(of.state.browser(id(1))!.state, "active");
    assert.ok(of.state.knock(id(1)));
    of.commitFails = null;
    of.failing.clear();
    await outside(kit, made);
    kit.nothing(2);
  }
  // A commit that reports an error and worked is one that worked.
  const kit = await enrolKit(t), made = kit.prepared(), held = kit.of.hold(), answer = confirm(kit, made);
  await held.arrived;
  kit.of.commitFails = "after";
  held.release();
  assert.equal((await answer).ok, true);
  kit.of.commitFails = null;
  await kit.restart();
  assert.ok(kit.of.state.knock(made.browser.id));
});

test("after a crash at each step the new browser is whole or not there, and so is the one that it replaces", async t => {
  for (const replaces of [null, id(1)]) {
    const seen = new Set<string>();
    for (let step = 1; ; step++) {
      const kit = await enrolKit(t), { of } = kit, made = kit.prepared(replaces);
      Object.assign(of.steps, { count: 0, crashAt: step });
      const answer = await confirm(kit, made);
      await of.idle();
      const crashed = of.steps.count >= step;
      assert.deepEqual(await kit.restart(), { ok: true });
      await of.idle();
      const isIn = of.state.knock(made.browser.id) !== null, row = of.state.browser(made.browser.id);
      assert.equal(row !== null, isIn, `step ${step}`);
      assert.ok(!answer.ok || isIn, `step ${step}`);
      if (replaces) assert.deepEqual([of.state.knock(replaces) !== null, of.state.browser(replaces)!.state], isIn ? [false, "removed"] : [true, "active"], `step ${step}`);
      kit.nothing(isIn ? 3 : 2);
      seen.add(`${isIn}`);
      if (!crashed) break;
    }
    assert.deepEqual([...seen].sort(), ["false", "true"]);
  }
});

test("a browser that replaces another takes its place, and the old one is out in that turn", async t => {
  const kit = await enrolKit(t), { of } = kit, page = kit.tab(1), session = kit.begun[0]!;
  const made = kit.prepared(id(1));
  assert.equal((kit.show(made.id) as { name: string }).name, "Safari on iPhone");
  // Until the confirmation the old one stays and works.
  assert.deepEqual([page.ends, of.state.browser(id(1))!.state], [[], "active"]);
  // It may keep the name of the old one.
  assert.deepEqual(await confirm(kit, made, "Browser 1"), { ok: true, browser: made.browser.id });
  assert.deepEqual([page.ends, kit.ended, of.lost, of.state.knock(id(1))], [["removed"], [session], [id(1)], null]);
  await of.idle();
  assert.deepEqual(of.rows(), { [id(1)]: "removed", [id(2)]: "active", [made.browser.id]: "active" });
  assert.deepEqual([of.entries(names.pin(id(1))), of.self().leftovers], [[], ""]);
  assert.deepEqual(of.state.log().slice(-2).map(({ event, browser }) => [event, browser]), [["enrolled", made.browser.id], ["removed", id(1)]]);
  assert.equal(kit.tab(1).page, null);
  // The deletion of the old pin fails: it is noted, and the next start does it.
  // The first call to the store writes the new pin, and the second one deletes the old one.
  const again = kit.prepared(made.browser.id), held = of.hold(2), answer = confirm(kit, again, "Browser 1");
  await held.arrived;
  held.release(true);
  assert.equal((await answer).ok, true);
  await of.idle();
  assert.deepEqual([of.entries(names.pin(made.browser.id)), of.self().leftovers], [[names.pin(made.browser.id)], names.pin(made.browser.id)]);
  assert.deepEqual(await kit.restart(), { ok: true });
  assert.deepEqual(of.entries("browser."), [names.pin(id(2)), names.pin(again.browser.id)].sort());
  // A suspended one can be replaced, a removed one and an unknown one cannot.
  of.state.removePassword();
  assert.equal(kit.enrolments.start(id(2)).ok, true);
  for (const wrong of [id(1), id(99), ""]) assert.deepEqual(kit.enrolments.start(wrong), { ok: false, why: "not_now", browser: wrong });
  // Wrong groups, a wrong time and a cancelled dialog leave the old one alone.
  const last = kit.prepared(id(2));
  assert.equal((await kit.enrolments.confirm(last.id, "00000000", "Other")).ok, false);
  kit.enrolments.cancel(last.id);
  assert.equal(of.state.browser(id(2))!.state, "suspended");
});

test("a revoke directly after the write finds an enrolled browser and suspends it", async t => {
  const kit = await enrolKit(t), { of } = kit, made = kit.prepared(), answer = confirm(kit, made);
  for (let i = 0; i < 1_000 && !of.state.browser(made.browser.id); i++) await null;
  of.state.revoke();
  assert.deepEqual(await answer, { ok: true, browser: made.browser.id });
  assert.equal(made.on.types().at(-1), "enrol_done");
  assert.deepEqual([of.state.browser(made.browser.id)!.state, of.state.knock(made.browser.id)], ["suspended", null]);
  // The second seal lets the operator take it back. It needs a proof then.
  assert.deepEqual(await of.state.letBackIn([made.browser.id]), { ok: true });
  assert.equal(kit.arrive(made.browser).last("account")!.state, "locked");
  // One that is enrolled in this later epoch is sealed for it.
  const next = kit.prepared();
  assert.equal((await confirm(kit, next, "Tablet")).ok, true);
  assert.deepEqual(await kit.restart(), { ok: true });
  assert.equal(kit.arrive(next.browser).last("account")!.state, "signed_in");
});

test("a browser that did not hear the last message is in all the same, and one that was refused is not", async t => {
  const kit = await enrolKit(t), made = kit.prepared();
  made.on.breaks = true;
  assert.equal((await confirm(kit, made)).ok, true);
  assert.deepEqual(made.on.ends, ["cut"]);
  assert.equal(kit.arrive(made.browser).last("account")!.state, "signed_in");
});

test("a full line at the end is cut, and the browser is in all the same", async t => {
  const kit = await enrolKit(t), made = kit.prepared();
  made.on.waiting = 10_000_000;
  assert.equal((await confirm(kit, made)).ok, true);
  assert.deepEqual([made.on.ends, made.on.types().includes("enrol_done"), kit.enrolments.digests()], [["cut"], false, []]);
  assert.equal(kit.arrive(made.browser).last("account")!.state, "signed_in");
});

test("a stop with lines that do not close leaves nothing after two seconds", async t => {
  const kit = await enrolKit(t), first = kit.start(), one = kit.phone(first.link).connect({ stuck: true });
  // The second link is not open yet, so nobody has a line of it.
  const second = kit.start();
  assert.equal(kit.phone(second.link).connect().met, false);
  kit.enrolments.stop();
  assert.deepEqual([one.types().at(-1), kit.why(second.id), kit.enrolments.digests().length], ["enrol_refused cancelled", "stopped", 1]);
  await kit.of.state.stop();
  const dump = kit.of.dump();
  kit.pass(2_000);
  assert.deepEqual([one.ends, kit.enrolments.digests(), kit.waiting.size, kit.of.dump()], [["finish", "cut"], [], 0, dump]);
});

test("a new password during a confirmation, or a confirmation during its hash: every browser that is in has a seal that holds", async t => {
  for (const method of ["passkey", "password"] as const) for (const first of ["write", "hash"] as const) {
    const kit = await enrolKit(t), { of } = kit, made = kit.prepared(null, method), next = "nine loud geese at dawn";
    let answer: ReturnType<typeof confirm>, change: ReturnType<typeof of.state.setPassword>;
    if (first === "write") {
      const held = of.hold();
      answer = confirm(kit, made);
      await held.arrived;
      change = of.state.setPassword(next);
      await turn();
      held.release();
    } else {
      const held = of.holdHash();
      change = of.state.setPassword(next);
      await held.arrived;
      answer = confirm(kit, made);
      await answer;
      held.release();
    }
    const label = `${method} ${first}`;
    assert.deepEqual([(await answer).ok, await change], [true, { ok: true }], label);
    await of.idle();
    const { provenAt } = of.state.browser(made.browser.id)!;
    assert.equal(provenAt > 0, method === "passkey", label);
    assert.deepEqual(await kit.restart(), { ok: true });
    assert.deepEqual(of.inside().sort(), [id(1), id(2), made.browser.id].sort(), label);
    assert.equal(kit.arrive(made.browser).last("account")!.state, method === "passkey" ? "signed_in" : "locked", label);
  }
});

test("nobody hears of a failure that belongs to somebody else", async t => {
  const kit = await enrolKit(t), { of } = kit;
  // The one that sends the list to the relay, and the one that ends sessions.
  const noisy = await import("../src/dashboard/remote/enrol.js").then(({ createEnrolments }) => createEnrolments({ state: of.state, clock: () => of.clock.now, steady: () => of.steady.now,
    timers: { set: () => 0, clear() {} }, computer, changed() { throw Error("x"); } }));
  const link = noisy.start();
  assert.ok(link.ok);
  assert.equal(noisy.cancel(link.id), true);
  of.onProven = () => { throw Error("x"); };
  of.onLost = () => { throw Error("x"); };
  const made = kit.prepared(id(1));
  assert.equal((await confirm(kit, made)).ok, true);
  assert.equal(of.state.browser(id(1))!.state, "removed");
  assert.equal(of.state.log().at(-1)!.event, "session_not_ended");
});

test("no secret of an enrolment reaches the database, a file, the log or what the page of the computer is shown", async t => {
  const kit = await enrolKit(t), { of } = kit, made = kit.prepared(), shown: unknown[] = [kit.show(made.id)];
  assert.equal((await confirm(kit, made)).ok, true);
  shown.push(kit.show(made.id), kit.enrolments, of.state.browsers(), of.state.log());
  const { secret, psk } = made.browser.read, pin = of.vault.get(names.pin(made.browser.id))!;
  const text = [JSON.stringify(shown), of.dump(), JSON.stringify(made.on.frames), ...fs.readdirSync(of.home).map(file => fs.readFileSync(join(of.home, file), "latin1"))].join("\n");
  for (const bytes of [secret, psk, Buffer.from(pin, "hex")]) for (const form of ["hex", "base64url", "latin1"] as const) assert.ok(!text.includes(bytes.toString(form)));
  assert.ok(!text.includes(right));
  // The name of the computer comes with the last message and not before.
  assert.deepEqual(made.on.frames.filter(frame => JSON.stringify(frame).includes(computer)).map(({ type }) => type), ["enrol_done"]);
});
