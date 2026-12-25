// A look at the inbox that takes texts which nobody was woken for counts like a
// wake (#62), and at a limit it gets them once in a while. So a chat that calls
// inbox again and again is bound too, and "look now" goes on working. Simulated
// connectors and a stand-in for the Codex program. No real client.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join as path } from "node:path";
import { test, type TestContext } from "node:test";
import type { WorkspaceView } from "../dashboard/src/contracts.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { chat, route, settle, stateOf, tell, type Service } from "./ar12-text-kit.js";
import { claudeHello, codexHello, counts, desk, listenHello, quiet, reported, watch, writer } from "./ar12-wake-kit.js";

const slow = { timeout: 60_000, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" };
const long = { durationMs: 8 * hour };
const act = async (f: Service, body: { kind: string; [field: string]: unknown }) => confirmed(await f.submit(body));
const waking = (f: Service) => (f.view() as unknown as WorkspaceView).waking!;
const spent = (f: Service, name: string) => [reported(f, name).wakes!.lastHour, waking(f).total.lastHour];
const clockOf = (at: number) => new Date(Math.ceil(at / minute) * minute).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

// Sable, a chat that nothing wakes unless hello says so, and Quill, who writes to it.
async function one(t: TestContext, hello: object = { client: "other" }) {
  const all = await desk(t);
  const quill = await writer(all.f);
  const sable = await all.join("Sable", hello, "builder", long);
  const look = async (fields: object = {}) => {
    const answer = await sable.who.call("inbox", fields);
    await settle();
    all.f.settled("a look at the inbox");
    return { texts: answer.texts!.map(item => item.text), waiting: answer.waiting, reason: answer.reason };
  };
  return { ...all, quill, ...sable, look };
}
const hold = (f: Service, agentId: string, paused: boolean) => act(f, { kind: "pause", agentId, paused });
const none = { waiting: 0, reason: undefined };

test("a look counts once when it gets a text that nobody was woken for, and not for one that a wake was asked for", slow, async t => {
  const { f, codex, quill, id, look } = await one(t, codexHello("sable"));
  quiet(f);
  await quill.writes(id, "Woken");
  await codex.ran(1);
  assert.deepEqual(await look(), { texts: ["Woken"], ...none });
  assert.deepEqual([spent(f, "Sable"), counts(f, "Sable")], [[1, 1], { "codex read": 1 }]);
  // It is still in its turn, so nobody wakes it. Its wake has paid for one look, and
  // this is the next. Two texts, one look.
  await quill.writes(id, "One");
  await quill.writes(id, "Two");
  assert.deepEqual(await look(), { texts: ["One", "Two"], ...none });
  assert.deepEqual([spent(f, "Sable"), counts(f, "Sable")], [[2, 2], { "codex read": 1, "inbox read": 1 }]);
  // One that finds nothing, and one that asks for old texts again.
  assert.deepEqual(await look(), { texts: [], ...none });
  assert.deepEqual((await look({ repeat: true })).texts, ["Woken", "One", "Two"]);
  assert.deepEqual(spent(f, "Sable"), [2, 2]);
  await codex.ran(1);
  const { entries } = await f.history("?search=inbox");
  assert.ok(entries.some(item => item.summary === "Sable: Looked at its inbox by itself and got messages that nobody had woken it for. This counts as a wake-up."));
  // More than one answer holds: each look that gets some counts.
  await act(f, { kind: "wake_all", enabled: false });
  for (let count = 0; count < 10; count++) await quill.writes(id, `Q${count}`);
  await tell(f, id, "Last");
  assert.equal((await look()).waiting, 1);
  assert.deepEqual((await look()).texts, ["Last"]);
  assert.deepEqual(spent(f, "Sable"), [4, 4]);
});

for (const which of ["agent", "workspace"] as const) test(`at the limit of the ${which} a look gets texts once in ten minutes, and otherwise hears when`, slow, async t => {
  const { f, quill, who, id, look } = await one(t);
  await act(f, { kind: "wake", agentId: id, enabled: true, perHour: which === "agent" ? 1 : 30 });
  await act(f, { kind: "wake_total", perHour: which === "agent" ? 100 : 1 });
  await quill.writes(id, "First");
  assert.deepEqual(await look(), { texts: ["First"], ...none });
  // The limit is reached. The first look still gets what waits, and is counted.
  await quill.writes(id, "Second");
  assert.deepEqual(await look(), { texts: ["Second"], ...none });
  const from = f.time.clock();
  assert.deepEqual(spent(f, "Sable"), [2, 2]);
  await quill.writes(id, "Third");
  const again = await look();
  assert.deepEqual([again.texts, again.waiting], [[], 1]);
  assert.match(again.reason!, new RegExp(`^More messages wait, but the wakes of this hour are used up\\. Do not call inbox again before ${clockOf(from + 10 * minute)}\\.`));
  // Nothing about other agents, whose limit it is, or how many wakes there were.
  assert.doesNotMatch(again.reason!.replace(/\d\d:\d\d/, ""), /\d|workspace|agent/);
  assert.equal(stateOf(f, "Third").state, "queued");
  // A loop gets no more, and counts nothing.
  for (let count = 0; count < 20; count++) assert.deepEqual((await look()).texts, []);
  assert.deepEqual([spent(f, "Sable"), counts(f, "Sable")], [[2, 2], { "inbox read": 2, "inbox refused": 1 }]);
  // Neither does a new connection or a restart of the service.
  await who.leave();
  await f.restart();
  await chat(f, quill.who.identity);
  const back = await chat(f, who.identity);
  f.time.advance(from + 10 * minute - f.time.clock() - 1);
  assert.match((await back.call("inbox")).reason!, /^More messages wait/);
  f.time.advance(1);
  assert.deepEqual(await back.reads(), ["Third"]);
  assert.deepEqual(spent(f, "Sable"), [3, 3]);
});

test("a chat that loops on its inbox gets six more an hour at its limit, and they take room of the workspace from others", slow, async t => {
  const { f, quill, id, look, join, codex } = await one(t);
  const iris = await join("Iris", codexHello("iris"), "reviewer", long);
  await act(f, { kind: "wake_total", perHour: 7 });
  await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 1 });
  let got = 0;
  for (let count = 0; count < 120; count++) {
    if (!f.agent("Sable").textsWaiting) await quill.writes(id, `Text ${count}`);
    got += (await look()).texts.length;
    if (count < 119) f.time.advance(30_000);
  }
  // One within the limit, and then one each ten minutes.
  assert.equal(got, 7);
  assert.deepEqual([spent(f, "Sable"), spent(f, "Iris")], [[7, 7], [0, 7]]);
  // Iris had no wake and gets none for the text of an agent before there is room.
  await quill.writes(iris.id, "For Iris");
  await codex.ran(0);
  assert.match(reported(f, "Iris").reach!.reason!, /^The whole workspace had 7 wake-ups in the last hour, and its limit is 7\./);
});

