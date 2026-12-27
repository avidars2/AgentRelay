// News of transfers beside messages, as the wakes would see both (AR7). The real store of news, the real wakes and their limits.
// Doubles: the chats, which listen or do not, and the messages but for one test. The whole way is in ar7-news-told.test.ts.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { longestHoldMs } from "../src/dashboard/messages/index.js";
import { openNews, type NewsEvent } from "../src/dashboard/transfer/news.js";
import { joinNews } from "../src/dashboard/transfer/news-wake.js";
import { createWakes } from "../src/dashboard/wake/index.js";
import { TaskService } from "../src/task-service.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { chat, settle, tell } from "./ar12-text-kit.js";
import { writer } from "./ar12-wake-kit.js";

const minute = 60_000, hour = 60 * minute;
type WakeOptions = Parameters<typeof createWakes>[0];
type Text = { id: string; agent: string; at: number; from: "agent" | "operator" | "own" };

function setup(t: TestContext) {
  const db = new DatabaseSync(":memory:"), clock = { now: 1_700_000_000_000 }, tasks = new TaskService(db, () => clock.now);
  // What the wakes need of the other parts for their history. Nobody asks for it here.
  db.exec("CREATE TABLE dash_sessions (session TEXT PRIMARY KEY, name TEXT)");
  db.function("dash_matches", { varargs: true }, () => 1);
  const grant = (key: string) => String(tasks.operator({ op: "grant", fingerprint: key.padEnd(32, "0"), role: "builder", ttlMs: 100 * hour }).session);
  const sable = grant("a"), moss = grant("b"), news = openNews(db);
  let texts: Text[] = [], number = 0;
  const heard = new Set<() => void>(), open = (agent: string, ...from: Text["from"][]) => texts.filter(text => text.agent === agent && !held.has(agent) && (!from.length || from.includes(text.from))).map(({ id }) => id);
  // What stops a chat, and which chats listen.
  const held = new Set<string>(), deaf = new Set<string>(), wakes: string[] = [];
  const messages: Parameters<typeof joinNews>[0]["messages"] = {
    waitingFor: agent => open(agent), waitingFromOperator: agent => open(agent, "operator"), waitingFromOwn: agent => open(agent, "own"),
    waiting: () => { const counts = new Map<string, number>(); for (const { agent } of texts) if (!held.has(agent)) counts.set(agent, (counts.get(agent) ?? 0) + 1); return counts; },
    read: id => { const text = texts.find(text => text.id === id); return text ? { id, sender: "quill", kind: "message", text: "x", at: text.at, taskId: null, replyTo: null, ackRequested: false } as unknown as ReturnType<Parameters<typeof joinNews>[0]["messages"]["read"]> : null; },
    onChange(listener) { heard.add(listener); return () => { heard.delete(listener); }; }
  };
  const source = joinNews({ messages, news, clock: () => clock.now, isHeld: agent => held.has(agent) });
  const timers = { set: () => 0, clear() {} };
  let service!: ReturnType<typeof createWakes>;
  function start() {
    service = createWakes({
      db, clock: () => clock.now, timers, messages: source, transport: { onWaiting: () => () => {} }, kinds: { of: () => "client" }, nameOf: () => null, changed() {},
      stopOf: agent => held.has(agent) ? { code: "paused", reason: "Paused." } : null,
      own: { mayWake: () => null, hasWoken: () => false, woken: () => new Set<string>(), lift: () => false, notWoken: () => false, roomAt: () => null },
      chats: () => ({
        chats: () => new Map([sable, moss].map(agent => [agent, { route: "claude-code", listening: true, shared: false, contested: false, thread: null, unsettled: null, calledAt: null, version: null }])),
        // The open listen of a chat ends when the wakes say so, and it listens again at once.
        prod(agent: string) { if (deaf.has(agent)) return false; if (service.tell(agent, false)) wakes.push(agent); return true; },
        hand: () => false, workplaces: () => [], anyToWake: () => true, unsettledUntil: () => null, mayReturnUntil: () => 0
      }) as unknown as ReturnType<WakeOptions["chats"]>
    });
  }
  start();
  t.after(() => { service.close(); db.close(); });
  return {
    db, clock, tasks, sable, moss, news, held, deaf, wakes, source,
    get service() { return service; },
    restart() { service.close(); start(); service.review(); return settle(1); },
    async add(more: Partial<NewsEvent> = {}) {
      const event: NewsEvent = { chat: sable, machine: "laptop", id: crypto.randomUUID(), direction: "in", state: "arrived", reason: null, path: "/Users/me/in/1", files: 1, bytes: 1, ...more };
      assert.equal(news.add(event, clock.now), true);
      await settle(1);
      return event.id;
    },
    async write(agent = sable, from: Text["from"] = "agent") {
      const id = `m-${++number}`;
      texts.push({ id, agent, at: clock.now, from });
      for (const listener of heard) listener();
      await settle(1);
      return id;
    },
    // A look at the inbox, as text/clients.ts makes it: what the wakes allow, and told only after the answer.
    async look(agent = sable) {
      const look = service.look(agent), lines = news.untold(agent, 100).lines.map(({ id }) => id).filter(id => look.takes(id)), mine = open(agent).filter(id => look.takes(id));
      look.count([...lines, ...mine]);
      news.told(agent, lines, clock.now);
      texts = texts.filter(({ id }) => !mine.includes(id));
      service.read(agent);
      await settle(1);
      return [lines.length, mine.length];
    },
    pass(ms: number) { clock.now += ms; service.review(); return settle(1); },
    rows: () => db.prepare("SELECT agent, outcome FROM dash_wakes ORDER BY seq").all().map(row => String(row.outcome))
  };
}

