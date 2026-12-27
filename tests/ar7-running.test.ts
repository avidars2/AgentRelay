// Transfers between two computers from the wish to the end (AR7, slice 4b).
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { closeSync, linkSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import { test } from "node:test";
import { receivedRefusal } from "../dashboard/src/shared/received.js";
import { openRunning } from "../src/dashboard/transfer/running-store.js";
import { madeUpToken } from "./ar7-kit.js";
import { stranger } from "./ar7-talk-kit.js";
import { before, cut, day, done, files, folderOf, goOn, join, long, minute, relinked, site, sites, stands, through, until, waits, type Site } from "./ar7-running-kit.js";

const arrivedAt = (one: Site, id: string) => one.line(id).path!;
// Both sides say the same, in the row that goes on and in the record.
function over(a: Site, b: Site, id: string, state: string, [here, there]: [string | null, string | null] = [null, null]) {
  assert.deepEqual([a, b].map(one => [one.stored(id)!.state, one.line(id).state, one.stored(id)!.reason]), [[state, state, here], [state, state, there]]);
}

// Nothing unfinished lies on the disk of the receiver any more.
const unfinished = (one: Site) => readdirSync(one.inbox.place).filter(name => name.startsWith(".incoming-"));
const empty = (one: Site) => until(() => one.parts().every(({ state }) => state === "here") && !unfinished(one).length, "the part to go");
// Waits until so many files count at the sender, does this, and lets the next piece go.
function at(a: Site, count: number, id: () => string, run: () => unknown) {
  before(a, count, async () => { await waits(a, id(), () => a.view().find(row => row.id === id())?.files.done === count, `${count} files`); await run(); });
}

test("a file goes from an approved folder to the received folder of the other computer", long, async t => {
  const { a, b } = await sites(t);
  await a.approve(a.made.game);
  const { id } = await a.ask(join(a.made.game, "rock.txt"));
  await done(a, id);
  await done(b, id);
  over(a, b, id, "arrived");
  const out = a.one(), came = b.one();
  assert.deepEqual([out.direction, out.saidBy, came.direction, came.saidBy], ["out", "other_computer", "in", "this_computer"]);
  assert.deepEqual([out.files, out.bytes, out.carried, came.files, came.bytes, came.carried], [{ done: 1, all: 1 }, { done: 6, all: 6 }, 6, { done: 1, all: 1 }, { done: 6, all: 6 }, 6]);
  assert.equal(readFileSync(join(arrivedAt(b, id), "rock.txt"), "utf8"), "a rock");
  // Each side names both chats by its own sessions.
  assert.deepEqual([out.from, out.to, came.from, came.to], [{ chat: a.sable, machine: a.id }, { chat: a.peer.chat, machine: b.id }, { chat: b.peer.chat, machine: a.id }, { chat: b.sable, machine: b.id }]);
  assert.deepEqual([a.line(id).from, a.line(id).to, b.line(id).from, b.line(id).to], [out.from, out.to, came.from, came.to]);
  // The same digest of the contents, and one count on each side. The path that it has here stays here.
  assert.deepEqual(a.line(id).done, b.line(id).done);
  assert.match(a.line(id).done!.digest!, /^[0-9a-f]{64}$/);
  assert.deepEqual([a, b].map(one => one.line(id).counted), [1_700_000_000_000, 1_700_000_000_000]);
  assert.deepEqual([a.line(id).path, a.toTell(), b.toTell()], [join(a.made.game, "rock.txt"), [], []]);
});

test("a folder arrives as it is, and both records name what stayed out", long, async t => {
  const { a, b } = await sites(t), { path, ask } = await folderOf(a, 3);
  for (const [name, content] of [["deep/er/leaf.txt", "leaf"], ["empty.txt", ""], [".git/HEAD", "ref: refs/heads/main\n"]]) a.made.put(`users/me/work/art/${name}`, content);
  symlinkSync(join(a.made.game, "rock.txt"), join(path, "shortcut"));
  const { id } = await ask();
  await done(b, id);
  await done(a, id);
  over(a, b, id, "arrived");
  const names = (folder: string) => readdirSync(folder, { recursive: true }).map(String).sort(), came = arrivedAt(b, id);
  assert.deepEqual(names(came), names(path).filter(name => name !== "shortcut"));
  for (const name of [...files(3), "deep/er/leaf.txt", "empty.txt", ".git/HEAD"]) assert.deepEqual(readFileSync(join(came, name)), readFileSync(join(path, name)), name);
  for (const [one, chat] of [[a, a.sable], [b, b.sable]] as const) {
    const known = one.desk.record.ofChat(chat, { machine: a.id, id })!;
    assert.deepEqual([known.line.notSent, known.line.git, known.left], [1, true, [{ parts: ["shortcut"], reason: "link" }]]);
    assert.deepEqual(one.desk.record.rows({ machine: a.id, id }).filter(row => row.kind === "file" && !row.digest), []);
  }
});

test("named files go together, and also from the computer that makes the link", long, async t => {
  const { a, b } = await sites(t);
  const [one, two] = [b.made.put("users/me/work/game/lake.txt", "a lake"), b.made.put("users/me/work/art/hill.txt", "a hill")];
  // One lies in an approved folder and the other one does not, so the operator is asked.
  await b.approve(b.made.game);
  const { id, state } = await b.ask({ kind: "files", paths: [one, two] });
  assert.deepEqual([state, b.view(), b.line(id).state], ["asked", [], "asked"]);
  assert.equal(await b.allow(id), "started");
  await done(b, id);
  over(b, a, id, "arrived");
  assert.deepEqual(readdirSync(arrivedAt(a, id)).sort(), ["hill.txt", "lake.txt"]);
  // The receiver hears that he was asked. Without a question it hears that too.
  const claimed = (id: string) => JSON.parse(String(a.stored(id)!.offered)) as { asked: boolean };
  assert.equal(claimed(id).asked, true);
  const { id: next } = await b.ask(one);
  await done(b, next);
  assert.equal(claimed(next).asked, false);
});

test("after a break it goes on at the first file that was not whole, and counts once", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 4);
  before(a, 2, async () => { await waits(a, id, () => a.one().files.done === 2, "two files"); cut(a); });
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "paused");
  const paused = a.one();
  assert.deepEqual([paused.files, paused.state, paused.nextTry! > a.clock.now, a.line(id).state], [{ done: 2, all: 4 }, "paused", true, "paused"]);
  await goOn(a, b, id);
  await done(a, id);
  await done(b, id);
  over(a, b, id, "arrived");
  // The third was open when it broke, and only that one was read twice.
  assert.deepEqual(a.read.toSorted(), ["f0", "f1", "f2", "f3"]);
  for (const one of [a, b]) assert.deepEqual([one.line(id).counted, one.desk.record.page().length], [1_700_000_000_000, 1]);
});

test("the other computer is away for a while, and the transfer goes on by itself when its link is back", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  before(a, 1, async () => { await waits(b, id, () => b.parts()[0]?.done === 1, "one file"); stopped = b.stop(); await stopped; });
  let id = "", stopped: Promise<void> | undefined;
  id = (await ask()).id;
  await stands(a, id, "paused");
  // This one stands still as soon as the connection ends, and the stop over there takes a moment more.
  await stopped;
  // Nothing is tried while there is no link.
  a.pass(minute);
  a.review();
  assert.equal(a.stored(id)!.state, "paused");
  await b.begin();
  assert.deepEqual([b.one().state, b.one().files.done, b.line(id).state], ["paused", 1, "paused"]);
  await relinked(a, b);
  await through(a, b, id);
  over(a, b, id, "arrived");
});

test("a computer that sees the link later than this one drops the first question, and the next try still goes on", long, async t => {
  const { a, b } = await sites(t, { talk: { told: 5_000 } }), { ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => b.crash());
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "paused");
  b.control.counts = false;
  await b.begin();
  await relinked(a, b);
  await waits(a, id, () => Number(a.stored(id)!.tries) === 1 && Number(a.stored(id)!.next_try) > a.clock.now, "a try without an answer");
  b.control.counts = true;
  b.review();
  await through(a, b, id);
  over(a, b, id, "arrived");
});

