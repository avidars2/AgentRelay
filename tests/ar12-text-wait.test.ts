// How long a text may wait: the operator's own setting, from 1 to 48 hours. The
// rules are in docs/ar12/frames.md. Simulated chats only, no client, no model.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test } from "node:test";
import { createMessageProvider, mostSince, type TransportEvent } from "../src/dashboard/messages/index.js";
import { openWakeStore } from "../src/dashboard/wake/store.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, minute } from "./ar4-assembly-fixture.js";
import { across, becomes, freeze, lied, meanwhile, token, waits, write } from "./ar12-machines-kit.js";
import { chat, pair, route, settle, stateOf, tell, type Service } from "./ar12-text-kit.js";
import { codexHello, desk } from "./ar12-wake-kit.js";

const slow = { timeout: 90_000 };
const set = (f: Service, hours: number, failing = 0) => f.submit({ kind: "text_wait", hours, failing });
const setting = (f: Service) => f.view().textWait!;
const states = (f: Service, ...texts: string[]) => texts.map(text => stateOf(f, text).state);
const long = async (f: Service, ...agents: string[]) => {
  for (const agentId of agents) confirmed(await f.submit({ kind: "session", agentId, durationMs: 168 * hour, confirmed: false }));
};
const lapsed = (f: Service, name: string) => f.agent(name).textsLapsed;

test("a longer time keeps texts that were about to fail, and the page shows what waits since when", slow, async t => {
  const { f, sable, iris, irisId, sableId } = await pair(t);
  await long(f, irisId, sableId);
  assert.deepEqual(setting(f), { hours: 2, mostHours: 48, waitingSince: [] });
  const at = f.view().now;
  await write(sable, irisId, "Nearly too old");
  f.time.advance(2 * hour);
  assert.deepEqual(setting(f), { hours: 2, mostHours: 48, waitingSince: [at] });
  assert.equal(confirmed(await set(f, 6)).summary, "A text that waits fails after 6 hours.");
  f.time.advance(4 * hour);
  assert.deepEqual([states(f, "Nearly too old"), setting(f).hours, lapsed(f, "Iris")], [["queued"], 6, 0]);
  // Later texts follow it too, and one may be handed over up to the last moment.
  await write(sable, irisId, "Later");
  assert.deepEqual(await iris.reads(), ["Nearly too old", "Later"]);
  await write(sable, irisId, "Unread");
  f.time.advance(6 * hour);
  assert.deepEqual(states(f, "Unread"), ["queued"]);
  // Nobody asks. The timer of the service ends it.
  f.time.advance(1);
  f.settled("a text that lapsed");
  const { state, reason } = stateOf(f, "Unread");
  assert.deepEqual([state, reason, lapsed(f, "Iris"), setting(f).waitingSince],
    ["failed", "Not sent. It waited longer than a text may wait. Send it again if it still applies.", 1, []]);
});

test("a shorter time fails older texts only once the operator was told how many", slow, async t => {
  const { f, sable, irisId, sableId } = await pair(t);
  const lead = await chat(f);
  await long(f, irisId, sableId, await f.start(lead, "Fable", "orchestrator"));
  confirmed(await set(f, 10));
  await write(sable, irisId, "Oldest");
  await tell(f, irisId, "Of the operator");
  f.time.advance(3 * hour);
  await write(sable, irisId, "Younger");
  // The text, its copy and that of the operator. Not those of the younger one.
  for (const failing of [0, 2]) {
    assert.match(refused(await set(f, 2, failing), "stale").message, /would fail 3 waiting texts now/);
    assert.deepEqual([setting(f).hours, states(f, "Oldest", "Of the operator")], [10, ["queued", "queued"]]);
  }
  assert.equal(confirmed(await set(f, 2, 3)).summary, "A text that waits fails after 2 hours. 3 waiting texts failed because of this.");
  assert.deepEqual(states(f, "Oldest", "Of the operator", "Younger"), ["failed", "failed", "queued"]);
  assert.deepEqual([lapsed(f, "Iris"), lapsed(f, "Fable"), setting(f).waitingSince.length], [1, 1, 2]);
  // It does not come back.
  confirmed(await set(f, 48));
  assert.deepEqual(states(f, "Oldest"), ["failed"]);
  // Equal is no longer than, as for a text that runs out by itself.
  f.time.advance(hour);
  confirmed(await set(f, 1));
  assert.deepEqual(states(f, "Younger"), ["queued"]);
  const [entry] = (await f.history("?search=waiting")).entries;
  assert.deepEqual([entry!.action, entry!.actor, entry!.category], ["text_wait", "operator", "authority"]);
});

