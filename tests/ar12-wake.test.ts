// Waking idle chats (#62) on the assembled service: simulated connectors on the
// private socket and a stand-in for the Codex program. No real client.
import assert from "node:assert/strict";
import processes from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { syncBuiltinESMExports } from "node:module";
import { join as path } from "node:path";
import { test } from "node:test";
import { notice } from "../src/connector/chat.js";
import { codexQueue } from "../src/dashboard/wake/codex.js";
import { openWakeStore } from "../src/dashboard/wake/store.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { threadId } from "./ar12-connector-kit.js";
import { chat, settle, tell, type Service } from "./ar12-text-kit.js";
import { shortLockWait } from "./quick-store.js";
import { fakeProvider, grant, guest } from "./ar4-assembly-text-kit.js";
import { alive, claudeHello, codexHello, counts, desk, fakeCodex, launcher, listenHello, quiet, reported, watch, wayOf, writer } from "./ar12-wake-kit.js";

const slow = { timeout: 60_000, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" };
const act = async (f: Service, body: { kind: string; [field: string]: unknown }) => confirmed(await f.submit(body));

test("a waiting text wakes the Codex thread of its agent with the fixed notice and nothing else", slow, async t => {
  process.env.AR12_PLANTED = "must stay here";
  t.after(() => { delete process.env.AR12_PLANTED; });
  const { f, codex, join } = await desk(t);
  const sable = await join("Sable", codexHello("sable"));
  await join("Iris", codexHello("iris"), "reviewer");
  assert.deepEqual(wayOf(f, "Sable"), { way: "wakes", reason: null });
  await tell(f, sable.id, "Secret plan --remote --resume");
  await codex.ran(1);
  const [run] = codex.runs();
  assert.deepEqual(run!.args, ["queue", "--thread", threadId("sable"), "--message", notice]);
  assert.equal(notice, "AgentRelay: a message waits. Call the inbox tool of agentrelay.");
  const said = JSON.stringify(run);
  for (const word of ["Secret", threadId("iris"), sable.id, "Sable", "must stay here", "AR12_PLANTED"]) assert.ok(!said.includes(word), word);
  // The program ended well, and that proves nothing.
  assert.deepEqual(counts(f, "Sable"), { "codex asked": 1 });
  f.settled("a wake");
  // Neither does a wait. Only the chat's own look at its inbox does.
  assert.equal((await sable.who.call("wait")).texts!.length, 1);
  assert.deepEqual(counts(f, "Sable"), { "codex asked": 1, "wait read": 1 });
  assert.equal((await sable.who.call("inbox")).texts!.length, 0);
  assert.deepEqual(counts(f, "Sable"), { "codex read": 1, "wait read": 1 });
  f.settled("a proven wake");
  // An inbox call that finds nothing counts nothing.
  await sable.who.call("inbox");
  assert.deepEqual([counts(f, "Sable"), reported(f, "Sable").wakes!.lastHour], [{ "codex read": 1, "wait read": 1 }, 2]);
  await codex.ran(1);
});

test("one wake for each text, and no second notice behind one that nobody has read", slow, async t => {
  const { f, codex, join } = await desk(t);
  const { who, id } = await join("Sable", codexHello("sable"), "builder", { durationMs: 8 * hour });
  await tell(f, id, "One");
  await tell(f, id, "Two");
  await tell(f, id, "Three");
  await codex.ran(1);
  // The same text is named again after a resume, and is not asked for again. The
  // freeze refuses a wake for the two that had none yet.
  await act(f, { kind: "freeze", enabled: true });
  await act(f, { kind: "freeze", enabled: false });
  await codex.ran(1);
  // Read, and what came meanwhile was read with it, for the one wake.
  assert.equal((await who.reads()).length, 3);
  quiet(f);
  await tell(f, id, "Four");
  await codex.ran(2);
  await tell(f, id, "Five");
  await codex.ran(2);
  // An hour without a look: unread, never asked again for Four, but for Five.
  f.time.advance(hour);
  f.settled("a wake that nobody read");
  await codex.ran(3);
  assert.deepEqual(counts(f, "Sable"), { "codex asked": 1, "codex read": 1, "codex refused": 1, "codex unread": 1 });
  f.time.advance(hour);
  await codex.ran(3);
  assert.deepEqual(counts(f, "Sable"), { "codex read": 1, "codex refused": 1, "codex unread": 2 });
  assert.equal(reported(f, "Sable").wakes!.lastHour, 0);
});

test("a chat that two agents name is never woken, also after one of them has gone", slow, async t => {
  const { f, codex, join } = await desk(t);
  const sable = await join("Sable", codexHello("same"));
  const iris = await join("Iris", { client: "codex", wake: { route: "codex", thread: threadId("same").toUpperCase() } }, "reviewer");
  await tell(f, sable.id, "For Sable");
  await tell(f, iris.id, "For Iris");
  await codex.ran(0);
  for (const name of ["Sable", "Iris"]) {
    assert.deepEqual(counts(f, name), { "codex refused": 1 });
    assert.match(wayOf(f, name).reason!, /named the same chat/);
  }
  await iris.who.leave();
  await tell(f, sable.id, "Again for Sable");
  await codex.ran(0);
  // Its access is what counts, not the connection and not what it says later.
  const other = await chat(f, iris.who.identity, codexHello("iris"));
  await codex.ran(0);
  for (const name of ["Sable", "Iris"]) assert.match(wayOf(f, name).reason!, /Another agent has named it too, or this agent named another chat before/);
  f.settled("a contested chat");
  await act(f, { kind: "revoke", agentId: iris.id });
  await until(() => other.closed(), "the end of the revoked connection");
  await codex.ran(1);
  assert.deepEqual([codex.threads(), wayOf(f, "Sable")], [[threadId("same")], { way: "wakes", reason: null }]);
  f.settled("a chat that belongs to one agent again");
});

test("an agent that named the thread of another one later does not keep its owner from waking", slow, async t => {
  const { f, codex, join } = await desk(t);
  const iris = await join("Iris", codexHello("iris"), "reviewer");
  await iris.who.leave();
  await (await chat(f, iris.who.identity, codexHello("victim"))).leave();
  await chat(f, iris.who.identity, codexHello("iris"));
  const sable = await join("Sable", codexHello("victim"));
  for (const name of ["Sable", "Iris"]) assert.deepEqual(wayOf(f, name), { way: "wakes", reason: null });
  await tell(f, sable.id, "One");
  await codex.ran(1);
  assert.deepEqual(codex.threads(), [threadId("victim")]);
});

test("a chat that resumed under a new key is woken once the old key has no access", slow, async t => {
  const { f, codex, join } = await desk(t);
  const old = await join("Sable", codexHello("same"));
  await old.who.leave();
  const now = await join("Sable again", codexHello("same"));
  await tell(f, now.id, "One");
  await codex.ran(0);
  await act(f, { kind: "revoke", agentId: old.id });
  await codex.ran(1);
});

test("a Codex chat that leaves two wakes in a row unread gets no more before it looks", slow, async t => {
  const { f, codex, join } = await desk(t);
  const { who, id } = await join("Sable", codexHello("sable"), "builder", { durationMs: 8 * hour });
  for (const count of [1, 2]) {
    await tell(f, id, `Text ${count}`);
    await codex.ran(count);
    f.time.advance(hour);
  }
  f.settled("two wakes that nobody read");
  assert.match(wayOf(f, "Sable").reason!, /did not read its last two wake-ups/);
  await tell(f, id, "Text 3");
  f.time.advance(hour);
  await tell(f, id, "Text 4");
  await codex.ran(2);
  assert.deepEqual(counts(f, "Sable"), { "codex refused": 2, "codex unread": 2 });
  // A restart does not forget it, and other calls are no look.
  await who.leave();
  await f.restart();
  const back = await chat(f, who.identity, codexHello("sable"));
  await back.call("agents");
  await back.call("inbox", { repeat: true });
  quiet(f);
  await tell(f, id, "Text 5");
  await codex.ran(2);
  assert.match(wayOf(f, "Sable").reason!, /did not read its last two wake-ups/);
  await back.reads();
  f.settled("a look");
  assert.deepEqual(wayOf(f, "Sable"), { way: "wakes", reason: null });
  quiet(f);
  await tell(f, id, "Text 6");
  await codex.ran(3);
  // One that is read in between starts the count again.
  f.time.advance(hour);
  assert.equal(wayOf(f, "Sable").way, "wakes");
});

test("agents that name one Claude Code session are each woken over their own connection", slow, async t => {
  const { f, join } = await desk(t);
  const sable = await join("Sable", claudeHello("session-same"));
  const iris = await join("Iris", claudeHello("SESSION-same"), "reviewer");
  const [first, second] = [watch(sable.who), watch(iris.who)];
  await settle();
  for (const { id } of [sable, iris]) assert.ok(f.app.claimsOf(id));
  for (const name of ["Sable", "Iris"]) assert.deepEqual([f.agent(name).wakeShared, wayOf(f, name)], [undefined, { way: "wakes", reason: null }]);
  await tell(f, sable.id, "For Sable");
  assert.equal((await first.answer()).end, "waiting");
  await settle();
  assert.equal(second.done, false);
  await tell(f, iris.id, "For Iris");
  assert.equal((await second.answer()).end, "waiting");
});

test("the hourly limit refuses, and when it lifts there is one wake for all that waits", slow, async t => {
  const { f, codex, join } = await desk(t);
  const quill = await writer(f);
  const { who, id } = await join("Sable", codexHello("sable"), "builder", { durationMs: 8 * hour, wake: { enabled: true, perHour: 2 } });
  assert.deepEqual(reported(f, "Sable").wake, { enabled: true, perHour: 2 });
  for (const count of [1, 2]) {
    await quill.writes(id, `Text ${count}`);
    await codex.ran(count);
    await who.reads();
    f.time.advance(minute);
  }
  for (const count of [3, 4, 5]) await quill.writes(id, `Text ${count}`);
  await codex.ran(2);
  assert.deepEqual(counts(f, "Sable"), { "codex read": 2, "codex refused": 3 });
  assert.match(wayOf(f, "Sable").reason!, /2 wake-ups in the last hour/);
  assert.equal(f.agent("Sable").textsWaiting, 3);
  f.time.advance(58 * minute + 1);
  f.settled("a limit that lifted");
  await codex.ran(3);
  assert.match(wayOf(f, "Sable").reason!, /2 wake-ups in the last hour/);
  f.time.advance(2 * minute);
  await codex.ran(3);
  assert.deepEqual(wayOf(f, "Sable"), { way: "wakes", reason: null });
  assert.equal((await who.reads()).length, 3);
  assert.deepEqual(counts(f, "Sable"), { "codex read": 3, "codex refused": 3 });
});

test("each switch stops the wakes of Codex and of a chat that listens", slow, async t => {
  const { f, codex, join } = await desk(t);
  const sable = await join("Sable", codexHello("sable"));
  const iris = await join("Iris", claudeHello("session-iris"), "reviewer");
  let open = watch(iris.who);
  await settle();
  const waking = () => (f.view() as unknown as { waking: object }).waking;
  const total = (lastHour: number) => ({ perHour: 100, most: 600, lastHour, roomAt: null });
  const programs = { programs: [{ program: codex.program, from: "named", version: null }], refused: [] };
  const inboxHold = { minutes: 10, least: 5, most: 60 };
  assert.deepEqual(waking(), { enabled: true, perHour: 30, mostPerHour: 120, total: total(0), inboxHold, codex: programs });
  await act(f, { kind: "wake_all", enabled: false });
  assert.deepEqual(waking(), { enabled: false, perHour: 30, mostPerHour: 120, total: total(0), inboxHold, codex: programs });
  await tell(f, sable.id, "One");
  await tell(f, iris.id, "One");
  await codex.ran(0);
  assert.equal(open.done, false);
  for (const name of ["Sable", "Iris"]) assert.match(wayOf(f, name).reason!, /whole workspace/);
  // On for all, off for each.
  for (const { id } of [sable, iris]) await act(f, { kind: "wake", agentId: id, enabled: false, perHour: 5 });
  await act(f, { kind: "wake_all", enabled: true });
  await codex.ran(0);
  assert.equal(open.done, false);
  for (const name of ["Sable", "Iris"]) assert.match(wayOf(f, name).reason!, /for this agent/);
  for (const { id } of [sable, iris]) await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 5 });
  await codex.ran(1);
  assert.deepEqual(await open.answer(), { op: "text", id: open.id, end: "waiting", waiting: 1 });
  assert.deepEqual([counts(f, "Sable"), counts(f, "Iris")],
    [{ "codex asked": 1, "codex refused": 1 }, { "claude-code asked": 1, "claude-code refused": 1 }]);
  // Both survive a restart.
  await act(f, { kind: "wake", agentId: iris.id, enabled: false, perHour: 7 });
  await act(f, { kind: "wake_all", enabled: false });
  await f.restart();
  assert.deepEqual([reported(f, "Iris").wake, waking()], [{ enabled: false, perHour: 7 }, { enabled: false, perHour: 30, mostPerHour: 120, total: total(2), inboxHold, codex: programs }]);
  open = watch(await chat(f, iris.who.identity, claudeHello("session-iris")));
  await settle();
  assert.equal(open.done, false);
});