for (const who of ["sender", "receiver"] as const) for (const at of [0, 1, 2]) test(`the ${who} crashes at file ${at + 1} of three, and nothing is lost or doubled`, long, async t => {
  const { a, b } = await sites(t), { path, ask } = await folderOf(a, 3), one = who === "sender" ? a : b;
  const crashed = new Promise<void>(go => before(a, at, async () => { await waits(b, id, () => (b.parts()[0]?.done ?? -1) >= at, "the files before"); await new Promise(soon => setTimeout(soon, 20)); void one.crash().then(go); }));
  let id = "";
  id = (await ask()).id;
  await crashed;
  await one.begin();
  // The store said that it runs, and nothing does.
  assert.deepEqual([one.one().state, one.line(id).state, one.one().files.done], ["paused", "paused", at]);
  await relinked(a, b);
  await through(a, b, id);
  over(a, b, id, "arrived");
  for (const name of files(3)) assert.equal(readFileSync(join(arrivedAt(b, id), name), "utf8"), readFileSync(join(path, name), "utf8"));
  assert.equal(readdirSync(b.inbox.place).filter(name => !name.startsWith(".")).length, 1);
});

test("when the sender ends after its last file, it asks how it ended and assumes nothing", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2), finish = b.inFolder.finish;
  // The name is given while the sender is gone.
  let id = "", crashed = false;
  b.control.finish = async (...what) => { await waits(a, id, () => a.stored(id)!.state === "checking", "checking"); await a.crash(); crashed = true; b.control.finish = null; return finish(...what); };
  id = (await ask()).id;
  await done(b, id);
  assert.deepEqual([crashed, b.line(id).state], [true, "arrived"]);
  await a.begin();
  assert.deepEqual([a.one().state, a.line(id).state], ["checking", "checking"]);
  await relinked(a, b);
  await through(a, b, id);
  over(a, b, id, "arrived");
  assert.equal(a.read.length, 2);
});

test("when the receiver crashes before the name, it gives the name at the next start and the sender hears of it", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2);
  let id = "";
  const crashed = new Promise<void>(go => { b.control.finish = async () => { void b.crash().then(go); return receivedRefusal("stopped"); }; });
  id = (await ask()).id;
  await crashed;
  b.control.finish = null;
  await b.begin();
  await done(b, id);
  await relinked(a, b);
  await through(a, b, id);
  over(a, b, id, "arrived");
  assert.equal(a.read.length, 2);
});

test("a yes that nothing went out on ends after ten minutes, and a folder taken off before that ends it at once", long, async t => {
  for (const late of [true, false]) {
    const { a, b } = await sites(t), { entry, ask } = await folderOf(a, 2), { make } = a.running.port;
    // The mark of the other computer goes in the moment when it was made.
    a.running.port.make = transfer => { make(transfer); a.control.counts = false; };
    const { id } = await ask();
    a.review();
    if (late) { a.pass(10 * minute - 1); assert.deepEqual([a.one().state, a.stored(id)!.opened, a.line(id).state], ["offered", 0, "allowed"]); a.pass(1); } else { a.desk.actions.remove(entry); a.review(); }
    assert.deepEqual([a.one().state, a.one().reason, a.line(id).state, a.toTell(), b.view()], ["cancelled", late ? "late" : "rules", "cancelled", [], []]);
  }
});

test("seven days without a byte end it on both sides", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2);
  before(a, 1, async () => { await waits(b, id, () => b.parts()[0]?.done === 1, "one file"); await b.crash(); });
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "paused");
  a.pass(7 * day - 1);
  assert.equal(a.stored(id)!.state, "paused");
  a.pass(1);
  assert.deepEqual([a.stored(id)!.state, a.stored(id)!.reason, a.line(id).reason], ["failed", "lost", "lost"]);
  b.clock.now += 7 * day + 1;
  await b.begin();
  assert.equal(b.stored(id)!.state, "failed");
  await until(() => b.parts().length === 0, "the part to go");
});

for (const taken of [true, false]) test(`the answer to an offer is lost, and the other computer had ${taken ? "" : "not "}taken it`, long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2);
  let lost = 0;
  // The connection ends just before it is stored there, so nothing begins to work on it, or before its list was read.
  const add = b.control.asked;
  b.control.asked = again => {
    if (again || lost || !b.running.talk.channels().length || taken && !b.parts().length) return;
    lost++;
    cut(b);
  };
  const { id } = await ask();
  await until(() => lost === 1, "the lost answer");
  b.control.asked = add;
  await waits(a, id, () => Number(a.stored(id)!.next_try) > a.clock.now, "the next try");
  assert.deepEqual([a.stored(id)!.opened, a.stored(id)!.there, a.line(id).state], [1, 0, "offered"]);
  await waits(b, id, () => b.running.talk.channels().length === 0, "the end there");
  assert.deepEqual(b.running.view().map(({ state, files }) => [state, files.done]), taken ? [["offered", 0]] : []);
  for (const one of [a, b]) one.pass(10_000);
  await done(a, id);
  await done(b, id);
  over(a, b, id, "arrived");
  assert.deepEqual([b.desk.record.page().length, b.parts().length, readdirSync(b.inbox.place).filter(name => !name.startsWith(".")).length], [1, 1, 1]);
});

test("he cancels at the sending computer, and both sides end it and the part goes", long, async t => {
  const { a, b } = await sites(t), { path, ask } = await folderOf(a, 3);
  before(a, 1, async () => { await waits(b, id, () => a.one().files.done === 1, "one file"); assert.equal(a.cancel(a.id, id), null); });
  let id = "";
  id = (await ask()).id;
  await done(b, id);
  over(a, b, id, "cancelled", ["stopped", null]);
  assert.deepEqual([a.one().saidBy, b.one().saidBy, a.one().files.done], ["this_computer", "other_computer", 1]);
  await until(() => a.toTell().length === 0, "the answer");
  await empty(b);
  // What was sent stays where it is. It is over, so a second time finds nothing to end.
  assert.equal(readdirSync(path).length, 3);
  assert.equal(a.cancel(a.id, id)!.code, "unknown_target");
  assert.equal(a.cancel(b.id, id)!.code, "unknown_target");
});

test("he cancels at the receiving computer while the other one is away, and it hears of it at the next link", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  before(a, 1, async () => { await waits(b, id, () => b.parts()[0]?.done === 1, "one file"); await a.crash(); });
  let id = "";
  id = (await ask()).id;
  await stands(b, id, "paused");
  assert.equal(b.cancel(a.id, id), null);
  assert.deepEqual([b.one().state, b.one().reason, b.line(id).state, b.toTell()], ["cancelled", "stopped", "cancelled", [id]]);
  await until(() => b.parts().length === 0, "the part to go");
  // The word is stored, so it is there after a start of the service too.
  await b.restart();
  assert.deepEqual(b.toTell(), [id]);
  await a.begin();
  assert.equal(a.one().state, "paused");
  const { talk } = b.running, { over: say } = talk, since = b.clock.now, said: unknown[] = [];
  talk.over = (...what) => { said.push([...what, b.clock.now - since]); return say(...what); };
  await relinked(a, b);
  // It goes with the link, before any clock moves.
  await until(() => said.length, "the word at the next link");
  assert.deepEqual(said[0], [a.id, id, false, 0]);
  await through(a, b, id);
  over(a, b, id, "cancelled", [null, "stopped"]);
  // Both can dial at once. Then the first link is replaced, and the word on it can be lost. It goes again five minutes later.
  let last = Date.now();
  await waits(b, id, () => { if (Date.now() - last > 500) { last = Date.now(); b.pass(5 * minute); } return b.toTell().length === 0; }, "the answer");
});

// What the operator takes back ---------------------------------------------------------------------------

test("a folder that is taken off the list ends what has not started from it", long, async t => {
  const { a, b } = await sites(t), { entry, ask } = await folderOf(a, 2);
  // The other computer has room when it is asked, and is stopped when the transfer comes.
  b.control.asked = () => { setImmediate(() => { b.control.takes = "held"; }); };
  const { id } = await ask();
  await waits(a, id, () => Number(a.stored(id)!.next_try) > a.clock.now, "the next try");
  assert.deepEqual([a.one().state, a.one().reason], ["offered", "held"]);
  a.desk.actions.remove(entry);
  a.review();
  over(a, a, id, "cancelled", ["rules", "rules"]);
  assert.deepEqual([a.read, b.view()], [[], []]);
});

test("one that runs stops at the next piece and ends, and its part is dropped there", long, async t => {
  const { a, b } = await sites(t), { entry, ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => { a.desk.actions.remove(entry); });
  let id = "";
  id = (await ask()).id;
  await done(a, id);
  await done(b, id);
  over(a, b, id, "cancelled", ["rules", null]);
  assert.deepEqual([a.read, a.one().files.done], [["f0"], 1]);
  await empty(b);
});

