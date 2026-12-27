// The record of transfers (AR7, slice 5a): the table alone, fed by the desk, and in the assembled service.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, symlinkSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { paths, proofHeader } from "../dashboard/src/live/contracts/wire.js";
import { endForChat, endWords, endWordsForChat, isTransferEnd, toldStates, wireEnds, type ToldState } from "../dashboard/src/shared/progress.js";
import { receivedRefusals, receivedTold, stateOfRefusal, type ReceivedRefusalCode } from "../dashboard/src/shared/received.js";
import {
  askRefusals, endedTransfer, transferNotices, transferRefusals, transferStates, type TransferRow, type TransferState
} from "../dashboard/src/shared/transfer.js";
import { listDigest } from "../src/dashboard/transfer/contract.js";
import { chatLeft, openRecord, recordLimits, refusedEvery, type NewLine, type TransferRecord } from "../src/dashboard/transfer/record.js";
import { answerBytes } from "../src/dashboard/text/client-frames.js";
import { TaskService } from "../src/task-service.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { call, json } from "./ar4-host-support.js";
import { minute, world } from "./ar7-desk-kit.js";
import { madeUpToken, ownFolder } from "./ar7-kit.js";
import { sending } from "./ar7-service-kit.js";

const long = { timeout: 120_000 }, hour = 60 * minute, digest = listDigest([]), here = "studio", there = "laptop";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const key = (n: number, machine = here) => ({ machine, id: id(n) });
const names = (count: number): TransferRow[] => Array.from({ length: count }, (_, at) => ({ kind: "file", parts: [`f${at}`], bytes: 1 }));

function store(t: TestContext) {
  const file = join(ownFolder(t), "tasks.sqlite");
  let db = new DatabaseSync(file);
  const tasks = new TaskService(db, () => 1);
  const chat = String(tasks.operator({ op: "grant", fingerprint: "a".repeat(32), role: "builder", ttlMs: hour }).session);
  let record = openRecord(db, () => here);
  t.after(() => db.close());
  // Every write belongs to a database step.
  const step = <T>(run: (record: TransferRecord) => T): T => {
    db.exec("BEGIN IMMEDIATE");
    try { const done = run(record); db.exec("COMMIT"); return done; } catch (error) { db.exec("ROLLBACK"); throw error; }
  };
  const base = (n: number, more: Partial<NewLine> = {}): NewLine => ({ ...key(n), from: chat, to: { chat: "heron", machine: there }, kind: "file", state: "asked", by: null,
    path: "/work/river.png", files: 1, bytes: 5, digest, words: "Heron needs it.", ...more });
  return {
    chat, step, base, get db() { return db; }, get record() { return record; },
    add: (n: number, more: Partial<NewLine> = {}, at = n) => step(it => it.add(base(n, more), at)),
    walk(n: number, states: TransferState[], at = n, machine = here) {
      for (const state of states) assert.equal(step(it => it.move(key(n, machine), state, at++, state === "allowed" ? { by: "once" } : {})), true, state);
    },
    // Also one that is not on the first page.
    line(n: number, machine = here) {
      const row = db.prepare("SELECT seq FROM dash_transfer_record WHERE machine=? AND id=?").get(machine, id(n));
      return row && record.page(Number(row.seq) + 1, 1)[0];
    },
    count: (table: string) => Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n),
    restart() { db.close(); db = new DatabaseSync(file); record = openRecord(db, () => here); }
  };
}

test("a line goes through each state in an allowed order only", t => {
  const f = store(t);
  // The way to each state, and what may follow on it. Written out here a second time on purpose.
  const ways: Record<TransferState, [TransferState[], TransferState[]]> = {
    asked: [[], ["allowed", "refused", "cancelled"]],
    allowed: [["allowed"], ["asked", "offered", "refused", "cancelled", "failed"]],
    offered: [["allowed", "offered"], ["running", "refused", "cancelled", "failed"]],
    running: [["allowed", "offered", "running"], ["paused", "checking", "cancelled", "failed"]],
    paused: [["allowed", "offered", "running", "paused"], ["running", "asked", "cancelled", "failed"]],
    checking: [["allowed", "offered", "running", "checking"], ["running", "arrived", "cancelled", "failed", "outcome_unknown"]],
    arrived: [["allowed", "offered", "running", "checking", "arrived"], []], refused: [["refused"], []], cancelled: [["cancelled"], []],
    failed: [["allowed", "failed"], []], outcome_unknown: [["allowed", "offered", "running", "checking", "outcome_unknown"], []]
  };
  let n = 0;
  for (const state of transferStates) for (const to of transferStates) {
    f.add(++n);
    f.walk(n, ways[state][0], 1_000);
    const before = f.line(n);
    assert.equal(before!.state, state);
    const moved = f.step(it => it.move(key(n), to, 2_000, to === "allowed" ? { by: "added" } : {}));
    assert.equal(moved, ways[state][1].includes(to), `${state} to ${to}`);
    if (!moved) assert.deepEqual(f.line(n), before);
    else assert.deepEqual([f.line(n)!.state, f.line(n)!.since], [to, 2_000]);
  }
  for (const state of endedTransfer) assert.deepEqual(ways[state][1], []);
  assert.equal(f.step(it => it.move(key(9_999), "cancelled", 1)), false);
});