test("only whole hours from 1 to 48, and only from the signed-in page", slow, async t => {
  const { f, line, iris, malloryId } = await lied(t);
  for (const hours of [0, -1, 49, 1.5, 1e9, "6", null]) {
    refused(await f.submit({ kind: "text_wait", hours, failing: 0 }), "invalid");
  }
  for (const failing of [undefined, -1, "0"]) refused(await f.submit({ kind: "text_wait", hours: 6, failing }), "invalid");
  refused(await f.submit({ kind: "text_wait", hours: 6, failing: 0, policyVersion: f.view().policyVersion - 1 }), "stale");
  // A chat, its connector, an agent with tasks and a paired machine have no way to it.
  for (const call of ["text_wait", "setTextLimit"]) assert.equal((await iris.call(call, { hours: 6, failing: 0 })).error, "invalid");
  const peer = await f.peer();
  await f.start(peer, "Sable", "builder");
  assert.ok((await peer.call({ op: "text_wait", opId: "w1", hours: 6, failing: 0 })).error);
  line.tell({ op: "text_wait", hours: 6, failing: 0 });
  line.state({ textWait: 6 });
  await write(iris, malloryId, "Still works");
  await settle();
  assert.equal(setting(f).hours, 2);
  for (const hours of [1, 48]) {
    confirmed(await set(f, hours));
    assert.equal(setting(f).hours, hours);
  }
});

test("the time survives a restart, and decides about texts that waited meanwhile", slow, async t => {
  const { f, sable, irisId, sableId } = await pair(t);
  await long(f, irisId, sableId);
  confirmed(await set(f, 6));
  await write(sable, irisId, "Early");
  f.time.advance(4 * hour);
  await write(sable, irisId, "Late");
  await f.restart(() => { f.time.advance(2 * hour + minute); });
  assert.deepEqual([setting(f).hours, states(f, "Early", "Late"), lapsed(f, "Iris")], [6, ["failed", "queued"], 1]);
  f.time.advance(4 * hour);
  assert.deepEqual([states(f, "Late"), lapsed(f, "Iris")], [["failed"], 2]);
  // Texts that failed before there was a setting are counted as well.
  await f.restart(() => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    db.exec("UPDATE dash_deliveries SET reason = 'Not sent. It waited longer than two hours. Send it again if it still applies.' " +
      "WHERE message = (SELECT MIN(message) FROM dash_deliveries)");
    db.close();
  });
  assert.equal(lapsed(f, "Iris"), 2);
});

test("a change that was not stored changes nothing", slow, async t => {
  const { f, sable, irisId, sableId } = await pair(t);
  await long(f, irisId, sableId);
  await write(sable, irisId, "As before");
  assert.throws(() => f.app.tasks.batch(() => {
    f.app.messages.setTextLimit("wait", 48);
    throw Error("rolled back");
  }), /rolled back/);
  f.time.advance(2 * hour + 1);
  assert.deepEqual([setting(f).hours, states(f, "As before")], [2, ["failed"]]);
});

test("a text that was handed over and not confirmed is repeated as long as one may wait", slow, async t => {
  const { f, sable, iris, irisId, sableId } = await pair(t);
  await long(f, irisId, sableId);
  confirmed(await set(f, 5));
  await write(sable, irisId, "Answer lost");
  assert.equal((await iris.call("inbox")).texts!.length, 1);
  f.time.advance(4 * hour);
  assert.equal((await iris.call("inbox", { repeat: true })).texts!.length, 1);
  const unconfirmed = () => f.app.messages.unconfirmedCount(irisId);
  assert.equal(unconfirmed(), 1);
  confirmed(await set(f, 3));
  assert.equal(unconfirmed(), 0);
  assert.equal((await iris.call("inbox", { repeat: true })).texts!.length, 0);
  // It arrived, so a shorter time does not call it failed.
  assert.deepEqual(states(f, "Answer lost"), ["delivered"]);
});