test("it goes on when another approved folder of this chat holds its files, and not when that one is for others", long, async t => {
  for (const covers of [true, false]) {
    const { a, b } = await sites(t), { entry, ask } = await folderOf(a, 3);
    await a.approve(join(a.made.home, "work"), covers ? { kind: "every" } : { kind: "named", roles: ["reviewer"], agents: [] });
    at(a, 1, () => id, () => { a.desk.actions.remove(entry); a.review(); });
    let id = "";
    id = (await ask()).id;
    await done(b, id);
    await done(a, id);
    if (covers) over(a, b, id, "arrived"); else over(a, b, id, "cancelled", ["rules", null]);
  }
});

test("while the other computer is away its part stays, and it goes when it hears of the end", long, async t => {
  const { a, b } = await sites(t), { entry, ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => b.crash());
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "paused");
  a.desk.actions.remove(entry);
  a.review();
  assert.deepEqual([a.one().state, a.one().reason, a.toTell()], ["cancelled", "rules", [id]]);
  await b.begin();
  assert.deepEqual([b.one().state, b.parts().length, unfinished(b).length], ["paused", 1, 1]);
  await relinked(a, b);
  await through(a, b, id);
  await empty(b);
});

test("a tier that falls to A stops it between two pieces, and his yes goes on with the same files", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => { a.control.tier = "A"; });
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "asked");
  const [question, ...more] = a.desk.view().transferQuestions, line = a.line(id);
  assert.deepEqual([question!.id, question!.tierA, question!.files, more, line.state, line.by, line.times.running], [id, true, 3, [], "asked", null, line.counted]);
  // It waits for him, so a cancel leads there, and nothing is tried.
  assert.equal(a.cancel(a.id, id)!.code, "held");
  for (const one of [a, b]) { one.pass(minute); one.review(); }
  assert.deepEqual([a.one().state, a.read.length], ["asked", 1]);
  assert.equal(await a.allow(id), "started");
  await done(a, id);
  await done(b, id);
  over(a, b, id, "arrived");
  // Still one transfer: the first times stay and it counted once.
  const after = a.line(id);
  assert.deepEqual([after.times.running, after.counted, after.by, a.desk.record.page().length, a.read.length], [line.times.running, line.counted, "once", 1, 3]);
});

test("his no to that question ends it, and the other computer drops its part", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => { a.control.tier = "A"; });
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "asked");
  a.refuse(id);
  assert.deepEqual([a.one().state, a.one().reason, a.line(id).state], ["cancelled", "refused", "refused"]);
  await done(b, id);
  await empty(b);
});

test("the yes holds only for the same files, and what he had said yes to is not asked about again", long, async t => {
  const { a, b } = await sites(t), { path, ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => { a.control.tier = "A"; });
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "asked");
  a.made.put("users/me/work/art/f2", "another text");
  assert.equal(await a.allow(id), "over");
  a.review();
  await done(a, id);
  assert.deepEqual([a.one().state, a.read, readdirSync(path).length], ["cancelled", ["f0"], 3]);
  await done(b, id);
  // A yes from before the lower tier named exactly this transfer, so nothing is asked again.
  a.control.tier = "B";
  a.made.put("users/me/work/other/lake.txt");
  const second = await a.ask(join(a.made.home, "work", "other", "lake.txt"));
  before(a, 0, () => { a.control.tier = "A"; });
  assert.equal(await a.allow(second.id), "started");
  await done(a, second.id);
  assert.equal(a.stored(second.id)!.state, "arrived");
});

test("a chat that he silenced is not asked about, so a lower tier ends its transfer", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3), { id: question } = await a.ask(a.made.put("users/me/work/lake.txt"));
  at(a, 1, () => id, () => {
    a.tasks.batch(() => a.desk.actions.refuse(question, true, a.clock.now));
    a.control.tier = "A";
  });
  let id = "";
  id = (await ask()).id;
  await done(a, id);
  await done(b, id);
  over(a, b, id, "cancelled", ["rules", null]);
  assert.deepEqual(a.desk.view().transferQuestions, []);
});

test("a freeze or a pause holds it at the next piece, and it goes on afterwards", long, async t => {
  for (const side of ["sender", "receiver"] as const) {
    const { a, b } = await sites(t), { ask } = await folderOf(a, 3), stop = (on: boolean) => { if (side === "sender") a.control.held = on ? "frozen" : null; else b.control.takes = on ? "held" : null; };
    at(a, 1, () => id, () => {
      stop(true);
      // The third file waits for the stop. A receiver that is slow to say it would get that one too.
      a.control.before = async (_, now) => { if (now === 2) await until(() => a.running.talk.channels().length === 0, "the stop", 20_000); };
    });
    let id = "";
    id = (await ask()).id;
    await stands(a, id, "paused");
    await stands(b, id, "paused");
    for (let n = 0; n < 5; n++) for (const one of [a, b]) one.pass(5 * minute);
    await waits(a, id, () => a.running.talk.channels().length === 0, "the end of the tries");
    assert.deepEqual([a.one().state, a.read.length <= 2, b.one().state], ["paused", true, "paused"]);
    stop(false);
    for (let n = 0; a.stored(id)!.state !== "arrived" && n < 50; n++) { for (const one of [a, b]) { one.pass(5 * minute); one.review(); } await new Promise(soon => setTimeout(soon, 50)); }
    await done(b, id);
    await done(a, id);
    over(a, b, id, "arrived");
  }
});

test("receiving is switched off, or the two chats may not any more: it ends at the next piece with a reason for each side", long, async t => {
  for (const [set, mine, theirs] of [["off", "there_off", "here_off"], ["route", "route", "rules"]] as const) {
    const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
    at(a, 1, () => id, () => { if (set === "off") b.control.takes = "off"; else b.control.may = "route"; });
    let id = "";
    id = (await ask()).id;
    await done(b, id);
    await done(a, id);
    assert.deepEqual([a.one().state, a.one().reason, a.one().saidBy, b.one().state, b.one().reason], ["failed", mine, "other_computer", "cancelled", theirs]);
    await empty(b);
  }
});

test("the limit of transfers in a row stops a new one and never one that goes on", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => { b.control.takes = "limit"; cut(a); });
  let id = "";
  id = (await ask()).id;
  await goOn(a, b, id);
  await done(b, id);
  await done(a, id);
  over(a, b, id, "arrived");
  await a.approve(a.made.game);
  const said = await a.desk.ask(a.sable, { what: { kind: "file", path: join(a.made.game, "rock.txt") }, to: { kind: "agent", id: a.peer.chat }, reason: null });
  assert.equal(said.ok, false);
});

// Slow, stuck and changed --------------------------------------------------------------------------------

test("too little in too long pauses it, and it goes behind those that wait", long, async t => {
  // 5 bytes in no time at all are too few here, so every look finds it slow.
  const slow = { least: 1_000, leastTime: 0 }, { a, b } = await sites(t, { pieces: slow }), { ask } = await folderOf(a, 3);
  before(a, 0, () => { a.clock.now += 7; });
  const { id } = await ask();
  await stands(a, id, "paused");
  const row = a.one();
  assert.deepEqual([row.state, row.reason, Number(a.stored(id)!.made), Number(a.stored(id)!.queued), row.nextTry], ["paused", "stalled", 1_700_000_000_000, 1_700_000_000_007, 1_700_000_010_007]);
  await stands(b, id, "paused");
});

test("the receiver ends the connection of a sender that sends nothing, and after three tries without a new file only a new link begins another", long, async t => {
  const { a, b } = await sites(t, {}, { wire: { control: 32_768, frame: 300, piece: 600, farewell: 200 } }), { ask } = await folderOf(a, 3);
  let hold = true, tries = 0;
  // The first file goes. The second one never comes.
  a.control.before = async (_, now) => { if (hold && a.view()[0]!.files.done + now >= 1) { tries++; await new Promise(soon => setTimeout(soon, 700)); } };
  const { id } = await ask();
  for (let n = 1; n <= 4; n++) {
    await waits(a, id, () => tries === n && a.one().state === "paused" && a.running.talk.channels().length === 0, `try ${n}`);
    await stands(b, id, "paused");
    if (n < 4) { assert.notEqual(a.one().nextTry, null, `try ${n}`); for (const one of [a, b]) one.pass(5 * minute); }
  }
  assert.deepEqual([a.one().nextTry, a.one().files.done, a.stored(id)!.there], [null, 1, 1]);
  for (const one of [a, b]) one.pass(60 * minute);
  await new Promise(soon => setTimeout(soon, 100));
  assert.equal(tries, 4);
  hold = false;
  await b.restart();
  await relinked(a, b);
  await through(a, b, id);
  over(a, b, id, "arrived");
});