test("a line holds what M52 names, and says what is a claim and what are words of a chat", t => {
  const f = store(t);
  f.add(1, { kind: "files", path: null, files: 2, bytes: 7 }, 10);
  f.step(it => it.list(key(1), [{ kind: "file", parts: ["a"], bytes: 3 }, { kind: "file", parts: ["b"], bytes: 4 }], ["/one/a", "/two/b"]));
  f.walk(1, ["allowed", "offered", "running", "paused", "running", "checking"], 20);
  const content = "c".repeat(64);
  f.step(it => { it.fileDone(key(1), 1, content); it.claim(key(1), { state: "arrived", files: 2, bytes: 7, digest: content }, 30); });
  // A claim moves nothing.
  assert.equal(f.line(1)!.state, "checking");
  f.step(it => it.move(key(1), "outcome_unknown", 40, { done: { files: 2, bytes: 7, digest: content } }));
  f.restart();
  assert.deepEqual(f.record.page(), [{ seq: 1, machine: here, id: id(1), name: "a", saidBy: "this_computer", factsFrom: "this_computer", from: { chat: f.chat, machine: here }, to: { chat: "heron", machine: there }, kind: "files",
    by: "once", state: "outcome_unknown", times: { asked: 10, allowed: 20, offered: 21, running: 22, paused: 23, checking: 25, outcome_unknown: 40 }, since: 40, counted: 22,
    path: null, files: 2, bytes: 7, digest, rows: 2, listKept: true, done: { files: 2, bytes: 7, digest: content }, reason: null, wordsOfChat: "Heron needs it.",
    claimOfOther: { state: "arrived", files: 2, bytes: 7, digest: content, at: 30 } }]);
  assert.deepEqual(f.record.rows(key(1)), [{ n: 0, kind: "file", name: ["a"], bytes: 3, path: "/one/a", digest: null }, { n: 1, kind: "file", name: ["b"], bytes: 4, path: "/two/b", digest: content }]);
  // The same id from another machine is another transfer, and what it says is its claim.
  assert.equal(f.add(1, { machine: there, from: "heron", to: { chat: f.chat, machine: here }, state: "offered", path: null, words: null }), true);
  f.walk(1, ["refused"], 50, there);
  assert.deepEqual([f.line(1, there)!.factsFrom, f.line(1, there)!.state, f.line(1)!.state], ["other_computer", "refused", "outcome_unknown"]);
  // An id that this machine used before changes nothing.
  assert.equal(f.add(1, { path: "/other" }), false);
  assert.equal(f.line(1)!.path, null);
  // Only fixed codes, digests and claims of the known form get in, and each start and yes says what allowed it.
  f.add(2);
  for (const wrong of [
    (it: TransferRecord) => it.move(key(2), "refused", 1, { reason: "because /work/x" as never }), (it: TransferRecord) => it.move(key(2), "refused", 1, { reason: "allowed" as never }),
    (it: TransferRecord) => it.move(key(2), "allowed", 1), (it: TransferRecord) => it.move(key(2), "cancelled", 1, { by: "once" }),
    (it: TransferRecord) => it.claim(key(2), { state: "arrived", files: 1, bytes: 1, digest: null, note: "text" } as never, 1),
    (it: TransferRecord) => it.claim(key(2), { state: "arrived", files: 1, bytes: 1, digest: "text" }, 1), (it: TransferRecord) => it.fileDone(key(2), 0, "text"),
    (it: TransferRecord) => it.add(f.base(3, { state: "allowed" }), 1), (it: TransferRecord) => it.add(f.base(3, { by: "once" }), 1),
    (it: TransferRecord) => it.add(f.base(3, { state: "offered" }), 1), (it: TransferRecord) => it.add(f.base(3, { machine: there }), 1), (it: TransferRecord) => it.add(f.base(3, { digest: "text" }), 1)
  ]) assert.throws(() => f.step(wrong));
  assert.deepEqual([f.line(2)!.state, f.line(3)], ["asked", undefined]);
});

test("a transfer is counted once, when it runs for the first time, and refused offers are counted apart", t => {
  const f = store(t);
  f.add(1);
  f.walk(1, ["allowed", "offered"], 100);
  assert.deepEqual([f.line(1)!.counted, f.record.wasCounted(key(1))], [null, false]);
  // In the same write as the state: what is undone counts nothing.
  assert.throws(() => f.step(it => { it.move(key(1), "running", 200); throw Error("undone"); }));
  assert.deepEqual([f.line(1)!.state, f.line(1)!.counted], ["offered", null]);
  f.walk(1, ["running", "paused", "running", "checking", "running"], 200);
  assert.deepEqual([f.line(1)!.counted, f.record.wasCounted(key(1)), f.record.wasCounted(key(9))], [200, true, null]);
  f.add(2, { machine: there, from: "heron", to: { chat: f.chat, machine: here }, state: "offered", path: null, words: null });
  f.walk(2, ["refused"], 300, there);
  f.record.refusedOffer(there, 3 * hour);
  f.record.refusedOffer(there, 3 * hour + 1);
  f.record.refusedOffer(there, 4 * hour);
  assert.equal(f.record.wasCounted(key(2, there)), false);
  assert.deepEqual([3, 4, 5].map(at => f.record.refusedOffers(there, at * hour)), [2, 1, 0]);
  assert.equal(f.record.refusedCalls(there, 3 * hour), 0);
});

test("refused calls are one row for each chat and hour, and made-up chats share one", t => {
  const f = store(t);
  for (let at = 0; at < 500; at++) { f.record.refusedCall(f.chat, at); f.record.refusedCall(`made-up-${at}`, at); }
  f.record.refusedCall(f.chat, hour);
  assert.deepEqual([f.count("dash_transfer_record_refused"), f.count("dash_transfer_record")], [3, 0]);
  assert.deepEqual([f.record.refusedCalls(f.chat, 0), f.record.refusedCalls("", 0), f.record.refusedCalls(f.chat, hour)], [500, 500, 1]);
});