test("many small transfers and a message share one wake-up, a quiet line wakes nobody, and a line in place of an older one wakes once more", async t => {
  const f = setup(t);
  await f.add({ state: "failed", begun: true });
  await f.add({ direction: "out", state: "allowed" });
  assert.deepEqual([f.wakes, f.source.waitingFor(f.sable), [...f.source.waiting()]], [[], [], []]);
  const id = await f.add({ direction: "out", state: "asked" });
  assert.deepEqual(f.wakes, [f.sable]);
  for (let count = 0; count < 5; count++) await f.add();
  await f.write();
  // A chat that listens is woken again for each new one, as with messages. One that did not listen meanwhile is woken once for all.
  const before = f.wakes.length;
  assert.deepEqual(await f.look(), [8, 1]);
  f.deaf.add(f.sable);
  for (let count = 0; count < 5; count++) await f.add();
  await f.write();
  f.deaf.clear();
  await f.pass(1);
  await f.pass(minute);
  assert.equal(f.wakes.length, before + 1);
  assert.deepEqual(await f.look(), [5, 1]);
  // The same transfer has ended now, so the chat is woken for that.
  await f.add({ id, direction: "out" });
  assert.equal(f.wakes.length, before + 2);
  // One that ended while its older line waited, and the chat had been woken for that one.
  const next = await f.add({ direction: "out", state: "asked" });
  await f.add({ id: next, direction: "out", state: "refused", reason: "refused" });
  assert.equal(f.wakes.length, before + 4);
  assert.deepEqual(await f.look(), [2, 0]);
  assert.deepEqual(f.source.waitingFor(f.sable), []);
});

test("a line that was handed in an answer and is then replaced by newer news is a new one: not handed, not told, loud, and it wakes once more", async t => {
  const f = setup(t), id = await f.add({ direction: "out", state: "asked" }), mark = () => f.db.prepare("SELECT handed, told FROM dash_transfer_news WHERE id=?").get(id)!;
  assert.deepEqual(f.wakes, [f.sable]);
  // The chat read "asked" in an answer, so the line is handed. The next call of the chat has not come yet.
  f.news.handed(f.sable, f.news.untold(f.sable, 10).lines.map(line => line.id), f.clock.now);
  assert.notEqual(mark().handed, null);
  assert.deepEqual([f.news.waking(0, f.sable), f.news.loud(f.sable)], [[], 1]);
  await f.add({ id, direction: "out", state: "arrived" });
  assert.deepEqual([mark().handed, mark().told, f.news.loud(f.sable), f.news.waking(0, f.sable).length], [null, null, 1, 1]);
  assert.deepEqual(f.wakes, [f.sable, f.sable]);
});

test("forty arrivals in an hour wake a chat at most as often as its limit allows, also over a restart, and the total holds too", async t => {
  const f = setup(t);
  for (let count = 0; count < 40; count++) {
    await f.add();
    await f.look();
    if (count === 20) await f.restart();
    await f.pass(minute);
  }
  assert.equal(f.wakes.length, 30);
  f.service.setAll(true);
  f.service.setTotal(31);
  for (let count = 0; count < 3; count++) { await f.add({ chat: f.moss }); await f.restart(); }
  // The workspace had 31 in this hour: these 30, and one look that got more at the limit. So there is no room for the other chat.
  assert.equal(f.service.waking().total.lastHour, 31);
  assert.ok(!f.wakes.includes(f.moss));
  // An hour later there is one wake-up for all that waits.
  await f.pass(hour);
  assert.deepEqual([f.wakes.filter(agent => agent === f.moss).length, f.news.loud(f.moss)], [1, 3]);
});

test("news never counts as from the operator, so it passes no limit, and a message of his takes it along", async t => {
  const f = setup(t);
  f.service.set(f.sable, { enabled: true, perHour: 1 });
  await f.add();
  await f.look();
  assert.equal(f.wakes.length, 1);
  await f.add();
  await f.add({ direction: "out", state: "refused", reason: "refused" });
  assert.deepEqual([f.wakes.length, f.source.waitingFromOperator(f.sable), f.source.waitingFromOwn(f.sable), f.source.waitingFor(f.sable).length], [1, [], [], 2]);
  const mine = await f.write(f.sable, "operator"), own = await f.write(f.sable, "own");
  assert.deepEqual([f.source.waitingFromOperator(f.sable), f.source.waitingFromOwn(f.sable)], [[mine], [own]]);
  assert.equal(f.wakes.length, 2);
  assert.deepEqual(await f.look(), [2, 2]);
});

