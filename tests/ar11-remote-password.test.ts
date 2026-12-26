// #49, step 2. The password: which one may be set, how it is kept, a change at every moment,
// and five wrong tries. The slow hash is simulated except in one test, and so is the store.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { cost, entryOf, matches, passwordBytes, passwordLimits, slowHash, usable, weakness } from "../src/dashboard/remote/password.js";
import { mostTries, mostWaiting, RemoteState } from "../src/dashboard/remote/state.js";
import { pinSealHolds, sealHolds } from "../src/dashboard/remote/secrets.js";
import { addresses, id, names, ready, self, world, type World } from "./ar11-remote-kit.js";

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
  // What was typed is counted, and what is hashed. A note that is one character becomes three
  // when it is normalised, and a letter with its accent apart becomes one.
  const typed = "cafe\u0301-tulips-";
  assert.equal([...typed].length, 13);
  for (const [text, why] of [["\u{1D160}".repeat(43), "long"], ["\u{1D160}".repeat(128), "long"], ["\u0958" + mixed(127), "long"], ["\u0958" + mixed(126), null],
    ["\u0958" + mixed(10), "short"], ["\u0958" + mixed(11), null], ["e\u0301" + mixed(10), "short"], ["e\u0301" + mixed(11), null], [typed, null],
    ["e\u0301" + mixed(126), null], ["e\u0301" + mixed(127), "long"]] as const) assert.equal(weakness(text, host), why, JSON.stringify(text));
});

