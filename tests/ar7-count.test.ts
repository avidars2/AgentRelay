// Transfers that end before they run count in the limit of transfers in a row (AR7): at the desk, between two computers with their real
// connection, and with a chat that is woken by each failure. That one that ran counts is in ar7-limit.test.ts. No client, no model.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { TransferEnd } from "../dashboard/src/shared/progress.js";
import { transferNotices, type TransferState } from "../dashboard/src/shared/transfer.js";
import type { ToldTransfers } from "../src/dashboard/text/client-frames.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { between } from "./ar7-assembled-kit.js";
import { minute, world, type World } from "./ar7-desk-kit.js";
import { day, done, folderOf, sites, stands, waits } from "./ar7-running-kit.js";
import { chat, opId, settle, type Reply, type Service } from "./ar12-text-kit.js";
import { claudeHello } from "./ar12-wake-kit.js";

const long = { timeout: 120_000 };

// At the desk ---------------------------------------------------------------------------------------------

const count = (f: World) => f.limit.view().count;
const idOf = (asked: Awaited<ReturnType<World["ask"]>>) => { assert.ok(asked.ok, JSON.stringify(asked)); return asked.id; };
const rock = (f: World, n = 0) => f.put(`users/me/work/game/w${n}.txt`), art = (f: World, n = 0) => f.put(`users/me/work/art/p${n}.png`);
// What running.ts does with a line of this computer, in a step of its own.
const moves = (f: World, id: string, state: TransferState, reason?: TransferEnd) =>
  f.tasks.batch(() => f.desk.ways.move({ machine: "studio", id }, state, f.now, reason && { reason }));
const lineOf = (f: World, id: string) => f.desk.record.page().find(line => line.id === id)!;

test("a transfer that ends before it ran counts once, whatever ended it", long, async t => {
  const f = world(t), ends = async (what: string, run: () => Promise<string>) => {
    const before = count(f), id = await run();
    assert.deepEqual([count(f) - before, ["cancelled", "failed"].includes(lineOf(f, id).state), lineOf(f, id).counted], [1, true, null], what);
    // Nothing that comes after the end counts it again.
    f.pass(1);
    for (const state of ["failed", "cancelled", "running"] as const) assert.equal(moves(f, id, state), false);
    assert.equal(count(f) - before, 1, what);
  };
  await f.approve(f.game);
  // It was given on, and the other computer or this one ended it before the first byte.
  await ends("refused by the other computer", async () => { const id = idOf(await f.ask(f.sable, rock(f, 1))); moves(f, id, "offered"); assert.equal(moves(f, id, "failed", "route"), true); return id; });
  await ends("never offered", async () => { const id = idOf(await f.ask(f.sable, rock(f, 2))); assert.equal(moves(f, id, "cancelled", "late"), true); return id; });
  // Still at the desk.
  await ends("a question without an answer", async () => { const id = idOf(await f.ask(f.sable, art(f, 1))); f.pass(25 * hour); return id; });
  f.control.ready = false;
  await ends("a yes that nothing started on", async () => { const id = idOf(await f.ask(f.sable, art(f, 2))); await f.allow(id); assert.equal(count(f), 3); f.pass(11 * minute); return id; });
  await ends("one without a question that the rules ended", async () => { const id = idOf(await f.ask(f.sable, rock(f, 3))); f.control.tier = null; f.pass(1); f.control.tier = "B"; return id; });
  await ends("a file that changed", async () => {
    const id = idOf(await f.ask(f.sable, rock(f, 4)));
    f.put("users/me/work/game/w4.txt", "something longer than before");
    f.control.ready = true;
    assert.equal(await f.desk.begin(id), "over");
    return id;
  });
  assert.equal(count(f), 6);
});

test("one that ran counts once, at its start and not at its end", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  for (const [n, end] of (["failed", "cancelled"] as const).entries()) {
    const id = idOf(await f.ask(f.sable, rock(f, n)));
    moves(f, id, "offered");
    assert.equal(f.tasks.batch(() => f.desk.run({ machine: "studio", id }, f.now)), "running");
    assert.equal(count(f), n + 1);
    moves(f, id, "paused");
    assert.equal(moves(f, id, end, "digest"), true);
    assert.equal(count(f), n + 1);
  }
});

