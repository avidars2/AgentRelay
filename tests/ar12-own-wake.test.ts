// What the operator writes on another computer of his wakes a chat past the limits on
// wakes only so often in an hour (#64). Those uses are shared with the restarts of
// chains. Simulated connectors and a stand-in for the Codex program. No real client.
import assert from "node:assert/strict";
import { chmodSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { WakeTotal } from "../dashboard/src/contracts.js";
import { chatName } from "../src/dashboard/text/chat-frames.js";
import { Identity } from "../src/wire.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { joins, meanwhile, openRoutes, waits, write } from "./ar12-machines-kit.js";
import { own } from "./ar12-own-kit.js";
import { marked, open } from "./ar12-own-liar-kit.js";
import { chat, settle, stateOf, tell, type Service } from "./ar12-text-kit.js";
import { fakeCodex, listenHello, quiet, watch, wayOf } from "./ar12-wake-kit.js";

const slow = { timeout: 60_000 };
const withCodex = { ...slow, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" };
const act = async (f: Service, body: { kind: string; [field: string]: unknown }) => confirmed(await f.submit(body));
const spent = (f: Service) => (f.view() as unknown as { waking: { total: WakeTotal } }).waking.total.lastHour;
const roomAt = (f: Service) => f.view().own!.roomAt;

test("his message from the other computer wakes past both limits so often in an hour, then it waits and the page says why", withCodex, async t => {
  const there = fakeCodex(t);
  const { host, away, iris, irisThere } = await own(t, { away: there.program });
  await act(away, { kind: "wake_total", perHour: 1 });
  await act(away, { kind: "wake", agentId: iris.id, enabled: true, perHour: 1 });
  await act(away, { kind: "own_restarts", perHour: 2 });
  const reads = async () => { const texts = await iris.reads(); quiet(away); return texts; };
  quiet(away);
  // Below the limits a message from there is like any other, and uses nothing up.
  await tell(host, irisThere, "Below");
  await there.ran(1);
  assert.deepEqual(await reads(), ["Below"]);
  for (const [n, text] of ["One", "Two"].entries()) {
    assert.equal(roomAt(away), null);
    await tell(host, irisThere, text);
    await there.ran(n + 2);
    assert.deepEqual(await reads(), [text]);
  }
  assert.equal(roomAt(away)! > away.time.clock() + 50 * minute, true);
  away.settled("the last use of the hour");
  await tell(host, irisThere, "Three");
  await waits(away, "Three");
  await there.ran(3);
  assert.equal(spent(away), 3);
  const { entries } = await away.history("?search=your+other+computers");
  assert.ok(entries.some(item => /^Iris: No wake through Codex\. It had 1 wake .* Your messages from your other computers have lifted limits here as often as you allow/.test(item.summary)),
    JSON.stringify(entries));
  // For what he writes on this page nothing has changed, and it takes the other along.
  assert.equal(wayOf(away, "Iris").yours!.way, "wakes");
  await tell(away, iris.id, "From this page");
  await there.ran(4);
  assert.deepEqual(await reads(), ["Three", "From this page"]);
  // When there is room again, one that waits wakes by itself, although the limits still hold.
  await tell(host, irisThere, "Four");
  await waits(away, "Four");
  await there.ran(4);
  away.time.advance(roomAt(away)! - away.time.clock());
  assert.equal(wayOf(away, "Iris").way, "on request");
  await meanwhile([host, away], () => there.runs().length > 4, "the wake");
  await there.ran(5);
});

test("a message that restarts chains and wakes past a limit uses one, not two", withCodex, async t => {
  const there = fakeCodex(t);
  const { host, away, iris, irisThere } = await own(t, { away: there.program });
  const moss = await joins(away, "Moss", "builder");
  await openRoutes(away);
  await act(away, { kind: "chain", limit: 1 });
  await act(away, { kind: "own_restarts", perHour: 2 });
  let runs = 0;
  const stop = async (n: number) => {
    quiet(away);
    assert.equal((await write(moss, iris.id, `Question ${n}`)).error, undefined);
    await there.ran(++runs);
    await iris.call("inbox");
    assert.equal((await write(iris, moss.id, `Answer ${n}`)).error, "chain_ended");
    assert.equal(away.view().chains!.ended.length, 1);
    quiet(away);
  };
  await stop(1);
  await act(away, { kind: "wake", agentId: iris.id, enabled: true, perHour: 1 });
  await tell(host, irisThere, "Both");
  await there.ran(++runs);
  assert.equal(away.view().chains!.ended.length, 0);
  assert.equal(roomAt(away), null);
  // The second one of the hour is still there, and a wake alone uses it.
  await iris.reads();
  quiet(away);
  await tell(host, irisThere, "A wake");
  await there.ran(++runs);
  assert.notEqual(roomAt(away), null);
  await iris.reads();
  // Then neither is left.
  await act(away, { kind: "chain_resume" });
  await act(away, { kind: "wake", agentId: iris.id, enabled: true, perHour: 30 });
  await stop(2);
  await act(away, { kind: "wake", agentId: iris.id, enabled: true, perHour: 1 });
  await tell(host, irisThere, "Neither");
  await waits(away, "Neither");
  await there.ran(runs);
  assert.equal(away.view().chains!.ended.length, 1);
});

// Moss on one honest service, at the limit of the workspace, and a computer that says
// what the test wants.
async function atLimit(t: TestContext, hello: object = listenHello) {
  const { f, other, line, iris } = await marked(t);
  await act(f, { kind: "wake_total", perHour: 1 });
  const who = await chat(f, new Identity(), hello);
  const id = await f.start(who, "Moss", "builder", { durationMs: 8 * hour });
  await openRoutes(f);
  const name = chatName(id, other.id);
  const first = watch(who);
  await settle();
  await tell(f, id, "The one wake of this hour");
  assert.equal((await first.answer()).end, "waiting");
  await who.reads();
  assert.equal(spent(f), 1);
  const go = new Set<string>();
  const says = (from: typeof line, text: string) => {
    go.add(from.ownText(name, text));
    from.state({ out: [...go].slice(-60).map(id => ({ id, want: "go" })) });
  };
  return { f, other, line, iris, who, id, name, go, says };
}

test("a new workspace takes fifteen in an hour, also over a restart of the service, and no limit takes any number", slow, async t => {
  const { f, other, line: first, who, says, go } = await atLimit(t);
  let line = first, moss = who, at = watch(moss);
  await settle();
  const woken = async (text: string) => {
    says(line, text);
    assert.equal((await at.answer()).end, "waiting", text);
    assert.deepEqual(await moss.reads(), [text]);
    at = watch(moss);
    await settle();
  };
  for (let n = 1; n <= 10; n++) await woken(`Text ${n}`);
  await f.restart();
  moss = await chat(f, who.identity, listenHello);
  at = watch(moss);
  line = await open(f, other);
  await line.inTime({ mark: first.mark });
  line.state();
  await line.inTime({ mark: first.mark });
  for (let n = 11; n <= 15; n++) await woken(`Text ${n}`);
  assert.equal(spent(f), 16);
  says(line, "Text 16");
  await until(() => f.view().messages.some(item => item.text === "Text 16"), "the text");
  await settle(150);
  assert.equal(at.done, false);
  assert.equal(stateOf(f, "Text 16").state, "queued");
  assert.equal(spent(f), 16);
  // Also after another start nothing is forgotten.
  await f.restart();
  moss = await chat(f, who.identity, listenHello);
  at = watch(moss);
  line = await open(f, other);
  await line.inTime({ mark: first.mark });
  line.state({ out: [...go].map(id => ({ id, want: "go" })) });
  await line.inTime({ mark: first.mark });
  await until(() => f.app.messages.waitingFromOwn(f.agent("Moss").id).length === 1, "the text to be open");
  await settle(150);
  assert.equal(at.done, false);
  // A higher number counts at once, and so does no limit.
  await act(f, { kind: "own_restarts", perHour: 16 });
  assert.equal((await at.answer()).end, "waiting");
  assert.deepEqual(await moss.reads(), ["Text 16"]);
  at = watch(moss);
  await settle();
  says(line, "Text 17");
  await settle(100);
  assert.equal(at.done, false);
  await act(f, { kind: "own_restarts", perHour: null });
  assert.equal(roomAt(f), null);
  assert.equal((await at.answer()).end, "waiting");
  assert.deepEqual(await moss.reads(), ["Text 17"]);
  at = watch(moss);
  await settle();
  for (let n = 18; n <= 25; n++) await woken(`Text ${n}`);
  refused(await f.submit({ kind: "own_restarts", perHour: 121 }), "invalid");
});

for (const way of ["listen", "wait", "inbox"] as const) {
  test(`a lying own computer gets no more than its number out of a chat that calls ${way}, whatever it sends`, slow, async t => {
    const { f, line, name, who, id } = await atLimit(t);
    await act(f, { kind: "own_restarts", perHour: 3 });
    // Once in the time of the test at most.
    await act(f, { kind: "inbox_hold", minutes: 60 });
    // The chat goes on as fast as it can.
    let over = false;
    const took: string[] = [];
    const runs = (async () => {
      while (!over) {
        if (way === "inbox") took.push(...await who.reads());
        else {
          const open = way === "listen" ? watch(who) : who.start("wait", { ms: 45_000 });
          await until(() => open.done || over, "the call");
          if (!open.done) return void await who.call("stop");
          const { texts } = await open.answer();
          took.push(...way === "listen" ? await who.reads() : texts!.map(item => item.text));
        }
        await settle(5);
      }
    })();
    const ids: string[] = [];
    const state = (want: "go" | "hold", from = 0) => line.state({ out: ids.slice(from).map(id => ({ id, want })) });
    for (let n = 1; n <= 12; n++) {
      ids.push(line.ownText(name, `Lie ${n}`));
      // The same name again, held and let go, and older ones taken back.
      line.ownText(name, `Lie ${n}`, { id: ids.at(-1) });
      state(n % 3 ? "go" : "hold");
      state("go", n % 4 ? 0 : Math.max(0, ids.length - 2));
      await settle(20);
    }
    state("go", Math.max(0, ids.length - 5));
    await settle(200);
    // The wake of before, three more, and for inbox the one look that every chat has at a limit.
    assert.equal(spent(f), 1 + 3 + (way === "inbox" ? 1 : 0), JSON.stringify(took));
    assert.notEqual(roomAt(f), null);
    over = true;
    await runs;
    assert.ok(id);
  });
}

test("one message of his pays for one call only, also when others stand before it", slow, async t => {
  const { f, line, says, iris, who, id } = await atLimit(t);
  const wren = await joins(f, "Wren", "reviewer");
  for (let n = 1; n <= 12; n++) assert.equal((await write(n % 2 ? iris : wren, id, `Agent ${n}`)).error, undefined);
  says(line, "His");
  await until(() => f.app.messages.waitingFromOwn(id).length === 1, "his message");
  // Ten at most in one answer, the oldest first.
  assert.equal((await who.call("wait", { ms: 1_000 })).texts!.length, 10);
  assert.equal(spent(f), 2);
  const second = who.start("wait", { ms: 1_000 });
  await settle(100);
  assert.equal(second.done, false);
  f.time.advance(1_001);
  const { texts, reason } = await second.answer();
  assert.deepEqual([texts, spent(f)], [[], 2]);
  assert.match(reason!, /the wakes of this hour are used up/);
});

test("a message that woke past a limit does not do it again as long as it can wait, which is up to 48 hours", slow, async t => {
  const { f, other, line: first, iris, who, id, says, go } = await atLimit(t);
  for (const agentId of [id, iris.id]) await act(f, { kind: "session", agentId, durationMs: 168 * hour, confirmed: false });
  await act(f, { kind: "text_wait", hours: 48, failing: 0 });
  // It wakes, and the chat does not read it.
  let at = watch(who);
  await settle();
  says(first, "His");
  assert.equal((await at.answer()).end, "waiting");
  assert.equal(spent(f), 2);
  f.time.advance(48 * hour - 10 * minute);
  assert.equal(roomAt(f), null);
  const line = await open(f, other);
  await line.inTime({ mark: first.mark });
  line.state({ out: [...go].map(id => ({ id, want: "go" })) });
  await line.inTime({ mark: first.mark });
  await until(() => f.app.messages.waitingFromOwn(id).length === 1, "his message to be open");
  // An agent below the limit, then a message past it, which clears what is old.
  at = watch(who);
  await settle();
  assert.equal((await write(iris, id, "Below")).error, undefined);
  assert.equal((await at.answer()).end, "waiting");
  at = watch(who);
  await settle();
  says(line, "Past");
  assert.equal((await at.answer()).end, "waiting");
  assert.deepEqual([spent(f), roomAt(f)], [2, null]);
  const wait = who.start("wait", { ms: 1_000 });
  await settle(100);
  assert.equal(wait.done, false);
  f.time.advance(1_001);
  assert.deepEqual([(await wait.answer()).texts, spent(f)], [[], 2]);
  assert.equal(stateOf(f, "His").state, "queued");
});

test("while agents work without the operator, his messages from there get no more wakes than the number", slow, async t => {
  const { f, line, who, says } = await atLimit(t);
  await act(f, { kind: "own_restarts", perHour: 1 });
  await act(f, { kind: "unattended", hours: 24 });
  const until24 = f.view().chains!.unattended!.until;
  let at = watch(who);
  await settle();
  says(line, "One");
  assert.equal((await at.answer()).end, "waiting");
  assert.deepEqual(await who.reads(), ["One"]);
  const used = roomAt(f);
  assert.notEqual(used, null);
  at = watch(who);
  await settle();
  says(line, "Two");
  await waits(f, "Two");
  await settle(150);
  assert.deepEqual([at.done, spent(f), f.view().chains!.unattended!.until], [false, 2, until24]);
  // Neither a new window nor its end gives another one.
  for (const hours of [12, null]) {
    await act(f, { kind: "unattended", hours });
    await settle(100);
    assert.deepEqual([at.done, spent(f), roomAt(f)], [false, 2, used]);
  }
});

test("a Codex program that could not be started leaves his message its one use, and takes no second", withCodex, async t => {
  const codex = fakeCodex(t);
  const program = join(dirname(codex.program), "later");
  const { host, away, irisThere } = await own(t, { away: program });
  await act(away, { kind: "own_restarts", perHour: 1 });
  await act(away, { kind: "wake_total", perHour: 1 });
  const moss = await chat(away, new Identity(), listenHello);
  const id = await away.start(moss, "Moss", "builder");
  const first = watch(moss);
  await settle();
  await tell(away, id, "The one wake of this hour");
  assert.equal((await first.answer()).end, "waiting");
  quiet(away);
  await tell(host, irisThere, "His");
  await until(() => /could not be started/.test(wayOf(away, "Iris").yours?.reason ?? ""), "the failed start");
  const used = roomAt(away);
  assert.notEqual(used, null);
  assert.equal(spent(away), 1);
  // It is there now. The service looks again after ten minutes.
  copyFileSync(codex.program, program);
  chmodSync(program, 0o700);
  for (let n = 0; n < 40 && !codex.runs().length; n++) {
    for (const f of [host, away]) f.time.advance(20_000);
    await settle(30);
  }
  await codex.ran(1);
  // The same use, at its new time.
  assert.ok(roomAt(away)! > used!);
  await tell(host, irisThere, "Another");
  await codex.ran(1);
});