for (const [route, hello] of [["codex", codexHello("x")], ["claude-code", claudeHello("session-x")], ["listen", listenHello]] as const) {
  test(`no wake through ${route} while frozen, paused, expired or revoked`, slow, async t => {
    const { f, codex, join } = await desk(t);
    const { who, id } = await join("Sable", hello);
    const woken = async (count: number) => {
      if (route === "codex") return codex.ran(count);
      await until(() => told >= count, `${count} wakes`);
      // Exactly this many, also a moment later.
      await settle();
      assert.equal(told, count);
    };
    // A program that listens again after every end, as the plugin does.
    let told = 0, over = false;
    const listening = route === "codex" ? null : (async () => {
      while (!over && !who.closed()) {
        const reply = await watch(who).answer().catch(() => null);
        if (reply?.end === "waiting") told++;
        await settle(10);
      }
    })();
    await act(f, { kind: "freeze", enabled: true });
    await tell(f, id, "While frozen");
    await woken(0);
    assert.match(wayOf(f, "Sable").reason!, /frozen/);
    assert.deepEqual(counts(f, "Sable"), { [`${route} refused`]: 1 });
    await act(f, { kind: "freeze", enabled: false });
    await woken(1);
    await who.reads();
    quiet(f);
    await act(f, { kind: "pause", agentId: id, paused: true });
    await tell(f, id, "While paused");
    await woken(1);
    assert.match(wayOf(f, "Sable").reason!, /paused/);
    await act(f, { kind: "pause", agentId: id, paused: false });
    await woken(2);
    await who.reads();
    assert.deepEqual(counts(f, "Sable"), { [`${route} read`]: 2, [`${route} refused`]: 2 });
    // Its text waits when the session ends, and wakes nobody.
    await act(f, { kind: "wake", agentId: id, enabled: false, perHour: 30 });
    f.time.advance(f.agent("Sable").session!.expires! - f.time.clock() - minute);
    await tell(f, id, "Before the end");
    f.time.advance(2 * minute);
    await act(f, { kind: "wake", agentId: id, enabled: true, perHour: 30 });
    await woken(2);
    assert.match(wayOf(f, "Sable").reason!, /session of this agent has ended/);
    await act(f, { kind: "session", agentId: id, confirmed: false, durationMs: 2 * hour });
    await woken(3);
    await who.reads();
    await act(f, { kind: "pause", agentId: id, paused: true });
    await tell(f, id, "Before the revoke");
    await act(f, { kind: "revoke", agentId: id });
    await woken(3);
    over = true;
    await listening;
  });
}