test("at a limit the first look after a wake gets all that waits by then, and the next one nothing", slow, async t => {
  const { f, codex, quill, id, look } = await one(t, codexHello("sable"));
  await act(f, { kind: "wake_total", perHour: 1 });
  quiet(f);
  await quill.writes(id, "Woken");
  await codex.ran(1);
  assert.deepEqual((await look()).texts, ["Woken"]);
  await quill.writes(id, "Extra");
  assert.deepEqual((await look()).texts, ["Extra"]);
  // Room for one wake more. The second text comes when it is spent.
  quiet(f);
  await act(f, { kind: "wake_total", perHour: 3 });
  await quill.writes(id, "A");
  await codex.ran(2);
  await quill.writes(id, "B");
  assert.deepEqual(await look(), { texts: ["A", "B"], ...none });
  assert.deepEqual(spent(f, "Sable"), [3, 3]);
  await quill.writes(id, "C");
  const { texts, waiting, reason } = await look();
  assert.deepEqual([texts, waiting], [[], 1]);
  assert.match(reason!, /^More messages wait/);
  // It looked, so that wake worked.
  assert.equal(counts(f, "Sable")["codex read"], 2);
  assert.equal(counts(f, "Sable")["codex asked"], undefined);
});

test("a text of the operator is handed to a look at any limit, takes the others along and leaves the next look alone", slow, async t => {
  const { f, quill, id, look } = await one(t);
  await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 1 });
  await quill.writes(id, "First");
  await look();
  await quill.writes(id, "Agent");
  await tell(f, id, "Mine");
  assert.deepEqual(await look(), { texts: ["Agent", "Mine"], ...none });
  assert.deepEqual(spent(f, "Sable"), [2, 2]);
  // That was his text. The chat's own look at a limit is still there.
  await quill.writes(id, "Second");
  assert.deepEqual((await look()).texts, ["Second"]);
  await quill.writes(id, "Third");
  assert.match((await look()).reason!, /^More messages wait/);
  await tell(f, id, "Mine again");
  assert.deepEqual(await look(), { texts: ["Third", "Mine again"], ...none });
  assert.deepEqual(spent(f, "Sable"), [4, 4]);
});

