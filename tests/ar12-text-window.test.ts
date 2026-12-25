// "Let them work until": some hours in which no chain of texts between agents is
// stopped. The rules are in docs/ar12/frames.md. Simulated chats only, no model.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createMessageProvider, TextRefused, type TextTransport, type TransportEvent } from "../src/dashboard/messages/index.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { across, becomes, cut, freeze, lied, meanwhile, write } from "./ar12-machines-kit.js";
import { pair, settle, type Chat, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 90_000 };
const work = (f: Service, hours: unknown, extra: object = {}) => f.submit({ kind: "unattended", hours, ...extra });
const end = (f: Service) => f.view().chains!.unattended!.until;
const long = async (f: Service, ...agents: string[]) => {
  for (const agentId of agents) confirmed(await f.submit({ kind: "session", agentId, durationMs: 168 * hour, confirmed: false }));
};

// Every text is taken and confirmed at once, on a clock of its own.
function provider(db = new DatabaseSync(":memory:"), frozen = false, now = 1_000) {
  let tellIt: (event: TransportEvent) => void = () => {};
  let count = 0;
  const time = { now };
  const transport: TextTransport = {
    refusal: () => null, senderRefusal: () => null, freeze() {},
    subscribe(listener) { tellIt = listener; return () => {}; },
    submit() {
      const request = `r${++count}`;
      tellIt({ type: "outcome", request, state: "delivered", reply: null });
      return { state: "submitted", request };
    }
  };
  const messages = createMessageProvider({ db, transport, frozen, primary: () => null, clock: () => time.now });
  let step = Number(messages.count());
  const say = (sender: string, reader: string) => {
    try {
      messages.write({ operationId: `o${++step}`, sender, kind: "coordination", to: { kind: "agent", id: reader }, text: "On we go",
        taskId: null, replyTo: null, ackRequested: false }, () => [reader]);
      return null;
    } catch (error) {
      if (error instanceof TextRefused) return error.refusal;
      throw error;
    }
  };
  // Both answer each other until one is refused.
  function volley(a: string, b: string, most: number) {
    for (let texts = 0; texts < most; texts++) {
      const stop = texts % 2 ? say(b, a) : say(a, b);
      if (stop) return [texts, stop];
    }
    return [most, null];
  }
  return { db, time, messages, say, volley, window: () => messages.chains().unattended!.until };
}

test("in a window no chain is stopped, but the texts of one agent still are", () => {
  const { messages, volley, say, window, time } = provider();
  messages.setTextLimit("chain", 10);
  messages.setTextLimit("perAgent", 60);
  assert.deepEqual(volley("iris", "sable", 40), [10, "chain_ended"]);
  messages.letWork(2);
  assert.equal(window(), time.now + 2 * hour);
  // What was stopped goes on, and all counts start again, as after "Let them go on".
  assert.deepEqual(messages.chains().ended, []);
  assert.deepEqual(volley("iris", "sable", 500), [120, "write_limit"]);
  assert.deepEqual(messages.chains().ended.map(item => item.limit), ["perAgent"]);
  // A text of the operator starts the counts again, and the window goes on.
  messages.letGoOn();
  assert.equal(say("iris", "sable"), null);
  assert.equal(window(), time.now + 2 * hour);
  messages.close();
});

test("the start of a window also sets back how many texts an agent wrote to the operator", () => {
  const { messages, say } = provider();
  messages.setTextLimit("perAgent", 3);
  const answers = () => Array.from({ length: 4 }, () => say("iris", "operator"));
  assert.deepEqual(answers(), [null, null, null, "write_limit"]);
  messages.letWork(1);
  assert.deepEqual(messages.chains().ended, []);
  assert.deepEqual(answers(), [null, null, null, "write_limit"]);
  // A new end does the same. The end of the window gives nobody more.
  messages.letWork(2);
  assert.deepEqual(answers(), [null, null, null, "write_limit"]);
  messages.letWork(null);
  assert.equal(say("iris", "operator"), "write_limit");
  messages.close();
});