test("counts, outcomes and what was asked for survive a restart", slow, async t => {
  const { f, codex, join } = await desk(t);
  const { who, id } = await join("Sable", codexHello("sable"));
  await tell(f, id, "One");
  await codex.ran(1);
  await who.leave();
  await f.restart();
  assert.deepEqual([counts(f, "Sable"), reported(f, "Sable").wakes!.lastHour], [{ "codex asked": 1 }, 1]);
  assert.deepEqual(wayOf(f, "Sable"), { way: "on request",
    reason: "This chat is not connected. After a restart of the service it connects again by itself within a few minutes, while its client runs. If it does not, ask the chat to call status." });
  const back = await chat(f, who.identity, codexHello("sable"));
  await codex.ran(1);
  await back.reads();
  assert.deepEqual(counts(f, "Sable"), { "codex read": 1 });
  // One that went unread while no service ran.
  quiet(f);
  await tell(f, id, "Two");
  await codex.ran(2);
  await back.leave();
  await f.restart(() => f.time.advance(hour));
  assert.deepEqual(counts(f, "Sable"), { "codex read": 1, "codex unread": 1 });
  const { entries } = await f.history("?search=codex");
  assert.deepEqual(entries.map(item => [item.action, item.important, item.actor]), [["wake unread", true, "service"], ["wake read", false, "service"]]);
  assert.match(entries[0]!.summary, /^Sable: Asked for a turn through Codex\. The chat did not look/);
});

test("after a start no Codex chat is woken before every agent with a running session was heard", slow, async t => {
  const { f, codex, join } = await desk(t);
  const sable = await join("Sable", codexHello("sable"));
  const iris = await join("Iris", codexHello("iris"), "reviewer", { durationMs: 30 * minute });
  const quiet = await join("Moss", claudeHello("session-moss"), "reviewer");
  f.time.advance(26 * minute);
  for (const { who } of [sable, iris, quiet]) await who.leave();
  await f.restart();
  // Iris could name the same thread, and nobody has heard from her yet.
  const back = await chat(f, sable.who.identity, codexHello("sable"));
  await tell(f, sable.id, "One");
  await codex.ran(0);
  assert.match(wayOf(f, "Sable").reason!, /every agent with an active working session .* ten minutes at most\. 10 minutes are left\.$/);
  assert.deepEqual(counts(f, "Sable"), {});
  // One that listens is told over its own connection.
  const moss = await chat(f, quiet.who.identity, claudeHello("session-moss"));
  await tell(f, quiet.id, "One");
  assert.equal((await watch(moss).answer()).end, "waiting");
  await codex.ran(0);
  // Only that of Iris is missing now, and hers ends in four minutes.
  assert.match(wayOf(f, "Sable").reason!, / 4 minutes are left/);
  f.time.advance(4 * minute);
  f.settled("the end of the wait for the others");
  await codex.ran(1);
  assert.deepEqual(wayOf(f, "Sable"), { way: "wakes", reason: null });
  // Heard once is enough, also after it has left again.
  await back.leave();
  await f.restart();
  const last = await chat(f, sable.who.identity, codexHello("sable"));
  const again = await chat(f, quiet.who.identity, claudeHello("session-moss"));
  await again.leave();
  await last.leave();
  await chat(f, sable.who.identity, codexHello("sable"));
  assert.deepEqual(wayOf(f, "Sable"), { way: "wakes", reason: null });
});