test("a file that changes while it is sent ends the transfer, also when it was written through its other name", long, async t => {
  for (const linked of [false, true]) {
    const { a, b } = await sites(t), { path } = await folderOf(a, 1), big = join(path, "big"), other = join(a.made.home, "work", "elsewhere.bin");
    // Three pieces. It is changed after the last one was read, and before it goes.
    writeFileSync(big, Buffer.alloc(9_000_000, "a"));
    let id = "", pieces = 0;
    a.control.before = async () => {
      if (++pieces !== 3) return;
      await new Promise(soon => setTimeout(soon, 20));
      if (linked) linkSync(big, other);
      const file = openSync(linked ? other : big, "r+");
      writeSync(file, "b", 8_500_000);
      closeSync(file);
    };
    id = (await a.ask(big)).id;
    await done(a, id);
    await done(b, id);
    // All bytes of a file go before it is compared once more. Without the word after that it never counts there.
    // The other computer is told that it failed, and not why.
    over(a, b, id, "failed", ["changed", null]);
    assert.deepEqual([b.one().saidBy, b.one().files.done, b.line(id).done!.files, readdirSync(b.inbox.place).filter(name => !name.startsWith("."))], ["other_computer", 0, 0, []]);
    await empty(b);
  }
});

test("a secret in a late piece and a folder that got another file end it, and nothing gets a name", long, async t => {
  const { a, b } = await sites(t), { path, ask } = await folderOf(a, 2);
  writeFileSync(join(path, "z.txt"), Buffer.concat([Buffer.alloc(5_000_000, "a "), Buffer.from(` ${madeUpToken} `)]));
  const { id } = await ask();
  await done(a, id);
  await done(b, id);
  over(a, b, id, "failed", ["secret", null]);
  rmSync(join(path, "z.txt"));
  before(a, 1, () => { a.made.put("users/me/work/art/new.txt"); });
  const { id: second } = await ask();
  await done(a, second);
  await done(b, second);
  assert.deepEqual([a.stored(second)!.state, a.stored(second)!.reason, b.stored(second)!.state], ["failed", "changed", "failed"]);
  await empty(b);
  assert.deepEqual(readdirSync(b.inbox.place), []);
});

// Several -------------------------------------------------------------------------------------------------

test("two run at a time, and the others wait their turn", long, async t => {
  const { a, b } = await sites(t), made = [];
  let most = 0, open = () => {};
  const opened = new Promise<void>(go => { open = go; });
  a.control.before = async () => { most = Math.max(most, a.view().filter(row => row.state === "running").length); await opened; };
  for (const name of ["art", "maps", "songs"]) made.push(await folderOf(a, 2, name));
  const ids: string[] = [];
  for (const { ask } of made) ids.push((await ask()).id);
  await until(() => a.view().filter(row => row.state === "running").length === 2, "two that run");
  // The third waits in the desk, because no place is free.
  assert.deepEqual([a.view().length, [...a.waiting]], [2, [ids[2]]]);
  open();
  for (const id of ids) { await until(() => a.stored(id), "its row", 20_000); await done(a, id); await done(b, id); }
  assert.deepEqual([most <= 2, ids.map(id => b.stored(id)!.state)], [true, ["arrived", "arrived", "arrived"]]);
});

test("the view keeps what ended for ten minutes and at most twenty of them, and progress is told at most once a second", long, async t => {
  const { a, b } = await sites(t);
  await a.approve(a.made.game);
  const { id } = await a.ask(join(a.made.game, "rock.txt"));
  await done(a, id);
  await done(b, id);
  assert.equal(a.view().length, 1);
  a.pass(10 * minute - 1);
  assert.equal(a.view().length, 1);
  a.pass(1);
  assert.deepEqual([a.view(), a.line(id).state], [[], "arrived"]);
  const copy = a.db.prepare("SELECT * FROM dash_transfer_running WHERE id=?").get(id)!, names = Object.keys(copy);
  for (let n = 0; n < 25; n++) a.db.prepare(`INSERT INTO dash_transfer_running (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`)
    .run(...names.map(name => name === "id" ? crypto.randomUUID() : name === "over" ? a.clock.now + n : copy[name]!) as string[]);
  const shown = a.view();
  assert.equal(shown.length, 20);
  assert.equal(shown[0]!.movedAt, a.clock.now + 24);
  assert.ok(a.seen.progress <= 2, String(a.seen.progress));
});

// The word that a transfer is over -------------------------------------------------------------------------

test("that word ends only a transfer with exactly the computer that says it, and the answer tells nothing", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3), c = await stranger(b as never);
  at(a, 1, () => id, async () => {
    // Another trusted computer knows the number.
    const said = async (number: string) => { c.tell({ op: "files_over", id: number, failed: false }); return c.told(); };
    assert.deepEqual(await said(id), { op: "files_over_heard", id });
    const nobody = crypto.randomUUID();
    assert.deepEqual(await said(nobody), { op: "files_over_heard", id: nobody });
    assert.equal(b.view()[0]!.state, "running");
  });
  let id = "";
  id = (await ask()).id;
  await done(b, id);
  await done(a, id);
  over(a, b, id, "arrived");
  // For one that arrived it changes nothing either.
  assert.equal(b.running.talk.over(a.id, id, false), true);
  await new Promise(soon => setTimeout(soon, 200));
  over(a, b, id, "arrived");
});

test("at most fifty of these words wait for one computer, for seven days, and each goes once for a new link", long, async t => {
  const { a, b } = await sites(t);
  await b.stop();
  await waits(a, "", () => !a.row(b.id)?.connected, "the link to go");
  const store = openRunning(a.db), ids = Array.from({ length: 60 }, () => crypto.randomUUID());
  ids.forEach((id, n) => store.tell(b.id, id, a.clock.now + n, false));
  assert.deepEqual(store.toTell(b.id).map(({ id }) => id), ids.slice(10));
  store.sweep(a.clock.now + 30 + 7 * day);
  assert.deepEqual(store.toTell(b.id).map(({ id }) => id), ids.slice(30));
  await b.begin();
  const heard: string[] = [], off = b.devices.onMessage((_, body) => { if ((body as { op: string }).op === "files_over") heard.push((body as { id: string }).id); });
  // A word on a link that is just being replaced is lost and goes again later. Here each one is counted, so they wait for the link that stays.
  a.control.counts = false;
  await relinked(a, b);
  a.control.counts = true;
  a.review();
  await until(() => a.toTell().length === 0, "the answers");
  for (let n = 0; n < 3; n++) a.review();
  await new Promise(soon => setTimeout(soon, 100));
  assert.deepEqual(heard, ids.slice(30));
  off();
});

test("a computer that does not answer such a word hears it once at each new link, until it answers", long, async t => {
  const a = await site(t, "Studio"), c = await stranger(a as never), id = crypto.randomUUID(), said: unknown[] = [];
  openRunning(a.db).tell(c.machine, id, a.clock.now, false);
  // It ends with the link.
  const listen = async () => { for (;;) { const body = await c.told(); if (body.op === "files_over") said.push(body.id); } };
  for (const times of [1, 2]) {
    c.link.socket.destroy();
    await until(() => !a.row(c.machine)?.connected, "the link to go");
    a.review();
    await c.relink();
    listen().catch(() => {});
    await until(() => said.length === times, `word ${times}`);
    for (let n = 0; n < 5; n++) a.review();
    await new Promise(soon => setTimeout(soon, 150));
    assert.deepEqual([said, a.toTell()], [Array.from({ length: times }, () => id), [id]]);
  }
  c.tell({ op: "files_over_heard", id });
  await until(() => a.toTell().length === 0, "the answer to count");
});