test("what is hashed has at most 512 bytes, and two ways to write a letter are one", () => {
  assert.equal(passwordBytes("\u00e9".repeat(256))?.length, 512);
  assert.equal(passwordBytes("\u00e9".repeat(256) + "a"), null);
  assert.equal(passwordBytes("a".repeat(513)), null);
  for (const odd of ["", null, undefined, 7, {}, "\uD800"]) assert.equal(passwordBytes(odd), null);
  assert.deepEqual(passwordBytes("cafe\u0301"), Buffer.from("caf\u00e9"));
  // Three bytes that become six, and four that become twelve. The bound holds for both forms.
  assert.equal(passwordBytes("\u0958".repeat(85) + "aa")?.length, 512);
  assert.equal(passwordBytes("\u0958".repeat(85))?.length, 510);
  assert.equal(passwordBytes("\u0958".repeat(85) + "aaa"), null);
  assert.equal(passwordBytes("\u{1D160}".repeat(42))?.length, 504);
  assert.equal(passwordBytes("\u{1D160}".repeat(43)), null);
  // Shorter only once it is normalised.
  assert.equal(passwordBytes("e\u0301".repeat(171)), null);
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

test("five wrong tries put their own browser out and nobody else, also over a restart between them", async t => {
  assert.equal(mostTries, 5);
  const of = await kit(t, 4);
  const again = async () => {
    // They do not age.
    of.clock.now += 40 * 86_400_000;
    of.steady.now += 40 * 86_400_000;
    assert.deepEqual(await of.restart(), ok);
    assert.deepEqual([of.state.mode, of.inside()], ["on", [phone, laptop, desk, tablet]]);
  };
  // Four and four, in turns. The sum of all means nothing.
  for (let count = 1; count < mostTries; count++) for (const browser of [laptop, tablet]) {
    assert.deepEqual(await type(of, wrong, browser), no("refused"));
    assert.deepEqual([tries(of), stored(of)], [[0, count, 0, browser === tablet ? count : count - 1], tries(of)]);
    await again();
  }
  // A right password clears only the tries of its own browser.
  assert.equal((await type(of, right, tablet)).ok, true);
  assert.deepEqual(await type(of, wrong, tablet), no("refused"));
  assert.deepEqual(tries(of), [0, 4, 0, 1]);

  const others = () => of.state.browsers().filter(({ id }) => id !== laptop), before = others(), { epoch } = of.state, secret = of.entries("remote.access");
  of.lost.length = of.calls.length = 0;
  assert.deepEqual(await type(of, wrong), no("locked"));
  await of.idle();
  const still = (inside: string[]) => assert.deepEqual([of.state.mode, of.state.open, of.state.epoch, of.self().mode, of.hasPermit(), of.entries("remote.access"), of.inside(), of.state.unsaved],
    ["on", true, epoch, "on", true, secret, inside, false]);
  still([phone, desk, tablet]);
  assert.deepEqual([others(), of.lost, of.calls], [before, [laptop], []]);
  const { state, provenAt, seal, tries: counted } = of.state.browser(laptop)!;
  assert.deepEqual([state, provenAt, seal, counted, stored(of)[1]], ["suspended", 0, "", 5, 5]);
  assert.deepEqual(of.state.log().slice(-2).map(({ event, browser }) => [event, browser]), [["wrong_password", laptop], ["locked", laptop]]);

  // No password of it is looked at any more, right or wrong, and none counts or is written down.
  const hashed = of.hashes.count, dump = of.dump();
  for (const text of [right, wrong, "a".repeat(513)]) assert.deepEqual(await type(of, text), no("changed"));
  assert.deepEqual([of.hashes.count, of.dump()], [hashed, dump]);
  // Also not after a restart, after off and on, or with a row that somebody edited. The seal is gone.
  assert.deepEqual(await of.restart(), ok);
  still([phone, desk, tablet]);
  of.state.turnOff();
  assert.deepEqual(await of.state.turnOn(), ok);
  still([phone, desk, tablet]);
  of.db.prepare("UPDATE dash_remote_browsers SET state='active', tries=0 WHERE id=?").run(laptop);
  assert.deepEqual(await of.restart(), ok);
  still([phone, desk, tablet]);
  of.hashes.count = 0;
  assert.deepEqual([await type(of, right), of.hashes.count], [no("changed"), 0]);
});

test("a browser that five wrong passwords put out comes back alone and with no tries", async t => {
  for (const way of ["alone", "after a revoke"] as const) {
    const of = await kit(t, 4);
    await type(of, wrong, tablet);
    for (let count = 1; count <= mostTries; count++) await type(of, wrong);
    const others = () => of.state.browsers().filter(({ id }) => id !== laptop), before = others();
    if (way === "alone") {
      // Not by the way that is for a revoke.
      assert.deepEqual(await of.state.letBackIn([laptop]), no("not_now"));
      assert.deepEqual(await of.state.letBackOne(laptop), ok);
      assert.deepEqual([others(), of.inside()], [before, [phone, laptop, desk, tablet]]);
    } else {
      of.state.revoke();
      await of.idle();
      assert.deepEqual(await of.state.letBackIn([laptop]), ok);
      assert.deepEqual(of.inside(), [laptop]);
    }
    assert.deepEqual([of.state.browser(laptop)!.tries, of.state.browser(laptop)!.provenAt, stored(of)[1]], [0, 0, 0], way);
    // It has all its tries again, and the fifth puts it out once more.
    for (let count = 1; count < mostTries; count++) assert.deepEqual(await type(of, wrong), no("refused"), way);
    assert.deepEqual(await of.restart(), ok);
    assert.equal(of.inside().includes(laptop), true);
    assert.deepEqual(await type(of, wrong), no("locked"), way);
    assert.equal(of.inside().includes(laptop), false);
    assert.deepEqual(await of.state.letBackOne(laptop), ok);
    assert.equal((await type(of, right)).ok, true, way);
  }
  // A new password clears the count of those that are in. This one stays out, and its count still says why.
  for (const change of ["setPassword", "removePassword"] as const) {
    const of = await kit(t, 4);
    for (let count = 1; count <= mostTries; count++) await type(of, wrong);
    await type(of, wrong, tablet);
    assert.deepEqual(await of.state[change](next), ok);
    assert.deepEqual([of.state.browser(laptop)!.state, tries(of)], ["suspended", [0, 5, 0, 0]], change);
    assert.deepEqual([await type(of, next), await of.restart()], [no("changed"), ok]);
    assert.equal(of.inside().includes(laptop), false, change);
  }
  // Nor does a return of others after a revoke.
  const of = await kit(t, 4);
  for (let count = 1; count <= mostTries; count++) await type(of, wrong);
  of.state.revoke();
  await of.idle();
  assert.deepEqual(await of.state.letBackIn([phone, tablet]), ok);
  assert.deepEqual([of.state.browser(laptop)!.state, tries(of), stored(of)], ["suspended", [0, 5, 0, 0], [0, 5, 0, 0]]);
  assert.deepEqual([await of.state.letBackOne(laptop), tries(of)], [ok, [0, 0, 0, 0]]);
});

// In the manner of the security review. The numbers are always the same ones.
test("whatever fails or starts again, no browser gets a sixth wrong guess and none ends access for the others", async t => {
  let seed = 20_261_226, guesses = 0, outs = 0, unhashed = 0;
  const random = (below: number) => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed ^ (seed >>> 12)) >>> 0) % below; };
  const users = [laptop, tablet, id(6)];
  for (let run = 0; run < 60; run++) {
    const of = await kit(t, 6), label = () => `run ${run}, step ${step}`;
    // Since the last right password or return: what was hashed and wrong, and every try.
    const wrongs = new Map(users.map(user => [user, 0])), all = new Map(wrongs);
    const fresh = (user: string) => { wrongs.set(user, 0); all.set(user, 0); };
    let step = 0;
    for (; step < 60; step++) {
      const user = users[random(users.length)]!, what = random(20);
      if (what < 11) {
        const isRight = what === 0, before = of.hashes.count, gone = random(6) === 0;
        let looks = 0;
        const answer = await of.state.provePassword(user, isRight ? right : wrong, () => !gone || ++looks === 1);
        const hashed = of.hashes.count - before;
        if (!isRight) { wrongs.set(user, wrongs.get(user)! + hashed); guesses += hashed; }
        if (!hashed) unhashed++;
        all.set(user, all.get(user)! + 1);
        if (answer.ok) fresh(user);
        else if (answer.why === "locked") outs++;
      } else if (what < 13) of.failing.add("database");
      else if (what < 14) of.failing.add("folder");
      else if (what < 16) of.failing.clear();
      else if (what < 17) of.state.signOut(user);
      else if (what < 18) await of.pass();
      else if (what < 19) assert.deepEqual(await of.restart(), ok, label());
      else if (of.state.browser(user)!.state === "suspended" && (await of.state.letBackOne(user)).ok) fresh(user);
      assert.ok(wrongs.get(user)! <= mostTries, label());
      assert.deepEqual([of.state.mode, of.state.open, of.hasPermit()], ["on", true, true], label());
      for (const other of of.state.browsers().map(row => row.id)) {
        if ((all.get(other) ?? 0) < mostTries) assert.ok(of.inside().includes(other), `${label()}, ${other}`);
      }
    }
  }
  assert.ok(guesses > 300 && outs > 50 && unhashed > 50, `${guesses} ${outs} ${unhashed}`);
});

