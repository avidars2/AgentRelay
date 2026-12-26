// #49, step 7c. The part that joins remote access, without the service around it. The state, the
// enrolments and the page at the machine are the real ones. The link is a stand-in, for what a real
// one does only when something is broken.
import "./no-store.js";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { RemoteAnswer, RemoteAsk, RemoteDo } from "../dashboard/src/live/contracts/remote.js";
import { join, type JoinEvent, type JoinOptions } from "../src/dashboard/remote/join.js";
import { joinRemote, type Remote, type RemoteOptions } from "../src/dashboard/remote/index.js";
import { lastWordsMs } from "../src/dashboard/remote/revoke.js";
import { memoryCredentials } from "./ar4-devices-kit.js";
import { fakeTime, turn } from "./ar4-host-support.js";
import { publicKeys, readLink } from "./ar11-remote-enrol-kit.js";
import { disposable } from "./helpers.js";

const addresses = { page: "https://agents.example.com", relayAddress: "wss://agents.example.com", way: "alone" } as const;
const second = 1_000;
// Made up, for this test only.
const madeUpWords = "made-up words for this test only";

function joinKit(t: TestContext) {
  const directory = disposable(t), db = new DatabaseSync(":memory:"), time = fakeTime(), vault = memoryCredentials(), log: JoinEvent[] = [];
  t.after(() => db.close());
  const options: JoinOptions = {
    db, directory, self: "0123456789abcdef".repeat(2), credentials: vault.store, computer: "Studio desk", clocks: { wall: time.clock, steady: time.steady }, timers: time.timers,
    freezeAll: () => async () => ({ frozen: false }), onFreeze() {}, read: () => ({ problem: "none" }), facts: {} as JoinOptions["facts"], log: event => { log.push(event); if (how.logThrows) throw Error("SECRET"); }
  };
  type Made = { options: RemoteOptions; keys: [Buffer, Buffer]; lists: string[][]; started: boolean; stopping: boolean; ended(): void };
  const links: Made[] = [], how = { refuses: false, throws: false, slow: false, logThrows: false };
  const purposes = (list: RemoteOptions["knocks"]) => list.map(({ purpose }) => purpose);
  const joined = join(options, {}, given => {
    if (how.throws) throw Error("SECRET");
    let ended = () => {};
    const end = new Promise<void>(done => { ended = done; });
    const it: Made = { options: given, keys: [Buffer.from(given.roomKey), Buffer.from(given.serviceKey)], lists: [purposes(given.knocks)], started: false, stopping: false, ended };
    links.push(it);
    return {
      takeDoor() {}, workspace: "", state: "connected", start() { it.started = true; },
      knocks(list) { if (how.refuses) throw TypeError("SECRET"); it.lists.push(purposes(list)); },
      stop() { it.stopping = true; if (!how.slow) ended(); return end; }
    } satisfies Remote;
  });
  async function ask<K extends RemoteDo>(wanted: RemoteAsk<K>) { return (await joined.local.ask(wanted))!.answer as RemoteAnswer<K>; }
  async function on() {
    assert.deepEqual([await ask({ do: "set_up", addresses }), await ask({ do: "on" })], [{ ok: true }, { ok: true }]);
    return links.at(-1)!;
  }
  return { directory, db, time, vault, log, options, links, how, joined, ask, on };
}

test("two joinings of one service are refused, whoever asks", t => {
  const it = joinKit(t);
  assert.throws(() => joinRemote(it.options), /joined to this service already/);
  assert.throws(() => join(it.options, {}, () => assert.fail("no link")), /joined to this service already/);
});