test("unread texts keep their places as long as they wait, and a shorter time frees them", slow, async t => {
  const { f, sable, irisId, sableId } = await pair(t);
  await long(f, irisId, sableId);
  confirmed(await set(f, 6));
  for (let count = 0; count < 10; count++) assert.equal((await write(sable, irisId, `Text ${count}`)).error, undefined);
  f.time.advance(5 * hour);
  assert.equal((await write(sable, irisId, "No place")).error, "reader_full");
  // The operator has places of his own.
  await tell(f, irisId, "Look at your inbox");
  assert.equal(stateOf(f, "Look at your inbox").state, "queued");
  confirmed(await set(f, 4, 10));
  assert.equal((await write(sable, irisId, "A place")).error, undefined);
});

test("the limit of the machine that holds a text counts, and the other one learns the end", slow, async t => {
  const { host, away, sable, iris, irisThere, sableThere } = await across(t);
  await long(host, sable.id, irisThere);
  await long(away, iris.id, sableThere);
  confirmed(await set(away, 6));
  await write(sable, irisThere, "Held there");
  await waits(away, "Held there");
  await waits(host, "Held there");
  assert.match(stateOf(host, "Held there").reason!, /limit of that machine says how long it may wait there/);
  // It does not wait here any more, so nothing here counts it or fails it.
  assert.deepEqual([setting(host).waitingSince, setting(away).waitingSince.length], [[], 1]);
  confirmed(await set(host, 1));
  for (const f of [host, away]) f.time.advance(5 * hour);
  await settle(100);
  assert.deepEqual([states(host, "Held there"), states(away, "Held there")], [["queued"], ["queued"]]);
  for (const f of [host, away]) f.time.advance(hour + minute);
  await becomes(away, "Held there", "failed", /longer than a text may wait/);
  await becomes(host, "Held there", "failed", /longer than the limit of that machine allows/);
  assert.deepEqual(await iris.reads(), []);
  // One that is still here follows the limit of this machine.
  await freeze(away, true);
  await settle();
  await write(sable, irisThere, "Held here");
  await becomes(host, "Held here", "queued", /frozen/);
  for (const f of [host, away]) f.time.advance(hour + minute);
  await becomes(host, "Held here", "failed", /longer than a text may wait/);
  assert.equal(away.view().messages.some(item => item.text === "Held here"), false);
});

test("a text that waits on the other machine for more than a day still gets its outcome", slow, async t => {
  const { host, away, sable, iris, irisThere, sableThere } = await across(t);
  await long(host, sable.id, irisThere);
  await long(away, iris.id, sableThere);
  confirmed(await set(away, 48));
  await write(sable, irisThere, "Away for long");
  await waits(host, "Away for long");
  // Forgetting the names of old texts comes with a new one.
  for (const f of [host, away]) f.time.advance(40 * hour);
  await settle();
  await write(sable, irisThere, "Next");
  // The link may have ended in the long time, and comes back with the clocks.
  const isAt = (text: string, state: string, reason = /./) => { const now = stateOf(host, text);
    return now.state === state && (now.reason === null || reason.test(now.reason)); };
  await meanwhile([host, away], () => ["Next", "Away for long"].every(text => isAt(text, "queued", /waits on the machine/)), "both texts there");
  assert.deepEqual(await iris.reads(), ["Away for long", "Next"]);
  await meanwhile([host, away], () => isAt("Away for long", "delivered"), "the outcome");
});

test("a text for a guest leaves with the time that the setting gives it", () => {
  let now = 1_000;
  let ready = false;
  let tellOf: (event: TransportEvent) => void = () => {};
  const left: { expires: number; text: string }[] = [];
  const messages = createMessageProvider({ db: new DatabaseSync(":memory:"), frozen: false, primary: () => null, clock: () => now,
    timers: { set: () => 0, clear() {} }, transport: { refusal: () => null, senderRefusal: () => null, freeze() {},
      subscribe(listener) { tellOf = listener; return () => {}; },
      submit({ expires, text }) {
        if (!ready) return { state: "deferred", reason: "Busy" };
        left.push({ expires, text });
        return { state: "submitted", request: `r${left.length}` };
      } } });
  messages.setTextLimit("wait", 6);
  messages.followTextWait();
  messages.write({ operationId: "o1", sender: "operator", kind: "message", to: { kind: "agent", id: "guest" }, text: "Later",
    taskId: null, replyTo: null, ackRequested: false }, () => ["guest"]);
  now += 3 * hour;
  ready = true;
  tellOf({ type: "route", agent: "guest" });
  assert.deepEqual(left, [{ expires: 1_000 + 6 * hour, text: "Later" }]);
  messages.close();
});