test("a freeze and a pause come first, and waking turned off changes nothing for a look", slow, async t => {
  const { f, quill, who, id, look } = await one(t);
  await act(f, { kind: "wake", agentId: id, enabled: false, perHour: 1 });
  await quill.writes(id, "One");
  for (const [on, off, code] of [[{ kind: "freeze", enabled: true }, { kind: "freeze", enabled: false }, "frozen"],
    [{ kind: "pause", agentId: id, paused: true }, { kind: "pause", agentId: id, paused: false }, "paused"]] as const) {
    await act(f, on);
    const answer = await who.call("inbox");
    assert.deepEqual([answer.error, answer.waiting], [code, undefined]);
    await act(f, off);
  }
  assert.deepEqual(spent(f, "Sable"), [0, 0]);
  assert.deepEqual((await look()).texts, ["One"]);
  for (const [text, got] of [["Two", ["Two"]], ["Three", []]] as const) {
    await quill.writes(id, text);
    assert.deepEqual((await look()).texts, got);
  }
});

test("the operator alone sets the time between two looks, within its range, and it holds at once and after a restart", slow, async t => {
  const { f, quill, who, id, look } = await one(t);
  assert.deepEqual(waking(f).inboxHold, { minutes: 10, least: 5, most: 60 });
  for (const minutes of [0, 4, 61, 7.5, "9", null, 1_000_000]) refused(await f.submit({ kind: "inbox_hold", minutes }), "invalid");
  refused(await f.submit({ kind: "inbox_hold", minutes: 9, policyVersion: f.view().policyVersion - 1 }), "stale");
  await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 1 });
  for (const text of ["First", "Second"]) { await quill.writes(id, text); await look(); }
  await quill.writes(id, "Third");
  f.time.advance(6 * minute);
  assert.deepEqual((await look()).texts, []);
  await act(f, { kind: "inbox_hold", minutes: 60 });
  assert.ok((await f.history()).entries.some(item => item.action === "inbox_hold" && item.actor === "operator" &&
    item.summary === "At a limit on wake-ups, a chat that looks at its inbox gets messages of agents once in 60 minutes."));
  assert.deepEqual((await look()).texts, []);
  await act(f, { kind: "inbox_hold", minutes: 5 });
  assert.deepEqual((await look()).texts, ["Third"]);
  // No call of a chat has this field or this name.
  for (const [call, fields] of [["inbox_hold", { minutes: 60 }], ["inbox", { minutes: 5 }]] as const) {
    const other = await chat(f, who.identity).catch(() => null);
    const answer = await other?.call(call, fields).catch(() => null);
    assert.ok(!answer || answer.error, call);
  }
  await f.restart();
  assert.equal(waking(f).inboxHold.minutes, 5);
  // A store from before this setting starts with the first value.
  await f.restart(() => {
    const db = new DatabaseSync(path(f.stateDirectory, "tasks.sqlite"));
    db.exec("DROP TABLE dash_wake_hold; DROP TABLE dash_wake_extra");
    db.close();
  });
  assert.equal(waking(f).inboxHold.minutes, 10);
});

for (const [way, hello] of [["codex", codexHello("sable")], ["claude-code", claudeHello("session-sable")], ["listen", listenHello]] as const) {
  test(`one counted wake through ${way} pays for one look, also at the limit and after a restart, and not for a second`, slow, async t => {
    const { f, codex, quill, who, id } = await one(t, hello);
    await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 1 });
    const open = way === "codex" ? null : watch(who);
    await settle();
    quiet(f);
    await quill.writes(id, "Woken");
    if (open) await open.answer(); else await codex.ran(1);
    await quill.writes(id, "Later");
    // Looks for old texts use nothing up, and neither does a restart.
    await who.call("inbox", { repeat: true });
    await who.leave();
    await f.restart();
    const writer = await chat(f, quill.who.identity);
    const back = await chat(f, who.identity, hello);
    assert.deepEqual(await back.reads(), ["Woken", "Later"]);
    f.settled("a look that a wake paid for");
    assert.equal(spent(f, "Sable")[0], 1);
    // The next one is the extra look at a limit and counts, and then there is none.
    for (const [text, got, count] of [["Extra", ["Extra"], 2], ["Held", [], 2]] as const) {
      assert.equal((await writer.call("send", { opId: `op-${text}`, to: { agent: id }, text })).error, undefined);
      assert.deepEqual(await back.reads(), got);
      assert.equal(spent(f, "Sable")[0], count);
    }
  });
}