test("what the operator ends himself, a wish that is refused at once and a repeat count nothing", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  // His no to a question, a yes that he takes back, and his no to all questions of a chat.
  f.refuse(idOf(await f.ask(f.sable, art(f, 1))));
  f.control.ready = false;
  const yes = idOf(await f.ask(f.sable, art(f, 2)));
  await f.allow(yes);
  f.refuse(yes);
  const [one, two] = [idOf(await f.ask(f.moss, art(f, 3))), idOf(await f.ask(f.moss, art(f, 4)))];
  f.refuse(one, true);
  assert.deepEqual([yes, one, two].map(id => lineOf(f, id).state), ["refused", "refused", "refused"]);
  // His cancel, as the running part stores it.
  f.control.ready = true;
  const cancelled = idOf(await f.ask(f.sable, rock(f, 1)));
  moves(f, cancelled, "offered");
  assert.equal(moves(f, cancelled, "cancelled", "stopped"), true);
  f.pass(1);
  assert.equal(count(f), 0);
  // Refused at the ask, so there is no transfer.
  const lines = f.desk.record.page().length, refusedAt = async (from: string, what: string) => { const asked = await f.ask(from, what); return asked.ok || asked.code; };
  assert.deepEqual([await refusedAt(f.sable, "/nowhere"), await refusedAt(f.moss, art(f, 5)), await refusedAt(f.sable, art(f, 1))].map(code => typeof code), ["string", "string", "string"]);
  f.control.takes = false;
  assert.equal(await refusedAt(f.sable, rock(f, 2)), "unavailable");
  f.control.takes = true;
  f.control.tier = null;
  assert.equal(await refusedAt(f.sable, rock(f, 2)), "route");
  f.control.tier = "B";
  assert.deepEqual([f.desk.record.page().length, count(f)], [lines, 0]);
  // The same call again after its transfer failed.
  const wish = () => f.desk.ask(f.sable, { what: { kind: "file", path: rock(f, 3) }, to: { kind: "agent", id: f.heron }, reason: null, opId: "once" }), id = idOf(await wish());
  moves(f, id, "failed", "route");
  for (let n = 0; n < 3; n++) assert.deepEqual(await wish(), { ok: true, id, state: "over" });
  assert.equal(count(f), 1);
});

test("the count stands with the end: undone with it, there after a restart, and an error of the count keeps no transfer from its end", long, async t => {
  const f = world(t), errors: unknown[][] = [], { error } = console;
  await f.approve(f.game);
  const [one, two, three, four] = [idOf(await f.ask(f.sable, rock(f, 1))), idOf(await f.ask(f.sable, rock(f, 2))), idOf(await f.ask(f.sable, rock(f, 3))), idOf(await f.ask(f.sable, rock(f, 4)))];
  assert.throws(() => f.tasks.batch(() => {
    f.desk.ways.move({ machine: "studio", id: one }, "failed", f.now, { reason: "route" });
    assert.equal(count(f), 1);
    throw Error("undone");
  }), /undone/);
  await settle();
  assert.deepEqual([count(f), lineOf(f, one).state], [0, "allowed"]);
  moves(f, one, "failed", "route");
  f.restart();
  assert.deepEqual([count(f), lineOf(f, one).state], [1, "failed"]);
  console.error = (...line) => { errors.push(line); };
  t.after(() => { console.error = error; });
  f.db.exec("CREATE TRIGGER no_count BEFORE UPDATE ON dash_transfer_limit BEGIN SELECT RAISE(ABORT, 'a path in here'); END");
  for (const id of [two, three]) assert.equal(moves(f, id, "failed", "route"), true);
  assert.deepEqual([count(f), lineOf(f, two).state, lineOf(f, three).state, errors], [1, "failed", "failed", [["AgentRelay could not count a transfer for the limit (ERR_SQLITE_ERROR)."]]]);
  f.db.exec("DROP TRIGGER no_count");
  moves(f, four, "failed", "route");
  assert.equal(count(f), 2);
});

test("a wish that waits when an end takes the last place ends as own_limit and takes no place itself", long, async t => {
  const f = world(t), waiting = f.put("users/me/work/game/later.txt");
  await f.approve(f.game);
  f.limit.set(1);
  const first = idOf(await f.ask(f.sable, rock(f, 1)));
  f.control.ready = false;
  const second = idOf(await f.ask(f.moss, waiting));
  moves(f, first, "failed", "route");
  f.pass(1);
  assert.deepEqual([lineOf(f, second).state, lineOf(f, second).reason, count(f), f.told], ["cancelled", "own_limit", 1, [[f.moss, transferNotices.own_limit]]]);
  assert.deepEqual(f.limit.view().stopped.map(({ from }) => from), [f.moss]);
  const no = await f.ask(f.sable, rock(f, 2));
  assert.equal(no.ok || no.code, "transfer_limit");
  f.limit.reset();
  assert.ok((await f.ask(f.moss, waiting)).ok);
});

test("an end that fills the limit stops the next wish in the same look", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  f.limit.set(1);
  // The question comes first and its time is over. The wish after it needs no answer.
  idOf(await f.ask(f.sable, art(f)));
  f.control.ready = false;
  f.pass(23 * hour);
  const clear = idOf(await f.ask(f.moss, rock(f)));
  f.pass(2 * hour);
  assert.deepEqual([count(f), lineOf(f, clear).reason], [1, "own_limit"]);
});