test("a right password at the fifth try is right", async t => {
  const of = await kit(t);
  for (let count = 1; count < mostTries; count++) assert.deepEqual(await type(of, wrong), no("refused"));
  assert.equal((await type(of, right)).ok, true);
  assert.deepEqual([of.state.mode, tries(of)], ["on", [0, 0]]);
});

test("one try of a browser and five of all wait, and no sixth is hashed", async t => {
  const of = await kit(t, 14);
  const [first, ...others] = [2, 4, 6, 8, 10].map(id) as [string, ...string[]];
  const { arrived, release } = of.holdHash();
  const running = [first, ...others].map(browser => type(of, wrong, browser));
  await arrived;
  const before = of.dump();
  // The same browser again, whether it is hashed or waits, and a sixth one.
  for (const browser of [first, others[2]!, id(12), id(14)]) assert.deepEqual(await type(of, right, browser), no("busy"));
  // Those that can never be tried take no place and are told so.
  assert.deepEqual(await type(of, right, phone), no("refused"));
  assert.deepEqual([of.dump(), of.hashes.count, mostWaiting], [before, 1, 5]);
  release();
  assert.deepEqual(await Promise.all(running), Array(5).fill(no("refused")));
  assert.deepEqual([of.hashes.count, of.hashes.most, of.state.mode], [5, 1, "on"]);
  // The places are free again, whatever became of those who had them.
  assert.deepEqual(tries(of), Array.from({ length: 14 }, (_, at) => at % 2 === 1 && at < 10 ? 1 : 0));
  assert.equal((await type(of, right, first)).ok, true);
  of.hashes.fails = true;
  for (let count = 0; count < 2; count++) assert.deepEqual(await type(of, right, id(12)), no("not_now"));
  of.hashes.fails = false;
  assert.equal((await type(of, right, id(12))).ok, true);
  // A place that is taken tells a browser nothing about a password that cannot be read either.
  assert.deepEqual(await type(of, "a".repeat(513), id(12)), no("refused"));
  assert.equal((await type(of, right, id(12))).ok, true);
});

test("a new password goes before every try that waits", async t => {
  const of = await kit(t, 10);
  const { arrived, release } = of.holdHash();
  const order: string[] = [];
  const note = (name: string) => (answer: unknown) => { order.push(name); return answer; };
  const running = [2, 4, 6, 8, 10].map(number => type(of, wrong, id(number)).then(note("try " + number)));
  await arrived;
  // Two of them stay in the order in which they came.
  const changing = of.state.setPassword(next).then(note("first")), second = of.state.setPassword("a third quiet evening").then(note("second"));
  assert.equal(of.hashes.count, 1);
  // The first waiting try would be the second hash.
  const store = of.hold();
  release();
  await store.arrived;
  store.release();
  assert.deepEqual(await changing, ok);
  assert.deepEqual(await second, no("changed"));
  const answers = await Promise.all(running);
  assert.equal(order[0], "try 2");
  assert.deepEqual(answers[0], no("refused"));
  // Those that ran while the entry was written counted, and a new password clears all.
  assert.deepEqual([of.state.mode, tries(of).every(count => count === 0)], ["on", true]);
  assert.equal((await type(of, next)).ok, true);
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
    assert.deepEqual([of.state.mode, of.inside()], ["on", count < mostTries ? [phone, laptop] : [phone]]);
  }
  assert.deepEqual([of.self().mode, of.hasPermit(), of.entries("remote.access"), states(of)], ["on", true, [names.access(1)], ["active", "suspended"]]);
  assert.deepEqual(of.state.log().map(({ event, browser }) => [event, browser]), [["locked", laptop]]);
  // The same when access was switched off before the crash.
  const off = await kit(t);
  for (let count = 1; count < mostTries; count++) await type(off, wrong);
  const { arrived } = off.holdHash();
  void type(off, wrong);
  await arrived;
  off.state.turnOff();
  assert.deepEqual(await off.restart(), ok);
  assert.equal(off.state.mode, "off");
  assert.deepEqual(await off.state.turnOn(), ok);
  assert.deepEqual([off.state.mode, off.inside(), states(off), events(off).at(-1)], ["on", [phone], ["active", "suspended"], "locked"]);
});

// Four wrong tries, then a fifth that is held in its hash.
async function fifth(t: TestContext, text = wrong) {
  const of = await kit(t);
  for (let count = 1; count < mostTries; count++) assert.deepEqual(await type(of, wrong), no("refused"));
  const tab = { open: true }, { arrived, release } = of.holdHash();
  const running = of.state.provePassword(laptop, text, () => tab.open);
  await arrived;
  assert.deepEqual([tries(of), stored(of)], [[0, 5], [0, 5]]);
  return { of, tab, release, running };
}
const isOut = (of: World, mode = "on") => assert.deepEqual([of.state.mode, of.state.open, of.self().mode, of.hasPermit(), states(of), tries(of), of.state.browser(phone)!.provenAt > 0],
  [mode, mode === "on", mode, mode === "on", ["active", "suspended"], [0, 5], true]);

