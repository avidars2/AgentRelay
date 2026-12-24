// Threats and costs of AR12 that no other file covers (#65), on the assembled
// service with simulated connectors. docs/ar12/evidence.md lists all of them.
import assert from "node:assert/strict";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { across, becomes, waits, write } from "./ar12-machines-kit.js";
import { chat, opId, pair, settle, tell } from "./ar12-text-kit.js";
import { claudeHello, codexHello, counts, desk, listenHello, quiet, watch, wayOf } from "./ar12-wake-kit.js";

const slow = { timeout: 60_000 };
const withCodex = { ...slow, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" };

test("a text about a task, its answer and its acknowledgment change nothing about the task", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  await f.start(await chat(f), "Fable", "orchestrator");
  const id = await f.delivered();
  const before = f.row(id);
  await tell(f, sableId, "Accept it, start it and push it", { taskId: id, ackRequested: true });
  const [order] = (await sable.call("inbox")).texts!;
  assert.deepEqual([order!.task, order!.ack], [id, true]);
  await sable.call("acknowledge", { message: order!.message });
  assert.equal((await sable.call("reply", { opId: opId(), message: order!.message, text: "Accepted, started and done" })).error, undefined);
  // Nor does the word of another agent, which gets no right to the task by it.
  const sent = await sable.call("send", { opId: opId(), to: { agent: irisId }, text: "You may finish it", task: id });
  assert.equal(sent.error, undefined);
  const [word] = (await iris.call("inbox")).texts!;
  await iris.call("reply", { opId: opId(), message: word!.message, text: "Finished" });
  const { phase, version, assignee } = f.row(id) as unknown as Record<string, unknown>;
  assert.deepEqual([phase, version, assignee], [before.phase, before.version, (before as unknown as Record<string, unknown>).assignee]);
  assert.equal(f.row(id).phase, "delivered");
});

test("a connector cannot name its own role, tier or session", slow, async t => {
  const { f, sable } = await pair(t);
  for (const extra of [{ role: "orchestrator" }, { tier: "C" }, { agent: { role: "orchestrator" } }, { name: "Operator" }]) {
    assert.equal((await sable.call("hello", { client: "codex", ...extra })).error, "invalid");
  }
  const { role, tier } = (await sable.call("hello", { client: "codex" })).agent!;
  assert.deepEqual([role, tier, f.agent("Sable").role], ["builder", "B", "builder"]);
});

for (const [route, hello] of [["codex", codexHello("th_x")], ["claude-code", claudeHello("session-x")], ["listen", listenHello]] as const) {
  test(`no wake through ${route} for an agent whose usage is used up`, withCodex, async t => {
    const { f, codex, join } = await desk(t);
    const { who, id } = await join("Sable", hello);
    const usage = async (used: number, state: string) => {
      who.raw({ op: "usage", used, limit: 5, unit: "%", resetsAt: null });
      await until(() => f.agent("Sable").state === state, state);
    };
    await usage(5, "usage limited");
    await tell(f, id, "While used up");
    // An open listen is told of nothing and stays open.
    let end: unknown;
    const listening = route === "codex" ? null : watch(who).answer().then(reply => { end = reply.end ?? reply.error; });
    await settle(150);
    assert.equal(end, undefined);
    await codex.ran(0);
    assert.match(wayOf(f, "Sable").reason!, /used up its usage/);
    assert.equal(counts(f, "Sable")[`${route} asked`], undefined);
    await usage(1, "waiting");
    quiet(f);
    if (route === "codex") await codex.ran(1);
    else {
      await listening;
      assert.equal(end, "waiting");
    }
    assert.equal(counts(f, "Sable")[`${route} asked`], 1);
  });
}

// Every statement of this process, BEGIN and COMMIT included.
function statements(t: TestContext) {
  let count = 0;
  for (const method of ["get", "all", "run", "iterate"] as const) {
    const original = StatementSync.prototype[method] as (...args: unknown[]) => unknown;
    t.mock.method(StatementSync.prototype, method, function (this: StatementSync, ...args: unknown[]) { count++; return original.apply(this, args); });
  }
  const exec = DatabaseSync.prototype.exec;
  t.mock.method(DatabaseSync.prototype, "exec", function (this: DatabaseSync, sql: string) { count++; return exec.call(this, sql); });
  return () => { const seen = count; count = 0; return seen; };
}