test("only the lists of the last 200 transfers are kept, and questions that came to nothing push none out", t => {
  const f = store(t), kept = () => f.db.prepare("SELECT id FROM dash_transfer_record WHERE list_kept=1 ORDER BY seq").all().map(row => String(row.id));
  assert.deepEqual([recordLimits.lists, recordLimits.rows], [200, 200_000]);
  const over = (n: number, ran: boolean) => {
    f.add(n, { digest: listDigest(names(2)) });
    f.step(it => it.list(key(n), names(2)));
    f.walk(n, ran ? ["allowed", "offered", "running", "checking", "arrived"] : ["refused"]);
  };
  for (let n = 1; n <= 150; n++) over(n, true);
  for (let n = 1_001; n <= 1_100; n++) over(n, false);
  // One that waits has its list, also when the rest is full.
  f.add(1, { machine: here, id: id(5_000) });
  f.step(it => it.list(key(5_000), names(2)));
  assert.equal(kept().length, 200);
  assert.deepEqual(kept().filter(one => one <= id(150)).length, 150);
  assert.ok(kept().includes(id(5_000)) && kept().includes(id(1_100)) && !kept().includes(id(1_001)));
  for (let n = 151; n <= 260; n++) over(n, true);
  assert.equal(kept().length, 200);
  assert.ok(!kept().includes(id(1)) && kept().includes(id(260)) && kept().includes(id(5_000)));
  assert.equal(f.count("dash_transfer_record_files"), 400);
  // The line and its digest stay.
  assert.equal(f.count("dash_transfer_record"), 361);
  const first = f.line(1)!;
  assert.deepEqual([first.state, first.listKept, first.rows, first.digest, f.record.rows(key(1))], ["arrived", false, 2, listDigest(names(2)), []]);
});

test("at most 200,000 rows of lists are kept", long, t => {
  const f = store(t), many = names(20_000);
  for (let n = 1; n <= 11; n++) { f.add(n, { kind: "folder" }); f.step(it => it.list(key(n), many)); f.walk(n, ["cancelled"]); }
  assert.equal(f.count("dash_transfer_record_files"), 200_000);
  assert.deepEqual([f.line(1)!.listKept, f.line(2)!.listKept, f.line(11)!.listKept], [false, true, true]);
  // It is read in parts.
  assert.deepEqual([f.record.rows(key(11), 0, 1e9).length, f.record.rows(key(11), 19_999)[0]!.name], [recordLimits.pageRows, ["f19999"]]);
});

test("clearing leaves a line with the time, what waits or runs, and all that a limit counts", t => {
  const f = store(t), at = 10 * hour + 5;
  const live: TransferState[][] = [[], ["allowed"], ["allowed", "offered"], ["allowed", "offered", "running"], ["allowed", "offered", "running", "paused"], ["allowed", "offered", "running", "checking"]];
  const over: TransferState[][] = [["refused"], ["cancelled"], ["allowed", "failed"], ["allowed", "offered", "running", "checking", "arrived"], ["allowed", "offered", "running", "checking", "outcome_unknown"]];
  [...live, ...over].forEach((way, n) => { f.add(n + 1); f.step(it => it.list(key(n + 1), names(1))); f.walk(n + 1, way, 1_000); });
  for (const time of [1, 9 * hour, 10 * hour]) { f.record.refusedCall(f.chat, time); f.record.refusedOffer(there, time); }
  const before = f.record.page().filter(line => !endedTransfer.includes(line.state)), counted = f.record.page().filter(line => line.counted !== null).length;
  assert.equal(counted, 5);
  assert.throws(() => f.record.clear(at), /outside transaction/);
  assert.equal(f.step(it => it.clear(at)), over.length);
  assert.deepEqual(f.record.page(), before);
  assert.deepEqual(f.record.cleared(), [{ at, lines: over.length }]);
  assert.equal(f.count("dash_transfer_record_files"), live.length);
  assert.equal(f.record.wasCounted(key(4)), true);
  for (const read of [f.record.refusedCalls.bind(null, f.chat), f.record.refusedOffers.bind(null, there)]) assert.deepEqual([1, 9 * hour, 10 * hour].map(read), [0, 1, 1]);
  // A transfer that ran over the clearing is counted once, and the earlier clearing stays named.
  f.walk(4, ["checking", "arrived"], 2_000);
  f.step(it => it.clear(at + 1));
  assert.deepEqual([f.record.wasCounted(key(4)), f.record.cleared()], [null, [{ at: at + 1, lines: 1 }, { at, lines: over.length }]]);
});

test("a chat learns of its own transfers only", t => {
  const f = store(t);
  f.add(1);
  f.add(2, { from: "other", path: "/secret/of-other", words: "Other words" });
  f.add(3, { machine: there, from: "heron", to: { chat: f.chat, machine: here }, state: "offered", path: "/received/0001", words: "Words of another chat" });
  // A chat elsewhere that has the same session number as one here.
  f.add(4, { machine: there, from: f.chat, to: { chat: "other", machine: here }, state: "offered", path: "/received/0002", words: null });
  f.add(5, { from: "other", to: { chat: f.chat, machine: there }, path: "/secret/of-other" });
  f.walk(1, ["allowed", "offered"]);
  assert.deepEqual(f.record.lastOfChat(f.chat).map(line => line.id), [id(3), id(1)]);
  for (const foreign of [key(2), key(4, there), key(5), key(3), key(1, there), key(99)]) assert.equal(f.record.ofChat(f.chat, foreign), null);
  const [got, own] = [f.record.ofChat(f.chat, key(3, there))!, f.record.ofChat(f.chat, key(1))!];
  assert.deepEqual([own.line.path, own.line.wordsOfChat, got.line.path, got.line.wordsOfChat], ["/work/river.png", "Heron needs it.", "/received/0001", null]);
  // Nothing on what allowed it, and nothing that is only for the operator.
  for (const { line } of [got, own]) for (const field of ["by", "counted", "seq"]) assert.ok(!(field in line), field);
  assert.ok(!JSON.stringify([f.record.lastOfChat(f.chat), got, own]).includes("other\""));
  assert.deepEqual(f.record.lastOfChat("other").map(line => line.id), [id(5), id(4), id(2)]);
});