test("a chat that was closed for good holds back Codex for ten minutes after a start, and not longer", slow, async t => {
  const { f, codex, join } = await desk(t);
  const sable = await join("Sable", codexHello("sable"));
  const iris = await join("Iris", codexHello("iris"), "reviewer", { durationMs: 8 * hour });
  for (const { who } of [sable, iris]) await who.leave();
  await f.restart();
  await chat(f, sable.who.identity, codexHello("sable"));
  await tell(f, sable.id, "One");
  for (const left of ["10 minutes are", "9 minutes are"]) {
    assert.ok(wayOf(f, "Sable").reason!.endsWith(` ${left} left.`), left);
    f.time.advance(minute);
    f.settled("a minute less");
  }
  f.time.advance(7 * minute + 1);
  assert.match(wayOf(f, "Sable").reason!, / 1 minute is left\.$/);
  await codex.ran(0);
  f.time.advance(minute);
  f.settled("the end of the wait for the others");
  assert.deepEqual(wayOf(f, "Sable"), { way: "wakes", reason: null });
  await codex.ran(1);
  // A thread that two keys name stays in doubt after that.
  await chat(f, iris.who.identity, codexHello("sable"));
  assert.match(wayOf(f, "Sable").reason!, /Another agent named the same chat/);
  await tell(f, sable.id, "Two");
  f.time.advance(hour + minute);
  await codex.ran(1);
});

test("a chat that listens is told once for each text, over a new connection too", slow, async t => {
  const { f, join } = await desk(t);
  const { who, id } = await join("Sable", claudeHello("session-sable"));
  assert.deepEqual(wayOf(f, "Sable"), { way: "on request", reason: "The AgentRelay plugin does not listen in this chat now." });
  let open = watch(who, { again: true });
  await settle();
  assert.deepEqual(wayOf(f, "Sable"), { way: "wakes", reason: null });
  f.settled("a chat that listens");
  await tell(f, id, "One");
  assert.equal((await open.answer()).end, "waiting");
  // It may pause before it listens again.
  assert.equal(wayOf(f, "Sable").way, "wakes");
  f.time.advance(10_000);
  f.settled("a chat that stopped listening");
  assert.equal(wayOf(f, "Sable").way, "on request");
  // The plugin starts again by itself after a reload.
  await who.leave();
  const back = await chat(f, who.identity, claudeHello("session-sable"));
  open = watch(back, { again: true });
  await settle();
  assert.equal(open.done, false);
  assert.deepEqual(counts(f, "Sable"), { "claude-code asked": 1 });
  await tell(f, id, "Two");
  assert.equal((await open.answer()).end, "waiting");
  assert.deepEqual(await back.reads(), ["One", "Two"]);
  assert.deepEqual(counts(f, "Sable"), { "claude-code read": 2 });
});

test("Antigravity is reached while it listens, and at its next turn otherwise", slow, async t => {
  const { f, join } = await desk(t);
  const { who, id } = await join("Sable", listenHello);
  assert.equal(wayOf(f, "Sable").way, "at the next turn");
  const open = watch(who);
  await settle();
  assert.deepEqual(wayOf(f, "Sable"), { way: "wakes while it listens", reason: null });
  await tell(f, id, "One");
  assert.equal((await open.answer()).end, "waiting");
  // The chat itself starts to listen and hears of what it has not read.
  assert.equal((await watch(who, { again: true }).answer()).end, "waiting");
  await who.reads();
  assert.deepEqual(counts(f, "Sable"), { "listen read": 2 });
});

test("a Codex program that cannot start is a refused wake, and is tried again later", slow, async t => {
  const { f, codex, join } = await desk(t);
  f.setup.codex = path(f.stateDirectory, "no-such-program");
  await f.restart();
  const { id } = await join("Sable", codexHello("sable"));
  await tell(f, id, "One");
  const refused = (count: number) => until(() => (counts(f, "Sable")["codex refused"] ?? 0) >= count, "the refused wake");
  await refused(1);
  assert.deepEqual([counts(f, "Sable"), reported(f, "Sable").wakes!.lastHour], [{ "codex refused": 1 }, 0]);
  assert.match(wayOf(f, "Sable").reason!, /could not be started/);
  await settle(100);
  assert.deepEqual(counts(f, "Sable"), { "codex refused": 1 });
  f.settled("a program that did not start");
  await codex.ran(0);
  f.time.advance(10 * minute);
  await refused(2);
  await settle(100);
  assert.deepEqual(counts(f, "Sable"), { "codex refused": 2 });
});

test("a program that fails or hangs proves nothing and is not run again for the same text", slow, async t => {
  const { f, codex, join } = await desk(t, "if (process.argv[3]) setInterval(() => {}, 1000);");
  const { id } = await join("Sable", codexHello("sable"));
  await tell(f, id, "One");
  await codex.ran(1);
  await act(f, { kind: "pause", agentId: id, paused: true });
  await act(f, { kind: "pause", agentId: id, paused: false });
  await codex.ran(1);
  assert.deepEqual(counts(f, "Sable"), { "codex asked": 1 });
  const failing = fakeCodex(t, "process.exit(3);");
  const problems: string[] = [];
  codexQueue(failing.program)(threadId("1"), () => problems.push("not started"));
  await failing.ran(1);
  assert.deepEqual(problems, []);
  // An id that could be read as an option never becomes an argument.
  for (const id of ["--remote", "-x", "", "a b", "a\nb", "x".repeat(129), "roof-plan", threadId("1").replaceAll("-", ""), `${threadId("1")}\n`]) {
    assert.throws(() => codexQueue(failing.program)(id, () => {}), /Not a thread id/);
  }
  await failing.ran(1);
});