test("news older than 48 hours wakes nobody, not for the first time and not again, and stays for the inbox", async t => {
  const f = setup(t);
  await f.add();
  assert.equal(f.wakes.length, 1);
  await f.pass(longestHoldMs - 1);
  assert.equal(f.source.waitingFor(f.sable).length, 1);
  // A wake for another chat is what makes the wakes forget.
  await f.pass(2);
  await f.add({ chat: f.moss });
  await f.look(f.moss);
  await f.pass(minute);
  await f.restart();
  assert.deepEqual([f.wakes, f.source.waitingFor(f.sable), f.news.loud(f.sable)], [[f.sable, f.moss], [], 1]);
  f.held.add(f.sable);
  await f.add();
  await f.pass(longestHoldMs);
  f.held.clear();
  await f.pass(1);
  assert.deepEqual([f.wakes.length, f.news.untold(f.sable, 9).lines.length], [2, 2]);
});

test("while something stops a chat its news is stored and wakes nobody, after that it wakes once, and a revoked chat has none", async t => {
  const f = setup(t);
  f.held.add(f.sable);
  for (let count = 0; count < 3; count++) await f.add();
  await f.pass(minute);
  // As with messages that something holds: it does not even count as a refused wake-up.
  assert.deepEqual([f.wakes, f.rows(), f.source.waitingFor(f.sable), [...f.source.waiting()], f.news.loud(f.sable)], [[], [], [], [], 3]);
  f.held.clear();
  await f.pass(1);
  await f.pass(minute);
  assert.deepEqual([f.wakes, f.rows()], [[f.sable], ["asked"]]);
  f.held.add(f.moss);
  await f.add({ chat: f.moss });
  f.tasks.operator({ op: "revoke", session: f.moss });
  f.news.sweep(f.clock.now);
  f.held.clear();
  await f.pass(minute);
  assert.deepEqual([f.wakes, f.news.loud(f.moss), f.source.waitingFor(f.moss)], [[f.sable], 0, []]);
});

test("beside the real messages: oldest first over both, each keeps its order, and without news nothing more is asked", { timeout: 60_000 }, async t => {
  const f = await assembled(t), quill = await writer(f), who = await chat(f), sable = await f.start(who, "Sable", "builder", { durationMs: 8 * hour });
  const iris = await f.start(await chat(f), "Iris", "reviewer", { durationMs: 8 * hour }), { messages, tasks } = f.app, { db } = tasks as unknown as { db: DatabaseSync };
  const news = openNews(db), held = new Set<string>(), source = joinNews({ messages, news, clock: f.time.clock, isHeld: agent => held.has(agent) });
  let asked = 0;
  const count = (work: () => unknown) => { const { prepare } = db; asked = 0; db.prepare = (...what) => { asked++; return prepare.apply(db, what); }; try { work(); } finally { db.prepare = prepare; } return asked; };
  await quill.writes(sable, "One");
  for (const name of ["waiting", "waitingFor", "waitingFromOperator", "waitingFromOwn"] as const) {
    assert.deepEqual(source[name](sable), messages[name](sable));
    assert.equal(count(() => source[name](sable)), count(() => messages[name](sable)), name);
  }
  let changes = 0;
  const stop = source.onChange(() => { changes++; }), line = (chat: string) => { news.add({ chat, machine: "laptop", id: crypto.randomUUID(), direction: "in", state: "arrived", reason: null }, f.time.clock()); f.time.advance(1_000); };
  f.time.advance(1_000);
  line(sable);
  line(iris);
  await tell(f, sable, "Two");
  f.time.advance(1_000);
  line(sable);
  await settle();
  const [one, two] = messages.waitingFor(sable), all = source.waitingFor(sable);
  assert.deepEqual([all[0], all[2], all.length, all.filter(id => /^t-\d+$/.test(id)).length], [one, two, 4, 2]);
  assert.deepEqual([all[1], all[3]], news.untold(sable, 9).lines.map(({ id }) => id));
  assert.deepEqual([[...source.waiting()], source.waitingFromOperator(sable), source.waitingFromOwn(sable)], [[[sable, 4], [iris, 1]], [two], []]);
  held.add(sable);
  assert.deepEqual([source.waitingFor(sable), [...source.waiting()]], [[one, two], [[sable, 2], [iris, 1]]]);
  held.clear();
  // Her look at the inbox takes the news along. What comes after it is newer than what Iris has.
  assert.deepEqual(await who.reads(), ["One", "Two"]);
  assert.deepEqual([...source.waiting()], [[iris, 1]]);
  line(sable);
  assert.deepEqual([...source.waiting()], [[iris, 1], [sable, 1]]);
  assert.ok(changes >= 2);
  stop();
  await settle();
  const then = changes;
  line(sable);
  await quill.writes(sable, "Three");
  await settle();
  assert.equal(changes, then);
});