test("a chat gets no digest in any state, and nothing that the disk showed before the transfer was offered", t => {
  const f = store(t), content = "c".repeat(64), before = ["id", "machine", "reason", "since", "state", "times", "to", "wordsOfChat"];
  f.add(1, { digest: listDigest(names(1)) });
  f.step(it => it.list(key(1), names(1), ["/work/river.png"]));
  const looks = () => {
    const one = f.record.ofChat(f.chat, key(1))!, [last] = f.record.lastOfChat(f.chat);
    assert.deepEqual(last, one.line);
    assert.ok(!/[0-9a-f]{64}|digest/.test(JSON.stringify(one)));
    return one;
  };
  for (const state of ["asked", "allowed"] as const) {
    if (state === "allowed") f.walk(1, [state]);
    const { line, rows } = looks();
    assert.deepEqual([line.state, Object.keys(line).sort(), rows], [state, before, []]);
  }
  for (const state of ["offered", "running", "checking"] as const) { f.walk(1, [state]); looks(); }
  f.step(it => { it.fileDone(key(1), 0, content); it.claim(key(1), { state: "arrived", files: 1, bytes: 5, digest: content }, 9);
    it.move(key(1), "arrived", 9, { done: { files: 1, bytes: 5, digest: content } }); });
  const { line, rows } = looks();
  assert.deepEqual([line.path, line.files, line.bytes, line.done, line.claimOfOther], ["/work/river.png", 1, 5, { files: 1, bytes: 5 }, { state: "arrived", files: 1, bytes: 5, at: 9 }]);
  assert.deepEqual(rows, [{ n: 0, kind: "file", name: ["f0"], bytes: 1, path: "/work/river.png" }]);
  // The operator has them.
  assert.deepEqual([f.line(1)!.done!.digest, f.record.rows(key(1))[0]!.digest], [content, content]);
});

test("a refused question about a link tells the chat nothing of what the link leads to", long, async t => {
  const f = world(t), link = join(f.home, "work", "short");
  for (const name of ["one", "two", "three"]) f.put(`users/me/work/hidden/${name}.txt`, "12345");
  symlinkSync(join(f.home, "work", "hidden"), link);
  const asked = await f.ask(f.sable, { kind: "folder", path: link }, f.heron, "Heron needs it.");
  assert.ok(asked.ok, JSON.stringify(asked));
  const [line] = f.desk.record.page();
  assert.deepEqual([line!.path, line!.files, line!.bytes], [join(f.home, "work", "hidden"), 3, 15]);
  const reads = () => [f.desk.record.ofChat(f.sable, line!), f.desk.record.lastOfChat(f.sable)[0]];
  const hidden = () => {
    for (const field of ["path", "files", "bytes", "digest", "kind"]) assert.ok(!JSON.stringify(reads()).includes(`"${field}":`), field);
    assert.ok(!JSON.stringify(reads()).includes("hidden") && !JSON.stringify(reads()).includes(line!.digest));
    assert.deepEqual(f.desk.record.ofChat(f.sable, line!)!.rows, []);
  };
  hidden();
  f.refuse(asked.id);
  hidden();
  assert.deepEqual(f.desk.record.ofChat(f.sable, line!)!.line, { machine: "studio", id: asked.id, state: "refused", times: { asked: f.now, refused: f.now }, since: f.now,
    to: { chat: f.heron, machine: "laptop" }, reason: "refused", wordsOfChat: "Heron needs it." });
});

test("what is written for one machine leaves the line of another with the same id", t => {
  const f = store(t), content = "c".repeat(64), claim = { state: "arrived" as const, files: 1, bytes: 1, digest: null };
  f.add(1);
  f.add(1, { machine: there, from: "heron", to: { chat: f.chat, machine: here }, state: "offered", path: null, words: null });
  for (const machine of [here, there]) f.step(it => it.list(key(1, machine), names(1)));
  const all = (machine: string) => [f.line(1, machine), f.record.rows(key(1, machine))];
  for (const [mine, other] of [[here, there], [there, here]] as const) {
    let before = all(other);
    f.step(it => it.fileDone(key(1, mine), 0, content));
    assert.equal(f.record.rows(key(1, mine))[0]!.digest, content);
    assert.deepEqual(all(other), before, "fileDone");
    before = all(other);
    f.step(it => it.claim(key(1, mine), claim, 7));
    assert.deepEqual(f.line(1, mine)!.claimOfOther, { ...claim, at: 7 });
    assert.deepEqual(all(other), before, "claim");
  }
});

test("a loop of refused calls writes a bounded number of times, and a failing store changes no refusal", long, async t => {
  const f = world(t), kept = () => Number(f.db.prepare("SELECT coalesce(sum(count),0) AS n FROM dash_transfer_record_refused").get()!.n);
  const writes = () => Number(f.db.prepare("SELECT total_changes() AS n").get()!.n);
  const wrong = async () => { const answer = await f.ask(f.sable, { kind: "nonsense" }); return answer.ok ? null : answer; };
  assert.equal(refusedEvery, 5_000);
  const before = writes(), first = await wrong();
  for (let n = 1; n < 1_000; n++) assert.deepEqual(await wrong(), first);
  assert.deepEqual([writes() - before, kept()], [1, 1]);
  f.pass(refusedEvery - 1);
  await wrong();
  assert.equal(kept(), 1);
  // The next one after the time brings all that waited.
  f.pass(1);
  await wrong();
  assert.deepEqual([writes() - before, kept()], [2, 1_002]);
  // Another connection holds the store, so the write fails.
  const other = new DatabaseSync(f.db.location()!);
  t.after(() => other.close());
  f.pass(refusedEvery);
  other.exec("BEGIN IMMEDIATE");
  const answer = await wrong();
  other.exec("ROLLBACK");
  assert.deepEqual([answer, answer!.words, kept()], [first, askRefusals.invalid, 1_002]);
  // It is not lost.
  f.pass(refusedEvery);
  await wrong();
  assert.equal(kept(), 1_004);
});