test("a chat cannot name a Codex thread by its name", slow, async t => {
  const { f, codex, join } = await desk(t);
  const { who, id } = await join("Sable", codexHello("sable"));
  await who.leave();
  const back = await chat(f, who.identity, null);
  for (const thread of ["roof-plan", "Roof plan", `${threadId("sable")}.`]) {
    assert.equal((await back.call("hello", { client: "codex", wake: { route: "codex", thread } })).error, "invalid");
  }
  await tell(f, id, "One");
  await codex.ran(0);
  assert.equal((await back.call("hello", codexHello("sable"))).error, undefined);
  await codex.ran(1);
  assert.deepEqual(codex.threads(), [threadId("sable")]);
});

test("the settings follow the rules of the page", slow, async t => {
  const { f, join } = await desk(t);
  const { id } = await join("Sable", codexHello("sable"));
  const stale = { policyVersion: 1 };
  await act(f, { kind: "route", from: "builder", to: "reviewer", tier: "B" });
  const wake = (extra: object) => f.submit({ kind: "wake", agentId: id, enabled: true, perHour: 10, ...extra });
  refused(await wake(stale), "stale");
  // Off never fails because of the number that goes with it.
  confirmed(await wake({ enabled: false, perHour: 500 }));
  assert.deepEqual(reported(f, "Sable").wake, { enabled: false, perHour: 120 });
  confirmed(await wake({ ...stale, enabled: false }));
  refused(await wake({ perHour: 121 }), "invalid");
  refused(await wake({ perHour: 0 }), "invalid");
  refused(await wake({ agentId: "nobody" }), "unknown_target");
  confirmed(await f.submit({ kind: "wake_all", enabled: false, ...stale }));
  refused(await f.submit({ kind: "wake_all", enabled: true, ...stale }), "stale");
  assert.deepEqual(reported(f, "Sable").wake, { enabled: false, perHour: 10 });
  // A start that asks for too much starts nothing.
  const waiting = await chat(f);
  refused(await f.submit({ kind: "grant", clientId: waiting.fingerprint, name: "Iris", role: "reviewer", tier: "B", confirmed: false,
    durationMs: 2 * hour, wake: { enabled: true, perHour: 121 } }), "invalid");
  assert.equal(f.agent("Iris"), undefined);
  const { entries } = await f.history();
  assert.deepEqual(entries.filter(item => item.action.startsWith("wake")).map(item => item.summary),
    ["AgentRelay wakes no chat any more. Messages wait.", ...Array(2).fill("Sable: AgentRelay does not wake this chat any more. Its messages wait.")]);
  // The highest value itself is accepted.
  confirmed(await wake({ perHour: 120 }));
  assert.deepEqual(reported(f, "Sable").wake, { enabled: true, perHour: 120 });
});

test("an agent that comes back does not share its chat with itself", slow, async t => {
  const { f, join } = await desk(t);
  const { who, id } = await join("Sable", codexHello("sable"));
  await who.leave();
  // It says hello while its session has ended, and the operator extends it.
  f.time.advance(2 * hour + 1);
  const back = await chat(f, who.identity, codexHello("sable"));
  await act(f, { kind: "session", agentId: id, confirmed: false, durationMs: 2 * hour });
  assert.equal(f.agent("Sable").wakeShared, undefined);
  assert.ok(f.app.claimsOf(id));
  await back.call("agents");
  assert.deepEqual(wayOf(f, "Sable"), { way: "wakes", reason: null });
});

test("a claim is remembered when its connection ends after its session", slow, async t => {
  const { f, codex, join } = await desk(t);
  const sable = await join("Sable", codexHello("same"));
  f.time.advance(2 * hour + 1);
  await sable.who.leave();
  await act(f, { kind: "session", agentId: sable.id, confirmed: false, durationMs: 2 * hour });
  const thief = await join("Iris", codexHello("same"), "reviewer");
  assert.equal(f.app.claimsOf(thief.id), null);
  await tell(f, thief.id, "One");
  await codex.ran(0);
});

test("the record that copies had no place goes with the access of the sender", slow, async t => {
  const { f, join } = await desk(t);
  const { id } = await join("Sable", codexHello("sable"));
  const rows = () => {
    const db = new DatabaseSync(path(f.stateDirectory, "tasks.sqlite"));
    try { return db.prepare("SELECT sender FROM dash_copies_full").all().map(row => row.sender); } finally { db.close(); }
  };
  const db = new DatabaseSync(path(f.stateDirectory, "tasks.sqlite"));
  db.prepare("INSERT INTO dash_copies_full VALUES (?, 1, '{\"kind\":\"agent\",\"id\":\"x\"}', NULL)").run(id);
  db.close();
  await tell(f, id, "One");
  assert.deepEqual(rows(), [id]);
  await act(f, { kind: "revoke", agentId: id });
  assert.deepEqual(rows(), []);
});

test("the launcher of Codex and its program both end at a freeze, a pause, a second wake and the end of the service", slow, async t => {
  const hanging = launcher(t);
  const { f, join } = await desk(t, "", hanging.codex);
  const { who, id } = await join("Sable", codexHello("sable"));
  for (const [wake, end] of [
    [1, () => act(f, { kind: "freeze", enabled: true })],
    [2, () => act(f, { kind: "pause", agentId: id, paused: true })]
  ] as const) {
    await tell(f, id, `Text ${wake}`);
    await hanging.both(wake);
    assert.equal(hanging.living().length, 2);
    await end();
    await hanging.gone();
    await act(f, wake === 1 ? { kind: "freeze", enabled: false } : { kind: "pause", agentId: id, paused: false });
    await who.reads();
    quiet(f);
  }
  // Each of these is read while its program hangs.
  for (const wake of [3, 4, 5]) {
    await tell(f, id, `Text ${wake}`);
    await hanging.both(wake);
    await until(() => hanging.living().length === 2, "the end of the program before");
    await who.reads();
    quiet(f);
  }
  // Each was ended by the service, by a stop, by a newer wake or at its own end. That is no failure.
  await settle(150);
  assert.equal(failures(f, "Sable"), 0);
  await f.restart();
  await hanging.gone();
  assert.equal(failures(f, "Sable"), 0);
});

test("a Codex program that hangs ends at its own time limit, with its child", slow, async t => {
  const hanging = launcher(t);
  // Long enough for both to start on a busy machine first.
  const ask = codexQueue(hanging.codex.program, process.env, 8_000);
  const problems: string[] = [];
  const end = ask(threadId("1"), () => problems.push("not started"), () => problems.push("failed"));
  await hanging.both(1);
  assert.equal(hanging.living().length, 2);
  await hanging.gone();
  end();
  await settle(150);
  assert.deepEqual(problems, []);
});

