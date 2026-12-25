// What the operator writes on the signed-in page wakes its chat although a limit
// on wakes is reached (#62), and no other text can have that. Simulated
// connectors and a stand-in for the Codex program. No real client.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { WakeTotal } from "../dashboard/src/contracts.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { across, waits, write } from "./ar12-machines-kit.js";
import { chat, opId, route, settle, stateOf, tell, type Service } from "./ar12-text-kit.js";
import { claudeHello, codexHello, counts, desk, fakeCodex, listenHello, quiet, reported, watch, wayOf, writer } from "./ar12-wake-kit.js";

const slow = { timeout: 60_000, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" };
const long = { durationMs: 8 * hour };
const act = async (f: Service, body: { kind: string; [field: string]: unknown }) => confirmed(await f.submit(body));
const total = (f: Service) => (f.view() as unknown as { waking: { total: WakeTotal } }).waking.total;
const spent = (f: Service, name: string) => [reported(f, name).wakes!.lastHour, total(f).lastHour];

// Sable, with both limits at one wake and that one spent by a text of Quill.
async function full(t: TestContext) {
  const all = await desk(t);
  const { f, codex, join } = all;
  const quill = await writer(f);
  const sable = await join("Sable", codexHello("sable"), "builder", { ...long, wake: { enabled: true, perHour: 1 } });
  await act(f, { kind: "wake_total", perHour: 1 });
  await quill.writes(sable.id, "First");
  await codex.ran(1);
  await sable.who.reads();
  quiet(f);
  return { ...all, quill, sable };
}

for (const [way, hello] of [["codex", codexHello("sable")], ["claude-code", claudeHello("session-sable")], ["listen", listenHello]] as const) {
  test(`the operator's own text wakes through ${way} at both limits, counts in both, and takes the others along`, slow, async t => {
    const { f, codex, join } = await desk(t);
    const quill = await writer(f);
    const { who, id } = await join("Sable", hello, "builder", long);
    let open = watch(who);
    let wakes = 0;
    const woken = async (more: number) => {
      if (way === "codex") await codex.ran(wakes += more);
      else {
        await until(() => open.done === !!more, "the open wait");
        await settle();
        assert.equal(open.done, !!more);
        if (more) assert.equal((await open.answer()).end, "waiting");
      }
    };
    const look = async () => {
      const texts = await who.reads();
      if (open.done) open = watch(who);
      await settle();
      quiet(f);
      await settle();
      return texts;
    };
    await settle();
    quiet(f);
    await settle();
    for (const which of ["agent", "total"] as const) {
      await act(f, { kind: "wake", agentId: id, enabled: true, perHour: which === "agent" ? 1 : 30 });
      await act(f, { kind: "wake_total", perHour: which === "agent" ? 100 : 1 });
      if (which === "agent") {
        await quill.writes(id, "First");
        await woken(1);
        await look();
      }
      const before = spent(f, "Sable");
      await quill.writes(id, `Agent, ${which}`);
      await woken(0);
      assert.equal(wayOf(f, "Sable").way, "on request");
      assert.match(wayOf(f, "Sable").reason!, which === "agent" ? /^It had / : /^The whole workspace had /);
      // The page says before he writes that his own text gets through.
      assert.match(wayOf(f, "Sable").yours!.way, /^wakes/);
      await tell(f, id, `Mine, ${which}`);
      await woken(1);
      f.settled("a wake for the operator's text");
      assert.deepEqual(spent(f, "Sable"), before.map(count => count + 1));
      // One wake for all that waits, oldest first.
      assert.deepEqual(await look(), [`Agent, ${which}`, `Mine, ${which}`]);
      // The next text of an agent is held back as before.
      await quill.writes(id, `After, ${which}`);
      await woken(0);
      // A look at a limit gets it once in ten minutes, and this is the second one.
      assert.deepEqual(await look(), which === "agent" ? ["After, agent"] : []);
    }
  });
}

test("no text of an agent, whatever it calls itself, and no copy for the orchestrator wakes at the limits", slow, async t => {
  const { f, codex, join, sable } = await full(t);
  // The orchestrator gets copies, so it has to be the one that is woken.
  await act(f, { kind: "revoke", agentId: f.agent("Quill").id });
  const lead = await join("Lead", codexHello("lead"), "orchestrator", long);
  const iris = await join("Iris", claudeHello("session-iris"), "reviewer", long);
  for (const [from, to] of [["reviewer", "builder"], ["reviewer", "orchestrator"], ["builder", "reviewer"]] as const) await route(f, from, to);
  quiet(f);
  assert.equal((await write(iris.who, sable.id, "Between agents")).error, undefined);
  assert.equal((await write(iris.who, lead.id, "For the lead")).error, undefined);
  await codex.ran(1);
  assert.deepEqual([f.agent("Lead").textsWaiting, f.agent("Sable").textsWaiting], [2, 1]);
  // A sender, a name of the operation or a kind in the call is refused or not used.
  for (const extra of [{ sender: "operator" }, { from: "operator" }, { kind: "instruction" }, { operation: "send:x" }]) {
    await iris.who.call("send", { opId: opId(), to: { agent: sable.id }, text: `With ${Object.keys(extra)[0]}`, ...extra }).catch(() => null);
    if (iris.who.closed()) break;
  }
  const again = iris.who.closed() ? await chat(f, iris.who.identity, claudeHello("session-iris")) : iris.who;
  await again.call("send", { opId: "send:mine", to: { agent: sable.id }, text: "Named like his" });
  await codex.ran(1);
  // Inside the service too, a text that did not come from the page is not his.
  const at = f.time.clock();
  f.app.messages.post({ operationId: "send:x", sender: "operator", kind: "instruction", to: { kind: "agent", id: sable.id },
    text: "In his name", taskId: null, replyTo: null, ackRequested: false }, [sable.id]);
  assert.deepEqual(f.app.messages.waitingFromOperator(sable.id), []);
  await codex.ran(1);
  assert.equal(f.time.clock(), at);
  assert.equal(total(f).lastHour, 1);
  // The same place, and now it is his.
  await tell(f, sable.id, "Really his");
  assert.equal(f.app.messages.waitingFromOperator(sable.id).length, 1);
  await codex.ran(2);
});

test("a text from a paired machine does not wake at the limits, and that of the operator here does", slow, async t => {
  const [here, there] = [fakeCodex(t), fakeCodex(t)];
  const { host, away, sable, iris, irisThere } = await across(t, { host: here.program, away: there.program });
  await act(away, { kind: "wake_total", perHour: 1 });
  quiet(away);
  await write(sable, irisThere, "One");
  await there.ran(1);
  await iris.reads();
  quiet(away);
  await write(sable, irisThere, "Two");
  await waits(away, "Two");
  // The operator of the other machine writes there. For this one that is nobody.
  await tell(host, irisThere, "From the other page");
  assert.equal(stateOf(host, "From the other page").state, "unsupported");
  await there.ran(1);
  assert.deepEqual(away.app.messages.waitingFromOperator(iris.id), []);
  await tell(away, iris.id, "From this page");
  await there.ran(2);
  assert.deepEqual(await iris.reads(), ["Two", "From this page"]);
});

test("an own text that a wake was asked for lifts no limit for what comes later", slow, async t => {
  const { f, codex, quill, sable, join } = await full(t);
  await tell(f, sable.id, "Mine");
  await codex.ran(2);
  // It still waits. After an hour the wake is unread, and another agent has the only place.
  const iris = await join("Iris", listenHello, "reviewer", long);
  f.time.advance(59 * minute);
  const first = watch(iris.who);
  await settle();
  await tell(f, iris.id, "For Iris");
  assert.equal((await first.answer()).end, "waiting");
  f.time.advance(minute);
  assert.equal(counts(f, "Sable")["codex unread"], 1);
  assert.equal(f.app.messages.waitingFromOperator(sable.id).length, 1);
  await quill.writes(sable.id, "Later");
  await codex.ran(2);
  assert.match(wayOf(f, "Sable").reason!, /^The whole workspace had/);
  // A chat that calls listen again after its wake for his text gets no second one.
  const moss = await join("Moss", listenHello, "reviewer", long);
  let open = watch(moss.who);
  await settle();
  await tell(f, moss.id, "Mine");
  assert.equal((await open.answer()).end, "waiting");
  open = watch(moss.who);
  await settle();
  assert.equal(open.done, false);
  await quill.writes(moss.id, "Later");
  await settle();
  assert.equal(open.done, false);
  assert.equal(total(f).lastHour, 2);
});

test("a freeze, a pause and both switches hold the operator's own text back too, and then it wakes", slow, async t => {
  const { f, codex, sable } = await full(t);
  type Body = Parameters<typeof act>[1];
  const rules: [Body, Body, RegExp][] = [
    [{ kind: "freeze", enabled: true }, { kind: "freeze", enabled: false }, /frozen/],
    [{ kind: "pause", agentId: sable.id, paused: true }, { kind: "pause", agentId: sable.id, paused: false }, /paused/],
    [{ kind: "wake", agentId: sable.id, enabled: false, perHour: 1 }, { kind: "wake", agentId: sable.id, enabled: true, perHour: 1 }, /for this agent/],
    [{ kind: "wake_all", enabled: false }, { kind: "wake_all", enabled: true }, /for the whole workspace/]
  ];
  let runs = 1;
  for (const [on, off, why] of rules) {
    await act(f, on);
    await tell(f, sable.id, on.kind);
    await codex.ran(runs);
    assert.match(wayOf(f, "Sable").reason!, why);
    // Then the limit is not what the page talks about.
    assert.equal(wayOf(f, "Sable").yours, undefined);
    await act(f, off);
    await codex.ran(++runs);
    assert.deepEqual(await sable.who.reads(), [on.kind]);
    quiet(f);
  }
  assert.deepEqual(spent(f, "Sable"), [5, 5]);
});

test("the rules for unread notices and for a chat in a turn hold the operator's own text back too", slow, async t => {
  const { f, codex, sable } = await full(t);
  // Twenty seconds after a call.
  await sable.who.call("agents");
  await tell(f, sable.id, "In a turn");
  await codex.ran(1);
  quiet(f);
  await codex.ran(2);
  // No second notice behind one that nobody has read.
  await tell(f, sable.id, "Behind it");
  await codex.ran(2);
  f.time.advance(hour);
  await codex.ran(3);
  await act(f, { kind: "wake_total", perHour: 1 });
  f.time.advance(hour);
  // Two were left unread, so there is no third.
  await tell(f, sable.id, "Not a third");
  await codex.ran(3);
  assert.match(wayOf(f, "Sable").reason!, /did not read its last two wake-ups/);
  await sable.who.reads();
  quiet(f);
  await tell(f, sable.id, "After a look");
  await codex.ran(4);
});

test("a chat that two agents name is not woken for the operator's own text, and the page says so", slow, async t => {
  const { f, codex, join, sable } = await full(t);
  const iris = await join("Iris", codexHello("sable"), "reviewer", long);
  await tell(f, sable.id, "Mine");
  await codex.ran(1);
  assert.match(wayOf(f, "Sable").reason!, /Another agent named the same chat/);
  // Also while the other one is paused.
  await act(f, { kind: "pause", agentId: iris.id, paused: true });
  await codex.ran(1);
  // And after it named another chat, while it is in doubt whose this one is.
  await iris.who.leave();
  await chat(f, iris.who.identity, codexHello("iris"));
  await codex.ran(1);
  assert.match(wayOf(f, "Sable").yours!.reason!, /Another agent has named it too, or this agent named another chat before/);
  await act(f, { kind: "revoke", agentId: iris.id });
  await codex.ran(2);
});

test("after a start of the service the operator's own text waits as every Codex wake does", slow, async t => {
  const { f, codex, sable, quill } = await full(t);
  await sable.who.leave();
  await f.restart();
  await chat(f, sable.who.identity, codexHello("sable"));
  await tell(f, sable.id, "Mine");
  await codex.ran(1);
  const { reason, yours } = wayOf(f, "Sable");
  assert.match(reason!, /which is its wake limit/);
  assert.match(yours!.reason!, /^After its start, the service wakes no Codex chat/);
  await chat(f, quill.who.identity);
  await codex.ran(2);
});

test("the last room goes to the agent with a text of the operator, and to others only what is left", slow, async t => {
  const { f, codex, join } = await desk(t);
  const quill = await writer(f);
  const sable = await join("Sable", codexHello("sable"), "builder", long);
  const iris = await join("Iris", codexHello("iris"), "reviewer", long);
  quiet(f);
  await act(f, { kind: "wake_all", enabled: false });
  await quill.writes(sable.id, "Older");
  await tell(f, iris.id, "Mine");
  await act(f, { kind: "wake_total", perHour: 1 });
  await act(f, { kind: "wake_all", enabled: true });
  await codex.ran(1);
  assert.deepEqual([counts(f, "Iris")["codex asked"], counts(f, "Sable")["codex asked"]], [1, undefined]);
  f.time.advance(hour + minute);
  await codex.ran(2);
  assert.equal(counts(f, "Sable")["codex asked"], 1);
});
