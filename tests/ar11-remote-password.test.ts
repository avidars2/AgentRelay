// #49, step 2. The password: which one may be set, how it is kept, a change at every moment,
// and five wrong tries. The slow hash is simulated except in one test, and so is the store.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { cost, entryOf, matches, passwordBytes, passwordLimits, slowHash, usable, weakness } from "../src/dashboard/remote/password.js";
import { mostTries } from "../src/dashboard/remote/state.js";
import { pinSealHolds, sealHolds } from "../src/dashboard/remote/secrets.js";
import { addresses, id, names, ready, world, type World } from "./ar11-remote-kit.js";

const right = "seven quiet herons at noon", wrong = "seven quiet herons at dusk", next = "another quiet morning";
const ok = { ok: true };
const no = (why: string) => ({ ok: false, why });
const [phone, laptop, desk, tablet] = [id(1), id(2), id(3), id(4)] as const;
const kit = (t: TestContext, count = 2, on = true) => ready(t, count, on, { password: right, tries: 0 });
const go = () => true;
const type = (of: World, text: string, browser = laptop) => of.state.provePassword(browser, text, go);
const tries = (of: World) => of.state.browsers().map(item => item.tries);
const stored = (of: World) => of.db.prepare("SELECT tries FROM dash_remote_browsers ORDER BY id").all().map(row => row.tries);
const events = (of: World) => of.state.log().map(({ event }) => event);
const states = (of: World) => of.state.browsers().map(({ state }) => state);

test("which passwords may be set", () => {
  const host = "agents.example.com";
  assert.deepEqual(passwordLimits, { fewest: 12, most: 128, bytes: 512 });
  const mixed = (length: number) => Array.from({ length }, (_, at) => String.fromCodePoint(0x61 + (at * at + 3 * at) % 23)).join("");
  assert.deepEqual([11, 12, 128, 129].map(length => weakness(mixed(length), host)), ["short", null, null, "long"]);
  // Characters are counted, not their parts: 128 of four bytes are 512 bytes.
  const signs = (length: number) => Array.from({ length }, (_, at) => String.fromCodePoint(0x1f400 + (at * at + 3 * at) % 23)).join("");
  assert.deepEqual([11, 12, 128, 129].map(length => weakness(signs(length), host)), ["short", null, null, "long"]);
  const cases: [string, string | null][] = [
    ["Password1234", "common"], ["passwordpassword", "common"], ["!!Welcome2026!!", "common"], ["1-i-l-o-v-e-y-o-u-1", "common"], ["Qwertzuiop123", "common"], ["dragondragon1", "common"],
    ["aaaaaaaaaaaa", "pattern"], ["AaAaAaAaAaAa", "pattern"], ["121212121212", "pattern"], ["abcdabcdabcdab", "pattern"], ["123456789012", "pattern"], ["098765432109", "pattern"], ["klmnopqrstuv", "pattern"],
    ["AgentRelay-2026", "address"], ["agents.example.com", "address"], ["Agents.Example.Com1", "address"], ["agents-agents", null], ["agents 123456", "address"],
    [right, null], ["agentrelay is my relay", null], ["271828182845904", null], ["\u00fcbermorgen fr\u00fch um acht", null]
  ];
  for (const [text, why] of cases) assert.equal(weakness(text, host), why, text);
  for (const odd of [undefined, null, 7, "", ["a".repeat(20)]]) assert.notEqual(weakness(odd, host), null);
  assert.equal(weakness("a half \uD800 character", host), "long");
});

test("what is hashed has at most 512 bytes, and two ways to write a letter are one", () => {
  assert.equal(passwordBytes("\u00e9".repeat(256))?.length, 512);
  assert.equal(passwordBytes("\u00e9".repeat(256) + "a"), null);
  assert.equal(passwordBytes("a".repeat(513)), null);
  for (const odd of ["", null, undefined, 7, {}, "\uD800"]) assert.equal(passwordBytes(odd), null);
  assert.deepEqual(passwordBytes("cafe\u0301"), Buffer.from("caf\u00e9"));
});