test("when the received folder cannot give the name, the files stay and it is tried again", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2);
  let tries = 0;
  b.control.finish = async () => { tries++; return receivedRefusal("unmarked"); };
  const { id } = await ask();
  await waits(b, id, () => b.stored(id)?.reason === "here_unmarked", "the reason");
  assert.deepEqual([b.one().state, b.one().reason, b.parts()[0]!.state, b.cancel(a.id, id)!.code], ["checking", "here_unmarked", "full", "held"]);
  assert.equal(a.stored(id)!.over, null);
  b.control.finish = null;
  for (let n = 0; a.stored(id)!.over === null && n < 100; n++) { for (const one of [a, b]) one.pass(minute); await new Promise(soon => setTimeout(soon, 50)); }
  over(a, b, id, "arrived");
  assert.equal(a.read.length, 2);
});

test("the word of the sender while the transfer gets its name changes nothing, and the record says where it lies", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2), finish = b.inFolder.finish;
  let id = "";
  b.control.finish = async (...what) => {
    b.control.finish = null;
    // It has its name on the disk, and nobody here has heard of it.
    const said = await finish(...what), store = openRunning(a.db);
    store.tell(b.id, id, a.clock.now, false);
    a.running.talk.over(b.id, id, false);
    await waits(b, id, () => a.toTell().length === 0, "the answer");
    return said;
  };
  id = (await ask()).id;
  await done(b, id);
  await done(a, id);
  over(a, b, id, "arrived");
  assert.deepEqual(readdirSync(arrivedAt(b, id)).sort(), files(2));
});

test("he cancels while the other computer still makes the folders, and nothing stays there", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2), { accept } = b.inFolder;
  let id = "";
  b.inFolder.accept = async (...what) => {
    const said = await accept(...what);
    id = a.one().id;
    assert.equal(a.cancel(a.id, id), null);
    await waits(b, id, () => a.toTell().length === 0, "the answer");
    return said;
  };
  await ask();
  await until(() => id && a.running.talk.channels().length === 0 && b.running.talk.channels().length === 0, "the end of the connection");
  await empty(b);
  assert.deepEqual([a.one().state, b.view(), b.parts()], ["cancelled", [], []]);
  // The way to that computer is free at once.
  b.inFolder.accept = accept;
  const { id: next } = await ask();
  await done(b, next);
  assert.equal(b.stored(next)!.state, "arrived");
});

test("a secret check that comes on ends a transfer that went without it, and one that began with it goes on", long, async t => {
  for (const how of ["switched on", "another folder", "before the start"] as const) {
    const { a, b } = await sites(t), { entry, ask } = await folderOf(a, 3), on = (value: boolean) => {
      const { version } = a.desk.view().approvedFolders.find(({ id }) => id === entry)!;
      assert.equal(a.desk.actions.setSecrets(entry, version, value, a.clock.now), null);
    };
    a.made.put("users/me/work/art/f2", how === "before the start" ? "no secret" : madeUpToken);
    on(false);
    let id = "";
    if (how === "before the start") {
      a.control.tier = "A";
      id = (await ask()).id;
      on(true);
      assert.equal(await a.allow(id), "started");
      await done(b, id);
      await done(a, id);
      over(a, b, id, "arrived");
      continue;
    }
    at(a, 1, () => id, () => how === "switched on" ? on(true) : a.approve(join(a.made.home, "work")));
    id = (await ask()).id;
    await done(a, id);
    await done(b, id);
    over(a, b, id, "cancelled", ["rules", null]);
    assert.deepEqual(a.read, ["f0"], how);
    await empty(b);
  }
});

test("the rules of the receiver are asked once more after the last file, before the name", long, async t => {
  for (const set of ["held", "route"] as const) {
    const { a, b } = await sites(t), { ask } = await folderOf(a, 2);
    let id = "";
    // All files are there, and the sender still looks at its folder.
    a.control.listing = async () => {
      await waits(b, id, () => b.parts()[0]?.state === "full", "all files");
      if (set === "held") b.control.takes = "held"; else b.control.may = "route";
    };
    id = (await ask()).id;
    if (set === "route") {
      await done(b, id);
      await done(a, id);
      assert.deepEqual([a.one().state, a.one().reason, b.one().state, b.one().reason], ["failed", "route", "cancelled", "rules"]);
      await empty(b);
      continue;
    }
    await waits(b, id, () => b.view()[0]?.reason === "held" && b.running.talk.channels().length === 0, "the stop");
    b.pass(5 * minute);
    await new Promise(soon => setTimeout(soon, 100));
    assert.deepEqual([b.one().state, b.parts()[0]!.state, readdirSync(b.inbox.place).filter(name => !name.startsWith("."))], ["checking", "full", []]);
    b.control.takes = null;
    await through(a, b, id);
    over(a, b, id, "arrived");
  }
});

test("a name that could not be given is tried again by itself while the sender is away", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2);
  let id = "", tries = 0;
  b.control.finish = async () => { if (!tries++) { await waits(a, id, () => a.stored(id)!.state === "checking", "checking"); await a.crash(); } return receivedRefusal("unmarked"); };
  id = (await ask()).id;
  await waits(b, id, () => b.view()[0]?.reason === "here_unmarked", "the reason");
  // Only the clock goes on. Nobody asks for a look, and it does not stop after a few tries.
  for (let n = 1; n <= 5; n++) {
    await until(() => tries === n && b.alarms.all.size === 1, `a time for try ${n + 1}`);
    b.pass(5 * minute);
  }
  await until(() => tries === 6 && b.alarms.all.size === 1, "the last refusal");
  b.control.finish = null;
  b.pass(5 * minute);
  await done(b, id);
  assert.equal(b.line(id).state, "arrived");
  await a.begin();
  await relinked(a, b);
  await through(a, b, id);
  over(a, b, id, "arrived");
});

test("when the other computer ends a transfer that waits for his answer, the question goes too", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => { a.control.tier = "A"; });
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "asked");
  await stands(b, id, "paused");
  assert.equal(b.cancel(a.id, id), null);
  await done(a, id);
  over(a, b, id, "cancelled", [null, "stopped"]);
  // The chat hears of it at once, and not only after the next change of something else.
  const { notice, told } = a.db.prepare("SELECT notice, told FROM dash_transfer_requests WHERE id=?").get(id)!;
  assert.deepEqual([notice, told, a.desk.view().transferQuestions, await a.desk.begin(id)], ["over", 1, [], "over"]);
});

test("a part that a crash left without a transfer goes at the next start", long, async t => {
  const { a, b } = await sites(t);
  for (const rows of [[{ kind: "file" as const, parts: ["a"], bytes: 4 }], [{ kind: "folder" as const, parts: ["a"] }]]) {
    const said = await b.inFolder.accept({ machine: a.id, transfer: crypto.randomUUID(), kind: "folder", first: "art", rows });
    assert.ok(said.ok);
  }
  assert.deepEqual(b.parts().map(({ state }) => state).sort(), ["full", "open"]);
  await b.restart();
  await empty(b);
  assert.deepEqual(b.parts(), []);
});

test("when the links are up before the transfers are, nothing comes or ends until then", long, async t => {
  const { a, b } = await sites(t, { talk: { told: 3_000 } }), { ask } = await folderOf(a, 3), store = openRunning(a.db), nobody = crypto.randomUUID();
  at(a, 1, () => id, () => b.crash());
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "paused");
  await b.begin(async () => {
    await relinked(a, b);
    store.tell(b.id, nobody, a.clock.now, false);
    assert.equal(a.running.talk.over(b.id, nobody, false), true);
    await waits(a, id, () => Number(a.stored(id)!.next_try) > a.clock.now, "a try without an answer");
    assert.deepEqual([a.toTell(), b.stored(id)!.state], [[nobody], "running"]);
  });
  await through(a, b, id);
  over(a, b, id, "arrived");
});

test("a digest that was stored just before a crash, without its file, does not count as one", long, async t => {
  const { a, b } = await sites(t), { path, ask } = await folderOf(a, 3);
  // The sender has told the end of the second file, and here only its digest was stored.
  at(a, 1, () => id, () => b.crash());
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "paused");
  await b.begin();
  openRunning(b.db).setDigest({ machine: a.id, id }, 1, "0".repeat(64));
  openRunning(a.db).setDigest({ machine: a.id, id }, 1, "0".repeat(64));
  await relinked(a, b);
  await through(a, b, id);
  over(a, b, id, "arrived");
  for (const name of files(3)) assert.deepEqual(readFileSync(join(arrivedAt(b, id), name)), readFileSync(join(path, name)));
});

