// What the operator writes on another computer of his wakes a chat past the limits on
// wakes only so often in an hour (#64). Those uses are shared with the restarts of
// chains. Simulated connectors and a stand-in for the Codex program. No real client.
import assert from "node:assert/strict";
import { chmodSync, copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { WakeTotal } from "../dashboard/src/contracts.js";
import { chatName } from "../src/dashboard/text/chat-frames.js";
import { Identity } from "../src/wire.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { joins, openRoutes, sleeps, waits, write } from "./ar12-machines-kit.js";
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
  assert.deepEqual([away.agent("Iris").textsWaiting, away.agent("Iris").textsFromOwn], [1, 1]);
  assert.equal(spent(away), 3);
  const { entries } = await away.history("?search=your+other+computers");
  assert.ok(entries.some(item => /^Iris: No wake-up through Codex\. It had 1 wake-up .* Your messages from your other computers have lifted limits here as often as you allow/.test(item.summary)),
    JSON.stringify(entries));
  // For what he writes on this page nothing has changed, and it takes the other along.
  // Later, so that its wake still fills both limits when there is room for one from there.
  away.time.advance(10 * minute);
  const here = away.time.clock();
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
  // The clock stands still while the program starts. The use of "Two" ends some seconds later.
  await there.ran(5);
  assert.ok(away.time.clock() < here + hour, "the limits still held");
  assert.notEqual(roomAt(away), null);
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

test("a message that restarts chains on the last use of the hour still wakes past a limit", withCodex, async t => {
  const there = fakeCodex(t);
  const { host, away, iris, irisThere } = await own(t, { away: there.program });
  const moss = await joins(away, "Moss", "builder");
  await openRoutes(away);
  await act(away, { kind: "chain", limit: 1 });
  await act(away, { kind: "own_restarts", perHour: 1 });
  quiet(away);
  assert.equal((await write(moss, iris.id, "Question")).error, undefined);
  await there.ran(1);
  await iris.call("inbox");
  assert.equal((await write(iris, moss.id, "Answer")).error, "chain_ended");
  quiet(away);
  await act(away, { kind: "wake", agentId: iris.id, enabled: true, perHour: 1 });
  await tell(host, irisThere, "Both");
  await there.ran(2);
  assert.equal(away.view().chains!.ended.length, 0);
  assert.notEqual(roomAt(away), null);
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
  line = await open(f, other);
  await line.inTime({ mark: first.mark });
  line.state();
  await line.inTime({ mark: first.mark });
  // Only now, because the clock went on until here and a wait ends after 45 seconds.
  at = watch(moss);
  await settle();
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
  line = await open(f, other);
  await line.inTime({ mark: first.mark });
  line.state({ out: [...go].map(id => ({ id, want: "go" })) });
  await line.inTime({ mark: first.mark });
  await until(() => f.app.messages.waitingFromOwn(f.agent("Moss").id).length === 1, "the text to be open");
  at = watch(moss);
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
  sleeps([f], 48 * hour - 10 * minute);
  assert.equal(roomAt(f), null);
  const line = await open(f, other);
  await line.inTime({ mark: first.mark });
  line.state({ out: [...go].map(id => ({ id, want: "go" })) });
  await line.inTime({ mark: first.mark });
  await until(() => f.app.messages.waitingFromOwn(id).length === 1, "his message to be open");
  // An agent below the limit, then in the last seconds a message past it, which clears what is old.
  at = watch(who);
  await settle();
  assert.equal((await write(iris, id, "Below")).error, undefined);
  assert.equal((await at.answer()).end, "waiting");
  f.time.advance(f.view().messages.find(item => item.text === "His")!.at + 48 * hour - 3_000 - f.time.clock());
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

test("without a limit on the number one message still wakes past a limit only once", slow, async t => {
  const { f, line, who, says } = await atLimit(t);
  await act(f, { kind: "own_restarts", perHour: null });
  let at = watch(who);
  await settle();
  says(line, "His");
  assert.equal((await at.answer()).end, "waiting");
  assert.equal(spent(f), 2);
  // It is still unread, and the chat listens again.
  at = watch(who);
  await settle(150);
  assert.deepEqual([at.done, spent(f), stateOf(f, "His").state], [false, 2, "queued"]);
  const wait = who.start("wait", { ms: 1_000 });
  await settle(100);
  f.time.advance(1_001);
  assert.deepEqual([(await wait.answer()).texts, spent(f)], [[], 2]);
  // Another one can.
  says(line, "Another");
  assert.equal((await at.answer()).end, "waiting");
  assert.equal(spent(f), 3);
});

test("a message that woke its chat below the limit and was not read wakes nobody past it", slow, async t => {
  const { f, line, iris, who, id, says } = await atLimit(t);
  await act(f, { kind: "own_restarts", perHour: 1 });
  await act(f, { kind: "wake_total", perHour: 2 });
  let at = watch(who);
  await settle();
  says(line, "His");
  assert.equal((await at.answer()).end, "waiting");
  assert.deepEqual([spent(f), roomAt(f)], [2, null]);
  at = watch(who);
  await settle();
  assert.equal((await write(iris, id, "Of an agent")).error, undefined);
  await settle(150);
  assert.deepEqual([at.done, spent(f), roomAt(f)], [false, 2, null]);
});

test("after the number was lowered only the newest of the counted messages may still wake", slow, async t => {
  for (const [before, whole] of [[15, false], [null, false], [15, true]] as const) {
    const { f, line, iris, who, name, go } = await atLimit(t);
    await act(f, { kind: "chain", limit: 1 });
    await act(f, { kind: "own_restarts", perHour: before });
    // Three that restarted a chain while the chat did not listen.
    const ids: string[] = [];
    const says = (text: string) => {
      go.add(ids[ids.push(line.ownText(name, text)) - 1]!);
      line.state({ out: [...go].map(id => ({ id, want: "go" })) });
    };
    const wren = await joins(f, "Wren", "builder");
    await openRoutes(f);
    for (const n of [1, 2, 3]) {
      assert.equal((await write(wren, iris.id, `Question ${n}`)).error, undefined);
      // One look in ten minutes at the limit.
      f.time.advance(10 * minute);
      await iris.call("inbox");
      assert.equal((await write(iris, wren.id, `Answer ${n}`)).error, "chain_ended");
      says(`His ${n}`);
      await until(() => !f.view().chains!.ended.length, "the restart");
    }
    await act(f, { kind: "wake_total", perHour: 1 });
    await act(f, { kind: "own_restarts", perHour: 1 });
    // Without the newest the two older ones may not, although each was counted in this hour.
    if (!whole) go.delete(ids.pop()!);
    line.state({ out: [...go].map(id => ({ id, want: "go" })) });
    await until(() => f.app.messages.waitingFromOwn(f.agent("Moss").id).length === ids.length, "what waits");
    const wakes = spent(f);
    const at = watch(who);
    await settle(150);
    assert.deepEqual([at.done, spent(f)], [whole, wakes + Number(whole)]);
  }
});

test("his message from there gets no place before others when little room is left", slow, async t => {
  const { f, line, iris, who, name, go } = await atLimit(t);
  await act(f, { kind: "own_restarts", perHour: 1 });
  const other = await chat(f, new Identity(), listenHello);
  const wren = await f.start(other, "Wren", "builder");
  f.time.advance(hour + minute);
  for (const agent of ["Moss", "Wren", "Iris"]) await act(f, { kind: "session", agentId: f.agent(agent).id, durationMs: 8 * hour, confirmed: false });
  await act(f, { kind: "wake_all", enabled: false });
  assert.equal((await write(iris, wren, "Of an agent, and older")).error, undefined);
  f.time.advance(1_000);
  go.add(line.ownText(name, "His"));
  line.state({ out: [...go].map(id => ({ id, want: "go" })) });
  await until(() => f.app.messages.waitingFromOwn(f.agent("Moss").id).length === 1, "his message");
  const [at, his] = [watch(other), watch(who)];
  await settle();
  // One wake is left. The older one gets it, and his has to pass the limit after it.
  await act(f, { kind: "wake_all", enabled: true });
  assert.equal((await at.answer()).end, "waiting");
  assert.equal((await his.answer()).end, "waiting");
  assert.equal(spent(f), 2);
  assert.notEqual(roomAt(f), null);
});

test("one that waits wakes as soon as the use for a restart of chains has left the hour", slow, async t => {
  const { f, line, iris, who, id, says } = await atLimit(t);
  await act(f, { kind: "chain", limit: 1 });
  await act(f, { kind: "own_restarts", perHour: 1 });
  // Read past a limit, his first one would move the time of its use.
  await act(f, { kind: "wake_total", perHour: 30 });
  const wren = await joins(f, "Wren", "builder");
  await openRoutes(f);
  assert.equal((await write(wren, iris.id, "Question")).error, undefined);
  f.time.advance(10 * minute);
  await iris.call("inbox");
  assert.equal((await write(iris, wren.id, "Answer")).error, "chain_ended");
  // It restarts the chain while nobody listens, so it uses the one of this hour without a wake.
  // A minute before and after it nothing else counts, because the end of a wake or of a text that
  // was read makes the service look again too.
  f.time.advance(minute);
  says(line, "His first");
  await until(() => !f.view().chains!.ended.length, "the restart");
  const room = roomAt(f)!;
  assert.equal(room, f.time.clock() + hour);
  f.time.advance(minute);
  assert.deepEqual(await who.reads(), ["His first"]);
  // A later wake, so that the limit of the workspace holds also when there is room again.
  f.time.advance(20 * minute);
  const here = watch(who);
  await settle();
  await tell(f, id, "From this page");
  assert.equal((await here.answer()).end, "waiting");
  assert.deepEqual(await who.reads(), ["From this page"]);
  await act(f, { kind: "wake_total", perHour: 1 });
  says(line, "His second");
  await until(() => f.app.messages.waitingFromOwn(id).length === 1, "what waits");
  f.time.advance(room - f.time.clock() - 10_000);
  const wakes = spent(f);
  const at = watch(who);
  await settle(150);
  assert.deepEqual([at.done, roomAt(f)], [false, room]);
  // Nothing else happens then. The end of that use alone lets it through.
  f.time.advance(10_000);
  assert.equal((await at.answer()).end, "waiting");
  assert.deepEqual(await who.reads(), ["His second"]);
  assert.equal(spent(f), wakes + 1);
  assert.equal(roomAt(f), room + hour);
});

test("nothing runs between the question whether a message may lift a limit and its use", slow, async t => {
  // Every question and every use, with the run of code that it was in. A run ends when
  // something that waits for a promise can go on.
  const events: { run: number; use: boolean; message: string }[] = [];
  let run = 0, inRun = false;
  const note = (use: boolean, message: string) => {
    if (!inRun) {
      run++;
      inRun = true;
      queueMicrotask(() => { inRun = false; });
    }
    events.push({ run, use, message });
  };
  const { prepare } = DatabaseSync.prototype;
  t.after(() => { DatabaseSync.prototype.prepare = prepare; });
  DatabaseSync.prototype.prepare = function (sql: string) {
    const statement = prepare.call(this, sql);
    if (/SELECT 1 FROM dash_own_lifts/.test(sql)) {
      const get = statement.get.bind(statement);
      statement.get = ((message: string) => { note(false, message); return get(message); }) as typeof statement.get;
    }
    if (/INSERT INTO dash_own_lifts/.test(sql)) {
      const add = statement.run.bind(statement);
      statement.run = ((message: string, at: number, woke: number) => { if (woke) note(true, message); return add(message, at, woke); }) as typeof statement.run;
    }
    return statement;
  };
  const { f, line, iris, name, who, id, go } = await atLimit(t);
  await act(f, { kind: "own_restarts", perHour: 2 });
  await act(f, { kind: "chain", limit: 1 });
  // Four chats with a message each, two with a wait and one with a listen, and one that looks.
  const chats = [{ who, id, name }];
  for (const agent of ["Wren", "Sable", "Flint"]) {
    const next = await chat(f, new Identity(), listenHello);
    const session = await f.start(next, agent, "builder");
    chats.push({ who: next, id: session, name: chatName(session, f.view().own ? f.view().machines.find(item => !item.host)!.id : "") });
  }
  await openRoutes(f);
  const ids = chats.map(item => line.ownText(item.name, `For ${item.id}`));
  line.state({ out: ids.map(id => ({ id, want: "hold" })) });
  await until(() => f.view().messages.filter(item => item.text.startsWith("For ")).length === 4, "all four");
  const open = [chats[0]!.who.start("wait", { ms: 45_000 }), chats[1]!.who.start("wait", { ms: 45_000 }), watch(chats[2]!.who)];
  await settle();
  // All at once: the four are let go, one looks, a chain is stopped, and the number goes down.
  assert.equal((await write(iris, chats[0]!.id, "Question")).error, undefined);
  for (const id of ids) go.add(id);
  line.state({ out: [...go].map(id => ({ id, want: "go" })) });
  await Promise.all([chats[3]!.who.reads(), act(f, { kind: "own_restarts", perHour: 1 }), write(iris, chats[1]!.id, "Another")]);
  await settle(300);
  assert.ok(open.filter(item => item.done).length <= 2);
  const uses = events.flatMap((event, at) => event.use ? [at] : []);
  assert.ok(uses.length >= 1 && uses.length <= 2, String(uses.length));
  for (const at of uses) {
    const { run, message } = events[at]!;
    // The question of the way that it took, and that of the use itself.
    const asked = events.slice(0, at).filter(item => item.run === run && !item.use && item.message === message);
    assert.ok(asked.length >= 2, JSON.stringify(events.slice(0, at + 1)));
    const since = events.slice(events.indexOf(asked[0]!), at);
    assert.equal(since.some(item => item.use), false);
  }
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

for (const late of [false, true]) test(`a Codex program that could not be started leaves his message its one use, and takes no second${
  late ? ", also when that could not be stored at first" : ""}`, withCodex, async t => {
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
  const db = new DatabaseSync(join(away.stateDirectory, "tasks.sqlite"));
  t.after(() => { if (db.isOpen) db.close(); });
  if (late) db.exec("CREATE TRIGGER broken BEFORE UPDATE OF woke ON dash_own_lifts WHEN NEW.woke=0 BEGIN SELECT RAISE(ABORT, 'no'); END");
  await tell(host, irisThere, "His");
  await until(() => /could not be started/.test(wayOf(away, "Iris").yours?.reason ?? ""), "the failed start");
  if (late) {
    // The page shows the refused wake at once. Only the use is still missing.
    await settle(100);
    away.settled("the failed start");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM dash_own_lifts WHERE woke=1").get()!.count, 1);
    db.exec("DROP TRIGGER broken");
  }
  db.close();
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

test("a failed Codex start that is stored only after the chat has looked gives his message no second use", withCodex, async t => {
  const { host, away, iris, irisThere } = await own(t, { away: join(dirname(fakeCodex(t).program), "missing") });
  await act(away, { kind: "own_restarts", perHour: 1 });
  await act(away, { kind: "wake_total", perHour: 1 });
  const moss = await chat(away, new Identity(), listenHello);
  const id = await away.start(moss, "Moss", "builder");
  const first = watch(moss);
  await settle();
  await tell(away, id, "The one wake of this hour");
  assert.equal((await first.answer()).end, "waiting");
  quiet(away);
  const db = new DatabaseSync(join(away.stateDirectory, "tasks.sqlite"));
  t.after(() => { if (db.isOpen) db.close(); });
  db.exec("CREATE TRIGGER broken BEFORE UPDATE OF outcome ON dash_wakes WHEN NEW.outcome='refused' BEGIN SELECT RAISE(ABORT, 'no'); END");
  await tell(host, irisThere, "His");
  await until(() => /could not be started/.test(wayOf(away, "Iris").yours?.reason ?? ""), "the failed start");
  assert.deepEqual(await iris.reads(), ["His"]);
  db.exec("DROP TRIGGER broken");
  away.time.advance(2 * minute);
  await settle(100);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM dash_own_lifts WHERE woke=1").get()!.count, 1);
  assert.equal(spent(away), 2);
});

test("a failed Codex start and the wake after it are one use, so a second message still has the other", withCodex, async t => {
  const codex = fakeCodex(t);
  const program = join(dirname(codex.program), "later");
  const { host, away, iris, irisThere } = await own(t, { away: program });
  await act(away, { kind: "own_restarts", perHour: 2 });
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
  copyFileSync(codex.program, program);
  chmodSync(program, 0o700);
  for (let n = 0; n < 40 && !codex.runs().length; n++) {
    for (const f of [host, away]) f.time.advance(20_000);
    await settle(30);
  }
  await codex.ran(1);
  assert.equal(roomAt(away), null);
  assert.deepEqual(await iris.reads(), ["His"]);
  quiet(away);
  await tell(host, irisThere, "Another");
  await codex.ran(2);
  assert.notEqual(roomAt(away), null);
});

test("the reason of a limit names the next use only for a message that can still have one", slow, async t => {
  const { f, line, iris, who, id, says } = await atLimit(t);
  await act(f, { kind: "own_restarts", perHour: 1 });
  let at = watch(who);
  await settle();
  says(line, "His");
  assert.equal((await at.answer()).end, "waiting");
  assert.notEqual(roomAt(f), null);
  const had = () => f.view().messages.filter(item => item.hadWake).map(item => item.text);
  assert.deepEqual(had(), ["His"]);
  // It has had its use and is still unread. A text of an agent is refused beside it.
  const wait = who.start("wait", { ms: 1_000 });
  await settle();
  assert.equal((await write(iris, id, "Of an agent")).error, undefined);
  await settle(150);
  f.time.advance(1_001);
  assert.deepEqual((await wait.answer()).texts, []);
  at = watch(who);
  await settle();
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  t.after(() => db.close());
  const refusals = () => db.prepare("SELECT reason FROM dash_wakes WHERE agent = ? AND outcome = 'refused' ORDER BY rowid").all(id).map(row => String(row.reason));
  assert.equal(refusals().length, 1, JSON.stringify(refusals()));
  assert.doesNotMatch(refusals()[0]!, /other computers/);
  says(line, "Another of his");
  await waits(f, "Another of his");
  await settle(150);
  assert.match(refusals().at(-1)!, /The next one can at/);
  assert.deepEqual(had(), ["His"]);
  assert.equal(at.done, false);
});
