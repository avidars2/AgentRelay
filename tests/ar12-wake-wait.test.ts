// Texts handed to a wait that a chat holds open count like a wake (#62), so a
// chat that never ends its turn is bound by the same limits. Simulated connectors
// and a stand-in for the Codex program. No real client.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { WakeTotal } from "../dashboard/src/contracts.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { chat, route, settle, stateOf, tell, type Service } from "./ar12-text-kit.js";
import { claudeHello, codexHello, counts, desk, quiet, reported, wayOf, writer } from "./ar12-wake-kit.js";

const slow = { timeout: 60_000, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" };
const long = { durationMs: 8 * hour };
const act = async (f: Service, body: { kind: string; [field: string]: unknown }) => confirmed(await f.submit(body));
const total = (f: Service) => (f.view() as unknown as { waking: { total: WakeTotal } }).waking.total;
const spent = (f: Service, name: string) => [reported(f, name).wakes!.lastHour, total(f).lastHour];
const limits = async (f: Service, id: string, agent: number, all: number) => {
  await act(f, { kind: "wake", agentId: id, enabled: true, perHour: agent });
  await act(f, { kind: "wake_total", perHour: all });
};
const other = { client: "other" };

async function one(t: TestContext, hello: object = other) {
  const all = await desk(t);
  const quill = await writer(all.f);
  const sable = await all.join("Sable", hello, "builder", long);
  return { ...all, quill, ...sable };
}

test("each wait that hands texts over counts once in both counts, also after a restart", slow, async t => {
  const { f, codex, quill, who, id } = await one(t, codexHello("sable"));
  quiet(f);
  const open = who.start("wait");
  await settle();
  await quill.writes(id, "Late");
  assert.deepEqual((await open.answer()).texts!.map(item => item.text), ["Late"]);
  f.settled("a text for an open wait");
  assert.deepEqual(spent(f, "Sable"), [1, 1]);
  // The chat was in its turn, so it needed no notice.
  await codex.ran(0);
  assert.deepEqual(counts(f, "Sable"), { "wait read": 1 });
  // Texts that wait already are one more, together.
  await act(f, { kind: "wake_all", enabled: false });
  for (const text of ["One", "Two", "Three"]) await quill.writes(id, text);
  assert.equal((await who.call("wait")).texts!.length, 3);
  f.settled("texts for a new wait");
  assert.deepEqual([spent(f, "Sable"), counts(f, "Sable")["wait read"]], [[2, 2], 2]);
  // One that ends without a text spends nothing, and says no more than before.
  const empty = who.start("wait", { ms: 1_000 });
  await settle();
  f.time.advance(1_000);
  const answer = await empty.answer();
  assert.deepEqual([answer.end, answer.waiting, answer.reason], ["time", 0, undefined]);
  // A look after them counts for itself.
  await quill.writes(id, "Four");
  assert.deepEqual(await who.reads(), ["Four"]);
  assert.deepEqual(counts(f, "Sable"), { "codex refused": 4, "inbox read": 1, "wait read": 2 });
  await f.restart();
  assert.deepEqual(spent(f, "Sable"), [3, 3]);
  const { entries } = await f.history("?search=wait");
  assert.equal(entries.filter(item => item.action === "wake read" && /^Sable: Handed the messages that waited to its open wait call\./.test(item.summary)).length, 2);
});

for (const which of ["agent", "workspace"] as const) test(`at the limit of the ${which} a wait holds for its full time, hands nothing over and says why`, slow, async t => {
  const { f, quill, who, id } = await one(t);
  await limits(f, id, which === "agent" ? 1 : 30, which === "agent" ? 100 : 1);
  await quill.writes(id, "First");
  assert.equal((await who.call("wait")).texts!.length, 1);
  await quill.writes(id, "Before");
  // It calls again at once, and that is no busy loop.
  const open = who.start("wait");
  await settle();
  await quill.writes(id, "During");
  await settle();
  f.time.advance(44_000);
  await settle();
  assert.equal(open.done, false);
  f.time.advance(1_000);
  const answer = await open.answer();
  assert.deepEqual([answer.end, answer.texts, answer.waiting], ["time", [], 2]);
  assert.match(answer.reason!, /^Messages wait, but the wakes of this hour are used up\. Do not call wait again in this turn\./);
  // Neither the numbers nor whose limit it is.
  assert.doesNotMatch(answer.reason!, /\d|workspace/);
  f.settled("a wait at a limit");
  for (const text of ["Before", "During"]) assert.equal(stateOf(f, text).state, "queued");
  assert.deepEqual([spent(f, "Sable"), counts(f, "Sable")], [[1, 1], { "wait read": 1, "wait refused": 2 }]);
  // Room comes back while the next one is open.
  f.time.advance(59 * minute);
  const next = who.start("wait");
  await settle();
  f.time.advance(20_000);
  assert.deepEqual((await next.answer()).texts!.map(item => item.text), ["Before", "During"]);
  assert.equal(spent(f, "Sable")[0], 1);
});

test("raising a limit hands over at once what an open wait holds out for", slow, async t => {
  const { f, quill, who, id } = await one(t);
  await limits(f, id, 1, 100);
  await quill.writes(id, "First");
  await who.call("wait");
  const open = who.start("wait");
  await settle();
  await quill.writes(id, "Second");
  await settle();
  assert.equal(open.done, false);
  await limits(f, id, 2, 100);
  assert.deepEqual((await open.answer()).texts!.map(item => item.text), ["Second"]);
});

test("two chats that stay in one turn and answer each other stop at the total", slow, async t => {
  const { f, join } = await desk(t);
  const sable = await join("Sable", other, "builder", long);
  const iris = await join("Iris", other, "reviewer", long);
  for (const [from, to] of [["builder", "reviewer"], ["reviewer", "builder"]] as const) await route(f, from, to);
  await act(f, { kind: "wake_total", perHour: 5 });
  let sent = 0, over = false;
  const loop = async (self: typeof sable, peer: string) => {
    while (!over && !self.who.closed()) {
      const answer = await self.who.call("wait").catch(() => null);
      if (answer?.end !== "texts") return;
      await self.who.call("send", { opId: `t${++sent}`, to: { agent: peer }, text: `Text ${sent}` });
    }
  };
  const both = [loop(sable, iris.id), loop(iris, sable.id)];
  await settle();
  await sable.who.call("send", { opId: "first", to: { agent: iris.id }, text: "Begin" });
  await until(() => sent >= 5 && total(f).lastHour >= 5, "five exchanges");
  // And no sixth, also a moment later.
  await settle(300);
  assert.deepEqual([sent, total(f).lastHour], [5, 5]);
  over = true;
  f.time.advance(46_000);
  await Promise.all(both);
});

test("one place goes to one of two open waits, and never to both", slow, async t => {
  const { f, join } = await desk(t);
  const quill = await writer(f);
  const sable = await join("Sable", other, "builder", long);
  const iris = await join("Iris", other, "reviewer", long);
  await act(f, { kind: "wake_total", perHour: 1 });
  const waits = [sable.who.start("wait"), iris.who.start("wait")];
  await settle();
  await Promise.all([quill.writes(sable.id, "One"), quill.writes(iris.id, "One")]);
  await settle();
  assert.equal(waits.filter(wait => wait.done).length, 1);
  assert.equal(total(f).lastHour, 1);
});

test("a text of the operator goes to a wait also at both limits, takes the others along and is counted", slow, async t => {
  const { f, quill, who, id } = await one(t);
  await limits(f, id, 1, 1);
  await quill.writes(id, "First");
  await who.call("wait");
  // One that comes while the wait is open, behind a text of an agent.
  const open = who.start("wait");
  await settle();
  await quill.writes(id, "Agent");
  await settle();
  assert.equal(open.done, false);
  await tell(f, id, "Mine");
  assert.deepEqual((await open.answer()).texts!.map(item => item.text), ["Agent", "Mine"]);
  assert.deepEqual(spent(f, "Sable"), [2, 2]);
  // One that waits already.
  await act(f, { kind: "wake_all", enabled: false });
  await tell(f, id, "Mine again");
  assert.deepEqual((await who.call("wait")).texts!.map(item => item.text), ["Mine again"]);
  assert.deepEqual(spent(f, "Sable"), [3, 3]);
});

test("waking turned off changes nothing for a wait, and a freeze and a pause come first", slow, async t => {
  const { f, quill, who, id } = await one(t, claudeHello("session-sable"));
  await act(f, { kind: "wake", agentId: id, enabled: false, perHour: 4 });
  await act(f, { kind: "wake_all", enabled: false });
  await quill.writes(id, "One");
  assert.equal((await who.call("wait")).texts!.length, 1);
  assert.match(wayOf(f, "Sable").reason!, /whole workspace/);
  assert.deepEqual(spent(f, "Sable"), [1, 1]);
  for (const [on, off, end] of [[{ kind: "freeze", enabled: true }, { kind: "freeze", enabled: false }, "frozen"],
    [{ kind: "pause", agentId: id, paused: true }, { kind: "pause", agentId: id, paused: false }, "held"]] as const) {
    const open = who.start("wait");
    await settle();
    await act(f, on);
    const answer = await open.answer();
    assert.deepEqual([answer.end, answer.texts, answer.waiting, answer.reason], [end, [], 0, undefined]);
    await tell(f, id, end);
    assert.equal((await who.call("wait")).error, end === "held" ? "paused" : "frozen");
    await act(f, off);
    assert.deepEqual(await who.reads(), [end]);
  }
  // Two looks at the inbox, each with a text. The wait before them pays for none.
  assert.deepEqual(spent(f, "Sable"), [3, 3]);
  // Off, the limit of the agent still holds for a wait.
  await quill.writes(id, "Two");
  assert.equal((await who.call("wait")).texts!.length, 1);
  await quill.writes(id, "Three");
  const last = who.start("wait", { ms: 1_000 });
  await settle();
  f.time.advance(1_000);
  assert.match((await last.answer()).reason!, /used up/);
  // The chat that comes back under the same key has no new limit.
  await who.leave();
  const back = await chat(f, who.identity, claudeHello("session-sable"));
  const again = back.start("wait", { ms: 1_000 });
  await settle();
  assert.equal(again.done, false);
  f.time.advance(1_000);
  assert.match((await again.answer()).reason!, /used up/);
});