test("the link gets the keys of the service, and no copy of them stays", async t => {
  const it = joinKit(t), link = await it.on();
  const [room, key] = link.keys.map(bytes => bytes.toString("hex"));
  assert.ok(/[1-9a-f]/.test(room!) && /[1-9a-f]/.test(key!) && link.started);
  assert.ok([link.options.roomKey, link.options.serviceKey].every(bytes => bytes.every(byte => byte === 0)));
  // An enrolment names the same service.
  const made = await it.ask({ do: "enrol", replaces: null });
  assert.ok(made.ok);
  const read = readLink(made.link), names = publicKeys(key!, room!);
  assert.deepEqual([Buffer.from(read.service), Buffer.from(read.workspace)], [Buffer.from(names.service), Buffer.from(names.workspace)]);
  // The same when no link could be made.
  const other = joinKit(t), seen: Uint8Array[] = [];
  const { from } = Buffer;
  other.how.throws = true;
  Buffer.from = ((...given: unknown[]) => {
    const bytes = (from as (...given: unknown[]) => Buffer)(...given);
    if (given[1] === "hex" && bytes.length === 32) seen.push(bytes);
    return bytes;
  }) as typeof Buffer.from;
  try { await other.ask({ do: "set_up", addresses }); seen.length = 0; await other.ask({ do: "on" }); } finally { Buffer.from = from; }
  await turn();
  assert.ok(seen.slice(0, 2).length === 2 && seen.slice(0, 2).every(bytes => bytes.every(byte => byte === 0)));
});

test("a list that the link refuses ends remote access until the next start", async t => {
  const it = joinKit(t), link = await it.on(), made = await it.ask({ do: "enrol", replaces: null });
  assert.ok(made.ok);
  it.how.refuses = true;
  await it.ask({ do: "enrol_cancel", enrolment: made.enrolment });
  await turn();
  assert.deepEqual([link.stopping, it.joined.link(), it.log], [true, "broken", [{ event: "broken" }]]);
  it.how.refuses = false;
  await it.ask({ do: "off" });
  await it.ask({ do: "on" });
  it.time.advance(60 * second);
  await turn();
  assert.deepEqual([it.links.length, it.joined.link(), await it.ask({ do: "enrol", replaces: null })], [1, "broken", { ok: false, why: "stopped" }]);
  await it.joined.stop();
});

test("a link that cannot be made ends remote access until the next start, and what was thrown is told to nobody", async t => {
  const it = joinKit(t);
  it.how.throws = true;
  await it.ask({ do: "set_up", addresses });
  assert.deepEqual(await it.ask({ do: "on" }), { ok: true });
  await turn();
  assert.deepEqual([it.joined.link(), it.log], ["broken", [{ event: "broken" }]]);
  it.how.throws = false;
  await it.ask({ do: "off" });
  await it.ask({ do: "on" });
  await turn();
  assert.equal(it.links.length, 0);
  await it.joined.stop();
});

test("a new link waits until the old one is gone, and only the last wish counts", async t => {
  const it = joinKit(t), first = await it.on();
  it.how.slow = true;
  await it.ask({ do: "off" });
  await it.ask({ do: "on" });
  await turn();
  assert.deepEqual([first.stopping, it.links.length, it.joined.link()], [true, 1, "connecting"]);
  // Nothing more is said to the old one.
  const lists = first.lists.length;
  await it.ask({ do: "enrol", replaces: null });
  assert.equal(first.lists.length, lists);
  // Off again before it is gone: none comes.
  await it.ask({ do: "off" });
  first.ended();
  await turn();
  assert.deepEqual([it.links.length, it.joined.link()], [1, "none"]);
  await it.ask({ do: "on" });
  assert.equal(it.links.length, 2);
  it.links[1]!.ended();
  await it.joined.stop();
});

test("an enrolment whose time ran out while the list was made is not in the list that counts", async t => {
  const it = joinKit(t), link = await it.on();
  assert.ok((await it.ask({ do: "enrol", replaces: null })).ok);
  assert.deepEqual(link.lists.at(-1), ["enrol"]);
  // Its timer has not fired. The next change makes a list, and that ends it.
  it.time.jump(3_600 * second);
  await it.ask({ do: "remove_password" });
  await it.ask({ do: "set_password", password: madeUpWords });
  await turn();
  assert.deepEqual(link.lists.at(-1), []);
  await it.joined.stop();
});