test("a chat that has its number of questions gets no other one from a lower tier, so its transfer ends", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  for (const name of ["one", "two", "three"]) assert.equal((await a.ask(a.made.put(`users/me/work/${name}/lake.txt`))).state, "asked");
  at(a, 1, () => id, () => { a.control.tier = "A"; });
  let id = "";
  id = (await ask()).id;
  await done(a, id);
  await done(b, id);
  over(a, b, id, "cancelled", ["rules", null]);
  assert.equal(a.desk.view().transferQuestions.length, 3);
});

test("another key of the other computer ends it, and a new yes is for exactly the stored files", long, async t => {
  const { a } = await sites(t), { path, ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => { a.control.tier = "A"; });
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "asked");
  const again = { id, from: a.sable, to: { session: a.peer.chat, key: a.peer.key, machine: a.peer.machine }, files: [], rows: [], left: [], git: false, print: "another", under: "A" as const, asked: true, root: path };
  assert.throws(() => a.tasks.batch(() => a.running.port.make(again)), /another one/);
  a.refuse(id);
  a.control.tier = "B";
  const other = await folderOf(a, 3, "maps");
  before(a, 1, () => { a.peer.key = "k2"; });
  const { id: next } = await other.ask();
  await done(a, next);
  assert.deepEqual([a.stored(next)!.state, a.stored(next)!.reason], ["cancelled", "over"]);
});

// The limit of this computer, and what waits for a name -------------------------------------------------------

test("a transfer that ran before the limit was reached goes on, after a break and after a new yes, and counts nothing", long, async t => {
  for (const how of ["break", "tier"] as const) {
    const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
    at(a, 1, () => id, () => { for (const one of [a, b]) one.fill(); if (how === "tier") a.control.tier = "A"; else cut(a); });
    let id = "";
    id = (await ask()).id;
    if (how === "break") await goOn(a, b, id);
    else {
      await stands(a, id, "asked");
      assert.equal(a.limit.isFull(), true);
      assert.equal(await a.allow(id), "started");
    }
    await done(a, id);
    await done(b, id);
    over(a, b, id, "arrived");
    for (const one of [a, b]) assert.deepEqual([one.limit.view().count, one.limit.view().stopped], [1, []]);
    assert.deepEqual(a.read.toSorted(), ["f0", "f1", "f2"]);
  }
});

test("the limit of the sending computer keeps a new transfer back: nothing goes, the page says why, and it starts once he lets the chats go on", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2), { make } = a.running.port;
  // Another one took the last place after this one was let go.
  a.running.port.make = transfer => { make(transfer); a.limit.set(1); a.limit.count(); };
  const { id } = await ask();
  await waits(a, id, () => a.one().reason === "limit_here", "the reason");
  // When it ends by itself is told to the page. A test above has that end.
  assert.equal(a.one().endsAt, Number(a.stored(id)!.made) + 10 * minute);
  for (let n = 0; n < 5; n++) { a.pass(minute); a.review(); }
  assert.deepEqual([a.one().state, a.stored(id)!.opened, a.line(id).counted, a.read, b.view(), a.limit.view().count], ["offered", 0, null, [], [], 1]);
  assert.deepEqual(a.limit.view().stopped.map(({ at: _, ...one }) => one), [{ where: "here", machine: b.id, from: a.sable, to: a.peer.chat, kind: "folder" }]);
  a.limit.reset();
  a.review();
  await done(a, id);
  await done(b, id);
  over(a, b, id, "arrived");
  assert.deepEqual([a, b].map(one => one.limit.view().count), [1, 1]);
});

test("the limit of the receiving computer: a new offer ends, and one that it had taken already waits without a piece going again", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3), there = { where: "there", machine: b.id, from: a.sable, to: a.peer.chat, kind: "folder" };
  const stopped = (one: Site) => one.limit.view().stopped.map(({ at: _, ...row }) => row);
  b.fill();
  const { id: first } = await ask();
  await done(a, first);
  assert.deepEqual([a.stored(first)!.state, a.stored(first)!.reason, a.read, b.view(), stopped(a)], ["failed", "limit", [], [], [there]]);
  b.limit.reset();
  a.limit.reset();
  // The last place goes to another one between the step that stores it and its first run.
  const { ways } = b.desk, { add } = ways;
  ways.add = (...what) => { const added = add(...what); b.limit.count(); return added; };
  const { id } = await ask();
  await waits(b, id, () => b.view()[0]?.reason === "limit_here", "the reason there");
  await stands(a, id, "paused");
  assert.deepEqual([a.stored(id)!.reason, b.one().state, b.line(id).counted, stopped(a), stopped(b)],
    ["limit", "offered", null, [there], [{ where: "here", machine: a.id, from: b.peer.chat, to: b.sable, kind: "folder" }]]);
  // However often it asks, it hears that before a piece goes.
  await waits(a, id, () => a.running.talk.channels().length === 0, "the end of the connection");
  const read = a.read.length;
  for (let n = 0; n < 4; n++) {
    a.pass(5 * minute);
    await waits(a, id, () => Number(a.stored(id)!.next_try) > a.clock.now && a.running.talk.channels().length === 0, "the next answer");
  }
  assert.deepEqual([a.read.length, a.stored(id)!.reason, b.limit.view().count], [read, "limit", 1]);
  b.limit.reset();
  await through(a, b, id);
  over(a, b, id, "arrived");
  assert.equal(b.limit.view().count, 1);
});

test("the record says which computer ended it", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => { assert.equal(b.cancel(a.id, id), null); });
  let id = "";
  id = (await ask()).id;
  await done(a, id);
  assert.deepEqual([a, b].map(one => [one.line(id).state, one.line(id).saidBy]), [["cancelled", "other_computer"], ["cancelled", "this_computer"]]);
});

const waiting = (one: Site) => one.folderDesk.view().unnamed.map(({ id }) => id);
const codeOf = (said: unknown) => (said as { code?: string }).code;
test("a name and a delete are offered only when the last word of the sender was heard and nothing works on it", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2);
  let id = "", part = "", go = () => {};
  // It opens by itself after a while, so a failed test ends too.
  const held = new Promise<void>(open => { go = open; setTimeout(open, 20_000).unref(); }), refused = async () => {
    assert.deepEqual([waiting(b), codeOf(await b.folderDesk.actions.name(part)), codeOf(await b.folderDesk.actions.remove(part))], [[], "held", "held"]);
  };
  // All files are there, and the sender still looks at its folder.
  a.control.listing = async () => {
    await waits(b, id, () => b.parts()[0]?.state === "full", "all files");
    part = b.parts()[0]!.id;
    assert.deepEqual(b.inFolder.unnamed().map(({ id }) => id), [part]);
    await refused();
  };
  b.control.finish = async () => { await held; return receivedRefusal("unmarked"); };
  id = (await ask()).id;
  await stands(b, id, "checking");
  await refused();
  go();
  await waits(b, id, () => b.one().reason === "here_unmarked" && waiting(b).length === 1, "the refusal");
  assert.match(b.cancel(a.id, id)!.words, /delete it under the received folder/);
  // The same refusal once more, in its own words.
  assert.equal((await b.folderDesk.actions.name(part) as { words: string }).words, receivedRefusal("unmarked").words);
  b.control.finish = null;
  assert.equal(await b.folderDesk.actions.name(part), true);
  await through(a, b, id);
  over(a, b, id, "arrived");
  assert.deepEqual([readdirSync(arrivedAt(b, id)).sort(), waiting(b), codeOf(await b.folderDesk.actions.remove(part))], [files(2), [], "unknown_target"]);
});

test("deleting one that gets no name ends the transfer on both computers", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2);
  b.control.finish = async () => receivedRefusal("unmarked");
  const { id } = await ask();
  await waits(b, id, () => b.view()[0]?.reason === "here_unmarked" && waiting(b).length === 1, "the refusal");
  await stands(a, id, "checking");
  assert.equal(await b.folderDesk.actions.remove(waiting(b)[0]!), true);
  assert.deepEqual([b.one().state, b.one().reason, b.line(id).state], ["cancelled", "stopped", "cancelled"]);
  await done(a, id);
  over(a, b, id, "cancelled", [null, "stopped"]);
  await empty(b);
  assert.deepEqual([b.parts(), readdirSync(b.inbox.place)], [[], []]);
});