test("a wish that waits before an end does not keep the limit as it was read for the next one", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  f.limit.set(1);
  // One look finds, in this order: a wish that waits, a yes that has run out and another wish that waits.
  f.control.ready = false;
  const first = idOf(await f.ask(f.sable, rock(f, 1)));
  f.pass(1);
  const question = idOf(await f.ask(f.sable, art(f)));
  f.pass(1);
  await f.allow(question);
  f.pass(1);
  const last = idOf(await f.ask(f.moss, rock(f, 2)));
  const stands = () => [first, question, last].map(id => [lineOf(f, id).state, lineOf(f, id).reason]);
  assert.deepEqual(stands(), [["allowed", null], ["allowed", null], ["allowed", null]]);
  // Only the yes runs out, after ten minutes.
  f.pass(11 * minute);
  assert.deepEqual(stands(), [["allowed", null], ["cancelled", "late"], ["cancelled", "own_limit"]]);
  f.pass(1);
  assert.deepEqual([lineOf(f, first).reason, count(f)], ["own_limit", 1]);
});

test("when the database gives up the whole step, the end is not stored either, and the next end counts", long, async t => {
  const f = world(t);
  await f.approve(f.game);
  const id = idOf(await f.ask(f.sable, rock(f)));
  f.db.exec("CREATE TRIGGER gone BEFORE UPDATE ON dash_transfer_limit BEGIN SELECT RAISE(ROLLBACK, 'x'); END");
  let after = false;
  assert.throws(() => f.tasks.batch(() => { f.desk.ways.move({ machine: "studio", id }, "failed", f.now, { reason: "route" }); after = true; }));
  assert.deepEqual([after, f.db.isTransaction, lineOf(f, id).state, count(f)], [false, false, "allowed", 0]);
  f.db.exec("DROP TRIGGER gone");
  assert.equal(moves(f, id, "failed", "route"), true);
  assert.equal(count(f), 1);
});

// Between two computers ------------------------------------------------------------------------------------

test("each computer counts an end before the first byte for itself, and the cancel of its own operator not", long, async t => {
  for (const by of ["sender", "receiver"] as const) {
    // The other computer is stopped, so nothing is stored there and nothing ran here.
    if (by === "sender") {
      const { a, b } = await sites(t), { ask } = await folderOf(a, 1);
      b.control.may = "held";
      const { id } = await ask();
      await waits(a, id, () => a.stored(id)!.opened === 1 && a.stored(id)!.reason === "held", "the word of the other computer");
      assert.equal(a.cancel(a.id, id), null);
      assert.deepEqual([a.line(id).state, a.line(id).counted, a.limit.view().count, b.limit.view().count], ["cancelled", null, 0, 0]);
    }
    // It ran on neither computer, and one of the two operators cancels it.
    const { a, b } = await sites(t), { ask } = await folderOf(a, 1);
    for (const one of [a, b]) one.desk.ways.run = () => "unknown";
    const { id } = await ask();
    await waits(b, id, () => b.stored(id)?.state === "offered" && a.stored(id)?.state === "offered" && !a.running.talk.channels().length && !b.running.talk.channels().length, "the transfer that ran on neither");
    const [mine, other] = by === "sender" ? [a, b] : [b, a];
    await until(() => mine.cancel(a.id, id) === null, "the cancel");
    await done(other, id);
    assert.deepEqual([mine.line(id).state, mine.limit.view().count, other.line(id).state, other.line(id).saidBy, other.limit.view().count], ["cancelled", 0, "cancelled", "other_computer", 1], by);
  }
});

test("one that waits for the link until its seven days are over counts, and one that arrived counts once", long, async t => {
  const { a, b } = await sites(t), { ask } = await folderOf(a, 1);
  b.control.may = "held";
  const { id } = await ask();
  await waits(a, id, () => a.stored(id)!.reason === "held", "the word of the other computer");
  a.control.counts = false;
  a.pass(8 * day);
  a.review();
  await stands(a, id, "failed");
  assert.deepEqual([a.one().reason, a.limit.view().count], ["lost", 1]);
  const again = await sites(t), next = await (await folderOf(again.a, 1)).ask();
  await done(again.a, next.id);
  assert.deepEqual([again.a, again.b].map(one => [one.line(next.id).state, one.limit.view().count]), [["arrived", 1], ["arrived", 1]]);
});