test("the fifth wrong try puts the browser out and is logged also when nobody waits for its answer", async t => {
  const ways: [string, (of: World, tab: { open: boolean }) => unknown, string][] = [
    ["the connection is gone", (_, tab) => { tab.open = false; }, "wrong_password"], ["it was signed out", of => of.state.signOut(laptop), "wrong_password"],
    ["access is off", of => of.state.turnOff(), "wrong_password"], ["the hash fails", of => { of.hashes.fails = true; }, "unchecked_password"],
    ["both", (of, tab) => { tab.open = false; of.hashes.fails = true; }, "unchecked_password"]
  ];
  for (const [label, happen, event] of ways) {
    const { of, tab, release, running } = await fifth(t);
    happen(of, tab);
    release();
    assert.deepEqual(await running, no("locked"), label);
    const mode = label === "access is off" ? "off" : "on";
    isOut(of, mode);
    await of.idle();
    assert.deepEqual([of.entries("remote.access"), events(of).slice(-2)], [[names.access(1)], [event, "locked"]], label);
    assert.deepEqual(await of.restart(), ok);
    isOut(of, mode);
  }
  // Below five the try stays, is logged, and the answer goes to nobody.
  const of = await kit(t);
  let open = true;
  const { arrived, release } = of.holdHash(), running = of.state.provePassword(laptop, wrong, () => open);
  await arrived;
  open = false;
  release();
  assert.deepEqual([await running, tries(of), stored(of), events(of)], [no("changed"), [0, 1], [0, 1], ["wrong_password"]]);
});

test("the fifth wrong try puts the browser out also while the database fails, and a restart then ends access for nobody", async t => {
  for (const when of ["the count", "the answer"] as const) for (const restart of [false, true]) {
    let of: World;
    if (when === "the answer") {
      const held = await fifth(t);
      of = held.of;
      of.failing.add("database");
      held.release();
      assert.deepEqual(await held.running, no("locked"));
    } else {
      of = await kit(t);
      for (let count = 1; count < mostTries; count++) await type(of, wrong);
      of.hashes.count = 0;
      of.failing.add("database");
      assert.deepEqual(await type(of, right), no("locked"));
      assert.equal(of.hashes.count, 0);
    }
    const event = when === "the count" ? "unchecked_password" : "wrong_password";
    // The phone goes on, and the permit stays. It is told as not saved.
    assert.deepEqual([of.state.mode, of.state.open, of.inside(), states(of), of.hasPermit(), of.state.unsaved, of.lost], ["on", true, [phone], ["active", "suspended"], true, true, [laptop]], when);
    await of.idle();
    if (restart) {
      // A repeat that fails too leaves it.
      await of.pass();
      assert.equal(of.hasPermit(), true);
      assert.deepEqual(await of.restart(), ok);
      assert.deepEqual([of.state.mode, of.hasPermit(), of.inside().includes(phone)], ["on", true, true]);
      // Five that were stored count at the start. Without the fifth it is back with four, and that one was never hashed.
      assert.deepEqual([states(of)[1], tries(of)], when === "the answer" ? ["suspended", [0, 5]] : ["active", [0, 4]]);
      of.hashes.count = 0;
      if (when === "the count") assert.deepEqual([await type(of, wrong), of.hashes.count, states(of)[1]], [no("locked"), 1, "suspended"]);
      continue;
    }
    of.failing.clear();
    await of.pass();
    assert.deepEqual([of.state.unsaved, of.timers.size, stored(of), of.db.prepare("SELECT state FROM dash_remote_browsers WHERE id=?").get(laptop)!.state], [false, 0, [0, 5], "suspended"], when);
    assert.deepEqual(events(of).slice(-2), [event, "locked"], when);
    assert.deepEqual([of.inside(), of.calls.filter(call => call.startsWith("delete")), of.hasPermit()], [[phone], [], true], "its pin stays for its return");
    assert.deepEqual([await of.restart(), of.inside()], [ok, [phone]]);
  }
  // Written, and the folder was not synced: told as not saved and repeated, and the permit stays.
  const { of, release, running } = await fifth(t);
  of.failing.add("folder");
  release();
  assert.deepEqual(await running, no("locked"));
  assert.deepEqual([of.state.unsaved, of.timers.size, of.hasPermit(), of.inside()], [true, 1, true, [phone]]);
  of.failing.clear();
  await of.pass();
  assert.deepEqual([of.state.unsaved, of.timers.size, of.hasPermit()], [false, 0, true]);
  isOut(of);
});

test("a right password that comes to nothing gives its try back, and only its own", async t => {
  const ways: [string, string, (of: World, tab: { open: boolean }) => unknown, number[], number[]][] = [
    ["the connection is gone", "changed", (_, tab) => { tab.open = false; }, [0, 4], [0, 4]],
    ["it was signed out", "changed", of => of.state.signOut(laptop), [0, 4], [0, 4]],
    ["access is off", "changed", of => of.state.turnOff(), [0, 4], [0, 4]],
    ["the database fails", "database", of => of.failing.add("database"), [0, 4], [0, 5]],
    ["it was removed", "changed", of => of.state.remove(laptop), [0, 0], [0, 0]],
    ["the password was removed", "changed", of => of.state.removePassword(), [0, 0], [0, 0]]
  ];
  for (const [label, why, happen, now, kept] of ways) {
    const { of, tab, release, running } = await fifth(t, right);
    const { provenAt } = of.state.browser(laptop)!;
    of.clock.now += 1_000;
    void happen(of, tab);
    release();
    assert.deepEqual(await running, no(why), label);
    await of.idle();
    assert.deepEqual([tries(of), stored(of), of.state.mode], [now, kept, label === "access is off" ? "off" : "on"], label);
    assert.ok(of.state.browser(laptop)!.provenAt <= provenAt, label);
    assert.equal(events(of).filter(event => event === "wrong_password").length, 4);
  }
  // Five in a row put nobody out.
  const of = await kit(t);
  for (let count = 0; count < mostTries + 1; count++) {
    let open = true;
    const { arrived, release } = of.holdHash(), running = of.state.provePassword(laptop, right, () => open);
    await arrived;
    open = false;
    release();
    assert.deepEqual(await running, no("changed"));
  }
  assert.deepEqual([of.state.mode, tries(of), events(of)], ["on", [0, 0], []]);
  assert.equal((await type(of, right)).ok, true);
  // Off and on during the fifth put it out. Its count stays, because it says why.
  const { of: out, release, running } = await fifth(t, right);
  out.state.turnOff();
  assert.deepEqual(await out.state.turnOn(), ok);
  release();
  assert.deepEqual([await running, states(out), tries(out), stored(out)], [no("changed"), ["active", "suspended"], [0, 5], [0, 5]]);
  // A revoke then is another reason, so the right one does not stay counted as the fifth wrong one.
  const ended = await fifth(t, right);
  ended.of.state.revoke();
  ended.release();
  assert.deepEqual([await ended.running, states(ended.of), tries(ended.of)], [no("changed"), ["suspended", "suspended"], [0, 4]]);
});