test("refused calls that wait to be written keep their hour and are read with the others", t => {
  const f = store(t);
  for (const at of [hour - 3, hour - 2, hour - 1, hour, hour + 1]) f.record.refusedCall(f.chat, at);
  const read = () => [0, hour].map(at => f.record.refusedCalls(f.chat, at));
  assert.deepEqual([f.count("dash_transfer_record_refused"), read()], [1, [3, 2]]);
  f.record.refusedCall(f.chat, hour + refusedEvery);
  assert.deepEqual([f.count("dash_transfer_record_refused"), read()], [2, [3, 3]]);
  f.restart();
  assert.deepEqual(read(), [3, 3]);
});

test("the reason of a chat is masked by the record itself, and a line within one computer is refused", t => {
  const f = store(t);
  f.add(1, { words: `Take ${madeUpToken} with you` });
  assert.equal(f.line(1)!.wordsOfChat, "Take [redacted] with you");
  assert.throws(() => f.add(2, { to: { chat: "other", machine: here } }), /within one computer/);
  assert.equal(f.line(2), undefined);
});

test("paths and names are given so that nothing in them is hidden", t => {
  const f = store(t);
  f.add(1, { path: "/work/a\u202egnp.exe" });
  f.step(it => it.list(key(1), [{ kind: "file", parts: ["d\u200b", "a\u202e"], bytes: 1 }], ["/work/\u202e"]));
  f.walk(1, ["allowed", "offered"]);
  assert.deepEqual([f.line(1)!.path, f.record.ofChat(f.chat, key(1))!.line.path], ["/work/a\\u{202e}gnp.exe", "/work/a\\u{202e}gnp.exe"]);
  assert.deepEqual(f.record.rows(key(1)).map(row => [row.name, row.path]), [[["d\\u{200b}", "a\\u{202e}"], "/work/\\u{202e}"]]);
});

test("only one file writes the record, and what a chat or the page gets of the desk only reads", t => {
  const all = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts")), text = (file: string) => readFileSync(join("src", file), "utf8").replace(/\/\/.*/g, "");
  assert.deepEqual(all.filter(file => text(file).includes("dash_transfer_record")), [join("dashboard", "transfer", "record.ts")]);
  assert.deepEqual(all.filter(file => /openRecord|\/record\.js/.test(text(file))).sort(), [join("dashboard", "transfer", "desk.ts"), join("dashboard", "transfer", "record.ts")]);
  // Clearing is called in one place, and that is the action.
  assert.deepEqual(all.filter(file => text(file).includes("clearRecord")).sort(), [join("dashboard", "actions", "transfers.ts"), join("dashboard", "transfer", "desk.ts")]);
  // Nothing outside the desk takes the record from it yet, so nothing of it can leave (M56).
  for (const file of all) assert.ok(!/(?:desk|files)\??\.record\b/.test(text(file)), file);
  const f = world(t);
  assert.deepEqual(Object.keys(f.desk.record).sort(), ["cleared", "lastOfChat", "ofChat", "page", "rows"]);
  assert.deepEqual(Object.keys(f.desk.view()).sort(), ["approvedFolders", "folderLook", "transferQuestions"]);
});

test("each request of a chat has one line from the question to its end", long, async t => {
  const f = world(t), lines = () => f.desk.record.page().reverse().map(line => [line.state, line.by, line.reason]);
  const put = (name: string) => f.put(`users/me/work/art-${name}/${name}.png`, name);
  const asked = async (what: string | object, from = f.sable) => {
    const answer = await f.ask(from, what, f.heron, "Heron needs it.");
    assert.ok(answer.ok, JSON.stringify(answer));
    return answer.id;
  };
  f.control.ready = false;
  const first = put("one"), one = await asked(first);
  const [line] = f.desk.record.page();
  assert.deepEqual([line!.id, line!.machine, line!.from, line!.to, line!.path, line!.files, line!.bytes, line!.wordsOfChat, line!.times, line!.counted],
    [one, "studio", { chat: f.sable, machine: "studio" }, { chat: f.heron, machine: "laptop" }, join(f.home, "work", "art-one", "one.png"), 1, 3, "Heron needs it.", { asked: f.now }, null]);
  // Asking for the same again is the same line.
  assert.equal(await asked(first), one);
  await f.allow(one);
  assert.deepEqual(lines(), [["allowed", "once", null]]);
  // The yes ends without a start.
  f.pass(11 * minute);
  assert.deepEqual(lines(), [["cancelled", "once", "late"]]);
  const two = await asked(put("two"));
  await f.allow(two, join(f.home, "work", "art-two"));
  f.refuse(await asked(put("three"), f.moss));
  // Refusing all further questions refuses the open ones too.
  await asked(put("four"), f.moss);
  f.refuse(await asked(put("five"), f.moss), true);
  assert.deepEqual(lines().slice(1), [["allowed", "added", null], ["refused", null, "refused"], ["refused", null, "silenced"], ["refused", null, "silenced"]]);
  // In an approved folder nobody is asked. When the tier is lowered before it starts, he is.
  await f.approve(f.game);
  const rock = await asked(join(f.game, "rock.txt"));
  assert.deepEqual(lines().at(-1), ["allowed", "folder", null]);
  f.control.tier = "A";
  f.pass(1);
  assert.deepEqual(lines().at(-1), ["asked", null, null]);
  await f.allow(rock);
  assert.deepEqual(lines().at(-1), ["allowed", "once", null]);
  f.control.tier = null;
  f.pass(1);
  assert.deepEqual(lines().at(-1), ["cancelled", "once", "rules"]);
  // Several files have their paths in their rows, and names below a folder are there once it starts.
  f.control.tier = "B";
  f.control.ready = true;
  const paths = [put("z"), put("a")], both = await asked({ kind: "files", paths });
  assert.equal(f.desk.record.page()[0]!.path, null);
  assert.deepEqual(f.desk.record.rows({ machine: "studio", id: both }).map(row => [row.name, row.path]), [[["a.png"], paths[1]], [["z.png"], paths[0]]]);
  const folder = await asked({ kind: "folder", path: join(f.home, "work", "art-one") }, f.moss).catch(() => null);
  assert.equal(folder, null, "Moss was told to ask no more");
  f.put("users/me/work/game/deep/leaf.txt", "leaf");
  const sent = await asked({ kind: "folder", path: f.game });
  assert.equal(f.sent.at(-1)!.id, sent);
  assert.deepEqual(f.desk.record.rows({ machine: "studio", id: sent }).map(row => [row.name.join("/"), row.path]), [["deep", null], ["deep/leaf.txt", null], ["rock.txt", null]]);
  assert.equal(f.desk.record.page()[0]!.digest, listDigest(f.sent.at(-1)!.rows.map(row => row.kind === "file" ? { kind: row.kind, parts: row.parts, bytes: Number(row.print.size) } : { kind: row.kind, parts: row.parts })));
  // One that got its line and then changed before it started is refused, and not counted as a call too.
  const { push } = f.offers;
  f.offers.push = (...sizes) => { f.put("users/me/work/game/rock.txt", "another rock now"); return push.apply(f.offers, sizes); };
  const late = await f.ask(f.sable, join(f.game, "rock.txt"));
  f.offers.push = push;
  assert.equal(late.ok ? "ok" : late.code, "changed");
  assert.deepEqual(lines().at(-1), ["cancelled", "folder", "changed"]);
  // A refused call has no line. It is counted, for a chat that this service knows.
  const before = lines().length;
  for (const path of [join(f.home, ".ssh", "id_made_up"), "not full"]) {
    assert.equal((await f.ask(f.sable, path)).ok, false);
    f.pass(refusedEvery);
  }
  assert.equal((await f.ask("nobody", put("one"))).ok, false);
  assert.equal(lines().length, before);
  // Three: also what Moss asked after it was told to stop.
  assert.deepEqual(f.db.prepare("SELECT who, sum(count) AS n FROM dash_transfer_record_refused GROUP BY who").all().map(row => [row.who, row.n]).sort(),
    [["", 1], [f.moss, 1], [f.sable, 2]].sort());
  f.restart();
  assert.equal(lines().length, before);
});

