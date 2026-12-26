// The limit of transfers in a row (AR7, slice 5b, M30): the stored number alone, in the desk, and
// in the assembled service, where the acts of the operator that let chats go on start it again.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { transferLimitWords, transferNotices } from "../dashboard/src/shared/transfer.js";
import { openTransferLimit } from "../src/dashboard/transfer/limit.js";
import { openRecord } from "../src/dashboard/transfer/record.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { ownFolder } from "./ar7-kit.js";
import { denied, minute, world, type World } from "./ar7-desk-kit.js";
import { sending } from "./ar7-service-kit.js";
import { marked } from "./ar12-own-liar-kit.js";
import { appears } from "./ar12-own-kit.js";
import { settle, tell, type Service } from "./ar12-text-kit.js";

const long = { timeout: 120_000 };

function store(t: TestContext) {
  const file = join(ownFolder(t), "tasks.sqlite");
  let db = new DatabaseSync(file), limit = openTransferLimit(db);
  t.after(() => db.close());
  const step = <T>(run: () => T): T => {
    db.exec("BEGIN IMMEDIATE");
    try { const done = run(); db.exec("COMMIT"); return done; } catch (error) { db.exec("ROLLBACK"); throw error; }
  };
  return { step, get limit() { return limit; }, count: () => step(() => limit.count()), restart() { db.close(); db = new DatabaseSync(file); limit = openTransferLimit(db); } };
}
const who = (n: number, more: object = {}) => ({ at: n, where: "here" as const, machine: "laptop", from: `sable${n}`, to: "heron", kind: "file" as const, ...more });

test("the count is one stored number, and only the last free place is given once", t => {
  const f = store(t), { limit } = f;
  assert.deepEqual(limit.view(), { limit: 100, most: 1_000, count: 0, stopped: [] });
  assert.equal(limit.isEmpty(), true);
  assert.throws(() => limit.count(), /outside transaction/);
  limit.set(2);
  assert.deepEqual([f.count(), limit.isFull(), limit.isEmpty()], [true, false, false]);
  // What is undone was not counted, and the page does not go on showing it.
  assert.throws(() => f.step(() => { limit.count(); assert.equal(limit.view().count, 2); throw Error("undone"); }), /undone/);
  assert.equal(limit.view().count, 1);
  // Two that want the last place.
  assert.deepEqual(f.step(() => [limit.count(), limit.count()]), [true, false]);
  assert.deepEqual([limit.isFull(), limit.view().count], [true, 2]);
  f.restart();
  assert.deepEqual([f.limit.view(), f.limit.isFull(), f.count()], [{ limit: 2, most: 1_000, count: 2, stopped: [] }, true, false]);
  // Lower than what was counted already, and higher again.
  f.limit.set(1);
  assert.deepEqual([f.limit.isFull(), f.limit.view().count], [true, 2]);
  f.limit.set(3);
  assert.deepEqual([f.count(), f.count(), f.limit.view().count], [true, false, 3]);
  for (const bad of [0, -1, 1.5, 1_001, NaN]) assert.throws(() => f.limit.set(bad), /No limit/);
  assert.equal(f.limit.reset(), true);
  assert.deepEqual([f.limit.view().count, f.limit.view().limit, f.limit.isEmpty(), f.limit.reset()], [0, 3, true, false]);
});

test("it is remembered whom the limit stopped, each pair once, at most 50 on each side, and until the operator lets them go on", t => {
  const { limit } = store(t);
  assert.deepEqual([limit.stop(who(2)), limit.stop(who(1)), limit.stop({ ...who(9), from: "sable1" })], [true, true, false]);
  assert.deepEqual(limit.view().stopped, [who(1), who(2)]);
  // What a caller does to its copy changes nothing here.
  limit.view().stopped.pop();
  assert.equal(limit.view().stopped.length, 2);
  // The other computer reached its own limit, and does not say for whom.
  const there = who(3, { where: "there", from: null, to: null, kind: null });
  assert.equal(limit.stop(there), true);
  assert.deepEqual([limit.view().stopped[2], limit.isStopped(), limit.isEmpty()], [there, true, false]);
  // A higher limit lets those go on that this one stopped. A lower one does not.
  limit.set(50);
  assert.equal(limit.view().stopped.length, 3);
  limit.set(51);
  assert.deepEqual([limit.view().stopped, limit.isStopped(), limit.isEmpty()], [[there], false, false]);
  for (let n = 10; n < 80; n++) limit.stop(who(n));
  // 50 of this computer, and the one of the other computer.
  assert.equal(limit.view().stopped.length, 51);
  assert.equal(limit.reset(), true);
  assert.deepEqual([limit.view().stopped, limit.isEmpty()], [[], true]);
});