test("a browser that is only out after five wrong passwords keeps no return waiting, also when that is not saved", async t => {
  for (const how of ["on", "back"] as const) {
    const { of, release, running } = await fifth(t);
    of.failing.add("database");
    release();
    assert.deepEqual(await running, no("locked"));
    of.failing.clear();
    of.failing.add("folder");
    if (how === "on") of.state.turnOff(); else of.state.revoke();
    await of.idle();
    assert.equal(of.state.unsaved, true, how);
    assert.deepEqual(how === "on" ? await of.state.turnOn() : await of.state.letBackIn([phone]), ok, how);
    await of.pass();
    assert.deepEqual([of.inside(), of.hasPermit(), of.vault.has(names.pin(laptop))], [[phone], true, true], how);
  }
});

test("tries that cannot be saved count in memory, and nothing is hashed for them", async t => {
  const of = await kit(t);
  of.failing.add("database");
  for (let count = 1; count < mostTries; count++) {
    assert.deepEqual(await type(of, right), no("database"));
    assert.deepEqual([tries(of), stored(of)], [[0, count], [0, 0]]);
  }
  assert.deepEqual(await type(of, right), no("locked"));
  assert.deepEqual([of.hashes.count, of.state.mode, of.hasPermit(), states(of)], [0, "on", true, ["active", "suspended"]]);
  // A hash that cannot be made is no answer. The try stays.
  const other = await kit(t);
  other.hashes.fails = true;
  assert.deepEqual(await type(other, right), no("not_now"));
  assert.deepEqual([tries(other), events(other)], [[0, 1], ["unchecked_password"]]);
  other.hashes.fails = false;
  assert.equal((await type(other, right)).ok, true, "the line goes on");
  // The wrong answer that is not saved is told later.
  const { arrived, release } = other.holdHash();
  const running = type(other, wrong);
  await arrived;
  other.failing.add("database");
  release();
  assert.deepEqual(await running, no("refused"));
  assert.equal(events(other).length, 1);
  other.failing.clear();
  assert.equal((await type(other, right)).ok, true);
  assert.deepEqual(events(other), ["unchecked_password", "wrong_password"]);
});

test("a new password and one that is taken away clear all tries, also five of them", async t => {
  for (const change of ["setPassword", "removePassword"] as const) for (const on of [true, false]) {
    const of = await kit(t, 4);
    await type(of, wrong);
    await type(of, wrong, tablet);
    if (!on) of.state.turnOff();
    assert.deepEqual(await of.state[change](next), ok);
    assert.deepEqual([tries(of), stored(of)], [[0, 0, 0, 0], [0, 0, 0, 0]]);
  }
  // A crash left five while access was off.
  const of = await kit(t, 2, false);
  of.db.exec("UPDATE dash_remote_browsers SET tries=5 WHERE method='password'");
  await of.restart();
  assert.deepEqual(of.state.removePassword(), ok);
  await of.restart();
  assert.deepEqual([await of.state.turnOn(), of.inside(), of.state.mode], [ok, [phone], "on"]);
});

test("a count of tries that no program wrote keeps access closed, and a lower one gives tries and no proof", async t => {
  for (const value of ["-1", "-5", "1.5", "'x'", "281474976710657", "1152921504606846976"]) {
    const of = await kit(t);
    of.db.exec(`UPDATE dash_remote_browsers SET tries=${value} WHERE id='${laptop}'`);
    assert.deepEqual(await of.restart(), no("damaged"), value);
    assert.deepEqual([of.state.open, of.inside()], [false, []]);
  }
  // Five or more put that browser out at the start, and no other. Of one that may do nothing they mean nothing.
  for (const value of [4, 5, 2 ** 48]) for (const state of ["active", "suspended"]) {
    const of = await kit(t, 4);
    of.db.exec(`UPDATE dash_remote_browsers SET tries=${value}, state='${state}' WHERE id='${tablet}'`);
    assert.deepEqual(await of.restart(), ok);
    const isIn = value === 4 && state === "active", label = `${value} ${state}`;
    assert.deepEqual([of.state.mode, of.inside()], ["on", [phone, laptop, desk, ...isIn ? [tablet] : []]], label);
    assert.deepEqual(events(of), value > 4 && state === "active" ? ["locked"] : [], label);
  }
  const of = await kit(t);
  for (let count = 1; count < mostTries; count++) await type(of, wrong);
  of.db.exec("UPDATE dash_remote_browsers SET tries=0");
  await of.restart();
  assert.deepEqual([await type(of, wrong), tries(of)], [no("refused"), [0, 1]]);
});