test("clearing in the service is for the page at the machine alone, and leaves refusals and questions", long, async t => {
  const f = await sending(t), { host, sable } = f, record = () => host.app.files.record;
  assert.equal(host.view().capabilities.record_clear?.available, true);
  const no = await f.question(f.put("users/me/work/art/river.png"));
  confirmed(await host.submit({ kind: "transfer_refuse", questionId: no.id, silence: false }));
  const open = await f.question(f.put("users/me/work/maps/hill.png"));
  const { version, policyVersion } = host.view(), body = { operationId: "from-afar", expectedVersion: version, policyVersion, kind: "record_clear" };
  const lines = record().page();
  assert.deepEqual(lines.map(line => line.state), ["asked", "refused"]);
  // From another place, also with the session and the proof of this page.
  const good = host.session.write, { origin, ...bare } = good;
  const far: Record<string, string>[] = [{}, { origin: good.origin! }, bare, ...["https://relay.example", "http://192.168.1.20:4000", "null"].map(from => ({ ...good, origin: from })),
    { ...good, host: "relay.example" }, { ...good, host: "192.168.1.20" }, { ...good, [proofHeader]: "made-up" }];
  for (const headers of far) {
    const reply = await call(host.app, paths.intents, json(body, headers)).catch(error => { throw Error(`${JSON.stringify(Object.keys(headers))}: ${String(error)}`); });
    assert.ok([400, 401, 403, 421].includes(reply.status), `${JSON.stringify(headers)}: ${reply.status} ${reply.text}`);
  }
  // A chat, a guest and a chat of the other computer have no such command, whatever they send.
  const guest = await host.peer();
  for (const op of ["record_clear", "clearRecord", "clear", "record", "transfer_record"]) for (const extra of [{}, body, { operator: true }]) {
    assert.ok((await sable.call(op, extra)).error, op);
    assert.ok((await guest.call({ ...extra, op })).error, op);
  }
  // The page here with old rules.
  refused(await host.submit({ kind: "record_clear", policyVersion: 1 }), "stale");
  assert.deepEqual(record().page(), lines);
  assert.deepEqual(record().cleared(), []);
  confirmed(await host.submit({ kind: "record_clear" }));
  assert.deepEqual(record().page().map(line => line.id), [open.id]);
  assert.deepEqual(record().cleared().map(row => row.lines), [1]);
  assert.deepEqual(host.view().transferQuestions!.map(row => row.id), [open.id]);
  // The refusal holds still, and the audit list has a number and no path.
  const again = await f.ask(f.put("users/me/work/art/river.png"));
  assert.equal(again.ok ? "asked" : again.code, "refused_before");
  const [row] = host.app.actions.audit(null, 1);
  assert.deepEqual([row!.kind, row!.target, row!.detail.result], ["record_clear", null, { lines: 1 }]);
  assert.doesNotMatch(JSON.stringify(row), /river|hill|\/work/);
  // The other computer has no line of it, and its page and this one show none.
  assert.deepEqual(f.away.app.files.record.page(), []);
  for (const view of [host.view(), f.away.view()]) assert.ok(!Object.keys(view).some(name => name !== "recordVersion" && /record/i.test(name)));
  await until(() => !JSON.stringify(f.away.view()).includes("river"), "the other page");
});