test("the slow hash and the stored value are those of another implementation", async () => {
  // Made in Python with hashlib.scrypt and hmac.
  const hash = await slowHash(passwordBytes("seven quiet herons at noon \u00e9")!, Buffer.from("000102030405060708090a0b0c0d0e0f", "hex"));
  assert.equal(hash.toString("hex"), "b1eb8baee0d0c96c5a35d3d559f7a16bdda765792b022d5056c896ee622cf144");
  const row = entryOf(3, "000102030405060708090a0b0c0d0e0f", "11".repeat(32), hash);
  assert.deepEqual(row, { number: 3, salt: "000102030405060708090a0b0c0d0e0f", cost: "scrypt 17 8 1", check: "90d1cb5286c9f0e0924e028937a23e09156f5954c3fff50b41f9117f2ba34702" });
  assert.equal(matches(row, "11".repeat(32), hash), true);
  assert.equal(matches(row, "12".repeat(32), hash), false);
  assert.equal(matches(row, "11".repeat(32), Buffer.alloc(32)), false);
  assert.equal(usable(row), true);
  for (const change of [{ cost: "scrypt 10 8 1" }, { cost: "scrypt 30 8 1" }, { cost: "" }, { cost: cost + " " }, { salt: "" }, { salt: "zz".repeat(16) }, { check: "" }, { check: row.check.slice(1) }]) {
    assert.equal(usable({ ...row, ...change }), false, JSON.stringify(change));
  }
});

test("a row of the password that this program did not write is never hashed", async t => {
  for (const change of ["passwordCost='scrypt 25 8 1'", "passwordSalt=''", "passwordCheck='x'"]) {
    const of = await kit(t);
    of.db.exec("UPDATE dash_remote_self SET " + change);
    assert.deepEqual(await of.restart(), ok);
    of.hashes.count = 0;
    assert.deepEqual(await type(of, right), no("damaged"));
    assert.deepEqual([of.hashes.count, tries(of)], [0, [0, 0]]);
    assert.deepEqual(await of.state.setPassword(next), ok);
    assert.equal((await type(of, next)).ok, true);
  }
  for (const value of ["1152921504606846976", "281474976710657", "1.5", "-1", "'x'", "0", "2"]) {
    const of = await kit(t);
    of.db.exec("UPDATE dash_remote_self SET passwordNumber=" + value);
    assert.deepEqual(await of.restart(), no("damaged"), value);
    assert.deepEqual([of.state.open, await of.state.setPassword(next), of.state.removePassword()], [false, no("damaged"), no("damaged")]);
  }
});

test("five wrong tries lock remote access for all, also over two browsers and a restart", async t => {
  assert.equal(mostTries, 5);
  const of = await kit(t, 4);
  for (const [browser, sum] of [[laptop, 1], [tablet, 2], [laptop, 3], [laptop, 4]] as const) {
    assert.deepEqual(await type(of, wrong, browser), no("refused"));
    assert.equal(tries(of).reduce((a, b) => a + b), sum);
    assert.deepEqual(stored(of), tries(of));
    // They do not age.
    of.clock.now += 40 * 86_400_000;
    of.steady.now += 40 * 86_400_000;
    assert.deepEqual(await of.restart(), ok);
    assert.equal(of.state.mode, "on");
  }
  // A right password clears only the tries of its own browser.
  assert.equal((await type(of, right, tablet)).ok, true);
  assert.deepEqual(tries(of), [0, 3, 0, 0]);
  assert.deepEqual(await type(of, wrong), no("refused"));
  of.lost.length = 0;
  assert.deepEqual(await type(of, wrong, tablet), no("locked"));
  await of.idle();
  assert.deepEqual([of.state.mode, of.state.open, of.self().mode, of.hasPermit(), of.entries("remote.access")], ["locked", false, "locked", false, []]);
  assert.deepEqual(states(of), ["suspended", "suspended", "suspended", "suspended"]);
  assert.deepEqual(of.lost, [[phone, laptop, desk, tablet]]);
  assert.deepEqual(events(of).slice(-2), ["wrong_password", "locked"]);
  assert.equal(events(of).filter(event => event === "wrong_password").length, 6);
  assert.deepEqual(await type(of, right), no("changed"));
  assert.deepEqual(await of.restart(), ok);
  assert.equal(of.state.mode, "locked");
  assert.deepEqual(await of.state.turnOn(), no("not_now"));
  // Back only at the machine, and with no tries.
  assert.deepEqual(await of.state.letBackIn([laptop]), ok);
  assert.deepEqual(tries(of), [0, 0, 0, 0]);
  assert.equal((await type(of, right)).ok, true);
});

test("a right password at the fifth try is right", async t => {
  const of = await kit(t);
  for (let count = 1; count < mostTries; count++) assert.deepEqual(await type(of, wrong), no("refused"));
  assert.equal((await type(of, right)).ok, true);
  assert.deepEqual([of.state.mode, tries(of)], ["on", [0, 0]]);
});