// Wakes of this agent whose program ended with a failure.
const failures = (f: Service, name: string) => reported(f, name).wakes!.days.reduce((sum, row) => sum + (row.failed ?? 0), 0);
const woke = async (f: Service) => (await f.history("?search=codex")).entries.filter(item => item.action.startsWith("wake "));

test("a wake whose program ends with a failure says so, and changes nothing else", slow, async t => {
  const { f, codex, join } = await desk(t, "if (process.argv[3]) process.exit(1);");
  const { who, id } = await join("Sable", codexHello("sable"), "builder", { durationMs: 8 * hour });
  await tell(f, id, "One");
  await codex.ran(1);
  await until(() => failures(f, "Sable") === 1, "the failure");
  // Still open and counted, and not asked for again.
  quiet(f);
  await tell(f, id, "Two");
  await codex.ran(1);
  assert.deepEqual([counts(f, "Sable"), reported(f, "Sable").wakes!.lastHour, wayOf(f, "Sable").way], [{ "codex asked": 1 }, 1, "wakes"]);
  let [entry] = await woke(f);
  assert.deepEqual([entry!.action, entry!.important, entry!.summary],
    ["wake asked", true, "Sable: Asked for a turn through Codex. The Codex program ended with a failure. The chat was probably not woken."]);
  assert.equal((await f.history("?importantOnly=true")).entries.some(item => item.id === entry!.id), true);
  await f.restart();
  assert.equal(failures(f, "Sable"), 1);
  // The chat can look by itself. That is no proof that the program did its work.
  const back = await chat(f, who.identity, codexHello("sable"));
  await back.reads();
  assert.deepEqual([counts(f, "Sable"), failures(f, "Sable")], [{ "codex read": 1 }, 1]);
  [entry] = await woke(f);
  assert.deepEqual([entry!.important, entry!.summary],
    [false, "Sable: Asked for a turn through Codex. The Codex program ended with a failure. The chat looked at its inbox."]);
});

test("a wake whose program ends without a failure stays as it was", slow, async t => {
  const { f, codex, join } = await desk(t, "process.exit(0);");
  const { id } = await join("Sable", codexHello("sable"));
  await tell(f, id, "One");
  await codex.ran(1);
  await settle(300);
  assert.deepEqual([counts(f, "Sable"), failures(f, "Sable")], [{ "codex asked": 1 }, 0]);
  const [entry] = await woke(f);
  assert.deepEqual([entry!.important, entry!.summary], [false, "Sable: Asked for a turn through Codex. The chat has not looked at its inbox yet."]);
});

test("a wake whose program is killed from elsewhere counts as failed", slow, async t => {
  const folder = mkdtempSync(path(tmpdir(), "ar-pid-")), file = path(folder, "pid");
  const { f, codex, join } = await desk(t, `if (process.argv[3]) {
    require("node:fs").writeFileSync(${JSON.stringify(file)}, process.pid + "\\n");
    setInterval(() => {}, 1000);
  }`);
  const pid = () => { try { return Number(/^(\d+)\n$/.exec(readFileSync(file, "utf8"))?.[1] ?? 0); } catch { return 0; } };
  t.after(() => {
    if (pid() && alive(pid())) process.kill(pid(), "SIGKILL");
    rmSync(folder, { recursive: true, force: true });
  });
  const { id } = await join("Sable", codexHello("sable"));
  await tell(f, id, "One");
  await codex.ran(1);
  await until(pid, "the number of the stand-in", 20_000);
  assert.equal(failures(f, "Sable"), 0);
  process.kill(pid(), "SIGTERM");
  await until(() => failures(f, "Sable") === 1, "the failure");
  assert.deepEqual(counts(f, "Sable"), { "codex asked": 1 });
});

// A stand-in that runs until it is told to end with a failure, and no longer than 30 seconds.
function untilTold(t: Parameters<typeof fakeCodex>[0]) {
  const folder = mkdtempSync(path(tmpdir(), "ar-told-")), file = path(folder, "end");
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return { fail: () => writeFileSync(file, ""), body: `if (process.argv[3]) {
    setInterval(() => { if (require("node:fs").existsSync(${JSON.stringify(file)})) process.exit(1); }, 20);
    setTimeout(() => process.exit(1), 30_000);
  }` };
}
// Another connection that keeps the service from writing.
function lockOf(t: Parameters<typeof fakeCodex>[0], f: Service) {
  const db = new DatabaseSync(path(f.stateDirectory, "tasks.sqlite"));
  t.after(() => { if (db.isOpen) db.close(); });
  return { take: () => db.exec("BEGIN IMMEDIATE"), release: () => db.exec("ROLLBACK") };
}

test("a failure after the chat has looked is kept too", slow, async t => {
  const told = untilTold(t);
  const { f, codex, join } = await desk(t, told.body);
  const { who, id } = await join("Sable", codexHello("sable"));
  await tell(f, id, "One");
  await codex.ran(1);
  await who.reads();
  assert.deepEqual([counts(f, "Sable"), failures(f, "Sable")], [{ "codex read": 1 }, 0]);
  told.fail();
  await until(() => failures(f, "Sable") === 1, "the failure", 20_000);
  assert.deepEqual(counts(f, "Sable"), { "codex read": 1 });
});

test("a failure that cannot be stored leaves the wake counted and the service running", slow, async t => {
  const told = untilTold(t);
  const { f, codex, join } = await desk(t, told.body);
  const { who, id } = await join("Sable", codexHello("sable"));
  await tell(f, id, "One");
  await codex.ran(1);
  const lock = lockOf(t, f);
  lock.take();
  told.fail();
  // The service tries to write for three seconds, and nothing else runs here meanwhile.
  let last = performance.now(), longest = 0;
  await until(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; return longest > 2_000; }, "the try to write", 20_000);
  lock.release();
  await settle(100);
  assert.deepEqual([counts(f, "Sable"), failures(f, "Sable"), reported(f, "Sable").wakes!.lastHour], [{ "codex asked": 1 }, 0, 1]);
  await who.reads();
  assert.deepEqual(counts(f, "Sable"), { "codex read": 1 });
});