test("after a window each chain has its whole limit again, and what each agent wrote goes on counting", () => {
  for (const early of [true, false]) {
    const { messages, volley, say, window, time } = provider();
    messages.setTextLimit("chain", 10);
    messages.letWork(1);
    assert.deepEqual(volley("iris", "sable", 80), [80, null]);
    assert.deepEqual(volley("moss", "wren", 80), [80, null]);
    if (early) messages.letWork(null);
    else {
      time.now += hour - 1;
      assert.equal(say("iris", "sable"), null);
      time.now += 1;
    }
    assert.equal(window(), null);
    // Not all at once: each chain counts from here.
    assert.deepEqual(volley("sable", "iris", 40), [10, "chain_ended"]);
    assert.deepEqual(volley("wren", "moss", 40), [10, "chain_ended"]);
    // 40 or 41 texts in the window, 5 since, and 200 in all.
    messages.setTextLimit("chain", 500);
    let more = 0;
    while (!say("iris", "sable")) more++;
    assert.equal(more, 200 - 45 - (early ? 0 : 1));
    messages.close();
  }
});

test("whoever asks first after a window, nobody hears of its depths", () => {
  // Both go into frames for another machine, before any text is written here.
  for (const ask of [(m: ReturnType<typeof provider>["messages"]) => m.heardBy(["iris", "sable"]).depth, (m: ReturnType<typeof provider>["messages"]) => m.depthOf("m-30")]) {
    const { messages, volley, time } = provider();
    messages.letWork(1);
    assert.deepEqual(volley("iris", "sable", 80), [80, null]);
    assert.ok(ask(messages) >= 30);
    time.now += hour;
    assert.equal(ask(messages), 0);
    messages.close();
  }
});

test("a window is stored with its end, and one that ended while the service was down is over", () => {
  const first = provider();
  first.messages.setTextLimit("chain", 2);
  first.messages.letWork(3);
  assert.deepEqual(first.volley("iris", "sable", 20), [20, null]);
  first.messages.close();
  const next = provider(first.db);
  next.time.now += 3 * hour - 1;
  assert.equal(next.window(), 1_000 + 3 * hour);
  assert.deepEqual(next.volley("iris", "sable", 20), [20, null]);
  next.messages.close();
  const last = provider(first.db);
  last.time.now += 3 * hour;
  assert.equal(last.window(), null);
  assert.deepEqual(last.volley("iris", "sable", 20), [2, "chain_ended"]);
  last.messages.close();
  // A crash between the freeze and the end of the window.
  provider(first.db).messages.letWork(3);
  assert.equal(provider(first.db, true).window(), null);
  assert.equal(provider(first.db).window(), null);
});

test("a window that was over once stays over when the clock is set back, seen by the view or by a start", () => {
  const over = 1_000 + 3 * hour, back = 1_000 + hour;
  for (const sees of ["view", "start"]) {
    const first = provider();
    first.messages.setTextLimit("chain", 2);
    first.messages.letWork(2);
    if (sees === "view") {
      first.time.now = over;
      assert.equal(first.window(), null);
    }
    first.messages.close();
    if (sees === "start") provider(first.db, false, over).messages.close();
    // No agent wrote anything meanwhile.
    const next = provider(first.db, false, back);
    assert.equal(next.window(), null, sees);
    assert.deepEqual(next.volley("iris", "sable", 20), [2, "chain_ended"]);
    next.messages.close();
  }
});

test("a depth that was asked for just before the end does not count after it", () => {
  const { messages, volley, time } = provider();
  messages.letWork(1);
  assert.deepEqual(volley("iris", "sable", 80), [80, null]);
  time.now += hour - 1;
  const heard = messages.heardBy(["iris"]);
  assert.ok(heard.depth >= 79);
  time.now += 1;
  const { id } = messages.write({ operationId: "late", sender: "moss", kind: "coordination", to: { kind: "agent", id: "wren" }, text: "From there",
    taskId: null, replyTo: null, ackRequested: false }, () => ["wren"], { ageMs: 0, heard, reported: 0 });
  assert.equal(messages.depthOf(id), 1);
  messages.close();
});