test("many tries at once are counted one by one, and no sixth is hashed", async t => {
  const of = await kit(t, 4);
  const answers = await Promise.all(Array.from({ length: 12 }, (_, at) => type(of, wrong, at % 2 ? laptop : tablet)));
  assert.deepEqual(answers.map(answer => answer.ok ? "" : answer.why), [...Array(4).fill("refused"), "locked", ...Array(7).fill("changed")]);
  assert.deepEqual([of.hashes.count, of.hashes.most], [5, 1]);
});

test("a crash during a hash gives no free try", async t => {
  const of = await kit(t);
  for (let count = 1; count <= mostTries; count++) {
    // The hash of the run that crashed never ends.
    const { arrived } = of.holdHash();
    void type(of, wrong);
    await arrived;
    assert.deepEqual(stored(of), [0, count]);
    assert.deepEqual(await of.restart(), ok);
    assert.equal(of.state.mode, count < mostTries ? "on" : "locked");
  }
  assert.deepEqual([of.self().mode, of.hasPermit(), of.entries("remote.access"), states(of)], ["locked", false, [], ["suspended", "suspended"]]);
  assert.deepEqual(events(of), ["locked"]);
  // The same when access was switched off before the fifth answer came.
  const off = await kit(t);
  for (let count = 1; count < mostTries; count++) await type(off, wrong);
  const { arrived, release } = off.holdHash();
  const running = type(off, wrong);
  await arrived;
  off.state.turnOff();
  release();
  assert.deepEqual(await running, no("changed"));
  assert.deepEqual(await off.state.turnOn(), no("locked"));
  assert.deepEqual([off.state.mode, off.self().mode], ["locked", "locked"]);
});

test("a fifth try whose connection went away is judged by the next one", async t => {
  const of = await kit(t);
  let open = true;
  for (let count = 1; count <= mostTries; count++) {
    open = true;
    const { arrived, release } = of.holdHash();
    const running = of.state.provePassword(laptop, wrong, () => open);
    await arrived;
    open = false;
    release();
    assert.deepEqual(await running, no("changed"));
  }
  assert.deepEqual([of.state.mode, tries(of)], ["on", [0, 5]]);
  of.hashes.count = 0;
  assert.deepEqual(await type(of, right), no("locked"));
  assert.deepEqual([of.state.mode, of.hashes.count], ["locked", 0]);
});

test("tries that cannot be saved count in memory, and nothing is hashed for them", async t => {
  const of = await kit(t);
  of.failing.add("database");
  for (let count = 1; count <= mostTries; count++) {
    assert.deepEqual(await type(of, right), no("database"));
    assert.deepEqual([tries(of), stored(of)], [[0, count], [0, 0]]);
  }
  assert.deepEqual(await type(of, right), no("locked"));
  assert.deepEqual([of.hashes.count, of.state.mode, of.hasPermit()], [0, "locked", false]);
  // A hash that cannot be made is no answer. The try stays.
  const other = await kit(t);
  other.hashes.fails = true;
  assert.deepEqual(await type(other, right), no("not_now"));
  assert.deepEqual(tries(other), [0, 1]);
  other.hashes.fails = false;
  assert.equal((await type(other, right)).ok, true, "the line goes on");
  // The wrong answer that is not saved is told later.
  const { arrived, release } = other.holdHash();
  const running = type(other, wrong);
  await arrived;
  other.failing.add("database");
  release();
  assert.deepEqual(await running, no("refused"));
  assert.deepEqual(events(other), []);
  other.failing.clear();
  assert.equal((await type(other, right)).ok, true);
  assert.deepEqual(events(other), ["wrong_password"]);
});

test("a password of a passkey browser, an oversized one and one without a password set are no tries", async t => {
  const of = await kit(t);
  const before = of.dump();
  assert.deepEqual(await type(of, right, phone), no("refused"));
  assert.deepEqual(await type(of, "a".repeat(513)), no("refused"));
  assert.deepEqual(await type(of, 7 as unknown as string), no("refused"));
  assert.deepEqual(await type(of, right, id(9)), no("changed"));
  assert.deepEqual(await of.state.provePassword(laptop, right, () => { throw Error("x"); }).catch(() => "threw"), "threw");
  assert.deepEqual(await of.state.provePassword(laptop, right, () => 1 as unknown as boolean), no("changed"));
  assert.deepEqual([of.dump(), of.hashes.count], [before, 0]);
  // 512 bytes are tried, though no password has more than 128 characters.
  assert.deepEqual(await type(of, "a".repeat(512)), no("refused"));
  assert.deepEqual([tries(of), of.hashes.count], [[0, 1], 1]);
  const none = await ready(t, 2, true, { tries: 0 });
  assert.deepEqual(await type(none, right), no("no_password"));
  assert.deepEqual(tries(none), [0, 0]);
  assert.equal(await of.state.remove(laptop) !== null, true);
  assert.deepEqual(tries(of), [0, 0]);
});