test("a program that cannot start, while that cannot be stored, leaves the wake counted until it can", slow, async t => {
  const { f, codex, join } = await desk(t);
  const missing = path(f.stateDirectory, "no-such-program");
  f.setup.codex = missing;
  await f.restart();
  const { who, id } = await join("Sable", codexHello("sable"));
  // A chat that was just active is woken later, by a timer, so no request of the page is open then.
  await who.reads();
  await tell(f, id, "One");
  const lock = lockOf(t, f), { spawn } = processes;
  t.after(() => { processes.spawn = spawn; syncBuiltinESMExports(); });
  // The wake is stored already when the program is started, and that it did not start comes
  // before anything else that waits.
  // Nothing but the missing program is ever started here.
  let tries = 0;
  processes.spawn = (() => {
    tries++;
    if (tries === 1) { lock.take(); setImmediate(lock.release); }
    return spawn(missing, [], { stdio: "ignore", env: {} });
  }) as typeof spawn;
  syncBuiltinESMExports();
  assert.equal(tries, 0);
  const before = performance.now();
  quiet(f);
  await until(() => tries === 1, "the start");
  await settle(100);
  // It did try to write, for the three seconds that the store waits for a lock.
  assert.ok(performance.now() - before > 2_000);
  assert.deepEqual([counts(f, "Sable"), reported(f, "Sable").wakes!.lastHour], [{ "codex asked": 1 }, 1]);
  assert.match(wayOf(f, "Sable").reason!, /could not be started/);
  // It is stored a minute later, and from then on this is like any program that did not start.
  f.time.advance(minute);
  await settle(100);
  assert.deepEqual([counts(f, "Sable"), reported(f, "Sable").wakes!.lastHour, tries], [{ "codex refused": 1 }, 0, 1]);
  f.settled("the refused wake");
  f.time.advance(8 * minute);
  await settle(100);
  assert.equal(tries, 1);
  f.time.advance(minute);
  await until(() => tries === 2, "the next try");
  await codex.ran(0);
});

test("a store that cannot be read right after a program did not start loses no later try", slow, async t => {
  shortLockWait(t);
  const { f, join } = await desk(t);
  f.setup.codex = path(f.stateDirectory, "no-such-program");
  // Locks the store at the first look at the clock after the refused wake is in it.
  let locked = 0;
  const { clock } = f.setup, look = { now: () => false };
  f.setup.clock = () => {
    if (!locked && look.now()) {
      locked++;
      db.exec("BEGIN EXCLUSIVE");
      setImmediate(() => db.exec("ROLLBACK"));
    }
    return clock!();
  };
  const db = new DatabaseSync(path(f.stateDirectory, "tasks.sqlite"));
  t.after(() => { if (db.isOpen) db.close(); });
  await f.restart();
  const { who, id } = await join("Sable", codexHello("sable"));
  await who.reads();
  await tell(f, id, "One");
  const refusals = db.prepare("SELECT COUNT(*) AS count FROM dash_wakes WHERE outcome='refused'");
  look.now = () => refusals.get()!.count === 1;
  quiet(f);
  await until(() => locked === 1, "the lock");
  await settle(100);
  assert.deepEqual(counts(f, "Sable"), { "codex refused": 1 });
  f.time.advance(11 * minute);
  await until(() => counts(f, "Sable")["codex refused"] === 2, "the next try");
});

test("a store that cannot be read when a timer looks does not end the service, and it looks again", slow, async t => {
  shortLockWait(t);
  const { f, codex, join } = await desk(t);
  const { who, id } = await join("Sable", codexHello("sable"));
  await who.reads();
  await tell(f, id, "One");
  const db = new DatabaseSync(path(f.stateDirectory, "tasks.sqlite"));
  t.after(() => { if (db.isOpen) db.close(); });
  db.exec("BEGIN EXCLUSIVE");
  // The timers of a test run in this call, so a fault in one fails the test here.
  try { quiet(f); } finally { db.exec("ROLLBACK"); }
  await codex.ran(0);
  f.time.advance(minute);
  await codex.ran(1);
});

// Until it is called again, no refused wake can be stored.
function keepRefusedOut(t: Parameters<typeof fakeCodex>[0], f: Service) {
  const db = new DatabaseSync(path(f.stateDirectory, "tasks.sqlite"));
  t.after(() => { if (db.isOpen) db.close(); });
  db.exec("CREATE TRIGGER broken BEFORE UPDATE OF outcome ON dash_wakes WHEN NEW.outcome='refused' BEGIN SELECT RAISE(ABORT, 'no'); END");
  return () => { db.exec("DROP TRIGGER broken"); db.close(); };
}

test("a place that comes free late goes to the next agent at once", slow, async t => {
  const { f, join } = await desk(t);
  f.setup.codex = path(f.stateDirectory, "no-such-program");
  await f.restart();
  const quill = await writer(f);
  const sable = await join("Sable", codexHello("sable"));
  const iris = await join("Iris", listenHello, "reviewer");
  quiet(f);
  await act(f, { kind: "wake_total", perHour: 1 });
  const again = keepRefusedOut(t, f);
  await quill.writes(sable.id, "One");
  await until(() => counts(f, "Sable")["codex asked"], "the wake");
  // One wait is shorter than the minute until the next try.
  f.time.advance(minute / 2);
  const open = watch(iris.who);
  await settle();
  await quill.writes(iris.id, "Two");
  await settle(100);
  assert.deepEqual([open.done, counts(f, "Sable"), counts(f, "Iris")], [false, { "codex asked": 1 }, { "listen refused": 1 }]);
  again();
  f.time.advance(minute / 2);
  await until(() => open.done, "the wake of the other one");
  assert.deepEqual([(await open.answer()).end, counts(f, "Sable")], ["waiting", { "codex refused": 1 }]);
});

test("nothing is tried again after the service has stopped", slow, async t => {
  const { f, join } = await desk(t);
  f.setup.codex = path(f.stateDirectory, "no-such-program");
  await f.restart();
  const { id } = await join("Sable", codexHello("sable"));
  keepRefusedOut(t, f);
  await tell(f, id, "One");
  await until(() => /could not be started/.test(wayOf(f, "Sable").reason ?? ""), "the failed start");
  let left = -1;
  await f.restart(() => { f.time.advance(2 * minute); left = f.time.pending; });
  assert.equal(left, 0);
});