// The way of a transfer after the desk gave it on, as part 5c will move it.
const other = (db: DatabaseSync) => openRecord(db, () => "studio");
function offered(f: World, id: string) { f.tasks.batch(() => { assert.equal(other(f.db).move({ machine: "studio", id }, "offered", f.now), true); }); }
const run = (f: World, id: string) => f.tasks.batch(() => f.desk.run({ machine: "studio", id }, f.now));
const rock = (f: World, n = 0) => f.put(`users/me/work/game/w${n}.txt`);
const idOf = (asked: Awaited<ReturnType<World["ask"]>>) => { assert.ok(asked.ok, JSON.stringify(asked)); return asked.id; };

test("a transfer counts when it first runs, and going on after a break counts nothing", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  const [one, two] = [idOf(await f.ask(f.sable, rock(f, 1))), idOf(await f.ask(f.sable, rock(f, 2)))];
  assert.deepEqual([f.limit.view().count, run(f, one)], [0, "unknown"]);
  offered(f, one);
  offered(f, two);
  f.limit.set(1);
  assert.deepEqual([run(f, one), f.limit.view().count], ["running", 1]);
  // It may go on although the limit is reached, and the next one may not begin.
  f.tasks.batch(() => { other(f.db).move({ machine: "studio", id: one }, "paused", f.now); });
  assert.deepEqual([run(f, one), run(f, two), f.limit.view().count], ["running", "limit", 1]);
  assert.equal(run(f, "00000000-0000-4000-8000-000000000000"), "unknown");
  assert.equal(f.db.prepare("SELECT state FROM dash_transfer_record WHERE id=?").get(two)!.state, "offered");
  // With room left, going on still counts nothing.
  f.limit.set(2);
  f.tasks.batch(() => { other(f.db).move({ machine: "studio", id: one }, "paused", f.now); });
  assert.deepEqual([run(f, one), f.limit.view().count], ["running", 1]);
  // Undone together with its line.
  assert.throws(() => f.tasks.batch(() => { f.desk.run({ machine: "studio", id: two }, f.now); throw Error("undone"); }), /undone/);
  assert.deepEqual([f.limit.view().count, run(f, two), f.limit.view().count], [1, "running", 2]);
  // Clearing the record takes nothing from the count.
  f.tasks.batch(() => f.desk.actions.clearRecord(f.now));
  assert.equal(f.limit.view().count, 2);
});

test("at the limit a wish is refused before anything looks at the disk, and the page is told once", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  f.limit.set(1);
  f.tasks.batch(() => f.limit.count());
  const { looks } = f, news = f.news.count, asked = await f.ask(f.sable, rock(f));
  assert.deepEqual(asked, { ok: false, code: "transfer_limit", words: "Chats on this computer have taken part in 1 transfer in a row without the operator. The operator has to write to an agent, resume one, or let the agents go on. Nothing was sent." });
  assert.match(transferLimitWords(100), /in 100 transfers in a row/);
  assert.deepEqual([f.looks, f.news.count - news], [looks, 1]);
  assert.deepEqual(f.limit.view().stopped, [{ at: f.now, where: "here", machine: "laptop", from: f.sable, to: f.heron, kind: "file" }]);
  assert.equal((await f.ask(f.sable, "/nowhere")).ok, false);
  assert.deepEqual([f.limit.view().stopped.length, f.news.count - news], [1, 1]);
  // The other rules come first, so nobody without a way to that chat is named as stopped.
  f.control.tier = null;
  const no = await f.ask(f.moss, rock(f));
  assert.deepEqual([no.ok || no.code, f.limit.view().stopped.length, f.questions()], ["route", 1, []]);
  // After it starts again the same wish goes.
  f.control.tier = "B";
  f.limit.reset();
  assert.equal((await f.ask(f.sable, rock(f))).ok, true);
  assert.equal(f.sent.length, 1);
});