test("a new password while access is on puts its browsers on the locked page and ends all tries", async t => {
  const of = await kit(t, 4);
  await type(of, wrong);
  await type(of, wrong, tablet);
  const [before] = of.state.browsers();
  of.lost.length = of.calls.length = 0;
  let told = "";
  const running = of.state.setPassword(next);
  assert.deepEqual(await running, ok);
  told = JSON.stringify(of.lost);
  await of.idle();
  assert.equal(told, JSON.stringify([[laptop, tablet]]));
  assert.deepEqual(of.state.browsers()[0], before);
  assert.deepEqual(of.state.browsers().map(item => [item.state, item.provenAt > 0, item.tries]), [["active", true, 0], ["active", false, 0], ["active", true, 0], ["active", false, 0]]);
  assert.deepEqual(of.calls, ["set " + names.pass(2), "delete " + names.pass(1)]);
  assert.deepEqual([of.entries("remote.pass"), of.self().leftovers], [[names.pass(2)], ""]);
  assert.deepEqual(await type(of, right), no("refused"));
  assert.equal((await type(of, next)).ok, true);
  assert.deepEqual(await of.restart(), ok);
  assert.equal(of.inside().length, 4);
  assert.equal((await type(of, next, tablet)).ok, true);
});

test("a new password while access is off suspends its browsers, and reads no pin and no access secret", async t => {
  for (const edited of [false, true]) {
    const of = await kit(t, 4);
    of.state.turnOff();
    await of.idle();
    of.calls.length = of.lost.length = 0;
    assert.deepEqual(await of.state.setPassword(next), ok);
    await of.idle();
    assert.deepEqual(of.calls, ["set " + names.pass(2), "delete " + names.pass(1)]);
    assert.deepEqual(states(of), ["active", "suspended", "active", "suspended"]);
    for (const row of of.state.browsers()) {
      assert.equal(row.seal === "", row.method === "password");
      assert.equal(pinSealHolds(of.vault.get(names.pin(row.id))!, addresses.page, 1, row), true);
    }
    if (edited) of.db.exec("UPDATE dash_remote_browsers SET state='active'");
    assert.deepEqual(await of.restart(), ok);
    assert.deepEqual(await of.state.turnOn(), ok);
    assert.deepEqual(of.inside(), [phone, desk]);
    assert.deepEqual(states(of), ["active", "suspended", "active", "suspended"]);
    assert.deepEqual(await type(of, next), no("changed"));
    assert.deepEqual(await of.state.letBackOne(laptop), ok);
    assert.equal(of.state.browser(laptop)!.provenAt, 0);
    assert.deepEqual(await type(of, right), no("refused"));
    assert.equal((await type(of, next)).ok, true);
    assert.equal(of.state.browser(tablet)!.state, "suspended");
  }
});

test("a new password after a revoke or a lock brings nobody back", async t => {
  for (const end of ["revoke", "lock"] as const) {
    const of = await kit(t);
    of.state[end]();
    await of.idle();
    const { mode } = of.state;
    assert.deepEqual(await of.state.setPassword(next), ok);
    assert.deepEqual([of.state.mode, of.state.open, states(of)], [mode, false, ["suspended", "suspended"]]);
    assert.deepEqual(await of.state.letBackIn([phone, laptop]), ok);
    assert.deepEqual(await type(of, right), no("refused"));
    assert.equal((await type(of, next)).ok, true);
  }
});