test("a wake that paid for a look is not taken back later", () => {
  const db = new DatabaseSync(":memory:");
  db.function("dash_matches", { varargs: true }, () => 1);
  db.exec("CREATE TABLE dash_sessions (session TEXT PRIMARY KEY, name TEXT)");
  const store = openWakeStore(db);
  const wake = (at: number, text: string) => store.add({ agent: "s", route: "codex", outcome: "asked", reason: null, at }, [text]);
  const first = wake(1, "a");
  store.pay("s", first, [], 2);
  assert.deepEqual([store.refuse(first, "No."), store.lastHour("s", 3)], [false, 1]);
  const second = wake(4, "b");
  assert.deepEqual([store.refuse(second, "No."), store.refuse(second, "No."), store.lastHour("s", 5)], [true, false, 1]);
  // Nor one that the chat has answered.
  const third = wake(6, "c");
  store.read("s");
  assert.deepEqual([store.refuse(third, "No."), store.lastHour("s", 7)], [false, 2]);
  db.close();
});

test("a store from before failures were kept opens, and its wakes stay as they were", () => {
  const db = new DatabaseSync(":memory:");
  db.function("dash_matches", { varargs: true }, () => 1);
  db.exec(`CREATE TABLE dash_sessions (session TEXT PRIMARY KEY, name TEXT);
    INSERT INTO dash_sessions VALUES ('s', 'Sable');
    CREATE TABLE dash_wakes (seq INTEGER PRIMARY KEY, agent TEXT NOT NULL, at INTEGER NOT NULL, day TEXT NOT NULL, route TEXT NOT NULL,
      outcome TEXT NOT NULL, reason TEXT);
    INSERT INTO dash_wakes VALUES (1, 's', 1, '2026-12-24', 'codex', 'refused', 'No.'), (2, 's', 2, '2026-12-24', 'codex', 'asked', NULL)`);
  const store = openWakeStore(db);
  const row = { day: "2026-12-24", route: "codex", count: 1 };
  assert.deepEqual(store.days("s"), [{ ...row, outcome: "asked" }, { ...row, outcome: "refused" }]);
  // A refused wake never left, so it keeps its own reason.
  for (const seq of [1, 2]) store.fail(seq);
  assert.deepEqual(store.days("s"), [{ ...row, outcome: "asked", failed: 1 }, { ...row, outcome: "refused" }]);
  assert.match(store.history({}).entries[1]!.summary, /No wake-up through Codex\. No\.$/);
  db.close();
});

test("a Codex chat is woken through Codex also while it listens or waits without a handover", slow, async t => {
  const { f, codex, join } = await desk(t);
  const { who, id } = await join("Sable", codexHello("sable"));
  const open = watch(who, { again: true });
  await settle();
  quiet(f);
  await tell(f, id, "One");
  await codex.ran(1);
  assert.deepEqual([open.done, counts(f, "Sable")], [false, { "codex asked": 1 }]);
});

test("a Codex chat in a turn collects no notices", slow, async t => {
  const { f, codex, join } = await desk(t);
  const { who, id } = await join("Sable", codexHello("sable"));
  await tell(f, id, "First");
  await codex.ran(1);
  for (let count = 0; count < 35; count++) {
    await who.reads();
    await tell(f, id, `Text ${count}`);
    f.time.advance(1_500);
  }
  await codex.ran(1);
  f.time.advance(18_499);
  await codex.ran(1);
  // Nothing else happens. The service looks again by itself.
  f.time.advance(1);
  await codex.ran(2);
  assert.deepEqual(counts(f, "Sable"), { "codex asked": 1, "codex read": 1, "inbox read": 34 });
});

test("a key that names a second Codex chat does not have that one woken", slow, async t => {
  const { f, codex, join } = await desk(t);
  const { who, id } = await join("Sable", codexHello("own"));
  await who.leave();
  const back = await chat(f, who.identity, codexHello("private"));
  await tell(f, id, "One");
  await codex.ran(0);
  assert.match(wayOf(f, "Sable").reason!, /named another chat before/);
  assert.deepEqual(counts(f, "Sable"), { "codex refused": 1 });
  await back.leave();
  await chat(f, who.identity, codexHello("own"));
  await codex.ran(1);
  assert.deepEqual(codex.threads(), [threadId("own")]);
});

test("a chat that listens hears of one text twice at most", slow, async t => {
  const { f, join } = await desk(t);
  const { who, id } = await join("Sable", listenHello);
  await tell(f, id, "One");
  for (let count = 0; count < 2; count++) assert.equal((await watch(who, { again: true }).answer()).end, "waiting");
  const open = watch(who, { again: true });
  await settle();
  assert.equal(open.done, false);
  assert.deepEqual(counts(f, "Sable"), { "listen asked": 2 });
  // A new text is news.
  await tell(f, id, "Two");
  assert.equal((await open.answer()).end, "waiting");
});

test("the waking of a managed guest cannot be set", slow, async t => {
  const f = await assembled(t);
  const running = await guest(t, f, fakeProvider(t).binary);
  const agentId = await grant(f, await running.registered());
  const { message } = refused(await f.submit({ kind: "wake", agentId, enabled: true, perHour: 5 }), "invalid") as { message?: string };
  if (message !== undefined) assert.match(message, /managed guest/);
  assert.deepEqual([reported(f, "Neon").wake, reported(f, "Neon").reach], [null, null]);
});

test("a Codex chat that leaves before its quiet time is over leaves no timer that fires again and again", slow, async t => {
  const { f, codex, join } = await desk(t);
  const { who, id } = await join("Sable", codexHello("sable"));
  // It called just now, so the service plans to look again in 20 seconds.
  await who.call("agents");
  await tell(f, id, "One");
  await settle();
  await who.leave();
  await settle();
  const { timers } = f.time, set = timers.set;
  t.after(() => { timers.set = set; });
  let planned = 0;
  timers.set = (run, ms) => { if (ms <= 1) planned++; return set(run, ms); };
  f.time.advance(20_000);
  f.time.advance(1_000);
  assert.equal(planned, 0);
  timers.set = set;
  // It is woken all the same when it is back.
  await codex.ran(0);
  await chat(f, who.identity, codexHello("sable"));
  await codex.ran(1);
});