test("the button for the name asks the rules first, and delete finds out whether it has its name already", long, async t => {
  for (const how of ["held", "route", "named"] as const) {
    const { a, b } = await sites(t), { ask } = await folderOf(a, 2), { finish } = b.inFolder;
    b.control.finish = how !== "named" ? async () => receivedRefusal("unmarked") : async (...what) => {
      b.control.finish = null;
      // It has its name on the disk, and the answer did not come.
      assert.ok((await finish(...what)).ok);
      b.db.exec("UPDATE dash_received_parts SET state='placing'");
      return receivedRefusal("slow");
    };
    const { id } = await ask();
    await waits(b, id, () => b.view()[0]?.reason?.startsWith("here_") && b.inFolder.unnamed().length === 1 && b.running.unnamed.isFree(b.parts()[0]!), "the refusal");
    const part = b.parts()[0]!.id;
    if (how === "named") {
      assert.equal(codeOf(await b.folderDesk.actions.remove(part)), "conflict");
      await through(a, b, id);
      over(a, b, id, "arrived");
      assert.deepEqual(readdirSync(arrivedAt(b, id)).sort(), files(2));
      continue;
    }
    b.control.finish = null;
    if (how === "held") b.control.takes = "held"; else b.control.may = "route";
    assert.equal(codeOf(await b.folderDesk.actions.name(part)), how === "held" ? "held" : "unavailable");
    assert.deepEqual([b.one().state, readdirSync(b.inbox.place).filter(name => !name.startsWith("."))], [how === "held" ? "checking" : "cancelled", []]);
    if (how === "route") await empty(b); else assert.equal(b.parts()[0]!.state, "full");
  }
});

test("a word that came before the other computer counted this one goes again, and it ends there on the same link", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => b.crash());
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "paused");
  assert.equal(a.cancel(a.id, id), null);
  b.control.counts = false;
  await b.begin();
  let heard = 0;
  const off = b.devices.onMessage((_, body) => { if ((body as { op: string }).op === "files_over") heard++; });
  a.control.counts = false;
  await relinked(a, b);
  a.control.counts = true;
  a.review();
  await until(() => heard === 1, "the first word");
  b.control.counts = true;
  b.review();
  a.pass(5 * minute - 1);
  await new Promise(soon => setTimeout(soon, 100));
  assert.deepEqual([heard, a.toTell(), b.one().state, b.parts().length], [1, [id], "paused", 1]);
  a.pass(1);
  await done(b, id);
  await until(() => a.toTell().length === 0, "the answer");
  over(a, b, id, "cancelled", ["stopped", null]);
  await empty(b);
  // It was answered, so it does not go once more.
  a.pass(60 * minute);
  await new Promise(soon => setTimeout(soon, 100));
  assert.equal(heard, 2);
  off();
});

test("a word that nobody answers goes twelve times in an hour on one link, and then only on a new one", long, async t => {
  const a = await site(t, "Studio"), c = await stranger(a as never), id = crypto.randomUUID();
  let said = 0;
  const listen = async () => { for (;;) if ((await c.told()).op === "files_over") said++; };
  const again = async () => {
    c.link.socket.destroy();
    await until(() => !a.row(c.machine)?.connected, "the link to go");
    a.review();
    await c.relink();
    listen().catch(() => {});
  };
  openRunning(a.db).tell(c.machine, id, a.clock.now, false);
  await again();
  for (let n = 1; n <= 12; n++) { await until(() => said === n, `word ${n}`); a.pass(5 * minute); }
  for (let n = 0; n < 5; n++) { a.pass(5 * minute); a.review(); }
  await new Promise(soon => setTimeout(soon, 150));
  assert.deepEqual([said, a.toTell()], [12, [id]]);
  await again();
  await until(() => said === 13, "the word on the new link");
  c.tell({ op: "files_over_heard", id });
  await until(() => a.toTell().length === 0, "the answer to count");
});

test("a yes that is there and has not started ends with its transfer", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => { a.control.tier = "A"; });
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "asked");
  await stands(b, id, "paused");
  const { version } = a.desk.view().transferQuestions[0]!, state = () => a.db.prepare("SELECT state FROM dash_transfer_requests WHERE id=?").get(id)!.state;
  assert.ok("from" in a.tasks.batch(() => a.desk.actions.allow(id, version, null, a.clock.now)));
  assert.equal(state(), "allowed");
  assert.equal(b.cancel(a.id, id), null);
  await done(a, id);
  assert.deepEqual([state(), await a.desk.begin(id), a.read], ["ended", "over", ["f0"]]);
  over(a, b, id, "cancelled", [null, "stopped"]);
});

test("a part that came whole and has no transfer here stays at the next start, and can be deleted", long, async t => {
  const { a, b } = await sites(t), rows = [{ kind: "file" as const, parts: ["a"], bytes: 4 }];
  const taken = await b.inFolder.accept({ machine: a.id, transfer: crypto.randomUUID(), kind: "file", first: "a", rows });
  assert.ok(taken.ok);
  assert.ok((await b.inFolder.write(taken.id, rows, async function* () { yield Buffer.from("aaaa"); })).ok);
  await b.restart();
  await new Promise(soon => setTimeout(soon, 200));
  assert.deepEqual([b.parts().map(({ id, state }) => [id, state]), unfinished(b).length, waiting(b)], [[[taken.id, "full"]], 1, [taken.id]]);
  // No list of it is kept, so nothing can be compared for a name.
  assert.equal(codeOf(await b.folderDesk.actions.name(taken.id)), "unavailable");
  assert.equal(await b.folderDesk.actions.remove(taken.id), true);
  await empty(b);
});

test("a file with a second name goes like any other, and what he refused by the one name does not go in a folder by the other", long, async t => {
  const { a, b } = await sites(t), { path, ask } = await folderOf(a, 2), other = a.made.put("users/me/work/elsewhere/lake.txt", "a lake");
  linkSync(other, join(path, "lake.txt"));
  const { id } = await ask();
  await done(a, id);
  await done(b, id);
  over(a, b, id, "arrived");
  assert.equal(readFileSync(join(arrivedAt(b, id), "lake.txt"), "utf8"), "a lake");
  const { id: question, state } = await a.ask(other), read = a.read.length;
  assert.equal(state, "asked");
  a.refuse(question);
  const said = await a.desk.ask(a.sable, { what: { kind: "folder", path }, to: { kind: "agent", id: a.peer.chat }, reason: null });
  assert.deepEqual([codeOf(said), a.read.length], ["refused_before", read]);
});

// The two counts, and what the rules of slice 5c brought ----------------------------------------------------

test("a crash between the two counts leaves each computer with one count, whichever of the two counted first", long, async t => {
  for (const first of ["receiver", "sender"] as const) await t.test(`the ${first} had counted`, async t => {
    const { a, b } = await sites(t), { ask } = await folderOf(a, 3), [dies, lives] = first === "receiver" ? [a, b] : [b, a];
    let id = "", over: Promise<void> | undefined;
    // The one that dies does so instead of its count. The other one counts, before it or after it.
    const { ways } = dies.desk, crashed = new Promise<void>(go => { ways.run = () => { over ??= dies.crash(); void over.then(go); throw new Error("It crashed"); }; });
    id = (await ask()).id;
    await crashed;
    await waits(lives, id, () => lives.line(id).counted !== null || lives.stored(id)?.state === "paused", "the count of the other one");
    const before = lives.limit.view().count;
    await dies.begin();
    assert.deepEqual([dies.limit.view().count, dies.line(id).counted], [0, null]);
    await relinked(a, b);
    await through(a, b, id);
    assert.deepEqual([a, b].map(one => [one.stored(id)!.state, one.limit.view().count]), [["arrived", 1], ["arrived", 1]], String(before));
  });
});

test("another received folder ends what was coming, and the record says so on both sides", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  // One that is paused, and one that runs.
  for (const runs of [false, true]) {
    let id = "";
    const move = async () => { const said = await b.inFolder.choose(join(b.inbox.home, `Other ${String(runs)}`), false, { running: true }); assert.ok(said.ok, JSON.stringify(said)); b.review(); };
    at(a, 1, () => id, runs ? move : () => { cut(a); });
    id = (await ask()).id;
    if (!runs) { await stands(b, id, "paused"); await move(); }
    await waits(b, id, () => b.stored(id)?.state === "cancelled", "the end there");
    assert.deepEqual([b.stored(id)!.reason, b.line(id).reason, b.line(id).saidBy, b.parts()], ["here_changed", "here_changed", "this_computer", []]);
    await through(a, b, id);
    assert.deepEqual([a.stored(id)!.state, a.line(id).saidBy], ["cancelled", "other_computer"]);
  }
});