test("the first call that hands texts over, a wait or a look, uses up every wake before it, and no wake pays after an hour", slow, async t => {
  const { f, quill, who, id, look } = await one(t, listenHello);
  const woken = async (text: string) => {
    const open = watch(who);
    await settle();
    await quill.writes(id, text);
    assert.equal((await open.answer()).end, "waiting");
  };
  const total = () => spent(f, "Sable")[0];
  // Two notices, then a look. An empty one before it uses nothing up.
  await woken("W1");
  await woken("W2");
  assert.deepEqual((await look()).texts, ["W1", "W2"]);
  assert.equal(total(), 2);
  for (const [text, count] of [["Not paid", 3], ["Nor this", 4]] as const) {
    await quill.writes(id, text);
    assert.deepEqual((await look()).texts, [text]);
    assert.equal(total(), count, text);
  }
  // Two notices, then a wait, which is counted itself. No look after it is paid, neither
  // by the wait nor by the notices before it.
  await woken("W3");
  await woken("W4");
  assert.equal((await who.call("wait")).texts!.length, 2);
  assert.equal(total(), 7);
  assert.deepEqual((await look()).texts, []);
  await quill.writes(id, "After the wait");
  assert.deepEqual((await look()).texts, ["After the wait"]);
  assert.equal(total(), 8);
  // A notice after them pays again, one moment before its hour ends and not at the end.
  for (const [age, looks] of [[hour - 1, 3], [hour, 4]] as const) {
    f.time.advance(hour);
    await hold(f, quill.id, true);
    await tell(f, id, "Mine");
    const open = watch(who);
    assert.equal((await open.answer()).end, "waiting");
    f.time.advance(age);
    await hold(f, quill.id, false);
    await quill.writes(id, `After ${age}`);
    assert.deepEqual((await look()).texts, ["Mine", `After ${age}`]);
    assert.equal(counts(f, "Sable")["inbox read"], looks);
  }
});

test("what a wake has paid for is stored: after a restart it pays for no second look, and the rest of its look is still free", slow, async t => {
  const { f, quill, who, id, look } = await one(t, listenHello);
  await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 1 });
  const open = watch(who);
  await settle();
  await tell(f, id, "Woken");
  await open.answer();
  for (let count = 0; count < 10; count++) await quill.writes(id, `Q${count}`);
  assert.deepEqual([(await look()).texts.length, spent(f, "Sable")[0]], [10, 1]);
  await who.leave();
  await f.restart();
  const writer = await chat(f, quill.who.identity);
  const back = await chat(f, who.identity);
  assert.deepEqual([await back.reads(), spent(f, "Sable")[0]], [["Q9"], 1]);
  // This is the extra look at a limit, and it is counted. Then there is none.
  for (const [text, got] of [["Extra", ["Extra"]], ["Held", []]] as const) {
    assert.equal((await writer.call("send", { opId: `op-${text}`, to: { agent: id }, text })).error, undefined);
    assert.deepEqual([await back.reads(), spent(f, "Sable")[0]], [got, 2]);
  }
});

test("a text that was hidden at a paid look is not paid, although it is older than what that look got", slow, async t => {
  const { f, codex, quill, id, look } = await one(t, codexHello("sable"));
  await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 1 });
  const iris = await chat(f);
  const irisId = await f.start(iris, "Iris", "orchestrator", long);
  assert.deepEqual((await look()).texts, []);
  assert.equal((await iris.call("send", { opId: "old", to: { agent: id }, text: "Old" })).error, undefined);
  await hold(f, irisId, true);
  await quill.writes(id, "Woken");
  quiet(f);
  await codex.ran(1);
  assert.deepEqual((await look()).texts, ["Woken"]);
  await quill.writes(id, "Extra");
  assert.deepEqual([(await look()).texts, spent(f, "Sable")[0]], [["Extra"], 2]);
  await hold(f, irisId, false);
  assert.deepEqual([(await look()).texts, spent(f, "Sable")[0]], [[], 2]);
  f.time.advance(10 * minute);
  assert.deepEqual([(await look()).texts, spent(f, "Sable")[0]], [["Old"], 3]);
});