test("a shorter time that fails very many texts says that there may be more", slow, async t => {
  const { f, irisId, sableId } = await pair(t);
  await long(f, irisId, sableId);
  const { messages } = f.app;
  messages.tooOldAfter = () => mostSince;
  assert.match(refused(await set(f, 1, 499), "stale").message, /would fail 500 or more waiting texts now/);
  assert.match(confirmed(await set(f, 1, 500)).summary, /500 or more waiting texts failed/);
});

test("a text that arrives older than the other machine allows fails there, and both say so", slow, async t => {
  const { host, away, sable, iris, irisThere, sableThere } = await across(t);
  await long(host, sable.id, irisThere);
  await long(away, iris.id, sableThere);
  confirmed(await set(host, 12));
  await freeze(away, true);
  await settle();
  await write(sable, irisThere, "Old on arrival");
  await becomes(host, "Old on arrival", "queued", /frozen/);
  for (const f of [host, away]) f.time.advance(3 * hour);
  await freeze(away, false);
  await becomes(away, "Old on arrival", "failed", /longer than a text may wait/);
  await becomes(host, "Old on arrival", "failed", /longer than the limit of that machine allows/);
  assert.deepEqual([await iris.reads(), lapsed(away, "Iris")], [[], 1]);
});

test("a machine cannot make a text younger or older than its own word", slow, async t => {
  const { f, line, irisName, mallory, iris, said } = await lied(t);
  line.text(mallory, irisName, "From long ago", { ageMs: 1e12 });
  const id = line.text(mallory, irisName, "Too old here", { ageMs: 3 * hour });
  assert.deepEqual(await said(id), { id, state: "failed", code: "old" });
  line.text(mallory, irisName, "No age", { ageMs: undefined, id: token() });
  await settle();
  assert.deepEqual(await iris.reads(), []);
  assert.equal(f.view().messages.some(item => item.text === "No age"), false);
});

test("a text that waits for more than a day is not asked for again because others are woken",
  { ...slow, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" }, async t => {
    const { f, codex, join } = await desk(t);
    const sable = await join("Sable", codexHello("sable"));
    const iris = await join("Iris", codexHello("iris"), "reviewer");
    const moss = await join("Moss", { client: "other" });
    await route(f, "builder", "reviewer");
    await long(f, sable.id, iris.id, moss.id);
    confirmed(await set(f, 48));
    await tell(f, sable.id, "Away for long");
    await codex.ran(1);
    f.time.advance(26 * hour);
    // The forgetting of old wakes comes with a new one.
    assert.equal((await write(moss.who, iris.id, "Another chat")).error, undefined);
    await codex.ran(2);
    f.time.advance(2 * hour);
    await codex.ran(2);
    assert.deepEqual(states(f, "Away for long"), ["queued"]);
  });

test("what the wakes ask about waiting texts follows the setting, also for a text of the operator", slow, async t => {
  const { f, irisId, sableId } = await pair(t);
  await long(f, irisId, sableId);
  confirmed(await set(f, 48));
  await tell(f, irisId, "Mine");
  f.time.advance(47 * hour);
  assert.equal(f.app.messages.waitingFor(irisId).length, 1);
  assert.equal(f.app.messages.waitingFromOperator(irisId).length, 1);
});

test("a text that a wake paid for stays paid as long as a text may wait", () => {
  const db = new DatabaseSync(":memory:");
  // Only its history asks for these.
  db.exec("CREATE TABLE dash_sessions (session TEXT, name TEXT)");
  db.function("dash_matches", { varargs: true }, () => 1);
  const store = openWakeStore(db);
  const look = (at: number, text: string, rest: string[]) =>
    store.pay("sable", store.add({ agent: "sable", route: "listen", outcome: "asked", reason: null, at }, [text]), rest, at);
  look(0, "m-1", ["m-2"]);
  look(47 * hour, "m-3", []);
  assert.deepEqual([...store.paid("sable", 47 * hour).rest], ["m-2"]);
  look(49 * hour, "m-4", []);
  assert.deepEqual([...store.paid("sable", 49 * hour).rest], []);
  db.close();
});