test("when the database gives up the whole step of a running one, its end, its line and its news wait for the next look", long, async t => {
  const { a, b } = await sites(t, { news: true }), { ask } = await folderOf(a, 1);
  b.control.may = "held";
  const { id } = await ask();
  await waits(a, id, () => a.stored(id)!.reason === "held", "the word of the other computer");
  a.db.exec("CREATE TRIGGER gone BEFORE UPDATE ON dash_transfer_limit BEGIN SELECT RAISE(ROLLBACK, 'x'); END");
  const news = () => Number(a.db.prepare("SELECT count(*) AS n FROM dash_transfer_news").get()!.n), was = news();
  a.control.tier = null;
  try { a.review(); } catch { /* It comes again. */ }
  await settle(50);
  assert.deepEqual([a.db.isTransaction, a.stored(id)!.over !== null, a.line(id).state === "cancelled", news() > was], [false, false, false, false]);
  a.db.exec("DROP TRIGGER gone");
  a.review();
  assert.deepEqual([a.stored(id)!.over !== null, a.line(id).state, news() > was, a.limit.view().count], [true, "cancelled", true, 1]);
});

// A chat that is woken by each failure --------------------------------------------------------------------

type Told = Reply & { transfers?: ToldTransfers };
const store = (f: Service) => (f.app.tasks as unknown as { db: DatabaseSync }).db;
const wakes = (f: Service, agent: string) => Number(store(f).prepare("SELECT count(*) AS n FROM dash_wakes WHERE agent=? AND outcome IN ('asked','read','unread')").get(agent)!.n);

// He lowered the sending chat to tier A on the other computer. The sending one does not learn of it, so each transfer starts and fails.
async function failing(t: TestContext) {
  const f = await between(t), host = f.host as Service, away = f.away as Service;
  await f.receive(true);
  await f.linked();
  const path = join(await f.folder(1), "f0");
  await f.tier(away, f.sableThere, "A");
  await f.setLimit(host, 3);
  return { f, host, away, path };
}

test("a chat that sends again after each failure is stopped by the limit in a row, until the operator lets it go on", { timeout: 240_000 }, async t => {
  const { f, host, away, path } = await failing(t);
  await f.sable.leave();
  const sable = await chat(host, f.sable.identity, claudeHello("sable")), heard: Reply[] = [], answers: unknown[] = [], ends: unknown[] = [];
  let read = 0;
  const listening = (async () => {
    while (!sable.closed()) {
      const end = await sable.call("wait", { handover: false }).catch(() => null);
      if (!end || end.error || end.end === "expired") return;
      if (end.end === "waiting") heard.push(end);
    }
  })();
  t.after(async () => { sable.socket.destroy(); await listening; });
  confirmed(await host.submit({ kind: "wake", agentId: f.sable.id, enabled: true, perHour: 4 }));
  const send = async () => { const { error, state } = await sable.call("transfer", { opId: opId(), what: { kind: "file", path }, to: { agent: f.irisThere } }); answers.push(error ?? state); };
  // The chat looks when it is woken, and sends again after a failure. So many turns, with the clocks of both going on.
  const turns = async (most: number, enough = () => false) => {
    for (let turn = 0; turn < most && !enough(); turn++) {
      if (heard.length > read) {
        read = heard.length;
        for (const line of (await sable.call("inbox") as Told).transfers?.lines ?? []) { ends.push(line.state); if (line.state === "failed") await send(); }
      }
      await settle(5);
      for (const one of f.both) one.time.advance(1_000);
    }
  };
  await send();
  await turns(5_000, () => answers.length === 4);
  assert.deepEqual([ends, answers[3], heard.length, f.counts()], [["failed", "failed", "failed"], "transfer_limit", 3, [3, 0]]);
  // The wake-ups of the hour are free again, and nothing uses them.
  for (const one of f.both) one.time.advance(hour);
  await turns(200);
  assert.deepEqual([answers.length, heard.length, wakes(host, f.sable.id), f.counts(), host.view().transferLimit!.stopped.map(({ from }) => from)], [4, 3, 3, [3, 0], [f.sable.id]]);
  // He lets the agents go on, and takes back what made them fail.
  confirmed(await host.submit({ kind: "chain_resume" }));
  await f.tier(away, f.sableThere, "B");
  await send();
  await turns(5_000, () => ends.length === 4);
  assert.deepEqual([answers[4], ends[3], answers.length, f.counts()], ["started", "arrived", 5, [1, 1]]);
});

test("failures from before a restart still count", long, async t => {
  const { f, host, path } = await failing(t), fails = async () => { const id = await f.send(path, "file"); await f.becomes(host, id, "failed"); assert.match(f.said(id)[0]!, /route/); };
  for (let n = 0; n < 2; n++) await fails();
  await f.restart(host);
  await f.linked();
  assert.deepEqual(f.counts(), [2, 0]);
  await fails();
  const no = await f.wish(path, "file");
  assert.deepEqual([no.ok || no.code, f.counts()], ["transfer_limit", [3, 0]]);
});