test("what waits when the limit is reached: a yes stays, one without a question ends and is told, and a new yes is refused", long, async t => {
  const f = world(t), art = f.put("users/me/work/art/river.png"), hill = f.put("users/me/work/art/hill.png");
  await f.approve(f.game);
  f.control.ready = false;
  const clear = idOf(await f.ask(f.sable, rock(f))), one = idOf(await f.ask(f.sable, art)), two = idOf(await f.ask(f.moss, hill));
  await f.allow(one);
  f.limit.set(1);
  f.tasks.batch(() => f.limit.count());
  f.pass(1);
  assert.deepEqual(f.told, [[f.sable, transferNotices.allowed], [f.sable, transferNotices.own_limit]]);
  assert.deepEqual(f.limit.view().stopped.map(({ from, kind }) => [from, kind]), [[f.sable, "file"]]);
  assert.equal(f.db.prepare("SELECT state FROM dash_transfer_requests WHERE id=?").get(clear)!.state, "ended");
  const no = await f.allow(two);
  assert.equal(denied(no), "capacity");
  assert.equal((no as { words: string }).words, "The limit of transfers in a row is reached. Let them go on first.");
  assert.deepEqual(f.questions().map(({ id, state }) => [id, state]).sort(), [[one, "allowed"], [two, "asked"]].sort());
  // The other computer is ready now, and the limit still holds it.
  f.control.ready = true;
  assert.equal(await f.desk.begin(one), "waiting");
  assert.equal(f.sent.length, 0);
  f.limit.reset();
  assert.equal(await f.desk.begin(one), "started");
  await f.allow(two);
  assert.equal(f.sent.length, 2);
});

test("a yes that waits at the limit still ends after its time", long, async t => {
  const f = world(t);
  f.control.ready = false;
  const id = idOf(await f.ask(f.sable, f.put("users/me/work/art/river.png")));
  await f.allow(id);
  f.limit.set(1);
  f.tasks.batch(() => f.limit.count());
  f.pass(11 * minute);
  assert.deepEqual([f.questions(), f.told.map(([, words]) => words)], [[], [transferNotices.allowed, transferNotices.late]]);
});

test("a question names the message that led to it only when that chat got it", long, async t => {
  const f = world(t);
  f.handed.set("m-1", { to: f.sable, sender: "operator" });
  f.handed.set("m-2", { to: f.moss, sender: f.iris });
  const names = async (n: number, message: string | null) => {
    const id = idOf(await f.ask(f.sable, f.put(`users/me/work/art/p${n}.png`), f.heron, null, message));
    const { askedBy } = f.questions().find(row => row.id === id)!;
    f.refuse(id);
    return askedBy;
  };
  assert.deepEqual([await names(1, "m-1"), await names(2, "m-2"), await names(3, "nonsense"), await names(4, null)],
    [{ message: "m-1", sender: "operator" }, null, null, null]);
});

// One approved folder at Studio, a limit of one, and transfers that run. The other connection
// moves a line to "offered", as part 5c will.
async function atLimit(t: TestContext) {
  const f = await sending(t), { host } = f, db = new DatabaseSync(join(host.stateDirectory, "tasks.sqlite")), record = openRecord(db, () => f.hostId);
  t.after(() => db.close());
  confirmed(await host.submit({ kind: "folder_look", path: f.game }));
  confirmed(await host.submit({ kind: "folder_add", lookId: host.view().folderLook!.id, path: f.game, users: { kind: "every" } }));
  confirmed(await host.submit({ kind: "transfer_limit", limit: 1 }));
  let n = 0;
  const shown = () => { const { count, stopped } = host.view().transferLimit!; return [count, stopped.length]; };
  // One runs, and the next is stopped.
  async function fill() {
    const sent = f.sent.length, asked = await f.ask(f.put(`users/me/work/game/f${++n}.txt`));
    assert.ok(asked.ok, JSON.stringify(asked));
    await until(() => f.sent.length > sent, "the transfer");
    db.exec("BEGIN IMMEDIATE");
    assert.equal(record.move({ machine: f.hostId, id: asked.id }, "offered", host.time.clock()), true);
    db.exec("COMMIT");
    assert.equal(host.app.tasks.batch(tx => host.app.files.run({ machine: f.hostId, id: asked.id }, tx.now)), "running");
    const no = await f.ask(f.put(`users/me/work/game/f${++n}.txt`));
    assert.equal(no.ok || no.code, "transfer_limit");
    host.app.state.invalidate();
    assert.deepEqual(shown(), [1, 1]);
  }
  return { ...f, db, shown, fill };
}

