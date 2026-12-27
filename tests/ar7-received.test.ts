// The received folder seen from the service: choosing it, its states, taking a transfer and
// cleaning up. The bytes come from a stand-in. The child processes, the disk and the store are real.
import assert from "node:assert/strict";
import child, { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { receivedLimits, receivedRefusal, receivedTold } from "../dashboard/src/shared/received.js";
import { transferLimits, type TransferRow } from "../dashboard/src/shared/transfer.js";
import { markPart } from "../src/dashboard/transfer/arrival-mark.js";
import { markArrivals } from "../src/dashboard/transfer/place.js";
import type { Source } from "../src/dashboard/transfer/received.js";
import { openReceivedStore } from "../src/dashboard/transfer/received-store.js";
import { ownFolder } from "./ar7-kit.js";
import { code, content, file, folder, honest, mac, need, offer, ready, receiver, service } from "./ar7-received-kit.js";

const slow = { timeout: 120_000 };
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const names = (path: string) => readdirSync(path).filter(name => !name.startsWith(".incoming")).sort();
const parts = (place: string) => readdirSync(place).filter(name => name.startsWith(".incoming")).map(name => name.slice(".incoming-".length));
const inPart = (place: string, id: string, ...rest: string[]) => join(place, `.incoming-${id}`, ...rest);
// The processes that this test started and that still run.
const children = () => execFileSync("/bin/ps", ["-axo", "pid,ppid,stat,comm"], { encoding: "utf8" }).split("\n")
  .map(line => line.trim().split(/\s+/)).filter(([, parent, state, name]) => parent === String(process.pid) && !state!.startsWith("Z") && !name!.endsWith("ps"));
async function noneLeft() {
  for (const end = Date.now() + 10_000; children().length;) {
    assert.ok(Date.now() < end, "A child is left");
    await new Promise(done => setTimeout(done, 20));
  }
}

test("a place is chosen by its real path, made, tried and stored", slow, async t => {
  const { received, place, downloads, again, at } = service(t);
  assert.deepEqual(await received.check(), { state: "off", path: null, problem: receivedRefusal("off"), near: [], cloud: false, reserve: 20_000_000_000, free: null });
  assert.equal(code(await received.accept(offer([file(1, "a")]))), "off");
  assert.equal(need(await received.look(place)).there, false);
  assert.equal(existsSync(place), false);
  symlinkSync(downloads, at("way"));
  assert.equal(code(await received.choose(at("way", "AgentRelay"))), "changed");
  assert.deepEqual(await received.choose(place), { ok: true, path: place });
  need(received.setReserve(5_000_000_000));
  const state = await again().check();
  assert.deepEqual([state.path, state.problem === null || state.problem.code === "space", state.reserve], [place, true, 5_000_000_000]);
  await noneLeft();
});

test("another program reads the store while a place is stored: no transaction stays open, and the next choice works", t => {
  const path = join(ownFolder(t), "store.sqlite"), db = new DatabaseSync(path), store = openReceivedStore(db), reader = new DatabaseSync(path);
  t.after(() => { reader.close(); db.close(); });
  db.exec("PRAGMA busy_timeout=20");
  store.choose("/Users/me/one");
  reader.exec("BEGIN");
  reader.prepare("SELECT count(*) FROM dash_received").get();
  assert.throws(() => store.choose("/Users/me/two"), /locked/);
  assert.deepEqual([db.isTransaction, store.setting().path, store.shown().setting.path], [false, "/Users/me/one", "/Users/me/one"]);
  // An error of the way back hides neither the first one nor leaves anything open.
  const { exec } = db;
  db.exec = sql => { exec.call(db, sql); if (sql === "ROLLBACK") throw new Error("disk"); };
  assert.throws(() => store.choose("/Users/me/two"), /locked/);
  db.exec = exec;
  reader.exec("COMMIT");
  assert.equal(db.isTransaction, false);
  store.choose("/Users/me/two");
  assert.deepEqual([db.isTransaction, store.setting().path], [false, "/Users/me/two"]);
  // In a step only the choice is undone.
  db.exec("CREATE TABLE beside (n INTEGER); CREATE TRIGGER full BEFORE UPDATE OF path ON dash_received BEGIN SELECT RAISE(ABORT, 'full'); END; BEGIN; INSERT INTO beside VALUES (1)");
  assert.throws(() => store.choose("/Users/me/three"), /full/);
  assert.equal(db.isTransaction, true);
  db.exec("COMMIT");
  assert.deepEqual([store.setting().path, db.prepare("SELECT n FROM beside").get()!.n], ["/Users/me/two", 1]);
});

test("a folder that is not empty needs a yes, and a refused place stays unused", slow, async t => {
  const approved: string[] = [], chats: string[] = [], { received, place, downloads, put, home } = service(t, { nearby: () => ({ approved, chats }) });
  put(join(place, "from a try"));
  assert.equal(code(await received.choose(place)), "filled");
  approved.push(home);
  assert.equal(code(await received.choose(place, true)), "approved");
  approved.pop();
  chats.push(place);
  assert.equal(code(await received.choose(place, true)), "chats");
  chats.pop();
  put(join(downloads, "package.json"));
  assert.equal(code(await received.choose(place, true)), "project");
  assert.equal((await received.check()).state, "off");
  rmSync(join(downloads, "package.json"));
  assert.equal(code(await received.choose(join(home, "Missing", "AgentRelay"))), "missing");
  assert.equal(existsSync(join(home, "Missing")), false);
  assert.equal(code(await received.choose(place, true)), "ok");
  // The same place again needs no second yes. What came near it later is a warning only.
  assert.equal(code(await received.choose(place)), "ok");
  put(join(downloads, ".git"));
  approved.push(downloads);
  const { state, near } = await received.check();
  assert.deepEqual([["ready", "space"].includes(state), near], [true, ["approved", "project"]]);
});

test("each state of the folder is told, and the other computer learns no path", slow, async t => {
  const { received, place, again, at, downloads } = await ready(t, { limits: { look: 3_000, test: 3_000 } });
  need(received.setReserve(5_000_000_000));
  const told = async (from = received) => {
    const { state, problem } = await from.check(), said = await from.accept(offer([file(1, "a")]));
    return [state, problem?.code, code(said), receivedTold(state, problem ?? undefined)];
  };
  chmodSync(place, 0o500);
  assert.deepEqual(await told(), ["blocked", "denied", "denied", "That computer cannot write to its received folder."]);
  chmodSync(place, 0o700);
  writeFileSync(at("hang"), "");
  assert.deepEqual(await told(), ["waiting", "slow", "slow", "That computer cannot write to its received folder yet."]);
  rmSync(at("hang"));
  need(received.setReserve(1e15));
  const { state, problem } = await received.check();
  assert.equal(state, "space");
  assert.match(receivedTold(state, problem!)!, /^0 GB and a reserve of 1000000 GB are needed\. \d+(?:\.\d)? GB are missing\.$/);
  const said = await received.accept(offer([file(10_000_000_000, "a")]));
  assert.ok(!said.ok);
  assert.match(receivedTold("space", said)!, /^10 GB and a reserve of 1000000 GB are needed\. /);
  need(received.setReserve(5_000_000_000));
  renameSync(place, at("aside"));
  assert.deepEqual(await told(), ["missing", "missing", "missing", "That computer cannot write to its received folder."]);
  symlinkSync(at("aside"), place);
  assert.deepEqual(await told(again()), ["blocked", "link", "changed", "That computer cannot write to its received folder."]);
  assert.deepEqual(names(downloads), ["AgentRelay"]);
  await noneLeft();
});

test("a hanging folder holds up nothing else in the service", slow, async t => {
  const { received, at } = await ready(t);
  writeFileSync(at("hang"), "");
  const stop = new AbortController();
  let turns = 0;
  const beat = setInterval(() => { turns++; }, 20);
  t.after(() => clearInterval(beat));
  setTimeout(() => stop.abort(), 1_000);
  assert.equal((await received.check(stop.signal)).problem?.code, "stopped");
  assert.ok(turns >= 10, `${turns} turns`);
  await noneLeft();
});

test("a transfer arrives under a folder of its own, with exact names and its digests", slow, async t => {
  const { received, place } = await ready(t), rows = [folder("Maps"), file(5, "Maps", "Level.umap"), folder("Maps", "empty"), file(transferLimits.piece + 7, "Rock 1.uasset"), file(0, "none")];
  const { id } = need(await received.accept(offer(rows, { kind: "folder", first: "Rock" })));
  assert.deepEqual(names(place), []);
  assert.equal(code(await received.finish(id, rows)), "unknown");
  const split: Source = async function* ({ parts, bytes }) { const all = content(parts, bytes); for (let at = 0; at < bytes; at += 1_000_000) yield all.subarray(at, at + 1_000_000); };
  assert.deepEqual(await received.write(id, rows, split), { ok: true, files: rows.flatMap(row => row.kind === "file" ? [{ parts: row.parts, bytes: row.bytes, sha256: sha(content(row.parts, row.bytes)) }] : []) });
  assert.deepEqual(await received.finish(id, rows), { ok: true, path: join(place, "0001 Rock"), folder: "0001 Rock" });
  assert.deepEqual(names(join(place, "0001 Rock")), ["Maps", "Rock 1.uasset", "none"]);
  assert.deepEqual(names(join(place, "0001 Rock", "Maps")), ["Level.umap", "empty"]);
  assert.ok(readFileSync(join(place, "0001 Rock", "Rock 1.uasset")).equals(content(["Rock 1.uasset"], transferLimits.piece + 7)));
  assert.deepEqual(await received.weigh(id), { ok: true, files: 3, bytes: BigInt(transferLimits.piece + 12), whole: true });
  assert.equal(code(await received.write(id, rows, honest)), "unknown");
  // The next one never takes the same number, also when a name is there already.
  mkdirSync(join(place, "0002 Rock and 1 more"));
  const two = [file(1, "Rock.uasset"), file(1, "Tree.uasset")], next = need(await received.accept(offer(two)));
  need(await received.write(next.id, two, honest));
  assert.equal(need(await received.finish(next.id, two)).folder, "0003 Rock and 1 more");
  assert.deepEqual(names(join(place, "0002 Rock and 1 more")), []);
});

test("everything that arrives carries the mark of another computer, and without it nothing gets its name", slow, async t => {
  assert.equal(markArrivals, true);
  const { received, place, again } = await ready(t), rows = [folder("sub"), file(1, "sub", "run.command"), file(1, "top")], { id } = need(await received.accept(offer(rows, { kind: "folder", first: "Tool" })));
  need(await received.write(id, rows, honest));
  if (mac) assert.equal(code(await again({ markTool: "/usr/bin/false" }).finish(id, rows)), "unmarked");
  assert.deepEqual(names(place), []);
  const { path } = need(await received.finish(id, rows));
  if (!mac) return;
  for (const one of [path, join(path, "sub"), join(path, "sub", "run.command"), join(path, "top")]) {
    assert.match(execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", one], { encoding: "utf8", env: {} }), /^0081;[0-9a-f]+;AgentRelay;\n$/, one);
  }
});

test("a list that is not honest is refused before anything is made", slow, async t => {
  const { received, place } = await ready(t), long = Array.from({ length: transferLimits.entries + 1 }, (_, at) => file(1, `a${String(at).padStart(6, "0")}`));
  const lists: [string, ReturnType<typeof offer>][] = [
    ["up", offer([file(1, "..", "x")], { kind: "folder", first: "a" })], ["slash", offer([file(1, "a/b")])], ["backslash", offer([file(1, "a\\b")])], ["device", offer([file(1, "NUL.txt")])],
    ["first with a path", offer([file(1, "a")], { kind: "folder", first: "../a" })], ["no folder row", offer([file(1, "sub", "a")], { kind: "folder", first: "a" })],
    ["one name twice", offer([file(1, "A"), file(1, "a")])], ["file as a folder", offer([file(1, "a"), file(1, "a", "b")], { kind: "folder", first: "x" })],
    ["not sorted", offer([file(1, "b"), file(1, "a")])], ["negative", offer([file(-1, "a")])], ["half a byte", offer([file(0.5, "a")])], ["sum too large", offer([file(Number.MAX_SAFE_INTEGER, "a"), file(1, "b")])],
    ["git as a file", offer([file(1, ".git")], { kind: "folder", first: "x" })], ["git file below", offer([folder("a"), file(1, "a", ".GIT")], { kind: "folder", first: "x" })],
    ["git by itself", offer([file(1, ".git")])], ["git on top", offer([file(1, "config")], { kind: "folder", first: ".git" })], ["keys in git", offer([folder(".git"), folder(".git", ".ssh")], { kind: "folder", first: "x" })],
    ["a bad name in git", offer([folder(".git"), file(1, ".git", "a:b")], { kind: "folder", first: "x" })], ["keys", offer([folder("a"), folder("a", ".SSH")], { kind: "folder", first: "x" })],
    ["folder among files", offer([folder("a"), file(1, "b")], { first: "b" })], ["first not in it", offer([file(1, "a")], { first: "b" })], ["none", offer([])],
    ["id", offer([file(1, "a")], { transfer: "../x" })], ["too many", offer(long)]];
  for (const [what, list] of lists) assert.equal(code(await received.accept(list)), "list", what);
  assert.deepEqual(parts(place), []);
  assert.deepEqual(received.parts(), []);
  // The same id counts for one machine only.
  const first = offer([file(1, "a")]);
  assert.equal(code(await received.accept(first)), "ok");
  assert.equal(code(await received.accept(first)), "unknown");
  assert.equal(code(await received.accept({ ...first, machine: "laptop" })), "ok");
});

test("more or fewer bytes than announced end the writing", slow, async t => {
  const { received, place } = await ready(t), rows = [file(3, "a"), file(3, "b")], { id } = need(await received.accept(offer(rows)));
  const sends = (text: string): Source => async function* () { yield Buffer.from("ab"); yield Buffer.from(text); };
  assert.equal(code(await received.write(id, rows, sends("cd"))), "size");
  assert.equal(readFileSync(inPart(place, id, "a"), "utf8"), "ab");
  assert.equal(code(await received.write(id, rows, sends(""))), "size");
  assert.equal(code(await received.write(id, [file(4, "a"), file(3, "b")], honest)), "list");
  assert.equal(code(await received.write(id, rows, async function* () { yield Buffer.alloc(transferLimits.piece + 1); })), "size");
  // Empty pieces without an end would hold a place for ever.
  let empty = 0;
  assert.equal(code(await received.write(id, rows, async function* () { for (;;) { empty++; yield Buffer.alloc(0); } })), "size");
  assert.equal(empty, 1);
  assert.equal(code(await received.write(id, rows, honest)), "ok");
});

test("the space of all accepted transfers counts, and it is looked at again while bytes come", slow, async t => {
  const { received, disk, place } = await ready(t, { checked: 1_000 });
  need(received.setReserve(5_000_000_000));
  const free = Number(need(disk().space(place)).free) - 5_000_000_000;
  assert.ok(free > 1_000_000_000, "This test needs some free space");
  const large = [file(Math.floor(free * 0.6), "large")];
  need(await received.accept(offer(large)));
  assert.equal(code(await received.accept(offer(large))), "space");
  const rows = [file(3_000, "a"), file(1, "b")], { id } = need(await received.accept(offer(rows)));
  // Before a file, and between two pieces of one.
  need(received.setReserve(1e15));
  let asked = 0;
  assert.equal(code(await received.write(id, rows, async function* () { asked++; yield Buffer.alloc(3_000); })), "space");
  assert.equal(asked, 0);
  need(received.setReserve(5_000_000_000));
  let sent = 0;
  assert.equal(code(await received.write(id, rows, async function* () {
    for (; sent < 6; sent++) { if (sent === 2) need(received.setReserve(1e15)); yield Buffer.alloc(500); }
  })), "space");
  assert.equal(sent, 2);
  need(received.setReserve(5_000_000_000));
  assert.equal(code(await received.write(id, rows, honest)), "ok");
  assert.equal(code(received.setReserve(4_999_999_999)), "reserve");
});

test("a paused transfer keeps no space for itself, and is asked about it again when it goes on", slow, async t => {
  const { received, disk, place, again } = await ready(t);
  need(received.setReserve(5_000_000_000));
  const free = Number(need(disk().space(place)).free), large = Math.floor((free - 5_000_000_000) * 0.6), rows = [file(4, "a"), file(large, "large")];
  const fits = async (of = received) => of.fits(large, (await of.check()).free!) === null;
  assert.equal(await fits(), true);
  const { id } = need(await received.accept(offer(rows)));
  // It was accepted a moment ago and its first byte is still to come.
  assert.equal(await fits(), false);
  received.rest(id);
  assert.equal(await fits(), true);
  assert.equal((await received.check()).state, "ready");
  // The same when it was writing at once and is stopped here, so that nobody calls rest().
  const straight = need(await received.accept(offer([file(large, "s")])));
  assert.equal(await fits(), false);
  assert.equal(code(await received.write(straight.id, [file(large, "s")], async function* () { throw new Error("broken"); })), "stopped");
  assert.equal(await fits(), true);
  // While it writes it counts, and after a break not any more.
  let during: boolean | null = null;
  assert.equal(code(await received.write(id, rows, async function* (row, at) { if (at === 1) { during = await fits(); throw new Error("broken"); } yield content(row.parts, 4); })), "stopped");
  assert.deepEqual([during, await fits(), await fits(again())], [false, true, true]);
  // Another one took the space meanwhile, so this one has to wait.
  const other = need(await received.accept(offer([file(large, "b")])));
  let asked = 0;
  assert.equal(code(await received.write(id, rows, async function* () { asked++; yield Buffer.from("x"); })), "space");
  assert.equal(asked, 0);
  need(await received.drop(other.id));
  assert.equal(await fits(), true);
});

test("what another computer can ask about space has no border finer than a GB", slow, async t => {
  const { received, disk, place } = await ready(t), GB = 1e9;
  const said = (bytes: number, free: number) => { const none = received.fits(bytes, free); return none && [none.missing, none.reserve]; };
  // The reserve is 20 GB. Nothing changes within one GB, and the number that is missing is whole.
  for (const free of [30 * GB, 30 * GB + 1, 30_123_456_789, 31 * GB - 1]) for (let size = 0; size < 14; size++) {
    const answers = [1, 2, 499_999_999, GB - 1, GB].map(more => said(size * GB + more, free));
    for (const answer of answers) assert.deepEqual(answer, size < 10 ? null : [(size - 9) * GB, 20 * GB], `${free} ${size}`);
  }
  // What is still to come of another transfer is rounded up by itself, so nobody finds its size: 0.4 GB and 0.4 GB count as two.
  need(received.setReserve(5 * GB));
  const coming = need(await received.accept(offer([file(400_000_000, "a")])));
  need(received.setReserve(20 * GB));
  assert.deepEqual([21, 22].map(free => said(400_000_000, free * GB)), [[GB, 20 * GB], null]);
  need(await received.drop(coming.id));
  // An offer has the same border. It would fit by 400 MB, but not in whole GB.
  const free = Number(need(disk().space(place)).free);
  need(received.setReserve(free - 1_500_000_000));
  const none = await received.accept(offer([file(1_100_000_000, "a")]));
  assert.deepEqual([code(none), (none as { missing?: number }).missing! % GB], ["space", 0]);
});

test("cleaning after an offer that was broken off leaves a transfer alone that was accepted in another folder meanwhile", slow, async t => {
  // One turn of the cleaning removes only little, so many others come between.
  const { received, place, home, db } = await ready(t, { limits: { erase: 1, look: 60_000, test: 60_000, write: 60_000 } }), rows = Array.from({ length: 1_500 }, (_, at) => folder("n" + String(at).padStart(5, "0")));
  need(received.setReserve(5_000_000_000));
  const stop = new AbortController(), going = received.accept(offer(rows, { kind: "folder", first: "Rock" }), stop.signal), other = join(home, "Downloads", "Other");
  let most = 0, early: unknown = null;
  void going.then(said => { early = said; });
  while (most < 750) { assert.equal(early, null, JSON.stringify(early)); for (const id of parts(place)) if (id.length === 36) most = Math.max(most, readdirSync(inPart(place, id)).length); await new Promise(done => setTimeout(done, 1)); }
  stop.abort();
  // The operator chooses as soon as nothing is being made any more.
  let choosing = received.choose(other), chosen = "";
  const now = () => String(db.prepare("SELECT path FROM dash_received").get()!.path);
  while (now() !== other) { const said = await Promise.race([choosing, new Promise<null>(done => setTimeout(() => done(null), 5))]); if (said && !said.ok) choosing = received.choose(other); }
  const rows2 = [file(4, "a")], kept = need(await received.accept(offer(rows2)));
  assert.equal(code(await going), "stopped");
  chosen = need(await choosing).path;
  assert.deepEqual([chosen, received.parts().map(({ id }) => id), parts(place)], [other, [kept.id], []]);
  need(await received.write(kept.id, rows2, honest));
});
test("folders of an offer that is broken off while they are made are removed before the answer", slow, async t => {
  const { received, place } = await ready(t), rows = Array.from({ length: 6_000 }, (_, at) => folder("n" + String(at).padStart(5, "0")));
  need(received.setReserve(5_000_000_000));
  const keep = need(await received.accept(offer([file(1, "a")])));
  for (let tries = 0; tries < 2; tries++) {
    const stop = new AbortController(), going = received.accept(offer(rows, { kind: "folder", first: "Rock" }), stop.signal);
    let most = 0;
    while (most < 20) { for (const id of parts(place)) if (id !== keep.id && id.length === 36) most = Math.max(most, readdirSync(inPart(place, id)).length); await new Promise(done => setTimeout(done, 1)); }
    stop.abort();
    assert.equal(code(await going), "stopped");
    assert.deepEqual([parts(place), received.parts().map(({ id }) => id)], [[keep.id], [keep.id]]);
  }
});

test("a try that brings nothing does not keep a paused transfer alive", slow, async t => {
  const { received, place, time } = await ready(t), rows = [file(4, "a"), file(4, "b")], { id } = need(await received.accept(offer(rows)));
  const nothing = async function* () { throw new Error("broken"); };
  assert.equal(code(await received.write(id, rows, async function* (row, at) { if (at === 1) throw new Error("broken"); yield content(row.parts, 4); })), "stopped");
  for (const days of [3, 3]) { time.now += days * 86_400_000; assert.equal(code(await received.write(id, rows, nothing)), "stopped"); }
  need(await received.clean());
  assert.deepEqual(parts(place), [id]);
  time.now += 86_400_000;
  need(await received.clean());
  assert.deepEqual([parts(place), received.parts().length], [[], 0]);
});

test("after a stop or a new start the complete files stay, and the rest comes again", slow, async t => {
  const { received, place, again } = await ready(t), rows = [file(4, "a"), file(4, "b"), file(4, "c")], { id } = need(await received.accept(offer(rows)));
  const stop = new AbortController();
  assert.equal(code(await received.write(id, rows, async function* (row, at) {
    yield content(row.parts, 2);
    if (at === 1) stop.abort();
    yield content(row.parts, 2);
  }, stop.signal)), "stopped");
  const later = again(), asked: number[] = [];
  need(await later.clean());
  assert.deepEqual(later.parts().map(({ done, got, state }) => [done, got, state]), [[1, 4, "open"]]);
  const said = need(await later.write(id, rows, async function* (row, at) { asked.push(at); yield content(row.parts, row.bytes); }));
  assert.deepEqual([asked, said.files.map(({ parts }) => parts[0])], [[1, 2], ["b", "c"]]);
  need(await later.finish(id, rows));
  const last = join(place, "0001 a and 2 more");
  assert.equal(names(last).map(name => readFileSync(join(last, name), "utf8")).join(), "aaaa,bbbb,cccc");
  // A connection that breaks is no more than a stop.
  const other = need(await later.accept(offer([file(2, "x")])));
  assert.equal(code(await later.write(other.id, [file(2, "x")], async function* () { yield Buffer.from("x"); throw new Error("broken"); })), "stopped");
});

test("cleaning removes unknown parts and those that did not move for seven days", slow, async t => {
  const { received, place, put, time } = await ready(t), rows = [file(1, "a")];
  const old = need(await received.accept(offer(rows)));
  time.now += receivedLimits.kept - 1_000;
  const young = need(await received.accept(offer(rows)));
  put(inPart(place, crypto.randomUUID(), "x"));
  put(inPart(place, "notes.txt"));
  put(join(place, "mine.txt"));
  assert.deepEqual(await received.clean(), { ok: true, strange: [".incoming-notes.txt"], unnamed: [] });
  assert.deepEqual(parts(place).sort(), [old.id, young.id, "notes.txt"].sort());
  time.now += 1_000;
  need(await received.clean());
  assert.deepEqual(parts(place).sort(), [young.id, "notes.txt"].sort());
  assert.deepEqual(received.parts().map(({ id }) => id), [young.id]);
  assert.deepEqual(names(place), ["mine.txt"]);
});

test("a finished transfer stays until the chat has moved all of it out", slow, async t => {
  const { received, place, time } = await ready(t), rows = [file(1, "a")], { id } = need(await received.accept(offer(rows)));
  need(await received.write(id, rows, honest));
  need(await received.finish(id, rows));
  time.now += 10 * receivedLimits.kept;
  need(await received.clean());
  assert.deepEqual([names(place), received.parts().length], [["0001 a"], 1]);
  assert.equal(code(await received.drop(id)), "unknown");
  rmSync(join(place, "0001 a", "a"));
  need(await received.clean());
  assert.deepEqual([names(place), received.parts().length], [[], 0]);
});

test("a stop of the service around the last step is found out by the next cleaning", slow, async t => {
  const { received, place, db } = await ready(t), rows = [file(1, "a")], ids: string[] = [];
  for (let at = 0; at < 2; at++) { const { id } = need(await received.accept(offer(rows))); need(await received.write(id, rows, honest)); ids.push(id); }
  // The first one got its name and the service ended before it wrote that down. The second one did not get it.
  db.prepare("UPDATE dash_received_parts SET state='placing', folder=CASE id WHEN ? THEN '0001 a' ELSE '0002 a' END").run(ids[0]!);
  renameSync(inPart(place, ids[0]!), join(place, "0001 a"));
  need(await received.clean());
  assert.deepEqual(ids.map(id => received.parts().find(part => part.id === id)!.state), ["here", "full"]);
  assert.equal(code(await received.finish(ids[1]!, rows)), "ok");
});

test("dropping a transfer stops it and removes its part only", slow, async t => {
  const { received, place } = await ready(t), rows = [file(10, "a")], { id } = need(await received.accept(offer(rows))), other = need(await received.accept(offer(rows)));
  let begun = () => {};
  const started = new Promise<void>(done => { begun = done; }), end = new AbortController();
  // A failure on the way must not leave the writing open.
  t.after(() => end.abort());
  const writing = received.write(id, rows, async function* (_, __, signal) { yield Buffer.from("x"); begun(); await new Promise(done => signal.addEventListener("abort", done, { once: true })); }, end.signal);
  await started;
  assert.equal(code(await received.write(id, rows, honest)), "unknown");
  assert.equal(code(await received.choose(place)), "running");
  assert.equal(code(await received.drop(id)), "ok");
  assert.equal(code(await writing), "stopped");
  assert.deepEqual(parts(place), [other.id]);
  await noneLeft();
});

test("at a move the unfinished parts go and the finished files stay", slow, async t => {
  const { received, place, home } = await ready(t), rows = [file(1, "a")], done = need(await received.accept(offer(rows)));
  need(await received.write(done.id, rows, honest));
  need(await received.finish(done.id, rows));
  need(await received.accept(offer(rows)));
  const next = join(home, "work", "AgentRelay");
  assert.deepEqual(await received.choose(next), { ok: true, path: next });
  assert.deepEqual([parts(place), names(place), received.parts()], [[], ["0001 a"], []]);
  const { id } = need(await received.accept(offer(rows)));
  need(await received.write(id, rows, honest));
  assert.equal(need(await received.finish(id, rows)).path, join(next, "0002 a"));
});

test("a name that another program holds is tried again for a while", slow, async t => {
  const { put, at, again, received } = await ready(t), rows = [file(1, "a")], { id } = need(await received.accept(offer(rows)));
  need(await received.write(id, rows, honest));
  // Only Windows gives this answer, so a stand-in for the child gives it here.
  const program = new URL(`file://${put(at("held.mjs"), "process.on('message', ask => process.send(ask.do === 'start' || ask.do === 'compare' ? { ok: true } : { ok: false, code: 'held', words: '' })); process.on('disconnect', () => process.exit());")}`);
  const began = Date.now(), held = again({ program, limits: { held: 500, again: 100 } });
  assert.equal(code(await held.finish(id, rows)), "held");
  assert.ok(Date.now() - began >= 500);
  // It is still whole and gets its name later.
  assert.equal(code(await received.finish(id, rows)), "ok");
});

test("the real child looks up to the top of the drive, so this checkout is a project", slow, async t => {
  const { again, place } = service(t);
  assert.deepEqual(need(await again({ program: undefined }).look(place)).near, ["project"]);
});

test("the writing child loads no database, no network and no way to start a program", () => {
  const seen = new Set<string>(), outside = new Set<string>();
  const follow = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    for (const [, name] of readFileSync(path, "utf8").matchAll(/(?:\bfrom|\bimport\s*\(?)\s*["'`]([^"'`]+)["'`]/g)) if (name!.startsWith(".")) follow(resolve(path, "..", name!)); else outside.add(name!);
  };
  follow(resolve("dist/src/dashboard/transfer/received-child-main.js"));
  assert.ok(seen.size > 5);
  assert.deepEqual([...outside].sort(), ["node:crypto", "node:fs", "node:path", "zod"]);
});

test("no file of the service loads the writing child, it is only started", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".ts"));
  assert.ok(files.length > 50);
  const loads: string[] = [], starts: string[] = [];
  for (const name of files) {
    const text = readFileSync(join("src", name), "utf8");
    // Every form of an import but one for types only, which leaves nothing behind when it is built.
    if (/^(?:import(?! type\b)|export(?! type\b))[^;]*["'`][^"'`]*received-child(?:-main)?\.js["'`]/m.test(text) || /\bimport\s*\([^)]*received-child/.test(text)) loads.push(name);
    if (text.includes("received-child-main.js")) starts.push(name);
  }
  assert.deepEqual([loads, starts], [["dashboard/transfer/received-child-main.ts"], ["dashboard/transfer/received.ts"]]);
});

test("on Windows nothing is received without the check having passed there", async t => {
  const { received } = service(t, { onWindows: false, places: { system: "win32", home: "C:\\Users\\me", homes: ["C:\\Users"], closed: [] } });
  assert.deepEqual(await received.look("D:\\AgentRelay"), receivedRefusal("unchecked"));
  assert.deepEqual(await received.choose("D:\\AgentRelay"), receivedRefusal("unchecked"));
});

test("a drive that the system does not call local is refused", slow, async t => {
  const { again, place } = service(t);
  if (mac) assert.equal(code(await again({ mount: "/nothing/mount" }).look(place)), "not_local");
});

test("the mark is set only on the part itself, never through a link or on another folder", slow, async t => {
  if (!mac) return;
  const { received, place, at, put } = await ready(t), rows = [file(1, "a")], marked = (path: string) => execFileSync("/usr/bin/xattr", [path], { encoding: "utf8", env: {} }).includes("com.apple.quarantine");
  const { id } = need(await received.accept(offer(rows))), part = inPart(place, id), foreign = put(at("foreign", "a"), "x");
  need(await received.write(id, rows, honest));
  renameSync(part, at("aside"));
  symlinkSync(at("foreign"), part);
  assert.equal(code(await received.finish(id, rows)), "link");
  assert.deepEqual([foreign, at("foreign")].map(marked), [false, false]);
  // Another folder with the same content in its place.
  rmSync(part);
  put(join(part, "a"), "a");
  assert.equal(code(await received.finish(id, rows)), "changed");
  assert.equal(marked(join(part, "a")), false);
  rmSync(part, { recursive: true });
  renameSync(at("aside"), part);
  assert.equal(code(await received.finish(id, rows)), "ok");
});

test("a transfer that came whole is kept without an end until it has its name", slow, async t => {
  const { received, place, time, again, home } = await ready(t), rows = [file(1, "a")], { id } = need(await received.accept(offer(rows)));
  need(await received.write(id, rows, honest));
  time.now += 100 * receivedLimits.kept;
  assert.deepEqual(await again().clean(), { ok: true, strange: [], unnamed: [id] });
  assert.deepEqual(parts(place), [id]);
  // Another place would leave it behind, so that waits.
  assert.equal(code(await received.choose(join(home, "work", "AgentRelay"))), "unnamed");
  assert.equal(code(await received.finish(id, [file(2, "a")])), "list");
  // Something was changed meanwhile.
  writeFileSync(inPart(place, id, "a"), "longer");
  assert.equal(code(await received.finish(id, rows)), "differs");
  writeFileSync(inPart(place, id, "a"), "a");
  assert.equal(code(await received.finish(id, rows)), "ok");
});

test("the seven days begin at the last stop, and a part that is being written is never cleaned", slow, async t => {
  const { received, place, time } = await ready(t), rows = [file(4, "a")], { id } = need(await received.accept(offer(rows))), end = new AbortController();
  t.after(() => end.abort());
  let begun = () => {};
  const started = new Promise<void>(done => { begun = done; });
  const writing = received.write(id, rows, async function* (_, __, signal) { yield Buffer.from("x"); begun(); await new Promise(done => signal.addEventListener("abort", done, { once: true })); }, end.signal);
  await started;
  time.now += 2 * receivedLimits.kept;
  need(await received.clean());
  assert.deepEqual([parts(place), received.parts().length], [[id], 1]);
  end.abort();
  assert.equal(code(await writing), "stopped");
  time.now += receivedLimits.kept - 1_000;
  need(await received.clean());
  assert.deepEqual(parts(place), [id]);
  time.now += 1_000;
  need(await received.clean());
  assert.deepEqual(parts(place), []);
});

test("one part that cannot be removed stops neither a cleaning nor a drop", slow, async t => {
  const { received, place, put } = await ready(t), { id } = need(await received.accept(offer([file(1, "a")]))), locked = crypto.randomUUID(), old = crypto.randomUUID();
  put(inPart(place, locked, "sub", "x"));
  put(inPart(place, old, "x"));
  chmodSync(inPart(place, locked, "sub"), 0);
  try {
    assert.deepEqual(await received.drop(id), { ok: true, strange: [`.incoming-${locked}`] });
    assert.deepEqual(parts(place), [locked]);
  } finally { chmodSync(inPart(place, locked, "sub"), 0o700); }
});

test("nothing begins to write while another place is chosen, and a part of another place gets no name", slow, async t => {
  const { received, place, db } = await ready(t), rows = [file(1, "a")], { id } = need(await received.accept(offer(rows)));
  const choosing = received.choose(place);
  await Promise.resolve();
  assert.equal(code(await received.write(id, rows, honest)), "busy");
  assert.equal(code(await choosing), "ok");
  need(await received.write(id, rows, honest));
  db.prepare("UPDATE dash_received_parts SET place='/elsewhere'").run();
  assert.equal(code(await received.finish(id, rows)), "unknown");
});

test("a path that is too long for the system is refused at once, and the longest one arrives", slow, async t => {
  const { received, place } = await ready(t);
  if (!mac) return;
  // One byte for each letter. The name of the part is longer than the final one here.
  const room = 1_023 - Buffer.byteLength(place) - 2 - ".incoming-".length - 36;
  const tree = (length: number) => { const parts: string[] = []; for (let left = length; left > 0;) { const next = Math.min(200, left); parts.push("d".repeat(next)); left -= next + 1; } return parts; };
  const list = (length: number) => { const deep = tree(length); return [...deep.slice(0, -1).map((_, at) => folder(...deep.slice(0, at + 1))), file(1, ...deep)]; };
  assert.equal(code(await received.accept(offer(list(room + 1), { kind: "folder", first: "a" }))), "long");
  assert.deepEqual(parts(place), []);
  const rows = list(room), { id } = need(await received.accept(offer(rows, { kind: "folder", first: "a" })));
  need(await received.write(id, rows, honest));
  assert.equal(code(await received.finish(id, rows)), "ok");
});

test("long work on one transfer keeps no other one waiting, and a drop ends it", slow, async t => {
  const { received, place, at, put, root } = await ready(t), tree = [folder("a"), folder("a", "b"), file(1, "a", "b", "c")], hang = put(at("hang-folders"));
  const until = async (seen: () => boolean) => { while (!seen()) await new Promise(done => setTimeout(done, 20)); };
  t.after(() => rmSync(join(root, "hang-folders"), { force: true }));
  // Its folders are being made and get no further.
  const held = received.accept(offer(tree, { kind: "folder", first: "a" }));
  await until(() => received.parts().length === 1 && parts(place).length === 1);
  const { id } = received.parts()[0]!, rows = [file(1, "x")];
  assert.equal((await received.check()).state, "ready");
  const other = need(await received.accept(offer(rows)));
  need(await received.write(other.id, rows, honest));
  need(await received.finish(other.id, rows));
  // A cleaning keeps the part that is being made, and nothing can begin with it or move the place.
  need(await received.clean());
  assert.deepEqual(parts(place), [id]);
  assert.equal(code(await received.write(id, tree, honest)), "unknown");
  assert.equal(code(await received.choose(place)), "running");
  need(await received.drop(id));
  assert.equal(code(await held), "stopped");
  assert.deepEqual([parts(place), received.parts().map(({ id }) => id)], [[], [other.id]]);
  // Without the hold the same one gets all its folders.
  rmSync(hang);
  const next = need(await received.accept(offer(tree, { kind: "folder", first: "a" })));
  need(await received.write(next.id, tree, honest));
  need(await received.finish(next.id, tree));
});

test("marking keeps no other transfer waiting, and a drop ends it before the name", slow, async t => {
  if (!mac) return;
  const tool = receiver(t), begun = tool.at("begun"), markTool = tool.put(tool.at("tool"), `#!/bin/sh\n: > "${begun}"\nexec /bin/sleep 100\n`);
  chmodSync(markTool, 0o700);
  const { received, place } = await ready(t, { markTool }), rows = [file(1, "a")], { id } = need(await received.accept(offer(rows)));
  need(await received.write(id, rows, honest));
  const naming = received.finish(id, rows);
  while (!existsSync(begun)) await new Promise(done => setTimeout(done, 20));
  assert.equal((await received.check()).state, "ready");
  const other = need(await received.accept(offer(rows)));
  assert.equal(code(await received.finish(id, rows)), "unknown");
  need(await received.drop(id));
  assert.equal(code(await naming), "stopped");
  assert.deepEqual([names(place), parts(place)], [[], [other.id]]);
});

test("the signal ends each step before the name at once, and the transfer stays whole", slow, async t => {
  if (!mac) return;
  const tool = receiver(t), begun = tool.at("begun"), go = tool.at("go"), markTool = tool.put(tool.at("tool"), `#!/bin/sh\n: > "${begun}"\nwhile [ ! -e "${go}" ]; do /bin/sleep 0.05; done\nexec /bin/sh "$@"\n`);
  chmodSync(markTool, 0o700);
  const { received, place, at, put } = await ready(t, { markTool }), rows = [file(1, "a")], { id } = need(await received.accept(offer(rows))), wait = at("wait");
  t.after(() => rmSync(wait, { force: true }));
  need(await received.write(id, rows, honest));
  const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
  const stops = async (what: string, reach: () => Promise<unknown>) => {
    const stop = new AbortController(), naming = received.finish(id, rows, stop.signal);
    await reach();
    stop.abort();
    // What holds the step is still there.
    assert.equal(code(await Promise.race([naming, pause(5_000).then(() => ({ ok: false, code: "still at work" }))])), "stopped", what);
    assert.deepEqual([names(place), received.parts().map(({ id, state }) => [id, state])], [[], [[id, "full"]]], what);
  };
  put(wait);
  await stops("the comparing", () => pause(300));
  rmSync(wait);
  const marking = async () => { while (!existsSync(begun)) await pause(20); };
  await stops("the marking", marking);
  rmSync(begun);
  let check: Promise<unknown> | undefined;
  await stops("the wait for its turn", async () => {
    await marking();
    put(wait);
    check = received.check();
    put(go);
    await pause(1_000);
  });
  rmSync(wait);
  await check;
  // The turn that nobody waited for any more did nothing. This one comes after it.
  await received.check();
  assert.deepEqual([names(place), received.parts().map(({ state }) => state)], [[], ["full"]]);
  need(await received.finish(id, rows));
  assert.equal(names(place).length, 1);
});

test("a large part is removed in several turns", slow, async t => {
  const { received, place, put } = await ready(t, { limits: { erase: 1 } }), old = crypto.randomUUID();
  for (let at = 0; at < 300; at++) put(inPart(place, old, "sub", `f${at}`));
  assert.deepEqual(await received.clean(), { ok: true, strange: [], unnamed: [] });
  assert.deepEqual(parts(place), []);
});

const isMarked = (path: string) => execFileSync("/usr/bin/xattr", ["-s", path], { encoding: "utf8", env: {} }).includes("com.apple.quarantine");

test("the script of the mark looks itself where it stands, and marks nothing with a second name", slow, async t => {
  if (!mac) return;
  const { at, put } = receiver(t), part = at("part"), number = () => String(lstatSync(part, { bigint: true }).ino), mark = (wanted: string) => markPart(part, wanted, 1_800_000_000_000, 10_000);
  const foreign = put(at("foreign", "a"));
  put(join(part, "sub", "a"));
  const right = number();
  // Away, with a link in its place: the same folder, and not where it should be.
  renameSync(part, at("away"));
  symlinkSync(at("away"), part);
  assert.equal(await mark(right), false);
  assert.deepEqual([at("away"), at("away", "sub", "a")].map(isMarked), [false, false]);
  // A link to a foreign folder, also with the number of that one.
  rmSync(part);
  symlinkSync(at("foreign"), part);
  for (const wanted of [right, String(lstatSync(at("foreign"), { bigint: true }).ino)]) assert.equal(await mark(wanted), false);
  // Another folder.
  rmSync(part);
  put(join(part, "a"));
  assert.equal(await mark(right), false);
  assert.deepEqual([at("foreign"), foreign, part, join(part, "a")].map(isMarked), [false, false, false, false]);
  rmSync(part, { recursive: true });
  renameSync(at("away"), part);
  // The names in it are only names.
  const odd = put(join(part, "-w $(touch x); 'a\n b\""));
  linkSync(foreign, join(part, "second"));
  symlinkSync(at("foreign"), join(part, "link"));
  assert.equal(await mark(right), true);
  assert.deepEqual([part, join(part, "sub"), join(part, "sub", "a"), odd].map(isMarked), [true, true, true, true]);
  assert.deepEqual([foreign, at("foreign"), join(part, "link")].map(isMarked), [false, false, false]);
});

test("a second name of a file elsewhere gets no mark, and the transfer no name", slow, async t => {
  const { received, place, at, put } = await ready(t), rows = [file(1, "a")], foreign = put(at("foreign"), "a");
  for (const name of ["a", "._a", ".DS_Store", "AGENTS.md"]) {
    const { id } = need(await received.accept(offer(rows)));
    need(await received.write(id, rows, honest));
    if (name === "a") rmSync(inPart(place, id, "a"));
    linkSync(foreign, inPart(place, id, name));
    assert.equal(code(await received.finish(id, rows)), "differs", name);
    if (mac) assert.deepEqual([isMarked(foreign), isMarked(inPart(place, id))], [false, false], name);
    assert.deepEqual(names(place), []);
    need(await received.drop(id));
  }
  assert.equal(readFileSync(foreign, "utf8"), "a");
});

test("a check beside a marking is answered before the marking is over", slow, async t => {
  if (!mac) return;
  const tool = receiver(t), begun = tool.at("begun"), markTool = tool.put(tool.at("tool"), `#!/bin/sh\n: > "${begun}"\n/bin/sleep 5\nexec /bin/sh "$@"\n`);
  chmodSync(markTool, 0o700);
  const { received } = await ready(t, { markTool }), rows = [file(1, "a")], { id } = need(await received.accept(offer(rows))), over: string[] = [];
  need(await received.write(id, rows, honest));
  const naming = received.finish(id, rows).then(said => { over.push("mark"); return said; });
  while (!existsSync(begun)) await new Promise(done => setTimeout(done, 20));
  assert.equal((await received.check().finally(() => over.push("check"))).state, "ready");
  need(await naming);
  assert.deepEqual(over, ["check", "mark"]);
});

test("a drop waits for the last step, and a transfer that got its name first stays", slow, async t => {
  const { received, place, at, put } = await ready(t), rows = [file(1, "a")], hang = put(at("hang-name"));
  t.after(() => rmSync(hang, { force: true }));
  const next = async () => { const { id } = need(await received.accept(offer(rows))); need(await received.write(id, rows, honest)); return id; };
  const id = await next(), other = await next(), open = need(await received.accept(offer(rows))).id, over: string[] = [];
  const naming = received.finish(id, rows).then(said => { over.push("name"); return said; });
  while (received.parts().find(part => part.id === id)!.state !== "placing") await new Promise(done => setTimeout(done, 20));
  const dropping = received.drop(id).then(said => { over.push("drop"); return said; });
  // These wait for their turn. Nothing may begin with them any more, and a second drop finds nothing to do.
  const others = [other, open].map(id => received.drop(id));
  assert.equal(code(await received.finish(other, rows)), "unknown");
  assert.equal(code(await received.write(open, rows, honest)), "unknown");
  assert.equal(code(await received.drop(other)), "unknown");
  await new Promise(done => setTimeout(done, 300));
  assert.deepEqual(over, []);
  rmSync(hang);
  assert.deepEqual([code(await naming), code(await dropping)], ["ok", "unknown"]);
  for (const one of others) need(await one);
  assert.deepEqual([names(place), parts(place), received.parts().map(({ id, state }) => [id, state])], [["0001 a"], [], [[id, "here"]]]);
});

test("after a lost answer of the last step a drop looks at the disk first", slow, async t => {
  const { received, place, at, put, db, home } = await ready(t, { limits: { finish: 3_000 } }), rows = [file(1, "a")], hang = put(at("hang-name"));
  const next = async () => { const { id } = need(await received.accept(offer(rows))); need(await received.write(id, rows, honest)); return id; };
  const early = await next();
  // It never got its name.
  assert.equal(code(await received.finish(early, rows)), "slow");
  rmSync(hang);
  assert.equal(received.parts()[0]!.state, "placing");
  assert.equal(code(await received.choose(join(home, "work", "AgentRelay"))), "unnamed");
  // While nobody can look, the record stays.
  chmodSync(place, 0);
  const blind = await received.drop(early).finally(() => chmodSync(place, 0o700));
  assert.equal(code(blind), "denied");
  assert.deepEqual([parts(place), received.parts().map(({ id }) => id)], [[early], [early]]);
  need(await received.drop(early));
  assert.deepEqual([parts(place), received.parts()], [[], []]);
  // It got its name, and only the answer is missing.
  const late = await next(), { folder } = need(await received.finish(late, rows));
  db.prepare("UPDATE dash_received_parts SET state='placing' WHERE id=?").run(late);
  assert.equal(code(await received.drop(late)), "unknown");
  assert.deepEqual([names(place), received.parts().map(({ id, state, folder }) => [id, state, folder])], [[folder], [[late, "here", folder]]]);
});

test("senders that stand still keep no transfer with folders waiting", slow, async t => {
  const { received } = await ready(t), rows = [file(2, "a")], end = new AbortController();
  t.after(() => end.abort());
  let begun = 0;
  const writing: Promise<{ ok: boolean; code?: string }>[] = [];
  for (let at = 0; at < 4; at++) {
    const { id } = need(await received.accept(offer(rows)));
    writing.push(received.write(id, rows, async function* (_, __, signal) { yield Buffer.from("x"); begun++; await new Promise(done => signal.addEventListener("abort", done, { once: true })); }, end.signal));
  }
  while (begun < 4) await new Promise(done => setTimeout(done, 20));
  need(await received.accept(offer([folder("a"), folder("a", "b")], { kind: "folder", first: "x" }), AbortSignal.timeout(30_000)));
  end.abort();
  assert.deepEqual((await Promise.all(writing)).map(code), ["stopped", "stopped", "stopped", "stopped"]);
});

test("a part whose folders were not all made when the service ended is cleaned", slow, async t => {
  const { received, place, db, home, again } = await ready(t), whole = [folder("a")], { id } = need(await received.accept(offer(whole, { kind: "folder", first: "a" }))), open = need(await received.accept(offer([folder("a"), file(1, "a", "b")], { kind: "folder", first: "a" }))).id;
  // The mark is stored after the last folder.
  db.prepare("UPDATE dash_received_parts SET mark=''").run();
  const next = again();
  assert.equal(code(await next.finish(id, whole)), "unknown");
  assert.deepEqual(parts(place).sort(), [id, open].sort());
  assert.deepEqual(await next.clean(), { ok: true, strange: [], unnamed: [] });
  assert.deepEqual([parts(place), next.parts()], [[], []]);
  need(await next.choose(join(home, "work", "AgentRelay")));
});

test("a long final name counts for the longest path", slow, async t => {
  const { received, place } = await ready(t);
  if (!mac) return;
  // 1 number of 7 digits, a space and 60 letters are more than the name of a part.
  const room = 1_023 - Buffer.byteLength(place) - 2 - 68, deep: string[] = [];
  for (let left = room + 1; left > 0;) { const next = Math.min(200, left); deep.push("d".repeat(next)); left -= next + 1; }
  const rows = [...deep.slice(0, -1).map((_, at) => folder(...deep.slice(0, at + 1))), file(1, ...deep)];
  assert.equal(code(await received.accept(offer(rows, { kind: "folder", first: "n".repeat(60) }))), "long");
  need(await received.accept(offer(rows, { kind: "folder", first: "n" })));
});

test("a database that is closed during work ends it with a refusal", slow, async t => {
  for (const what of ["accept", "write", "finish"] as const) {
    const { received, db, at, put } = await ready(t), rows = [folder("a"), file(1, "a", "b")], hang = put(at(what === "accept" ? "hang-folders" : "hang-name")), of = offer(rows, { kind: "folder", first: "a" });
    if (what !== "accept") {
      const { id } = need(await received.accept(of));
      if (what === "write") {
        assert.equal((await received.write(id, rows, async function* () { db.close(); yield Buffer.from("x"); })).ok, false);
        continue;
      }
      need(await received.write(id, rows, honest));
      const naming = received.finish(id, rows);
      while (received.parts()[0]!.state !== "placing") await new Promise(done => setTimeout(done, 20));
      db.close();
      rmSync(hang);
      assert.equal(code(await naming), "failed");
      continue;
    }
    const held = received.accept(of);
    while (!received.parts().length) await new Promise(done => setTimeout(done, 20));
    db.close();
    rmSync(hang);
    assert.equal(code(await held), "failed");
  }
});

test("a locked folder further up is named as a cause", slow, async t => {
  const { received, place } = await ready(t), far = resolve(place, "../..");
  if (process.platform === "win32") return;
  chmodSync(far, 0);
  try {
    const seen = await received.look(place), { state, problem } = await received.check();
    assert.deepEqual([code(seen), state, problem?.code], ["above", "blocked", "above"]);
    assert.match(problem!.words, /locked.*changed/);
  } finally { chmodSync(far, 0o700); }
  assert.equal((await received.check()).state, "ready");
});

test("a .git folder arrives with its folder, is marked by this computer, and no hook can be run", slow, async t => {
  const { received, place } = await ready(t);
  const rows = [folder(".git"), file(1, ".git", "config"), folder(".git", "hooks"), file(2, ".git", "hooks", "pre-commit"), folder("sub"), folder("sub", ".GIT"), file(1, "sub", ".GIT", "x")];
  const made = need(await received.accept(offer(rows, { kind: "folder", first: "x" })));
  assert.equal(made.git, true);
  need(await received.write(made.id, rows, honest));
  const { path } = need(await received.finish(made.id, rows));
  assert.deepEqual(names(place), ["0001 x"]);
  for (const row of rows) assert.equal(lstatSync(join(path, ...row.parts)).mode & 0o777, row.kind === "file" ? 0o600 : 0o700, row.parts.join("/"));
  assert.ok(!("git" in need(await received.accept(offer([folder("git"), file(1, "git", "x")], { kind: "folder", first: "y" })))));
  // The word of the other computer does not count, neither for it nor against it.
  const lying = { ...offer([file(1, "a")], { kind: "folder", first: "z" }), git: true };
  assert.ok(!("git" in need(await received.accept(lying))));
  // A repository without the name, and with the sent folder as the repository itself.
  const bare = [file(1, "HEAD"), folder("objects"), folder("refs")];
  assert.equal(need(await received.accept({ ...offer(bare, { kind: "folder", first: "tool" }), git: false } as Parameters<typeof received.accept>[0])).git, true);
  // The mark of the system is on everything in it.
  if (mac) for (const row of rows) assert.ok(isMarked(join(path, ...row.parts)), row.parts.join("/"));
});

// A source that sends one byte and then waits until it may end, whatever the signal says.
function stuck(rows: TransferRow[]) {
  let go = () => {}, begun = () => {};
  const may = new Promise<void>(done => { go = done; }), started = new Promise<void>(done => { begun = done; });
  const source: Source = async function* ({ parts, bytes }) { yield content(parts, 1); begun(); await may; yield content(parts, bytes - 1); };
  return { rows, source, started, go };
}

test("a refused move ends no transfer, also not one that writes", slow, async t => {
  const chats: string[] = [], { received, place, home, put } = await ready(t, { nearby: () => ({ approved: [], chats }) }), next = join(home, "work", "In");
  const f = stuck([file(9, "a")]), { id } = need(await received.accept(offer(f.rows))), paused = need(await received.accept(offer([file(1, "b")])));
  const writing = received.write(id, f.rows, f.source), move = (filled = false) => received.choose(next, filled, { running: true });
  await f.started;
  assert.equal(code(await received.choose(next, false, { running: false })), "running");
  put(join(next, "own.txt"));
  assert.equal(code(await move()), "filled");
  chats.push(next);
  assert.equal(code(await move(true)), "chats");
  chats.pop();
  put(join(home, "work", "package.json"));
  assert.equal(code(await move(true)), "project");
  assert.deepEqual([received.setting().path, received.parts().map(part => part.id).sort()], [place, [id, paused.id].sort()]);
  f.go();
  need(await writing);
  // Now it has no name, and nothing else ends for it.
  rmSync(join(home, "work", "package.json"));
  assert.equal(code(await move(true)), "unnamed");
  assert.deepEqual([received.parts().length, parts(place).length], [2, 2]);
  need(await received.finish(id, f.rows));
  assert.equal(code(await move(true)), "ok");
  assert.deepEqual([received.parts(), parts(place), names(place)], [[], [], ["0001 a"]]);
});

test("a move that is given up while the other folder is tested stops no transfer", slow, async t => {
  const { received, place, home, at } = await ready(t), next = join(home, "work", "In"), f = stuck([file(9, "a")]), { id } = need(await received.accept(offer(f.rows)));
  const writing = received.write(id, f.rows, f.source), stop = new AbortController();
  await f.started;
  writeFileSync(at("wait"), "");
  const given = received.choose(next, false, { running: true, signal: stop.signal });
  await new Promise(done => setTimeout(done, 300));
  stop.abort();
  assert.equal(code(await given), "stopped");
  rmSync(at("wait"));
  f.go();
  need(await writing);
  assert.deepEqual([received.setting().path, parts(place)], [place, [id]]);
  need(await received.finish(id, f.rows));
});

test("what came whole or was approved while the new folder was tested holds the move back", slow, async t => {
  let asked = () => {};
  const approved: string[] = [], { received, place, home, db } = await ready(t, { nearby: () => { asked(); return { approved: [...approved], chats: [] }; } }), next = join(home, "work", "In");
  const f = stuck([file(9, "a")]), { id } = need(await received.accept(offer(f.rows))), writing = received.write(id, f.rows, f.source);
  await f.started;
  asked = f.go;
  assert.equal(code(await received.choose(next, false, { running: true })), "unnamed");
  need(await writing);
  assert.equal(received.parts()[0]!.state, "full");
  // The same in the last moment, when the new folder was tested already.
  const state = (now: string) => { db.prepare("UPDATE dash_received_parts SET state=?").run(now); };
  state("open");
  asked = () => { asked = () => state("full"); };
  assert.equal(code(await received.choose(next, false, { running: true })), "unnamed");
  asked = () => {};
  assert.deepEqual([received.setting().path, received.parts().length], [place, 1]);
  need(await received.finish(id, f.rows));
  // The first question is that of the look.
  asked = () => { asked = () => { approved.push(join(next, "deep")); }; };
  assert.equal(code(await received.choose(next, false, { running: true })), "approved");
  assert.deepEqual([received.setting().path, received.parts().length], [place, 1]);
});

test("a move is one step in the store", slow, async t => {
  const { received, place, home, db } = await ready(t), rows = [file(1, "a")], next = join(home, "work", "In"), done = need(await received.accept(offer(rows)));
  need(await received.write(done.id, rows, honest));
  need(await received.finish(done.id, rows));
  const open = need(await received.accept(offer(rows)));
  db.exec("CREATE TRIGGER broken BEFORE UPDATE OF path ON dash_received BEGIN SELECT RAISE(ABORT, 'no'); END");
  await assert.rejects(received.choose(next, false, { running: true }), /no/);
  assert.deepEqual([received.setting().path, received.shown().path, received.parts().map(({ id }) => id).sort(), db.isTransaction], [place, place, [done.id, open.id].sort(), false]);
  db.exec("DROP TRIGGER broken");
  need(await received.choose(next, false, { running: true }));
  assert.deepEqual([received.setting().path, received.parts(), parts(place)], [next, [], []]);
});

test("the cleaning of the old folder stops when it is chosen again, and takes nothing new", slow, async t => {
  // A round removes a small part of it, so many are to come, and others get their turn in between.
  const { received, place, home, again } = await ready(t, { limits: { erase: 10 } }), next = join(home, "work", "In");
  need(received.setReserve(5_000_000_000));
  const many = [...Array.from({ length: 6_000 }, (_, at) => folder("n" + String(at).padStart(5, "0"))), file(1, "x")];
  const old = need(await received.accept(offer(many, { kind: "folder", first: "Rock" })));
  need(await received.choose(next, false, { running: true, behind: true }));
  need(await received.choose(place, true, { behind: true }));
  const fresh = need(await received.accept(offer([file(1, "a")])));
  assert.ok(parts(place).includes(old.id), "the old part was gone before the folder was chosen again");
  await new Promise(done => setTimeout(done, 2_500));
  assert.ok(parts(place).includes(fresh.id));
  need(await received.write(fresh.id, [file(1, "a")], honest));
  // With the usual time the next cleaning removes the old part.
  need(await again({ limits: {} }).clean());
  assert.deepEqual([parts(place), received.parts().map(({ id }) => id)], [[fresh.id], [fresh.id]]);
});

test("the cleaning after a broken offer leaves the transfers of another folder alone", slow, async t => {
  const { received, place, home } = await ready(t, { limits: { erase: 10 } }), next = join(home, "work", "In");
  need(received.setReserve(5_000_000_000));
  const many = Array.from({ length: 6_000 }, (_, at) => folder("n" + String(at).padStart(5, "0"))), going = received.accept(offer([...many, file(1, "x")], { kind: "folder", first: "Rock" }));
  const made = () => parts(place).filter(id => id.length === 36).reduce((sum, id) => sum + readdirSync(inPart(place, id)).length, 0);
  while (made() < 3_000) await new Promise(done => setTimeout(done, 1));
  need(await received.choose(next, false, { running: true, behind: true }));
  const fresh = need(await received.accept(offer([file(1, "a")])));
  assert.equal(code(await going), "stopped");
  assert.deepEqual([received.parts().map(({ id }) => id), parts(next)], [[fresh.id], [fresh.id]]);
});

test("the first choice gives way to a folder that was chosen meanwhile", slow, async t => {
  const { received, place, home } = service(t), next = join(home, "work", "In");
  const [chosen, first] = await Promise.all([received.choose(next), received.choose(place, false, { first: true })]);
  assert.deepEqual([code(chosen), code(first), received.setting().path, existsSync(place)], ["ok", "changed", next, false]);
  assert.equal(code(await received.choose(next, false, { first: true })), "ok");
});

test("a finished transfer that somebody removed counts for nothing in the weight", slow, async t => {
  const { received, place, time } = await ready(t), rows = [file(3, "a")];
  for (let at = 0; at < 3; at++) { time.now += 1_000; const { id } = need(await received.accept(offer(rows))); need(await received.write(id, rows, honest)); need(await received.finish(id, rows)); }
  rmSync(join(place, "0001 a"), { recursive: true });
  assert.deepEqual(await received.weighAll(200, 10_000), { ok: true, transfers: 2, bytes: 6, oldest: time.now - 1_000, whole: true });
  renameSync(join(place, "0002 a"), join(place, "0002 b"));
  mkdirSync(join(place, "0002 a"));
  assert.deepEqual(await received.weighAll(200, 10_000), { ok: true, transfers: 1, bytes: 3, oldest: time.now, whole: true });
});

test("an offer that comes while a cleaning is at work waits for it, so the cleaning does not take its new part", slow, async t => {
  const { received, place } = await ready(t), rows = [file(3, "a")];
  // Holds back what the next cleaning says to its process. By then it has written down which parts it keeps.
  const real = child.spawn, programs = child as { spawn: unknown }, held = { go: null as (() => void) | null };
  const set = (spawn: unknown) => { programs.spawn = spawn; syncBuiltinESMExports(); };
  t.after(() => set(real));
  set((...args: Parameters<typeof real>) => {
    const started = real(...args), { send } = started;
    started.send = ((...given: Parameters<typeof send>) => {
      if ((given[0] as { do?: string }).do !== "tidy" || held.go) return send.apply(started, given);
      held.go = () => { send.apply(started, given); };
      return true;
    }) as typeof send;
    return started;
  });
  const cleaning = received.clean();
  while (!held.go) await new Promise(done => setTimeout(done, 10));
  let answered = false;
  const accepting = received.accept(offer(rows)).finally(() => { answered = true; });
  await new Promise(done => setTimeout(done, 400));
  assert.deepEqual([answered, received.parts(), parts(place)], [false, [], []]);
  held.go();
  need(await cleaning);
  const { id } = need(await accepting);
  assert.deepEqual(parts(place), [id]);
  need(await received.write(id, rows, honest));
  need(await received.finish(id, rows));
});