test("why a transfer ended is one of the fixed codes, and a chat hears of the received folder only what the other computer hears", t => {
  const f = store(t), families = [Object.keys(transferNotices), Object.keys(transferRefusals), Object.keys(wireEnds)].flat();
  // One word stands for two ends only here, and the words that are used fit both.
  assert.deepEqual(families.filter((end, at) => families.indexOf(end) !== at), ["changed"]);
  for (const end of [...families.filter(end => end !== "allowed"), ...Object.keys(receivedRefusals).map(code => `here_${code}`), ...toldStates.map(state => `there_${state}`)]) {
    assert.ok(isTransferEnd(end), end);
    assert.ok(endWords(end).length > 10 && endWordsForChat(endForChat(end)).length > 10, end);
  }
  for (const end of ["allowed", "here_", "here_nothing", "there_denied", "there_ready", "here_toString", "denied", "", "constructor"]) assert.ok(!isTransferEnd(end), end);
  Object.keys(receivedRefusals).forEach((code, n) => {
    const state = stateOfRefusal(code as ReceivedRefusalCode);
    f.add(n, { state: "allowed", by: "once" });
    f.step(it => it.move(key(n), "failed", 5, { reason: `here_${code as ReceivedRefusalCode}` }));
    assert.deepEqual([f.line(n)!.reason, f.record.ofChat(f.chat, key(n))!.line.reason, f.record.lastOfChat(f.chat)[0]!.reason], [`here_${code}`, `here_${state}`, `here_${state}`]);
    assert.ok(receivedTold(state) !== null && !/\d/.test(endWordsForChat(`here_${state as ToldState}`)));
  });
});

test("what was left out stays as long as the list, and its marks as long as the line", t => {
  const f = store(t), left = [{ parts: ["a", "way"], reason: "link" as const }, { parts: ["b", ".git"], reason: "git_pointer" as const }];
  f.add(1, { kind: "folder", notSent: 2, git: true });
  f.add(2);
  assert.deepEqual([f.line(1)!.notSent, f.line(1)!.git, "notSent" in f.line(2)!, "git" in f.line(2)!], [2, true, false, false]);
  // The same id once more changes nothing.
  assert.equal(f.add(1, { notSent: 7 }), false);
  f.step(it => it.list(key(1), names(2), null, left));
  // Before the offer the chat hears nothing of it, also when the names are stored already.
  const early = f.record.ofChat(f.chat, key(1))!;
  assert.ok(!("left" in early || "notSent" in early.line || "git" in early.line));
  f.walk(1, ["allowed", "offered"]);
  f.restart();
  assert.deepEqual([f.record.left(key(1)), f.record.left(key(2)), f.record.left(key(9))], [left, [], []]);
  const seen = f.record.ofChat(f.chat, key(1))!;
  assert.deepEqual([seen.line.notSent, seen.line.git, seen.left], [2, true, left]);
  assert.equal(f.record.ofChat("somebody", key(1)), null);
  // The list goes when there are too many, and the marks stay.
  f.walk(1, ["cancelled"]);
  for (let n = 10; n < 10 + recordLimits.lists; n++) { f.add(n); f.step(it => it.list(key(n), names(1))); }
  assert.deepEqual([f.line(1)!.listKept, f.record.left(key(1)), f.line(1)!.notSent, f.line(1)!.git], [false, [], 2, true]);
  f.add(3, { kind: "folder", notSent: 2 });
  f.step(it => it.list(key(3), names(1), null, left));
  f.walk(3, ["cancelled"]);
  f.step(it => it.clear(5_000));
  assert.deepEqual([f.count("dash_transfer_record_left"), f.count("dash_transfer_record_marks")], [0, 0]);
});

test("a chat gets the first names of what was left out, and never more than fits", t => {
  const f = store(t), short = Array.from({ length: 1_000 }, (_, at) => ({ parts: ["way", String(at).padStart(4, "0")], reason: "link" as const }));
  // As long as a name can be, and longer once it can be read.
  const deep = Array.from({ length: 1_000 }, (_, at) => ({ parts: [...Array(4).fill("\u3000".repeat(250)) as string[], String(at)], reason: "link" as const }));
  for (const [n, left] of [[1, short], [2, deep]] as const) {
    f.add(n, { kind: "folder", notSent: left.length });
    f.step(it => it.list(key(n), names(2), null, left));
    f.walk(n, ["allowed", "offered"]);
    assert.equal(f.record.left(key(n)).length, 1_000);
  }
  const got = f.record.ofChat(f.chat, key(1))!;
  assert.deepEqual([got.line.notSent, got.left, got.rows.length], [1_000, short.slice(0, chatLeft.names), 2]);
  assert.ok(Buffer.byteLength(JSON.stringify(got)) < answerBytes);
  // With the later rows they do not come again.
  const later = f.record.ofChat(f.chat, key(1), 1)!;
  assert.deepEqual([later.rows.map(row => row.n), "left" in later, later.line.notSent], [[1], false, 1_000]);
  const long = f.record.ofChat(f.chat, key(2))!;
  assert.ok((long.left ?? []).length < 2 && Buffer.byteLength(JSON.stringify(long)) < answerBytes);
  assert.equal(long.line.notSent, 1_000);
  // One that is too long is skipped, and the next ones come.
  const mixed = [deep[0]!, ...short.slice(0, 2), deep[1]!, ...short.slice(2, 5)];
  f.add(3, { kind: "folder", notSent: mixed.length });
  f.step(it => it.list(key(3), names(2), null, mixed));
  f.walk(3, ["allowed", "offered"]);
  assert.deepEqual(f.record.ofChat(f.chat, key(3))!.left, short.slice(0, 5));
});

test("the names of what was left out count in the limit of the lists", t => {
  const f = store(t), left = Array.from({ length: 1_000 }, (_, at) => ({ parts: [`l${at}`], reason: "link" as const })), rows = names(4_000);
  const kept = (count: number) => Array.from({ length: count }, (_, at) => f.line(at + 1)!.listKept);
  // 40 lists of 5,000 are just the limit. The first one goes with the next row.
  for (let n = 1; n <= 40; n++) { f.add(n); f.step(it => it.list(key(n), rows, null, left)); }
  assert.deepEqual(kept(40), Array(40).fill(true));
  f.add(41);
  f.step(it => it.list(key(41), [], null, left.slice(0, 1)));
  assert.deepEqual(kept(41), [false, ...Array(40).fill(true)]);
  assert.deepEqual([f.record.left(key(1)), f.count("dash_transfer_record_left"), f.count("dash_transfer_record_files")], [[], 39_001, 156_000]);
  assert.equal(f.line(2)!.rows, 4_000);
});