test("only the operator starts it, for whole hours up to 24, and no chat sees it", slow, async t => {
  const { f, line, iris, malloryId, mallory, irisName } = await lied(t);
  for (const hours of [0, -1, 25, 1.5, "2", undefined]) refused(await work(f, hours), "invalid");
  refused(await work(f, 2, { policyVersion: f.view().policyVersion - 1 }), "stale");
  for (const call of ["unattended", "letWork"]) assert.equal((await iris.call(call, { hours: 2 })).error, "invalid");
  const peer = await f.peer();
  await f.start(peer, "Sable", "builder");
  assert.ok((await peer.call({ op: "unattended", opId: "w1", hours: 2 })).error);
  line.tell({ op: "unattended", hours: 2 });
  line.state({ unattended: 2 });
  await settle();
  assert.equal(end(f), null);
  const at = f.view().now;
  const { summary } = confirmed(await work(f, 24));
  assert.equal(summary, "Agents may write to each other without the limit of a chain for 24 hours. All counts start again.");
  assert.equal(end(f), at + 24 * hour);
  // None of these says anything of it: calls of a chat, frames to the other machine.
  line.text(mallory, irisName, "A text");
  await until(() => f.view().messages.length === 1, "the text");
  await write(iris, malloryId, "An answer");
  for (const call of ["agents", "inbox", "hello"]) await iris.call(call, call === "hello" ? { client: "codex" } : {});
  await until(() => line.asked().length === 1, "the answer");
  // The role prompt and the reminder are words of the operator, and the default prompt says "until".
  const seen = JSON.stringify([iris.frames, line.frames], (key, value) => key === "prompt" || key === "reminder" ? undefined : value);
  assert.doesNotMatch(seen, /unattended|window|until/i);
  const { entries } = await f.history("?search=without+the+limit");
  assert.deepEqual(entries.map(item => [item.action, item.actor, item.category]), [["unattended", "operator", "authority"]]);
});

test("the page hears of the end by itself, the operator can end it early, and a freeze ends it", slow, async t => {
  const { f, sable, sableId, iris, irisId } = await pair(t);
  await long(f, sableId, irisId);
  const seen: (number | null)[] = [];
  t.after(f.app.state.onDelta((_, view) => { seen.push(view.chains!.unattended!.until); }));
  confirmed(await work(f, 2));
  const first = end(f)!;
  f.time.advance(hour);
  // From now on, not on top of what is left.
  confirmed(await work(f, 2));
  assert.equal(end(f), first + hour);
  f.time.advance(2 * hour);
  assert.equal(seen.at(-1), null);
  f.settled("the end of a window");
  confirmed(await work(f, 5));
  // Ending works from any view, like every stop.
  confirmed(await work(f, null, { policyVersion: 1 }));
  assert.equal(end(f), null);
  confirmed(await work(f, null));
  confirmed(await work(f, 5));
  await freeze(f, true);
  assert.equal(end(f), null);
  refused(await work(f, 5), "frozen");
  await freeze(f, false);
  assert.equal(end(f), null);
  // Pausing one agent does not end it, and its rules hold in the window.
  confirmed(await work(f, 5));
  confirmed(await f.submit({ kind: "chain", limit: 1 }));
  confirmed(await f.submit({ kind: "pause", agentId: sableId, paused: true }));
  assert.equal((await write(sable, irisId, "Paused")).error, "paused");
  confirmed(await f.submit({ kind: "pause", agentId: sableId, paused: false }));
  confirmed(await f.submit({ kind: "route", from: "reviewer", to: "builder", tier: null }));
  assert.equal((await write(iris, sableId, "No route")).error, "no_route");
  for (let at = 0; at < 10; at++) assert.equal((await write(sable, irisId, `Text ${at}`)).error, undefined);
  assert.equal((await write(sable, irisId, "No place")).error, "reader_full");
  assert.equal(f.view().textWait!.hours, 2);
  const until5 = end(f);
  await f.restart();
  assert.equal(end(f), until5);
});

test("a window that was not stored changes nothing", slow, async t => {
  const { f, sable, irisId } = await pair(t);
  confirmed(await f.submit({ kind: "write_limit", limit: 1 }));
  await write(sable, irisId, "One");
  for (const hours of [3, null]) {
    const before = end(f);
    assert.throws(() => f.app.tasks.batch(() => {
      f.app.messages.letWork(hours);
      throw Error("rolled back");
    }), /rolled back/);
    f.app.state.invalidate();
    assert.equal(end(f), before);
    assert.equal((await write(sable, irisId, "Two")).error, "write_limit");
    confirmed(await work(f, 3));
    await write(sable, irisId, "One again");
  }
});