test("each act of the operator that lets chats go on starts the count again, and nothing else does", long, async t => {
  const f = await atLimit(t), { host, sable, irisThere } = f, act = async (body: { kind: string; [field: string]: unknown }) => { confirmed(await host.submit(body)); };
  const pause = async (paused: boolean) => act({ kind: "pause", agentId: sable.id, paused });
  await f.fill();
  const stays = async (what: string, run: () => Promise<unknown>, left = [1, 1]) => { await run(); assert.deepEqual(f.shown(), left, what); };
  await stays("a freeze", () => act({ kind: "freeze", enabled: true }));
  await act({ kind: "freeze", enabled: false });
  assert.deepEqual(f.shown(), [0, 0], "the end of a freeze");
  const again: [string, () => Promise<unknown>][] = [
    ["a message to an agent", () => tell(host, sable.id, "Go on")],
    ["one resumed agent", async () => { await stays("a pause", () => pause(true)); await pause(false); }],
    ["letting them go on", () => act({ kind: "chain_resume" })],
    ["working without him", () => act({ kind: "unattended", hours: 1 })]
  ];
  for (const [what, run] of again) { await f.fill(); await run(); assert.deepEqual(f.shown(), [0, 0], what); }
  await f.fill();
  await stays("the end of working without him", () => act({ kind: "unattended", hours: null }));
  await stays("another limit of messages", () => act({ kind: "chain", limit: 40 }));
  await stays("a cleared record", () => act({ kind: "record_clear" }));
  await stays("time", async () => { host.time.advance(3 * minute); });
  await stays("a lower or the same limit", () => act({ kind: "transfer_limit", limit: 1 }));
  // Nothing of a chat, here or there.
  await stays("messages of chats", async () => {
    assert.equal((await sable.call("send", { opId: "s1", to: { agent: irisThere }, text: "Hello" })).error, undefined);
    assert.equal((await f.iris.call("send", { opId: "i1", to: { agent: f.sableThere }, text: "Hello" })).error, undefined);
    await until(() => host.view().messages.length >= 3, "both messages");
    await sable.reads();
  });
  await stays("other work", async () => { await act({ kind: "tier", agentId: sable.id, tier: "B", confirmed: false }); });
  // A higher limit lets them go on, and what was counted stays.
  await stays("a higher limit", () => act({ kind: "transfer_limit", limit: 2 }), [1, 0]);
  refused(await host.submit({ kind: "transfer_limit", limit: 1_001 }), "invalid");
  refused(await host.submit({ kind: "transfer_limit", limit: 0 }), "invalid");
  refused(await host.submit({ kind: "transfer_limit", limit: 5, policyVersion: 1 }), "stale");
  assert.equal(host.view().transferLimit!.limit, 2);
});

test("an answer to a question starts nothing again", long, async t => {
  const f = await atLimit(t), { host } = f, asked = await f.question(f.put("users/me/work/art/river.png")), other = await f.question(f.put("users/me/work/art/hill.png"));
  await f.fill();
  const no = refused(await host.submit({ kind: "transfer_allow", questionId: asked.id, questionVersion: asked.version, add: null }), "capacity");
  assert.equal(no.message, "The limit of transfers in a row is reached. Let them go on first.");
  confirmed(await host.submit({ kind: "transfer_refuse", questionId: other.id, silence: false }));
  assert.deepEqual(f.shown(), [1, 1]);
  assert.deepEqual(host.view().transferQuestions!.map(({ id, state }) => [id, state]), [[asked.id, "asked"]]);
});

test("letting them go on says what it does to transfers, and only when a limit stopped some", long, async t => {
  const f = await atLimit(t), { host } = f, goOn = async () => confirmed(await host.submit({ kind: "chain_resume" })).summary, chains = "Agents may go on writing to each other. All chains start again.";
  const mine = " The count of transfers starts again too, and those that the limit of this computer stopped can be asked for again.";
  const theirs = " The limit of transfers on another computer is not changed. What it stopped only leaves this list.";
  const there = async () => {
    f.db.prepare("INSERT INTO dash_transfer_stopped VALUES (1,'there',?,'','',NULL)").run(f.hostId);
    // The service reads its store again after a start.
    await host.restart();
  };
  assert.equal(await goOn(), chains);
  await f.fill();
  assert.equal(await goOn(), chains + mine);
  await there();
  assert.equal(await goOn(), chains + theirs);
  await f.fill();
  await there();
  assert.equal(await goOn(), chains + mine + theirs);
  assert.deepEqual(f.shown(), [0, 0]);
});

test("the count and those that it stopped are there after a start of the service", long, async t => {
  const f = await atLimit(t);
  await f.fill();
  await f.host.restart();
  assert.deepEqual(f.shown(), [1, 1]);
});