test("without its password a browser is suspended, and an edited row does not bring it back", async t => {
  for (const on of [true, false]) {
    const of = await kit(t, 4, on);
    of.lost.length = of.calls.length = 0;
    assert.deepEqual(of.state.removePassword(), ok);
    assert.deepEqual(of.lost, [[laptop, tablet]]);
    assert.deepEqual([of.state.hasPassword, of.inside()], [false, on ? [phone, desk] : []]);
    await of.idle();
    assert.deepEqual([of.calls, of.entries("remote.pass"), of.self().passwordCheck], [["delete " + names.pass(1)], [], null]);
    for (const row of of.state.browsers()) assert.deepEqual([row.state, row.seal === ""], row.method === "password" ? ["suspended", true] : ["active", false]);
    of.db.exec("UPDATE dash_remote_browsers SET state='active'");
    await of.restart();
    if (!on) assert.deepEqual(await of.state.turnOn(), ok);
    assert.deepEqual(of.inside(), [phone, desk]);
    assert.deepEqual(of.state.removePassword(), no("no_password"));
    // The second seal is whole, so with a new password the browser can come back.
    assert.deepEqual(await of.state.setPassword(next), ok);
    assert.deepEqual(await of.state.letBackOne(laptop), ok);
    assert.equal((await type(of, next)).ok, true);
  }
  // Not saved: nothing has changed.
  const of = await kit(t);
  of.failing.add("database");
  assert.deepEqual(of.state.removePassword(), no("database"));
  of.failing.clear();
  assert.deepEqual([of.inside(), of.entries("remote.pass")], [[phone, laptop], [names.pass(1)]]);
  assert.equal((await type(of, right)).ok, true);
});

test("a change that fails anywhere leaves the old password whole and no new entry", async t => {
  const fails: [string, string, (of: World) => void][] = [
    ["the store", "store_locked", of => of.failing.add("store")], ["the database", "database", of => of.failing.add("database")],
    ["the commit", "database", of => { of.commitFails = "before"; }], ["the hash", "not_now", of => { of.hashes.fails = true; }],
    ["no store", "no_store", of => { of.hasStore = false; }]
  ];
  for (const on of [true, false]) for (const [label, why, fail] of fails) {
    const of = await kit(t, 2, on);
    const rows = of.state.browsers();
    fail(of);
    assert.deepEqual(await of.state.setPassword(next), no(why), label);
    Object.assign(of, { commitFails: null, hasStore: true });
    of.failing.clear();
    of.hashes.fails = false;
    assert.deepEqual(of.state.browsers(), rows, label);
    await of.restart();
    if (!on) assert.deepEqual(await of.state.turnOn(), ok);
    await of.idle();
    assert.deepEqual(of.entries("remote.pass"), [names.pass(1)], label);
    assert.equal((await type(of, right)).ok, true, label);
    // The next one takes a number that was never used.
    assert.deepEqual(await of.state.setPassword(next), ok);
  }
  // A commit that worked and reported an error counts.
  const of = await kit(t);
  of.commitFails = "after";
  assert.deepEqual(await of.state.setPassword(next), ok);
  of.commitFails = null;
  assert.equal((await type(of, next)).ok, true);
  const weak = { ok: false, why: "weak", weak: "short" };
  assert.deepEqual(await of.state.setPassword("short"), weak);
  assert.deepEqual(await world(t).open().setPassword(next), no("not_set_up"));
});

test("wait 14: what happens during the hash or the store wins over a new password", async t => {
  const others = ["revoke", "lock", "turnOff", "removePassword", "setPassword", "startOver", "stop"] as const;
  for (const what of others) for (const where of ["hash", "store"] as const) {
    const of = await kit(t), label = `${what} during the ${where}`;
    const held = where === "hash" ? of.holdHash() : of.hold();
    const running = of.state.setPassword(next);
    await held.arrived;
    const other = what === "setPassword" ? of.state.setPassword("a third quiet evening") : of.state[what]();
    // Those that wait behind the held place go on after it.
    if (what !== "setPassword" && what !== "startOver" && what !== "stop") await Promise.resolve(other);
    held.release();
    const [answer, second] = [await running, await other];
    await of.idle();
    if (what === "setPassword") {
      // Both began before either was done, so only the first counts.
      assert.deepEqual([answer, second], [ok, no("changed")], label);
      assert.equal((await type(of, next)).ok, true, label);
    } else assert.deepEqual(answer, no("changed"), label);
    if (what === "stop") {
      await of.restart();
    }
    const kept = what === "removePassword" ? [] : what === "setPassword" ? [names.pass(2)] : [names.pass(1)];
    assert.deepEqual(of.entries("remote.pass"), kept, label);
  }
});

test("a change that was lost already is not hashed, and a removed browser stays removed", async t => {
  const of = await kit(t);
  const { arrived, release } = of.holdHash();
  const trying = type(of, wrong), changing = of.state.setPassword(next);
  await arrived;
  of.state.revoke();
  release();
  assert.deepEqual([await trying, await changing, of.hashes.count], [no("changed"), no("changed"), 1]);
  const other = await kit(t, 4);
  await other.state.remove(laptop);
  const row = other.state.browser(laptop);
  assert.deepEqual(await other.state.setPassword(next), ok);
  assert.deepEqual(other.state.browser(laptop), row);
  assert.deepEqual(other.state.removePassword(), ok);
  assert.deepEqual(other.state.browser(laptop), row);
});