// Texts to and fro between two machines, until one is not taken.
async function toAndFro(t: Awaited<ReturnType<typeof across>>, count: number, name: string) {
  const { host, away, sable, iris, irisThere, sableThere } = t;
  for (let at = 0; at < count; at++) {
    const [from, to, writer, reader, id] = at % 2 ? [away, host, iris, sable, sableThere] as const : [host, away, sable, iris, irisThere] as const;
    const text = `${name} ${at}`;
    const { error } = await write(writer as Chat, id, text);
    if (error) return [at, error];
    const state = () => from.view().messages.find(item => item.text === text)?.deliveries[0];
    await until(() => state()?.state === "failed" || to.view().messages.some(item => item.text === text), text);
    if (state()?.state === "failed") return [at, /in a row without the operator there/.exec(state()!.reason!)?.[0]];
    await (reader as Chat).reads();
    await becomes(from, text, "delivered");
  }
  return [count, null];
}

test("the window of one machine lifts only its own limit, and with one on each no chain between them ends", slow, async t => {
  const both = await across(t);
  const { host, away } = both;
  for (const f of [host, away]) confirmed(await f.submit({ kind: "chain", limit: 4 }));
  confirmed(await work(host, 2));
  assert.deepEqual([typeof end(host), end(away)], ["number", null]);
  // The other machine still ends it, for its own chat and for one that writes to it.
  assert.deepEqual(await toAndFro(both, 20, "One window"), [4, "in a row without the operator there"]);
  assert.deepEqual([host.view().chains!.ended.length, away.view().chains!.ended.length], [0, 1]);
  confirmed(await work(away, 2));
  assert.deepEqual(await toAndFro(both, 14, "Two windows"), [14, null]);
  // Only one ends. The chain is long, so that machine takes no more of it.
  confirmed(await work(away, null));
  assert.deepEqual(await toAndFro(both, 20, "One again"), [0, "in a row without the operator there"]);
});

test("a message that waits here past the end of a window does not carry a chain past the limit of the other machine", slow, async t => {
  const both = await across(t);
  const { host, away, awayId, sable, irisThere } = both;
  for (const f of [host, away]) confirmed(await f.submit({ kind: "chain", limit: 4 }));
  confirmed(await work(host, 1));
  assert.deepEqual(await toAndFro(both, 4, "In the window"), [4, null]);
  await cut(host, away, awayId);
  assert.equal((await write(sable, irisThere, "Past the end")).error, undefined);
  assert.equal(host.view().messages.find(item => item.text === "Past the end")!.deliveries[0]!.state, "queued");
  confirmed(await work(host, null));
  // It leaves as the first of a new chain, but the other machine knows what it sent there.
  await meanwhile([host, away], () => /in a row without the operator there/.test(host.view().messages.find(item => item.text === "Past the end")!.deliveries[0]!.reason ?? ""), "the refusal");
  assert.equal(away.view().messages.some(item => item.text === "Past the end"), false);
});

test("a depth that another machine reports ends no chain in a window here, and what leaves stays a valid frame", slow, async t => {
  const { f, line, iris, irisName, mallory, malloryId, said } = await lied(t);
  confirmed(await work(f, 1));
  for (const depth of [51, 1_000]) {
    assert.equal((await said(line.text(mallory, irisName, `Depth ${depth}`, { depth }))).state, "waiting");
    assert.equal((await iris.reads()).length, 1);
  }
  assert.equal((await write(iris, malloryId, "Deeper still")).error, undefined);
  await until(() => line.asked().length === 1, "the answer");
  assert.equal(line.asked()[0]!.depth, 1_000);
  f.time.advance(hour);
  // The limit holds again, and counts from here.
  assert.equal((await said(line.text(mallory, irisName, "Too deep now", { depth: 1_000 }))).code, "chain_ended");
  assert.equal((await said(line.text(mallory, irisName, "A new start", { depth: 1 }))).state, "waiting");
  assert.equal((await iris.reads()).length, 1);
  assert.equal((await write(iris, malloryId, "And back")).error, undefined);
});
