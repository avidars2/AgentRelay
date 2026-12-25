// The limit on wakes for the whole workspace (#62), on the assembled service with
// simulated connectors and a stand-in for the Codex program. No real client.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join as path } from "node:path";
import { test } from "node:test";
import type { WakeTotal } from "../dashboard/src/contracts.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { across, waits, write } from "./ar12-machines-kit.js";
import { chat, settle, stateOf, type Chat, type Service } from "./ar12-text-kit.js";
import { claudeHello, codexHello, counts, desk, fakeCodex, listenHello, quiet, watch, wayOf, writer } from "./ar12-wake-kit.js";

const slow = { timeout: 60_000, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" };
const long = { durationMs: 8 * hour };
const act = async (f: Service, body: { kind: string; [field: string]: unknown }) => confirmed(await f.submit(body));
const limit = (f: Service, perHour: number) => act(f, { kind: "wake_total", perHour });
const total = (f: Service) => (f.view() as unknown as { waking: { total: WakeTotal } }).waking.total;
const clockOf = (at: number) => new Date(Math.ceil(at / minute) * minute)
  .toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
// Wakes that left, whatever became of them.
const left = (f: Service, name: string) => Object.entries(counts(f, name))
  .reduce((sum, [key, count]) => sum + (key.endsWith("refused") ? 0 : count), 0);

// A chat that listens again after each end, as the plugin does, and reads.
function listener(who: Chat) {
  // opens: how often the service has taken an open wait of it. open: it holds one now.
  const seen = { wakes: 0, opens: 0, open: false, stop: () => { over = true; } };
  let over = false;
  void (async () => {
    while (!over && !who.closed()) {
      const open = watch(who);
      await who.call("agents").catch(() => null);
      seen.opens++;
      seen.open = !open.done;
      const reply = await open.answer().catch(() => null);
      seen.open = false;
      if (reply?.end === "waiting") {
        seen.wakes++;
        await who.reads().catch(() => []);
      }
      await settle(5);
    }
  })();
  return seen;
}

test("the wakes of all three clients count together, and at the total no chat is woken and the reason says until when", slow, async t => {
  const { f, codex, join } = await desk(t);
  const quill = await writer(f);
  assert.deepEqual(total(f), { perHour: 100, most: 600, lastHour: 0, roomAt: null });
  const sable = await join("Sable", codexHello("sable"), "builder", long);
  const iris = await join("Iris", claudeHello("session-iris"), "reviewer", long);
  const moss = await join("Moss", listenHello, "reviewer", long);
  const [plugin, listening] = [listener(iris.who), listener(moss.who)];
  t.after(() => { plugin.stop(); listening.stop(); });
  await settle();
  await limit(f, 3);
  const first = f.time.clock();
  await quill.writes(sable.id, "One");
  await codex.ran(1);
  await sable.who.reads();
  f.time.advance(minute);
  await quill.writes(iris.id, "One");
  await until(() => plugin.wakes === 1, "the plugin");
  await quill.writes(moss.id, "One");
  await until(() => listening.wakes === 1, "the open listen");
  await settle();
  // Its look at the inbox and a wait of its own spend nothing.
  await moss.who.call("inbox");
  assert.deepEqual(total(f), { perHour: 3, most: 600, lastHour: 3, roomAt: first + hour });
  f.settled("a total that was reached");

  for (const { id } of [sable, iris, moss]) await quill.writes(id, "Two");
  await codex.ran(1);
  assert.deepEqual([plugin.wakes, listening.wakes], [1, 1]);
  const why = `The whole workspace had 3 wake-ups in the last hour, and its limit is 3. There is room again at ${clockOf(first + hour)}.`;
  for (const name of ["Sable", "Iris", "Moss"]) {
    const { way, reason } = wayOf(f, name);
    assert.deepEqual([way, reason], ["on request", why]);
    assert.equal(f.agent(name).textsWaiting, 1);
  }
  assert.equal(stateOf(f, "Two").state, "queued");
  assert.deepEqual(counts(f, "Iris"), { "claude-code read": 1, "claude-code refused": 1 });
  // A refused wake spends nothing, and a chat that looks by itself still reads,
  // once, and that counts.
  assert.equal(total(f).lastHour, 3);
  assert.deepEqual(await sable.who.reads(), ["Two"]);
  assert.equal(total(f).lastHour, 4);
  const { entries } = await f.history("?search=workspace");
  assert.ok(entries.some(item => item.action === "wake refused" && item.summary.endsWith(why)));
});

test("room goes to the agent with the fewest wakes, then to the older text, one wake at a time", slow, async t => {
  const { f, codex, join } = await desk(t);
  const quill = await writer(f);
  const sable = await join("Sable", codexHello("sable"), "builder", long);
  const iris = await join("Iris", claudeHello("session-iris"), "reviewer", long);
  const moss = await join("Moss", listenHello, "reviewer", long);
  const [plugin, listening] = [listener(iris.who), listener(moss.who)];
  t.after(() => { plugin.stop(); listening.stop(); });
  await settle();
  await limit(f, 3);
  // Room goes to a chat only while it listens, so both have to before anything goes on.
  const both = () => until(() => plugin.open && listening.open, "both to listen");
  // Exactly these, also a moment later. ran() waits for that.
  const woken = async (runs: number, ...expected: [number, number]) => {
    await until(() => plugin.wakes >= expected[0] && listening.wakes >= expected[1], "the wakes of both that listen");
    await codex.ran(runs);
    await both();
    assert.deepEqual([plugin.wakes, listening.wakes], expected);
  };
  // An open wait ends after 45 seconds. Both have to listen again when the time comes.
  const pass = async (minutes: number) => {
    const before = [plugin.opens, listening.opens];
    f.time.advance(minutes * minute - 20_000);
    await until(() => plugin.opens > before[0]! && listening.opens > before[1]!, "both to listen again");
    await both();
    f.time.advance(20_000);
  };
  // Iris at 0 and 10 minutes, Moss at 20.
  await quill.writes(iris.id, "I1");
  await woken(0, 1, 0);
  await pass(10);
  await quill.writes(iris.id, "I2");
  await woken(0, 2, 0);
  await pass(10);
  await quill.writes(moss.id, "M1");
  await woken(0, 2, 1);
  f.time.advance(minute);
  // The text of Iris is the oldest, and Sable had no wake yet.
  for (const { id } of [iris, iris, moss, sable]) await quill.writes(id, "Later");
  await woken(0, 2, 1);
  await pass(39);
  f.settled("room for one");
  await woken(1, 2, 1);
  await pass(10);
  // Iris has had none in the last hour now, Moss one. Both texts take one wake.
  await woken(1, 3, 1);
  await pass(10);
  await woken(1, 3, 2);
  assert.equal(total(f).lastHour, 3);

  // Equal counts: the older text goes first. More room at once is still one wake each.
  quiet(f);
  await quill.writes(moss.id, "Again");
  await quill.writes(iris.id, "Again");
  await quill.writes(iris.id, "And again");
  await woken(1, 3, 2);
  await limit(f, 4);
  await woken(1, 3, 3);
  await limit(f, 50);
  await woken(1, 4, 3);
  assert.equal(total(f).lastHour, 5);
});

test("what an agent may not do comes before the total, and its own limit stays below a high total", slow, async t => {
  const { f, codex, join } = await desk(t);
  const quill = await writer(f);
  const sable = await join("Sable", codexHello("sable"), "builder", { ...long, wake: { enabled: true, perHour: 1 } });
  const iris = await join("Iris", codexHello("iris"), "reviewer", long);
  await limit(f, 1);
  await quill.writes(sable.id, "One");
  await codex.ran(1);
  await sable.who.reads();
  const why = (name: string) => wayOf(f, name).reason!;
  assert.match(why("Sable"), /^It had 1 wake-up in the last hour, which is its wake limit/);
  assert.match(why("Iris"), /^The whole workspace had 1 wake-up in the last hour, and its limit is 1\./);
  await act(f, { kind: "freeze", enabled: true });
  assert.match(why("Iris"), /frozen/);
  await act(f, { kind: "freeze", enabled: false });
  await act(f, { kind: "pause", agentId: iris.id, paused: true });
  assert.match(why("Iris"), /paused/);
  await act(f, { kind: "pause", agentId: iris.id, paused: false });
  await act(f, { kind: "wake", agentId: iris.id, enabled: false, perHour: 30 });
  assert.match(why("Iris"), /for this agent/);
  await act(f, { kind: "wake_all", enabled: false });
  assert.match(why("Iris"), /turned waking off for the whole workspace/);
  await act(f, { kind: "wake_all", enabled: true });
  await act(f, { kind: "wake", agentId: iris.id, enabled: true, perHour: 30 });
  // Room in the workspace gives an agent no more than its own limit.
  quiet(f);
  await quill.writes(sable.id, "Two");
  await limit(f, 600);
  await codex.ran(1);
  assert.match(why("Sable"), /which is its wake limit/);
  // Below what is spent already: no wake before enough of them are an hour old.
  await limit(f, 2);
  await quill.writes(iris.id, "One");
  await codex.ran(2);
  await iris.who.reads();
  const second = f.time.clock();
  await limit(f, 1);
  assert.deepEqual(total(f), { perHour: 1, most: 600, lastHour: 2, roomAt: second + hour });
});

test("a revoked agent keeps its share, and a Codex program that did not start gives it back", slow, async t => {
  const { f, join } = await desk(t, "", { ...fakeCodex(t), program: path("/", "nowhere", "codex") });
  const quill = await writer(f);
  const iris = await join("Iris", claudeHello("session-iris"), "reviewer", long);
  const sable = await join("Sable", codexHello("sable"), "builder", long);
  await limit(f, 1);
  let open = watch(iris.who);
  await settle();
  // Sable takes the only place, because her text is older. Iris gets it when the
  // program does not start, and nothing else happens in between.
  await act(f, { kind: "wake_all", enabled: false });
  await quill.writes(sable.id, "One");
  await quill.writes(iris.id, "One");
  quiet(f);
  // An agent cannot write during a freeze, but only its end asks the open waits
  // before anything else does.
  await act(f, { kind: "freeze", enabled: true });
  await act(f, { kind: "wake_all", enabled: true });
  await act(f, { kind: "freeze", enabled: false });
  assert.equal((await open.answer()).end, "waiting");
  assert.deepEqual([counts(f, "Sable"), left(f, "Iris"), total(f).lastHour], [{ "codex refused": 2 }, 1, 1]);
  await act(f, { kind: "revoke", agentId: iris.id });
  assert.equal(total(f).lastHour, 1);
  const moss = await join("Moss", claudeHello("session-moss"), "reviewer", long);
  open = watch(moss.who);
  await quill.writes(moss.id, "One");
  await settle();
  assert.equal(open.done, false);
  assert.match(wayOf(f, "Moss").reason!, /^The whole workspace had 1 wake-up/);
});

test("the total and what is spent of it survive a restart, also in a store from before", slow, async t => {
  const { f, codex, join } = await desk(t);
  const quill = await writer(f);
  const { who, id } = await join("Sable", codexHello("sable"), "builder", long);
  await limit(f, 2);
  const first = f.time.clock();
  for (const count of [1, 2]) {
    await quill.writes(id, `Text ${count}`);
    await codex.ran(count);
    await who.reads();
    quiet(f);
  }
  await quill.writes(id, "Text 3");
  await who.leave();
  await f.restart();
  await chat(f, quill.who.identity);
  assert.deepEqual(total(f), { perHour: 2, most: 600, lastHour: 2, roomAt: first + hour });
  await chat(f, who.identity, codexHello("sable"));
  await codex.ran(2);
  assert.match(wayOf(f, "Sable").reason!, /^The whole workspace had 2 wake-ups/);
  f.time.advance(first + hour - f.time.clock());
  f.settled("room after a restart");
  await codex.ran(3);

  // A store that was made before this limit starts with the first value.
  await f.restart(() => {
    const db = new DatabaseSync(path(f.stateDirectory, "tasks.sqlite"));
    db.exec("DROP TABLE dash_wake_total");
    db.close();
  });
  assert.deepEqual([total(f).perHour, total(f).lastHour], [100, 2]);
});

test("only the operator can change the total, within its range and for the rules of now", slow, async t => {
  const { f, join } = await desk(t);
  const { who } = await join("Sable", codexHello("sable"), "orchestrator", { ...long, tier: "C", confirmed: true });
  await limit(f, 5);
  for (const perHour of [0, -1, 1.5, "9", null, 601, 1_000_000]) refused(await f.submit({ kind: "wake_total", perHour }), "invalid");
  refused(await f.submit({ kind: "wake_total", perHour: 9, enabled: true }), "invalid");
  refused(await f.submit({ kind: "wake_total", perHour: 9, policyVersion: f.view().policyVersion - 1 }), "stale");
  // What a chat may say has no such call, and a claim has no such field.
  for (const [call, fields] of [["wake_total", { perHour: 600 }], ["hello", { ...codexHello("sable"), perHour: 600 }]] as const) {
    const other = await chat(f, who.identity, null).catch(() => null);
    const answer = await other?.call(call, fields).catch(() => null);
    assert.ok(!answer || answer.error, call);
  }
  assert.equal(total(f).perHour, 5);
  await limit(f, 600);
  assert.equal(total(f).perHour, 600);
  assert.ok((await f.history()).entries.some(item => item.action === "wake_total" && item.actor === "operator"));
});

test("each of two paired machines counts and limits only its own wakes", slow, async t => {
  const [here, there] = [fakeCodex(t), fakeCodex(t)];
  const { host, away, sable, iris, irisThere, sableThere } = await across(t, { host: here.program, away: there.program });
  await limit(away, 1);
  quiet(away);
  await write(sable, irisThere, "One");
  await there.ran(1);
  assert.deepEqual(await iris.reads(), ["One"]);
  assert.deepEqual([total(host).perHour, total(host).lastHour, total(away).perHour, total(away).lastHour], [100, 0, 1, 1]);
  quiet(away);
  await write(sable, irisThere, "Two");
  await waits(away, "Two");
  await there.ran(1);
  assert.match(wayOf(away, "Iris").reason!, /^The whole workspace had 1 wake-up in the last hour, and its limit is 1\./);
  // That one is full, and this one still wakes its own chat.
  quiet(host);
  await write(iris, sableThere, "Back");
  await here.ran(1);
  assert.deepEqual([total(host).lastHour, total(away).lastHour], [1, 1]);
});