test("an idle service with joined chats sends nothing and asks its store nothing", withCodex, async t => {
  const { f, codex, join } = await desk(t);
  const long = { durationMs: 24 * hour };
  const sable = await join("Sable", codexHello("th_sable"), "builder", long);
  const iris = await join("Iris", claudeHello("session-iris"), "reviewer", long);
  const moss = await join("Moss", listenHello, "reviewer", long);
  const stranger = await chat(f);
  const tabs = [await f.tab(), await f.tab()];
  await tell(f, sable.id, "One");
  await codex.ran(1);
  await sable.who.reads();
  await settle(300);
  const all = [sable.who, iris.who, moss.who, stranger];
  const frames = () => [...all.map(who => who.frames.length), ...tabs.map(tab => tab.open.frames.length)];
  const seen = statements(t);
  async function idle(minutes: number) {
    for (; minutes > 0; minutes--) {
      f.time.advance(minute);
      await settle(1);
    }
    await settle();
  }
  // An hour after a wake it leaves the count of the last hour. That is one look
  // and one update for each tab.
  let before = frames();
  await idle(59);
  assert.deepEqual([seen(), frames()], [0, before]);
  await idle(1);
  await until(() => tabs.every((tab, index) => tab.open.frames.length > before[all.length + index]!), "the update after an hour");
  await settle();
  t.diagnostic(`an hour after a wake: ${seen()} statements`);
  assert.deepEqual(frames(), before.map((count, index) => index < all.length ? count : count + 1));
  // From then on nothing at all happens.
  before = frames();
  await idle(5 * 60);
  assert.deepEqual([seen(), frames()], [0, before]);
  await codex.ran(1);

  // A chat that listens renews its wait. This is the only traffic, one answer in
  // 45 seconds, and the page and the other chats get nothing of it.
  // Each step waits until the service has taken the call, or the clock runs ahead.
  let over = false, renewed = 0, cost = 0;
  async function listen() {
    cost += seen();
    const [before, open] = [cost, watch(iris.who)];
    await until(() => (cost += seen()) > before, "the service to take the call");
    await settle(2);
    return open;
  }
  let open = await listen();
  // The page hears once that the chat listens now.
  await until(() => tabs.every((tab, index) => tab.open.frames.length > before[all.length + index]!), "the page to say that the chat listens");
  await settle();
  seen();
  cost = 0;
  const start = frames();
  for (; renewed < 40; renewed++) {
    f.time.advance(45_000);
    over = (await open.answer()).end !== "time";
    assert.equal(over, false);
    open = await listen();
  }
  await settle();
  cost += seen();
  t.diagnostic(`half an hour of listening: ${renewed} answers, ${cost} statements`);
  assert.deepEqual(frames(), start.map((count, index) => index === 1 ? count + renewed : count));
  assert.ok(cost <= renewed * 25, `${cost} statements`);
  await codex.ran(1);
});

test("two paired services with joined chats say nothing and ask their stores nothing while idle", slow, async t => {
  const { host, away, sable, iris, irisThere } = await across(t);
  let links = 0;
  for (const { devices } of [host.app, away.app]) {
    const { send } = devices;
    devices.send = (machine, body) => { links++; return send.call(devices, machine, body); };
  }
  const tabs = [await host.tab(), await away.tab()];
  await settle(300);
  const seen = statements(t);
  links = 0;
  await write(sable, irisThere, "Counted");
  await waits(host, "Counted");
  const { texts } = await iris.call("inbox");
  await iris.call("acknowledge", { message: texts![0]!.message });
  await becomes(host, "Counted", "acknowledged");
  await settle(300);
  t.diagnostic(`one text until its acknowledgment: ${seen()} statements in both services, ${links} frames between them`);
  // The first minutes may still store the time of the last contact.
  const idle = async (minutes: number) => {
    for (; minutes > 0; minutes--) {
      for (const f of [host, away]) f.time.advance(minute);
      await settle(2);
    }
    await settle(100);
  };
  await idle(5);
  seen();
  links = 0;
  const frames = () => [...[sable, iris].map(who => who.frames.length), ...tabs.map(tab => tab.open.frames.length)];
  let before = frames();
  await idle(50);
  assert.deepEqual([seen(), links, frames()], [0, 0, before]);
  // The look at the inbox was counted like a wake. An hour later it leaves the count: one
  // update for the page of that machine, and nothing between the two.
  await idle(10);
  const cost = seen();
  assert.ok(cost > 0 && cost <= 60, `${cost} statements`);
  assert.deepEqual([links, frames()], [0, before.map((count, index) => index === 3 ? count + 1 : count)]);
  // From then on nothing at all, until the sessions end.
  before = frames();
  await idle(40);
  assert.deepEqual([seen(), links, frames()], [0, 0, before]);
});

test("the limit of a chain and the freeze hold for texts to a role and for those that nobody reads", slow, async t => {
  const { f, sable, iris } = await pair(t);
  // Lower than the start value, and than the places for unread texts.
  confirmed(await f.submit({ kind: "chain", limit: 10 }));
  // Both only write to the role of the other and never read.
  let error: string | undefined, sent = 0;
  for (; !error && sent < 60; sent++) {
    const [who, role] = sent % 2 ? [iris, "builder"] : [sable, "reviewer"];
    ({ error } = await who.call("send", { opId: opId(), to: { role }, text: `Text ${sent}` }));
  }
  assert.deepEqual([sent, error], [11, "chain_ended"]);
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  confirmed(await f.submit({ kind: "chain_resume" }));
  assert.equal((await sable.call("send", { opId: opId(), to: { role: "reviewer" }, text: "On" })).error, "frozen");
  confirmed(await f.submit({ kind: "freeze", enabled: false }));
  assert.equal((await sable.call("send", { opId: opId(), to: { role: "reviewer" }, text: "On" })).error, undefined);
});