for (const [first, second] of [["wait", "inbox"], ["inbox", "wait"]] as const) {
  test(`chats that take turns with ${first} and ${second} get one call with texts for each count, also across a restart`, slow, async t => {
    const { f, join } = await desk(t);
    const both = [await join("Sable", { client: "other" }, "builder", long), await join("Iris", { client: "other" }, "reviewer", long)];
    for (const [from, to] of [["builder", "reviewer"], ["reviewer", "builder"]] as const) await route(f, from, to);
    for (const { id } of both) await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 2 });
    await act(f, { kind: "wake_total", perHour: 4 });
    // The limit of a chain is not what this is about.
    await act(f, { kind: "chain", limit: 40 });
    const got = [0, 0], late = [0, 0];
    let sent = 0;
    for (let round = 0; round < 6; round++) {
      for (const [index, self] of both.entries()) {
        const { who } = both[1 - index]!;
        assert.equal((await who.call("send", { opId: `s${++sent}`, to: { agent: self.id }, text: `Text ${sent}` })).error, undefined);
        const call = round % 2 ? second : first;
        const open = self.who.start(call, call === "wait" ? { ms: 1_000 } : {});
        await settle();
        if (!open.done) f.time.advance(1_000);
        if (!(await open.answer()).texts!.length) continue;
        got[index]!++;
        if (reported(f, ["Sable", "Iris"][index]!).wakes!.lastHour > 2) late[index]!++;
      }
      assert.deepEqual([...got.map((count, index) => count - reported(f, ["Sable", "Iris"][index]!).wakes!.lastHour), waking(f).total.lastHour], [0, 0, got[0]! + got[1]!]);
      if (round !== 0 && round !== 3) continue;
      for (const { who } of both) await who.leave();
      await f.restart();
      for (const item of both) item.who = await chat(f, item.who.identity);
    }
    // Two within the limit, and the one look in ten minutes that a limit leaves.
    assert.deepEqual([got, late], [[3, 3], [1, 1]]);
  });
}

test("a look that a wake paid for pays for the rest of what waited then, and for nothing that comes later", slow, async t => {
  const { f, quill, who, id, look } = await one(t, listenHello);
  await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 1 });
  const open = watch(who);
  await settle();
  await quill.writes(id, "Woken");
  await open.answer();
  // Ten of one writer may wait, so the others come from a second one.
  const iris = await chat(f);
  await f.start(iris, "Iris", "orchestrator", long);
  for (let count = 0; count < 9; count++) await quill.writes(id, `Q${count}`);
  for (let count = 0; count < 4; count++) {
    assert.equal((await iris.call("send", { opId: `i${count}`, to: { agent: id }, text: `I${count}` })).error, undefined);
  }
  assert.deepEqual([(await look()).texts.length, spent(f, "Sable")[0]], [10, 1]);
  assert.deepEqual([(await look()).texts, spent(f, "Sable")[0]], [["I0", "I1", "I2", "I3"], 1]);
  await quill.writes(id, "New");
  assert.deepEqual((await look()).texts, ["New"]);
  assert.equal(spent(f, "Sable")[0], 2);
  await quill.writes(id, "Held");
  assert.deepEqual((await look()).texts, []);
});

test("a text that a wake was asked for is free for a look also after the hour of that wake", slow, async t => {
  const { f, codex, quill, id, look } = await one(t, codexHello("sable"));
  quiet(f);
  await quill.writes(id, "Woken");
  await codex.ran(1);
  f.time.advance(hour);
  assert.deepEqual(await look(), { texts: ["Woken"], ...none });
  assert.deepEqual([spent(f, "Sable"), counts(f, "Sable")], [[0, 0], { "codex unread": 1 }]);
});

test("an older text that nobody was woken for goes along with one that a wake was asked for, also between two looks at a limit, and is counted", slow, async t => {
  const { f, codex, quill, id, look } = await one(t, codexHello("sable"));
  await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 1 });
  const other = async (name: string) => {
    const who = await chat(f);
    const agent = await f.start(who, name, "orchestrator", long);
    return { id: agent, writes: async (text: string) => assert.equal((await who.call("send", { opId: `op-${text}`, to: { agent: id }, text })).error, undefined) };
  };
  const [older, third] = [await other("Older"), await other("Third")];
  const pause = (agentId: string, paused: boolean) => act(f, { kind: "pause", agentId, paused });
  assert.deepEqual((await look()).texts, []);
  // Still in its turn, so one wake comes later. It covers what may be read then.
  await tell(f, id, "Mine");
  await older.writes("Old");
  await pause(older.id, true);
  await quill.writes(id, "Woken");
  await codex.ran(0);
  quiet(f);
  await codex.ran(1);
  await pause(quill.id, true);
  assert.deepEqual((await look()).texts, ["Mine"]);
  assert.equal(spent(f, "Sable")[0], 1);
  // The look that a limit leaves in ten minutes.
  await third.writes("Extra");
  assert.deepEqual((await look()).texts, ["Extra"]);
  assert.equal(spent(f, "Sable")[0], 2);
  await pause(older.id, false);
  assert.deepEqual((await look()).texts, []);
  await pause(quill.id, false);
  assert.deepEqual(await look(), { texts: ["Old", "Woken"], ...none });
  assert.equal(spent(f, "Sable")[0], 3);
});