test("one that the limit of this computer keeps back takes no turn, so one that was counted starts beside it", long, async t => {
  const { a, b } = await sites(t), { ask, path } = await folderOf(a, 3), { make } = a.running.port;
  // The first one runs and stops for a new yes. Then the limit is reached, and another one waits for it.
  at(a, 1, () => first, () => { a.control.tier = "A"; });
  let first = "";
  first = (await ask()).id;
  await stands(a, first, "asked");
  a.control.tier = "B";
  a.running.port.make = transfer => { make(transfer); a.limit.set(1); };
  const { id: second } = await folderOf(a, 2, "maps").then(it => it.ask());
  await waits(a, second, () => a.stored(second)?.reason === "limit_here", "the limit here");
  a.running.port.make = make;
  assert.equal(await a.allow(first), "started", path);
  await through(a, b, first);
  over(a, b, first, "arrived");
  assert.deepEqual([a.stored(second)!.reason, a.limit.view().count], ["limit_here", 1]);
});

test("the receiver counts each offer that it refuses, and the name of a folder comes from the offer", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2), refused = () => b.db.prepare("SELECT * FROM dash_transfer_record_refused").all().length;
  // At the first word, so nothing of it is in the record there but the count.
  b.control.may = "route";
  const { id } = await ask();
  await done(a, id);
  assert.deepEqual([a.stored(id)!.reason, b.desk.record.page().length], ["route", 0]);
  assert.ok(refused() > 0);
  b.control.may = null;
  const { id: other } = await folderOf(a, 2, "maps").then(it => it.ask());
  await done(b, other);
  await done(a, other);
  assert.deepEqual([a, b].map(one => one.line(other).name), ["maps", "maps"]);
  // Also of one that never came whole, and nothing is left of it when he clears the record.
  let third = "";
  at(a, 1, () => third, () => { assert.equal(b.cancel(a.id, third), null); });
  third = (await folderOf(a, 3, "songs").then(it => it.ask())).id;
  await done(b, third);
  assert.deepEqual([b.line(third).name, b.line(third).path], ["songs", null]);
});

test("room at a limit is told at once: here to what waits, and over the link to the other computer, and only to one that heard of the limit", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2), rooms: string[] = [];
  const { send } = b.devices;
  await done(a, (await ask()).id);
  // What a new link says is not counted here.
  b.review();
  b.devices.send = (to, body) => { if ((body as { op?: string }).op === "files_room") rooms.push(to); return send.call(b.devices, to, body); };
  b.limit.set(1);
  b.limit.set(3);
  await new Promise(go => setTimeout(go, 100));
  assert.deepEqual(rooms, [], "nobody waited for it");
  // One here that its own limit stops, and nobody calls review() or moves a clock afterwards.
  const { make } = a.running.port;
  a.running.port.make = transfer => { make(transfer); a.limit.set(1); };
  const { id } = await folderOf(a, 2, "maps").then(it => it.ask());
  await waits(a, id, () => a.one !== undefined && a.stored(id)?.reason === "limit_here", "the limit here");
  a.running.port.make = make;
  // In a step that is undone it was no room.
  assert.throws(() => a.tasks.batch(() => { a.limit.reset(); throw new Error("undone"); }), /undone/);
  await new Promise(go => setTimeout(go, 100));
  assert.equal(a.stored(id)!.state, "offered");
  a.limit.reset();
  await done(a, id);
  assert.equal(a.stored(id)!.state, "arrived");
  // A higher number is room too.
  a.limit.reset();
  a.running.port.make = transfer => { make(transfer); a.limit.set(1); a.limit.count(); };
  const { id: other } = await folderOf(a, 2, "sounds").then(it => it.ask());
  await waits(a, other, () => a.stored(other)?.reason === "limit_here", "the limit here again");
  a.running.port.make = make;
  a.limit.set(9);
  await done(a, other);
  assert.equal(a.stored(other)!.state, "arrived");
  // The other computer hears it now, and once more five minutes later, and then no more.
  b.limit.set(1);
  await done(a, (await folderOf(a, 2, "voices").then(it => it.ask())).id);
  rooms.length = 0;
  b.limit.reset();
  await until(() => rooms.length === 1, "the first word");
  for (const count of [2, 2]) { b.pass(5 * minute); await until(() => rooms.length === count, "the second word"); }
  // The service there ends, and has room after its start. It is told at the new link.
  b.fill();
  const refused = await folderOf(a, 2, "songs").then(it => it.ask());
  await done(a, refused.id);
  assert.deepEqual([a.stored(refused.id)!.reason, a.limit.view().stopped.length], ["limit", 1]);
  // Another computer stopped something too. That there is room on this one says nothing about that.
  a.tasks.batch(tx => a.limit.stop({ at: tx.now, where: "there", machine: "another", from: "x", to: "y", kind: "file" }));
  await b.stop();
  await b.begin();
  b.limit.reset();
  await relinked(a, b);
  // The first word can come before the other computer counts this one again. The second one comes five minutes later.
  b.review();
  b.pass(5 * minute);
  await until(() => !a.limit.view().stopped.some(({ machine }) => machine === b.id), "the word of the room");
  assert.deepEqual(a.limit.view().stopped.map(({ machine }) => machine), ["another"]);
  // Each word can begin a try, so more than ten in a minute are passed over.
  const { goesOn } = a.limit, heard = { count: 0 };
  a.limit.goesOn = machine => { heard.count++; return goesOn(machine); };
  for (let n = 0; n < 30; n++) b.devices.send(a.id, { op: "files_room" });
  await until(() => heard.count > 0, "the words");
  await new Promise(go => setTimeout(go, 200));
  assert.ok(heard.count <= 10, String(heard.count));
});

test("the receiver asks its rules at each piece, also when nothing tells it that they changed", long, async t => {
  for (const [rule, ends] of [["off", "cancelled"], ["held", "paused"]] as const) {
    const { a, b } = await sites(t), { ask } = await folderOf(a, 6);
    // Nobody calls review(), so only the piece itself can find out.
    at(a, 1, () => id, () => { b.control.takes = rule; });
    let id = "";
    id = (await ask()).id;
    await stands(b, id, ends);
    assert.equal(b.stored(id)!.done_files, 1, rule);
  }
});

test("a wish to make the connection that the limit refuses is on the list of the receiver, with the computer and nothing else", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2), { make } = a.running.port;
  // b makes the links, so a can only ask it to come. The last place there goes after the question about the size.
  a.running.port.make = transfer => { make(transfer); b.control.takes = "limit"; };
  const { id } = await ask();
  await done(a, id);
  assert.deepEqual([a.devices.filesRoute(b.id), a.stored(id)!.state, a.stored(id)!.reason, b.stored(id)], ["wait", "failed", "limit", null]);
  assert.deepEqual(b.limit.view().stopped.map(({ where, machine, from, to, kind }) => [where, machine, from, to, kind]), [["here", a.id, null, null, null]]);
});

test("everything went, a tier falls to A, and the other computer does not take it: nobody is asked, and its outcome stays unknown", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 2);
  let id = "";
  // The last word of the sender finds the other computer held.
  a.control.listing = async () => { await waits(b, id, () => b.parts()[0]?.state === "full", "all files"); b.control.may = "held"; };
  id = (await ask()).id;
  await waits(a, id, () => a.stored(id)!.state === "checking" && a.stored(id)!.reason === "held", "held after the last word");
  a.control.tier = "A";
  for (const one of [a, b]) one.pass(5 * minute);
  await done(a, id);
  assert.deepEqual([a.one().state, a.one().reason, a.one().saidBy, a.desk.view().transferQuestions], ["outcome_unknown", "rules", "this_computer", []]);
});

test("the receiver keeps what the other computer says about his yes, also when that changes", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 3);
  at(a, 1, () => id, () => { a.control.tier = "A"; });
  let id = "";
  id = (await ask()).id;
  await stands(a, id, "asked");
  assert.deepEqual([b.line(id).askedThere, b.line(id).by], [false, null]);
  await a.allow(id);
  await through(a, b, id);
  over(a, b, id, "arrived");
  // His yes is in the record of the computer that asked him, and here only the claim.
  assert.deepEqual([a.line(id).by, b.line(id).askedThere, b.line(id).by], ["once", true, null]);
});