test("a line has a name as long as something here names it, and says who said its state", t => {
  const f = store(t), said = (n: number) => { const { name, saidBy } = f.line(n)!; return [name, saidBy]; };
  f.add(1);
  f.add(2, { path: null });
  f.step(it => it.list(key(2), [{ kind: "file", parts: ["hi\u202ell.png"], bytes: 1 }, { kind: "file", parts: ["b.png"], bytes: 1 }]));
  f.add(3, { path: null });
  assert.deepEqual([said(1), said(3)], [["river.png", "this_computer"], [null, "this_computer"]]);
  // A name is cleaned like every other one, and goes with the list.
  assert.match(String(said(2)[0]), /^hi.+ll\.png$/);
  assert.doesNotMatch(String(said(2)[0]), /\u202e/);
  f.db.exec("DELETE FROM dash_transfer_record_files");
  assert.equal(said(2)[0], null);
  // Each state has its own answer, and a step that is undone leaves the old one.
  f.walk(1, ["allowed", "offered", "running"]);
  f.step(it => it.move(key(1), "paused", 5, { saidBy: "other_computer" }));
  assert.equal(said(1)[1], "other_computer");
  assert.throws(() => f.step(it => { it.move(key(1), "running", 6); throw Error("undone"); }));
  assert.equal(said(1)[1], "other_computer");
  f.restart();
  assert.equal(said(1)[1], "other_computer");
  f.walk(1, ["running"]);
  assert.equal(said(1)[1], "this_computer");
  f.step(it => it.move(key(1), "cancelled", 7, { saidBy: "other_computer" }));
  // Neither is for a chat, and clearing takes both.
  assert.ok(!/saidBy|"name":"river/.test(JSON.stringify([f.record.ofChat(f.chat, key(1)), f.record.lastOfChat(f.chat)])));
  f.step(it => it.clear(8));
  assert.equal(f.count("dash_transfer_record_said"), 0);
  assert.deepEqual([f.record.one(key(1)), f.record.one(key(2))!.id], [null, id(2)]);
});

test("the version of the record rises with what its page shows, and not with one file after another", t => {
  const f = store(t);
  let last = f.record.version();
  const rises = (what: string, run: (record: TransferRecord) => unknown, does = true) => { f.step(run); assert.equal(f.record.version() > last, does, what); last = f.record.version(); };
  rises("a line", it => it.add(f.base(1), 1));
  rises("the same line", it => it.add(f.base(1), 1), false);
  rises("its list", it => it.list(key(1), names(2)));
  rises("a state", it => it.move(key(1), "allowed", 2, { by: "once" }));
  rises("no state", it => it.move(key(1), "arrived", 2), false);
  rises("a finished file", it => it.fileDone(key(1), 0, digest), false);
  rises("a claim", it => it.claim(key(1), { state: "running", files: 1, bytes: 1, digest: null }, 3));
  rises("a refused call", it => it.refusedCall(f.chat, 4), false);
  rises("a cleared record", it => it.clear(5));
});

test("a folder that comes in has the name that the other computer gave it, and never that of the first thing in it", t => {
  const f = store(t), more = { machine: there, from: "heron", to: { chat: f.chat, machine: here }, kind: "folder" as const, state: "offered" as const, path: null, words: null };
  f.add(1, { ...more, name: "maps\u202e" });
  f.add(2, more);
  for (const n of [1, 2]) f.step(it => it.list(key(n, there), names(2)));
  f.restart();
  // It is a word of the other computer, so nothing in it is hidden.
  assert.deepEqual(f.record.page().map(line => line.name).sort(), ["maps\\u{202e}", null].sort());
  assert.equal(f.count("dash_transfer_record_names"), 1);
  for (const n of [1, 2]) f.walk(n, ["cancelled"], 2_000, there);
  f.step(it => it.clear(3_000));
  assert.deepEqual([f.record.page(), f.count("dash_transfer_record_names")], [[], 0]);
});

test("what the other computer says about his yes there is kept as its claim, and never as a yes of this computer", t => {
  const f = store(t), more = { machine: there, from: "heron", to: { chat: f.chat, machine: here }, state: "offered" as const, path: null, words: null };
  const said = () => f.record.page().map(line => [line.id, line.askedThere, line.by]).reverse();
  f.add(1, { ...more, askedThere: true });
  f.add(2, { ...more, askedThere: false });
  f.add(3, more);
  // Nothing is claimed about one that goes out.
  f.add(4, { askedThere: true });
  assert.deepEqual(said(), [[id(1), true, null], [id(2), false, null], [id(3), undefined, null], [id(4), undefined, null]]);
  const before = f.record.version();
  f.step(it => { it.saidAsked(key(2, there), true); it.saidAsked(key(4), true); it.saidAsked(key(9, there), true); });
  assert.deepEqual([said().map(([, claim]) => claim), f.record.version() > before], [[true, true, undefined, undefined], true]);
  f.restart();
  assert.equal(f.record.one(key(2, there))!.askedThere, true);
  // A chat is not told what allowed a transfer, so it does not hear this either.
  assert.ok(!/askedThere/.test(JSON.stringify([f.record.ofChat(f.chat, key(1, there)), f.record.lastOfChat(f.chat)])));
  for (const n of [1, 2]) f.walk(n, ["cancelled"], 2_000, there);
  f.step(it => it.clear(3_000));
  assert.equal(f.count("dash_transfer_record_asked"), 0);
});