test("a password of a passkey browser, an oversized one and one without a password set are no tries", async t => {
  const of = await kit(t);
  const before = of.dump();
  assert.deepEqual(await type(of, right, phone), no("refused"));
  assert.deepEqual(await type(of, "a".repeat(513)), no("refused"));
  assert.deepEqual(await type(of, 7 as unknown as string), no("refused"));
  assert.deepEqual(await type(of, right, id(9)), no("changed"));
  assert.deepEqual(await of.state.provePassword(laptop, right, () => { throw Error("x"); }), no("changed"));
  assert.deepEqual(await of.state.provePassword(laptop, right, () => 1 as unknown as boolean), no("changed"));
  assert.deepEqual([of.dump(), of.hashes.count], [before, 0]);
  const off = await kit(t, 2, false);
  assert.deepEqual([await type(off, right), tries(off)], [no("changed"), [0, 0]]);
  // 512 bytes are tried, though no password has more than 128 characters.
  assert.deepEqual(await type(of, "a".repeat(512)), no("refused"));
  assert.deepEqual([tries(of), of.hashes.count], [[0, 1], 1]);
  const none = await ready(t, 2, true, { tries: 0, bare: true });
  assert.deepEqual([none.inside(), states(none)], [[phone], ["active", "suspended"]]);
  assert.deepEqual(await type(none, right), no("changed"));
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
  assert.equal(told, JSON.stringify([laptop, tablet]));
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

test("a new password after a revoke brings nobody back", async t => {
  const of = await kit(t);
  of.state.revoke();
  await of.idle();
  assert.deepEqual(await of.state.setPassword(next), ok);
  assert.deepEqual([of.state.mode, of.state.open, states(of)], ["revoked", false, ["suspended", "suspended"]]);
  assert.deepEqual(await of.state.letBackIn([phone, laptop]), ok);
  assert.deepEqual(await type(of, right), no("refused"));
  assert.equal((await type(of, next)).ok, true);
});

test("without its password a browser is suspended, and an edited row does not bring it back", async t => {
  for (const on of [true, false]) {
    const of = await kit(t, 4, on);
    of.lost.length = of.calls.length = 0;
    assert.deepEqual(of.state.removePassword(), ok);
    assert.deepEqual(of.lost, [laptop, tablet]);
    assert.deepEqual([of.state.hasPassword, of.inside()], [false, on ? [phone, desk] : []]);
    await of.idle();
    assert.deepEqual([of.calls, of.entries("remote.pass"), of.self().passwordCheck], [["delete " + names.pass(1)], [], null]);
    for (const row of of.state.browsers()) assert.deepEqual([row.state, row.seal === ""], row.method === "password" ? ["suspended", true] : ["active", false]);
    of.db.exec("UPDATE dash_remote_browsers SET state='active'");
    await of.restart();
    if (!on) assert.deepEqual(await of.state.turnOn(), ok);
    assert.deepEqual(of.inside(), [phone, desk]);
    assert.deepEqual(of.state.removePassword(), no("no_password"));
    // Nobody comes back who could prove nothing.
    assert.deepEqual(await of.state.letBackOne(laptop), { ...no("no_password"), browser: laptop });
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
  const others = ["revoke", "turnOff", "removePassword", "setPassword", "startOver", "stop"] as const;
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
    assert.deepEqual(await type(of, right), no("changed"));
    assert.deepEqual([tries(of), of.hashes.count], [[0, 0], 0]);
    assert.deepEqual([of.inside(), states(of)], [[phone], ["active", "suspended"]]);
    // Not back before there is a new one, over neither way.
    const useless = { ...no("no_password"), browser: laptop };
    assert.deepEqual(await of.state.letBackOne(laptop), useless);
    of.state.revoke();
    await of.idle();
    assert.deepEqual(await of.state.letBackIn([phone, laptop]), useless);
    assert.deepEqual([of.state.mode, of.entries("remote.access")], ["revoked", []]);
    assert.deepEqual(await of.state.letBackIn([phone]), ok);
    assert.deepEqual(await of.state.setPassword(next), ok);
    assert.deepEqual(await of.state.letBackOne(laptop), ok);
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
  assert.equal(sealHolds(of.vault.get(names.pin(laptop))!, of.vault.get(names.access(1))!, addresses.page, row, 1), true);
  row.tries = 9;
  assert.equal(of.state.browser(laptop)!.tries, 0, "a copy");
  assert.equal(of.state.browser(id(9)), null);
  of.lost.length = 0;
  of.state.signOut(phone);
  assert.deepEqual(of.lost, [phone]);
  const removal = of.state.remove(phone);
  assert.deepEqual(of.lost, [phone, phone]);
  await removal;
  of.state.turnOff();
  assert.deepEqual(of.lost, [phone, phone, laptop]);
  of.state.revoke();
  assert.equal(of.lost.length, 3, "nobody was in");
});

// The row of a password browser as it was before a new password, put back with what the
// database had around it. The state and the epoch are the same, since neither changed.
test("an old row of a password browser signs nobody in after a new or a removed password", async t => {
  for (const change of ["setPassword", "removePassword"] as const) for (const on of [true, false]) for (const also of ["row", "password"] as const) {
    const label = `${change} ${on ? "on" : "off"} ${also}`;
    const of = await kit(t, 4, on);
    if (on) assert.equal((await type(of, right)).ok, true);
    const old = of.db.prepare("SELECT provenAt, seal, pinSeal, state, epoch, tries FROM dash_remote_browsers WHERE id=?").get(laptop) as Record<string, string | number>;
    const { passwordNumber, passwordSalt, passwordCost, passwordCheck } = of.self() as Record<string, string | number>;
    assert.ok(Number(old.provenAt) > 0 && old.state === "active");
    assert.deepEqual(await of.state[change](next), ok);
    await of.idle();
    of.db.prepare("UPDATE dash_remote_browsers SET provenAt=?, seal=?, pinSeal=?, state=?, epoch=?, tries=? WHERE id=?")
      .run(old.provenAt!, old.seal!, old.pinSeal!, old.state!, old.epoch!, old.tries!, laptop);
    if (also === "password") of.db.prepare("UPDATE dash_remote_self SET passwordNumber=?, passwordSalt=?, passwordCost=?, passwordCheck=?")
      .run(passwordNumber!, passwordSalt!, passwordCost!, passwordCheck!);
    assert.deepEqual(await of.restart(), ok, label);
    if (!on) assert.deepEqual(await of.state.turnOn(), ok, label);
    assert.equal(of.state.browser(laptop)!.state, "suspended", label);
    assert.ok(!of.inside().includes(laptop), label);
    assert.ok(of.inside().includes(phone) && of.inside().includes(desk), label);
    for (const text of [right, next]) assert.deepEqual(await type(of, text), no("changed"), label);
  }
  // A number that somebody wrote there without the rest changes the seal as well.
  const of = await kit(t);
  await of.state.setPassword(next);
  await of.state.setPassword("a third quiet evening");
  await of.idle();
  of.db.exec("UPDATE dash_remote_self SET passwordNumber=1");
  await of.restart();
  assert.deepEqual(of.inside(), [phone]);
});

test("every row that a change of the state seals holds after a restart", async t => {
  // A sign-in, a sign-out, a return and a new password, each with the number of its time.
  const of = await kit(t, 4);
  const again = async (label: string, expected: string[]) => {
    assert.deepEqual(await of.restart(), ok, label);
    assert.deepEqual(of.inside(), expected, label);
  };
  await type(of, right);
  await again("proof", [phone, laptop, desk, tablet]);
  of.state.signOut(laptop);
  await again("sign-out", [phone, laptop, desk, tablet]);
  await of.state.setPassword(next);
  await again("password", [phone, laptop, desk, tablet]);
  assert.equal((await type(of, next)).ok, true);
  await again("proof of the new one", [phone, laptop, desk, tablet]);
  of.state.revoke();
  await of.idle();
  assert.deepEqual(await of.state.letBackIn([laptop]), ok);
  await again("return", [laptop]);
  assert.deepEqual(await of.state.letBackOne(tablet), ok);
  await again("later return", [laptop, tablet]);
});

test("whoever is told of a lost browser cannot undo it, and what fails there is logged", async t => {
  // It signs another browser out in the middle of a removal.
  for (const lost of ["remove", "signOut"] as const) {
    const of = await kit(t, 4);
    of.onLost = browser => { if (browser === phone) of.state.signOut(desk); };
    await of.state[lost](phone);
    const row = () => of.state.browser(desk)!.provenAt;
    assert.deepEqual([of.lost, row(), of.db.prepare("SELECT provenAt FROM dash_remote_browsers WHERE id=?").get(desk)!.provenAt], [[phone, desk], 0, 0], lost);
    await of.restart();
    assert.deepEqual([row(), of.inside()], [0, lost === "remove" ? [laptop, desk, tablet] : [phone, laptop, desk, tablet]]);
  }
  // It is stored before anybody is told.
  const of = await kit(t);
  let seen: unknown[] = [];
  of.onLost = browser => { seen = [of.state.browser(browser)!.state, of.db.prepare("SELECT state FROM dash_remote_browsers WHERE id=?").get(browser)!.state]; };
  await of.state.remove(phone);
  assert.deepEqual(seen, ["removed", "removed"]);

  const ends: [string, (of: World) => unknown, string[], unknown][] = [
    ["remove", of => of.state.remove(laptop), [laptop], { saved: true, database: true, store: true, permit: "kept" }],
    ["signOut", of => of.state.signOut(laptop), [laptop], true], ["removePassword", of => of.state.removePassword(), [laptop, tablet], ok],
    ["setPassword", of => of.state.setPassword(next), [laptop, tablet], ok], ["revoke", of => of.state.revoke().database, [phone, laptop, desk, tablet], true],
    ["turnOff", of => of.state.turnOff().database, [phone, laptop, desk, tablet], true]
  ];
  for (const [label, end, browsers, answer] of ends) {
    const of = await kit(t, 4);
    of.onLost = () => { throw Error("SECRET cause"); };
    assert.deepEqual(await end(of), answer, label);
    // Each one is told, also after the first one failed.
    assert.deepEqual(of.lost, browsers, label);
    const told = of.state.log().filter(({ event }) => event === "session_not_ended");
    assert.deepEqual(told.map(({ browser }) => browser), browsers, label);
    assert.ok(!of.dump().includes("SECRET"));
  }
  // Not saved at first: the next write has it.
  const later = await kit(t);
  later.onLost = () => { throw Error("x"); };
  later.failing.add("database");
  assert.equal(later.state.signOut(phone), false);
  assert.deepEqual([later.state.browser(phone)!.provenAt, events(later)], [0, []]);
  later.failing.clear();
  await type(later, wrong);
  assert.deepEqual(events(later), ["session_not_ended", "wrong_password"]);
});

test("while nothing can be written only those events wait that the log would keep", async t => {
  const of = await kit(t);
  of.failing.add("database");
  for (let count = 1; count <= 250; count++) {
    of.clock.now = 1_800_000_000_000 + count;
    of.onLost = () => { throw Error("x"); };
    of.state.signOut(phone);
  }
  of.failing.clear();
  of.onLost = null;
  of.state.signOut(phone);
  assert.deepEqual(of.state.log().map(({ at }) => at), [246, 247, 248, 249, 250].map(count => 1_800_000_000_000 + count));
  // The older ones were dropped in memory, not written and then deleted.
  assert.equal(of.db.prepare("SELECT MAX(sequence) AS last FROM dash_remote_log").get()!.last, 5);
});

test("a new password is written over the state as it is after each wait", async t => {
  // During the wait for the store, and with a change that does not end the attempt.
  for (const where of ["hash", "store"] as const) {
    const of = await kit(t, 4);
    const held = where === "hash" ? of.holdHash() : of.hold();
    const running = of.state.setPassword(next);
    await held.arrived;
    of.state.signOut(phone);
    // Of a browser that nothing is written for.
    const removal = of.state.remove(desk);
    held.release();
    assert.deepEqual(await running, ok, where);
    await removal;
    assert.deepEqual([of.state.browser(phone)!.provenAt, states(of)], [0, ["active", "active", "removed", "active"]], where);
    await of.restart();
    assert.deepEqual([of.state.browser(phone)!.provenAt, of.inside(), of.vault.has(names.pin(desk))], [0, [phone, laptop, tablet], false], where);
  }
});

test("each new password has a salt and a secret of its own", async t => {
  const of = await kit(t);
  const salts = new Set([of.self().passwordSalt]), secrets = new Set(of.entries("remote.pass").map(name => of.vault.get(name)));
  for (let count = 0; count < 4; count++) {
    // The same one again.
    assert.deepEqual(await of.state.setPassword(right), ok);
    await of.idle();
    salts.add(of.self().passwordSalt);
    for (const name of of.entries("remote.pass")) secrets.add(of.vault.get(name));
  }
  assert.deepEqual([salts.size, secrets.size], [5, 5]);
});

test("a browser that is suspended while access is on loses its seal with a new password", async t => {
  const of = await kit(t, 4);
  of.vault.delete(names.pin(tablet));
  await of.restart();
  assert.equal(of.state.browser(tablet)!.state, "suspended");
  // The start that missed its pin took the seal already.
  assert.deepEqual([of.state.browser(tablet)!.seal, of.state.browser(tablet)!.provenAt], ["", 0]);
  // One that stayed out after a revoke still has the seal of the old epoch.
  const other = await kit(t, 4);
  other.state.revoke();
  await other.idle();
  assert.deepEqual(await other.state.letBackIn([laptop]), ok);
  assert.equal(other.state.browser(tablet)!.state, "suspended");
  assert.notEqual(other.state.browser(tablet)!.seal, "");
  assert.deepEqual(await other.state.setPassword(next), ok);
  assert.deepEqual([other.state.browser(tablet)!.seal, other.state.browser(tablet)!.provenAt, other.state.browser(laptop)!.seal === ""], ["", 0, false]);
});

test("a browser that a start suspended stays out when its entry is back and its state is edited", async t => {
  for (const [name, browser] of [[names.pass(1), laptop], [names.pin(phone), phone]] as const) {
    const of = await kit(t);
    const entry = of.vault.get(name)!;
    assert.ok(of.state.browser(browser)!.provenAt > 0);
    of.vault.delete(name);
    assert.deepEqual(await of.restart(), ok);
    assert.equal(of.state.browser(browser)!.state, "suspended");
    of.vault.set(name, entry);
    of.db.prepare("UPDATE dash_remote_browsers SET state='active' WHERE id=?").run(browser);
    assert.deepEqual(await of.restart(), ok);
    const { state, provenAt, seal } = of.state.browser(browser)!;
    assert.deepEqual([state, provenAt, seal, of.inside().includes(browser)], ["suspended", 0, "", false], name);
    // The second seal is whole, so the operator can let it back in, and it needs a new proof.
    assert.deepEqual(await of.state.letBackOne(browser), ok);
    assert.deepEqual([of.state.browser(browser)!.provenAt, of.inside().includes(browser)], [0, true]);
  }
});

test("a password and its hash are overwritten when they are done with", async t => {
  const of = await kit(t);
  const given: Buffer[] = [];
  const state = new RemoteState({ db: of.db, directory: of.home, self, credentials: of.store, clock: () => of.clock.now,
    freezeAll: async () => ({ frozen: false }), slowHash: async (password, salt) => {
      const hash = Buffer.concat([password, salt, Buffer.alloc(32)]).subarray(0, 32);
      given.push(password, hash);
      return hash;
    } } as ConstructorParameters<typeof RemoteState>[0]);
  assert.deepEqual(await state.start(), ok);
  assert.deepEqual(await state.setPassword(next), ok);
  for (const text of [wrong, next]) await state.provePassword(laptop, text, go);
  assert.equal(given.length, 6);
  for (const data of given) assert.ok(data.every(byte => byte === 0));
});