test("an entry that could not be deleted is deleted at the next start", async t => {
  for (const change of ["setPassword", "removePassword"] as const) {
    const of = await kit(t);
    // The new entry is written, then the store fails.
    const held = of.hold(change === "setPassword" ? 2 : 1);
    const running = of.state[change](next);
    await held.arrived;
    held.release(true);
    assert.deepEqual(await running, ok);
    await of.idle();
    assert.equal(of.vault.has(names.pass(1)), true);
    assert.equal(of.self().leftovers, names.pass(1));
    assert.deepEqual(await of.restart(), ok);
    assert.deepEqual([of.vault.has(names.pass(1)), of.self().leftovers], [false, ""]);
  }
});

test("a crash after any step of a change leaves the old or the new password whole", async t => {
  for (const on of [true, false]) {
    const seen = new Set<string>();
    for (let crashAt = 1; ; crashAt++) {
      const of = await kit(t, 2, on);
      of.steps.crashAt = crashAt;
      await of.state.setPassword(next);
      await of.idle();
      const done = of.steps.count < crashAt;
      await of.restart();
      if (!on) assert.deepEqual(await of.state.turnOn(), ok);
      await of.idle();
      const { number } = { number: Number(of.self().passwordNumber) };
      assert.deepEqual(of.entries("remote.pass"), [names.pass(number)], `crash before step ${crashAt}`);
      if (!on && number > 1) assert.deepEqual([of.inside(), await of.state.letBackOne(laptop)], [[phone], ok]);
      const now = number === 1 ? right : next;
      assert.deepEqual(await type(of, now === right ? next : right), no("refused"));
      assert.equal((await type(of, now)).ok, true);
      seen.add(now);
      if (done) break;
    }
    assert.deepEqual([...seen], [right, next]);
  }
});

test("a missing or damaged entry of the password costs only its browsers, a locked store is waited for", async t => {
  for (const spoil of [(of: World) => of.vault.delete(names.pass(1)), (of: World) => of.damaged.add(names.pass(1))]) {
    const of = await kit(t);
    spoil(of);
    assert.deepEqual(await of.restart(), ok);
    of.hashes.count = 0;
    assert.deepEqual(await type(of, right), no("damaged"));
    assert.deepEqual([tries(of), of.hashes.count], [[0, 0], 0]);
    assert.deepEqual(of.inside(), [phone, laptop]);
    assert.deepEqual(await of.state.setPassword(next), ok);
    assert.equal((await type(of, next)).ok, true);
  }
  const of = await kit(t);
  of.abandon();
  const state = of.open(), before = of.dump();
  // The access secret, the two keys, then this one.
  const { arrived, release } = of.hold(4);
  const start = state.start();
  await arrived;
  assert.equal(of.calls.at(-1), "get " + names.pass(1));
  release(true);
  assert.deepEqual([await start, of.dump(), state.open], [no("store_locked"), before, false]);
  assert.deepEqual(await state.start(), ok);
  // Meanwhile somebody ends it.
  of.abandon();
  const again = of.open(), held = of.hold(4), second = again.start();
  await held.arrived;
  again.revoke();
  held.release();
  assert.deepEqual([await second, again.open], [no("changed"), false]);
});

test("a proof keeps the row sealed, and whoever holds sessions is told in the same turn", async t => {
  const of = await kit(t);
  await type(of, right);
  const row = of.state.browser(laptop)!;
  assert.equal(sealHolds(of.vault.get(names.pin(laptop))!, of.vault.get(names.access(1))!, addresses.page, row), true);
  row.tries = 9;
  assert.equal(of.state.browser(laptop)!.tries, 0, "a copy");
  assert.equal(of.state.browser(id(9)), null);
  of.lost.length = 0;
  of.state.signOut(phone);
  assert.deepEqual(of.lost, [[phone]]);
  const removal = of.state.remove(phone);
  assert.deepEqual(of.lost, [[phone], [phone]]);
  await removal;
  of.state.turnOff();
  assert.deepEqual(of.lost, [[phone], [phone], [laptop]]);
  of.state.revoke();
  assert.equal(of.lost.length, 3, "nobody was in");
});