// The rows of a service whose limit stopped somebody, written past it. Only the database counts for this rule.
async function stoppedThere(t: TestContext, where: "here" | "there") {
  const made = await marked(t), db = new DatabaseSync(join(made.f.stateDirectory, "tasks.sqlite"));
  t.after(() => db.close());
  const fill = () => { db.exec("UPDATE dash_transfer_limit SET count=7"); db.prepare("INSERT OR IGNORE INTO dash_transfer_stopped VALUES (1,?,?,'a','b','file')").run(where, made.other.id); };
  const left = () => Number(db.prepare("SELECT count FROM dash_transfer_limit").get()!.count);
  fill();
  return { ...made, fill, left };
}
const says = async (f: Service, line: { ownText(to: string, text: string): string }, to: string, text: string) => {
  line.ownText(to, text);
  await until(() => f.view().messages.some(item => item.text === text), text);
};

test("his message from the other computer starts the count again only within its hourly number, and only when somebody was stopped here", long, async t => {
  const { f, line, irisName, fill, left } = await stoppedThere(t, "here");
  confirmed(await f.submit({ kind: "own_restarts", perHour: 1 }));
  await says(f, line, irisName, "First");
  assert.equal(left(), 0);
  fill();
  await says(f, line, irisName, "Second in the hour");
  assert.equal(left(), 7);
});

test("his message from the other computer uses nothing up for a limit that was reached over there", long, async t => {
  const { f, line, irisName, left } = await stoppedThere(t, "there");
  confirmed(await f.submit({ kind: "own_restarts", perHour: 1 }));
  await says(f, line, irisName, "First");
  await settle();
  assert.equal(left(), 7);
  assert.equal(f.view().own!.roomAt, null);
});

test("a chat names a message of the operator, and the page shows it only when it was handed over", long, async t => {
  const f = await sending(t), { host, sable, irisThere } = f;
  await appears(host, "Iris");
  await tell(host, sable.id, "Send Iris the picture");
  const message = host.view().messages.at(-1)!.id;
  let n = 0;
  const asks = async (named: string) => {
    const asked = await host.app.files.ask(sable.id, { what: { kind: "file", path: f.put(`users/me/work/art/p${++n}.png`) }, to: { kind: "agent", id: irisThere }, reason: null, message: named });
    assert.ok(asked.ok);
    const { askedBy } = host.view().transferQuestions!.find(row => row.id === asked.id)!;
    confirmed(await host.submit({ kind: "transfer_refuse", questionId: asked.id, silence: false }));
    return askedBy;
  };
  assert.equal(await asks(message), null);
  assert.deepEqual(await sable.reads(), ["Send Iris the picture"]);
  assert.deepEqual(await asks(message), { message, sender: "operator" });
  for (const wrong of ["message-999", "x", "'; DROP TABLE"]) assert.equal(await asks(wrong), null);
});

test("the other computer cannot fill the places of those that this one stopped", t => {
  const { limit } = store(t), there = (n: number) => who(n, { where: "there", machine: `m${n}`, from: null, to: null, kind: null });
  for (let n = 0; n < 60; n++) limit.stop(there(n));
  assert.deepEqual([limit.view().stopped.length, limit.isStopped(), limit.stop(there(99))], [50, false, false]);
  assert.deepEqual([limit.stop(who(100)), limit.isStopped(), limit.view().stopped.length], [true, true, 51]);
  for (let n = 101; n < 160; n++) limit.stop(who(n));
  assert.equal(limit.view().stopped.filter(({ where }) => where === "here").length, 50);
});

test("a higher limit that is still reached lets nobody go on", t => {
  const f = store(t), { limit } = f;
  for (let n = 0; n < 4; n++) f.count();
  limit.set(2);
  limit.stop(who(1));
  for (const most of [3, 4]) {
    limit.set(most);
    assert.deepEqual([limit.isFull(), limit.isStopped(), limit.view().stopped], [true, true, [who(1)]], String(most));
  }
  limit.set(5);
  assert.deepEqual([limit.isFull(), limit.isStopped(), limit.view().stopped, limit.view().count], [false, false, [], 4]);
});

test("at a full limit a line that cannot run is unknown, and not held up by the limit", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  const id = idOf(await f.ask(f.sable, rock(f)));
  f.limit.set(1);
  f.tasks.batch(() => f.limit.count());
  assert.equal(run(f, id), "unknown");
  offered(f, id);
  assert.equal(run(f, id), "limit");
  f.tasks.batch(() => { other(f.db).move({ machine: "studio", id }, "cancelled", f.now); });
  assert.equal(run(f, id), "unknown");
});