test("a stop ends the enrolment first, makes no list and leaves no timer", async t => {
  const it = joinKit(t), link = await it.on(), made = await it.ask({ do: "enrol", replaces: null });
  assert.ok(made.ok);
  const lists = link.lists.length;
  const stopped = it.joined.stop();
  assert.equal(it.joined.stop(), stopped);
  await stopped;
  const shown = await it.ask({ do: "enrol_show", enrolment: made.enrolment });
  assert.ok(shown.ok && shown.shown.step === "ended" && shown.shown.why === "stopped");
  assert.deepEqual([link.stopping, link.lists.length, it.time.pending], [true, lists, 0]);
  // Afterwards nothing opens anything.
  assert.deepEqual(await it.ask({ do: "on" }), { ok: false, why: "stopped" });
  it.time.advance(60 * second);
  assert.equal(it.links.length, 1);
});

test("a stop within the two seconds after an end takes the link along and leaves no timer", async t => {
  const it = joinKit(t), link = await it.on();
  await it.ask({ do: "off" });
  assert.equal(link.stopping, false);
  await it.joined.stop();
  assert.deepEqual([link.stopping, it.time.pending], [true, 0]);
});

test("a stop while the store is asked for the return opens nothing afterwards", async t => {
  const it = joinKit(t);
  await it.on();
  await it.joined.stop();
  const links: unknown[] = [], next = join({ ...it.options, db: copyOf(t, it.db) }, {}, () => { links.push(1); return assert.fail("no link"); });
  const release = it.vault.hold(), started = next.start();
  await turn();
  assert.equal(it.vault.state.waiting, 1);
  const stopped = next.stop();
  it.time.advance(3 * second);
  release();
  await Promise.all([started, stopped]);
  await turn();
  assert.deepEqual([links, next.link(), it.log], [[], "none", []]);
});
function copyOf(t: TestContext, db: DatabaseSync) {
  const next = new DatabaseSync(":memory:");
  t.after(() => next.close());
  for (const { sql } of db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name LIKE 'dash_%'").all()) next.exec(String(sql));
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'dash_%'").all()) {
    for (const row of db.prepare(`SELECT * FROM ${name}`).all()) next.prepare(`INSERT INTO ${name} VALUES(${Object.keys(row).map(() => "?").join()})`).run(...Object.values(row));
  }
  return next;
}

test("the end of access closes the link after the last words", async t => {
  const it = joinKit(t), link = await it.on();
  await it.ask({ do: "revoke" });
  it.time.advance(lastWordsMs - 1);
  assert.equal(link.stopping, false);
  it.time.advance(1);
  assert.equal(link.stopping, true);
  await turn();
  assert.equal(it.joined.link(), "none");
  await it.joined.stop();
});

test("a log that throws ends nothing and holds up no end", async t => {
  const it = joinKit(t), link = await it.on();
  it.how.logThrows = true;
  link.options.log!({ event: "connected" });
  await it.ask({ do: "enrol", replaces: null });
  assert.deepEqual([link.stopping, link.lists.at(-1), it.joined.link(), it.log.length], [false, ["enrol"], "connected", 1]);
  link.options.log!({ event: "repeatedKey" });
  await turn();
  assert.deepEqual([link.stopping, it.joined.link(), it.log.length], [true, "broken", 2]);
  await it.joined.stop();
  // The same for what join.ts says itself.
  const other = joinKit(t), next = await other.on();
  Object.assign(other.how, { logThrows: true, refuses: true });
  assert.ok((await other.ask({ do: "enrol", replaces: null })).ok);
  await turn();
  assert.deepEqual([next.stopping, other.joined.link(), other.log], [true, "broken", [{ event: "broken" }]]);
  await other.joined.stop();
});
