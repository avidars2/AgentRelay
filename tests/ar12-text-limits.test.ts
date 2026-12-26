// The limits and rules on text between chats that the review of #60 asked for.
// The frames are in docs/ar12/frames.md.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { defaultRolePrompt } from "../dashboard/src/shared/role-prompts.js";
import { createMessageProvider } from "../src/dashboard/messages/index.js";
import type { Answer } from "../src/dashboard/text/client-frames.js";
import { createClientTransport } from "../src/dashboard/text/client-transport.js";
import { createClientCalls } from "../src/dashboard/text/clients.js";
import { createKinds } from "../src/dashboard/text/router.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled, hour, minute } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { threadId } from "./ar12-connector-kit.js";
import { chat, opId, pair, route, settle, stateOf, tell, type Chat, type Service } from "./ar12-text-kit.js";

const slow = { timeout: 60_000 };
const write = (from: Chat, to: object, text: string, extra: object = {}) => from.call("send", { opId: opId(), to, text, ...extra });
const act = async (f: Service, body: { kind: string; [field: string]: unknown }) => confirmed(await f.submit(body));
const pause = (f: Service, agentId: string, paused: boolean) => act(f, { kind: "pause", agentId, paused });
const revoke = (f: Service, agentId: string) => act(f, { kind: "revoke", agentId });
// Changes the store while the service is down, as a crash would leave it.
const edit = (f: Service, sql: string) => f.restart(() => {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  db.exec(sql);
  db.close();
});
const texts = (f: Service) => f.view().messages.map(item => item.text);

test("agents cannot take the places of the operator, and one agent not those of the others", slow, async t => {
  const { f, sable, iris, irisId } = await pair(t);
  const moss = await chat(f);
  await f.start(moss, "Moss", "builder");
  for (let count = 0; count < 10; count++) assert.equal((await write(sable, { agent: irisId }, `Text ${count}`)).error, undefined);
  // Nothing of the text that does not fit is stored.
  assert.equal((await write(sable, { agent: irisId }, "One too many")).error, "reader_full");
  assert.equal(f.view().messages.length, 10);
  assert.equal((await write(moss, { agent: irisId }, "From Moss")).error, undefined);
  await tell(f, irisId, "STOP NOW");
  assert.equal(stateOf(f, "STOP NOW").state, "queued");
  // The places of all agents together are full too, and still the operator gets through.
  f.app.messages.setTextLimit("unread", 50);
  f.app.messages.setTextLimit("perAgent", 200);
  for (let count = 0; count < 39; count++) assert.equal((await write(sable, { agent: irisId }, `More ${count}`)).error, undefined);
  for (const who of [sable, moss]) assert.equal((await write(who, { agent: irisId }, "Full")).error, "reader_full");
  await tell(f, irisId, "STOP AGAIN");
  assert.equal(stateOf(f, "STOP AGAIN").state, "queued");
  assert.equal((await iris.call("inbox")).texts!.length, 10);
  assert.equal((await write(moss, { agent: irisId }, "Room again")).error, undefined);
});

test("a text whose copy has no place at the orchestrator is refused, and the operator still reaches it", slow, async t => {
  const { f, sable, iris, irisId } = await pair(t);
  const lead = await chat(f);
  const leadId = await f.start(lead, "Fable", "orchestrator");
  const moss = await chat(f);
  await f.start(moss, "Moss", "builder");
  f.app.messages.setTextLimit("unread", 25);
  for (let count = 0; count < 50; count++) {
    assert.equal((await write(count % 2 ? moss : sable, { agent: irisId }, `Text ${count}`)).error, undefined);
    if (count % 10 === 9) await iris.reads();
  }
  f.app.messages.setTextLimit("unread", 50);
  assert.equal((await write(sable, { agent: irisId }, "Unseen")).error, "copy_full");
  assert.ok(!texts(f).includes("Unseen"));
  await tell(f, leadId, "Look at your copies");
  assert.equal(stateOf(f, "Look at your copies").state, "queued");
  await lead.reads();
  assert.equal((await write(sable, { agent: irisId }, "Seen")).error, undefined);
});

test("unread copies stop only the agent that wrote them, and the view shows it while it lasts", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  const [lead, moss] = [await chat(f), await chat(f)];
  await f.start(lead, "Fable", "orchestrator");
  await f.start(moss, "Moss", "builder");
  for (let count = 0; count < 10; count++) assert.equal((await write(sable, { agent: irisId }, `Text ${count}`)).error, undefined);
  await iris.reads();
  assert.deepEqual(f.view().chains!.copiesFull, []);
  for (let times = 0; times < 2; times++) assert.equal((await write(sable, { agent: irisId }, "Unseen")).error, "copy_full");
  f.settled("a copy without a place");
  const shown = () => f.view().chains!.copiesFull!.map(({ at: _, ...row }) => row);
  const row = { sender: sableId, to: { kind: "agent", id: irisId }, replyTo: null };
  assert.deepEqual([shown(), f.view().chains!.ended], [[row], []]);
  assert.equal((await write(moss, { agent: irisId }, "From Moss")).error, undefined);
  // The operator lets the agents go on, but only reading makes room for copies.
  await act(f, { kind: "chain_resume" });
  assert.deepEqual(shown(), [row]);
  await lead.reads();
  f.settled("copies that were read");
  assert.deepEqual(shown(), []);
  assert.equal((await write(sable, { agent: irisId }, "Seen")).error, undefined);
});

test("an agent answers the operator only so often until the operator writes again, apart from its texts to agents", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  // Lower than the start values, so that this test stays short.
  await act(f, { kind: "write_limit", limit: 30 });
  await tell(f, irisId, "Look at the hall");
  const [first] = (await iris.call("inbox")).texts!;
  const answer = async (who = iris) => (await who.call("reply", { opId: opId(), message: first!.message, text: "Looking" })).error;
  for (let count = 0; count < 30; count++) assert.equal(await answer(), undefined);
  for (let times = 0; times < 2; times++) assert.equal(await answer(), "write_limit");
  assert.equal(f.view().messages.length, 31);
  assert.ok(texts(f).includes("Look at the hall"));
  f.settled("the last answer");
  assert.deepEqual(f.view().chains!.ended.map(({ at: _, ...row }) => row),
    [{ sender: irisId, to: { kind: "agent", id: "operator" }, replyTo: first!.message, limit: "perAgent" }]);
  // Its texts to agents are counted apart, in both directions.
  assert.equal((await write(iris, { agent: sableId }, "To Sable")).error, undefined);
  // Nothing was written to an agent when the service starts again, and still the operator resets it.
  await edit(f, "DELETE FROM dash_chain_written");
  const back = await chat(f, iris.identity);
  assert.equal(await answer(back), "write_limit");
  await tell(f, irisId, "Go on");
  assert.deepEqual(f.view().chains!.ended, []);
  assert.equal(await answer(back), undefined);
  f.app.messages.setTextLimit("perAgent", 1);
  assert.equal(await answer(back), "write_limit");
  assert.equal((await write(back, { agent: sableId }, "Still")).error, undefined);
  assert.equal((await write(back, { agent: sableId }, "Too many")).error, "write_limit");
  await act(f, { kind: "chain_resume" });
  assert.equal((await write(back, { agent: sableId }, "Again")).error, undefined);
  assert.equal(await answer(back), undefined);
  void sable;
});

test("the calls in a minute are counted for the key, also over new connections", slow, async t => {
  const { f, sable } = await pair(t);
  let who = sable;
  const errors: unknown[] = [];
  for (let round = 0; round < 3; round++) {
    errors.push(...(await Promise.all(Array.from({ length: 50 }, () => who.call("agents")))).map(item => item.error));
    await who.leave();
    who = await chat(f, sable.identity, null);
  }
  assert.ok(errors.slice(0, 50).every(error => error === undefined));
  assert.ok(errors.slice(50, 100).every(error => error === "hello_first"));
  assert.ok(errors.slice(120).every(error => error === "rate"));
  f.time.advance(minute);
  assert.equal((await who.call("hello", { client: "other" })).error, undefined);
});

test("no minute has more calls than the limit, wherever it starts", slow, async t => {
  const { f, sable } = await pair(t);
  f.time.advance(minute);
  const calls = async (count: number) => (await Promise.all(Array.from({ length: count }, () => sable.call("agents")))).filter(item => item.error === undefined).length;
  assert.equal(await calls(1), 1);
  f.time.advance(minute - 1);
  assert.equal(await calls(119), 119);
  f.time.advance(1);
  // Only the first one is a minute old. Refused calls take no place.
  assert.equal(await calls(120), 1);
  f.time.advance(minute - 2);
  assert.equal(await calls(1), 0);
  f.time.advance(1);
  assert.equal(await calls(120), 119);
});

test("one agent can write only so many texts until the operator takes part, however they are read", slow, async t => {
  const { f, sable, iris, irisId } = await pair(t);
  for (let count = 0; count < 200; count++) {
    // No limit of frames in a minute is meant here.
    if (count % 50 === 0) f.time.advance(minute);
    assert.equal((await write(sable, { agent: irisId }, `Text ${count}`)).error, undefined);
    if (count % 10 === 9) await iris.reads();
  }
  const call = { opId: "over", to: { role: "reviewer" }, text: "Text 200" };
  for (let times = 0; times < 2; times++) assert.equal((await sable.call("send", call)).error, "write_limit");
  assert.equal(f.app.messages.count(), 200);
  f.settled("a count that ended");
  const { ended, ...limits } = f.view().chains!;
  assert.deepEqual(limits, { limit: 50, mostLimit: 500, perAgent: 200, mostPerAgent: 2_000, copiesFull: [], unattended: { until: null, mostHours: 24 } });
  assert.deepEqual(ended.map(({ at: _, ...row }) => row),
    [{ sender: f.agent("Sable").id, to: { kind: "role", role: "reviewer" }, replyTo: null, limit: "perAgent" }]);
  // Across a restart, and until the operator writes to any agent.
  await sable.leave();
  await f.restart();
  const back = await chat(f, sable.identity);
  assert.equal((await back.call("send", call)).error, "write_limit");
  assert.equal(f.view().chains!.ended.length, 1);
  await tell(f, irisId, "Go on");
  assert.deepEqual(f.view().chains!.ended, []);
  assert.equal((await back.call("send", call)).error, undefined);
});

test("an agent that only hears of the answers and never reads them does not leave the chain", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  // Lower than the start value, and than the places for unread texts.
  await act(f, { kind: "chain", limit: 10 });
  let sent = 0;
  for (; sent < 40; sent++) {
    if ((await write(sable, { agent: irisId }, `Ask ${sent}`)).error) break;
    const [ask] = (await iris.call("inbox")).texts!;
    if ((await iris.call("reply", { opId: opId(), message: ask!.message, text: `Answer ${sent}` })).error) break;
    assert.equal((await sable.call("wait", { handover: false })).end, "waiting");
  }
  assert.equal(sent, 5);
  const [end] = f.view().chains!.ended;
  assert.deepEqual([end!.sender, end!.to, end!.limit], [sableId, { kind: "agent", id: irisId }, "chain"]);
});

test("the copy for the orchestrator counts in the chain", slow, async t => {
  const { f, sable, irisId, sableId } = await pair(t);
  const lead = await chat(f);
  await f.start(lead, "Fable", "orchestrator");
  await route(f, "orchestrator", "builder");
  f.app.messages.setTextLimit("chain", 1);
  await write(sable, { agent: irisId }, "Between us");
  assert.equal((await lead.call("inbox")).texts![0]!.copy, true);
  assert.equal((await write(lead, { agent: sableId }, "Stop")).error, "chain_ended");
});

test("only the operator's own part starts chains again, and the limit is an action like any other", slow, async t => {
  const { f, sable, sableId, irisId } = await pair(t);
  const say = async () => (await write(sable, { agent: irisId }, "Next")).error;
  async function stopped() {
    await act(f, { kind: "chain_resume" });
    f.app.messages.setTextLimit("perAgent", 1);
    assert.equal(await say(), undefined);
    assert.equal(await say(), "write_limit");
    assert.equal(f.view().chains!.ended.length, 1);
  }
  const role = { kind: "message", to: { kind: "role", role: "orchestrator" }, text: "Nobody", taskId: null, replyTo: null, ackRequested: false };
  await stopped();
  // None of these is about the texts of the agents.
  await act(f, { kind: "tier", agentId: sableId, tier: "C", confirmed: true });
  await route(f, "builder", "builder");
  await act(f, { kind: "session", agentId: irisId, confirmed: false, durationMs: 8 * hour });
  await act(f, { kind: "freeze", enabled: true });
  await act(f, role);
  assert.equal(f.view().chains!.ended.length, 1);
  await act(f, { kind: "freeze", enabled: false });
  assert.equal(await say(), undefined);
  await stopped();
  await pause(f, irisId, true);
  assert.equal(await say(), "write_limit");
  await pause(f, irisId, false);
  assert.equal(await say(), undefined);
  await stopped();
  await tell(f, irisId, "I am here");
  assert.equal(await say(), undefined);

  // Refused from an old view, and recorded once like every action.
  refused(await f.submit({ kind: "chain_resume", policyVersion: 1 }), "stale");
  refused(await f.submit({ kind: "chain", limit: 3, policyVersion: 1 }), "stale");
  refused(await f.submit({ kind: "chain", limit: 501 }), "invalid");
  await act(f, { kind: "chain", limit: 3 });
  assert.equal(f.view().chains!.limit, 3);
  await f.restart();
  assert.equal(f.view().chains!.limit, 3);
  const told = (await f.history("?limit=50")).entries.filter(item => item.action.startsWith("chain"));
  assert.deepEqual(told.map(item => item.action), ["chain", ...Array(3).fill("chain_resume")]);
  assert.ok(told.every(item => item.actor === "operator" && item.category === "authority"));
});

test("a repeat gives a text of unknown outcome only while the rules still allow it", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  const lead = await chat(f);
  const leadId = await f.start(lead, "Fable", "orchestrator");
  await write(sable, { agent: irisId }, "Cut off");
  await iris.reads();
  await lead.reads();
  await write(sable, { agent: irisId }, "Was seen");
  await iris.reads();
  await lead.reads();
  await edit(f, "UPDATE dash_deliveries SET state='sent' WHERE message=1");
  const [reader, leader] = [await chat(f, iris.identity), await chat(f, lead.identity)];
  const both = async () => [await reader.reads({ repeat: true }), await leader.reads({ repeat: true })];
  await act(f, { kind: "role", agentId: leadId, role: "orchestrator", primary: false });
  await route(f, "builder", "reviewer", null);
  assert.deepEqual(await both(), [["Was seen"], ["Was seen"]]);
  assert.equal(stateOf(f, "Cut off", irisId).state, "unknown");
  await route(f, "builder", "reviewer", "C");
  await pause(f, sableId, true);
  assert.deepEqual((await both())[0], ["Was seen"]);
  await pause(f, sableId, false);
  await act(f, { kind: "role", agentId: leadId, role: "orchestrator", primary: true });
  assert.deepEqual(await both(), [["Cut off", "Was seen"], ["Cut off", "Was seen"]]);
  // It counts in the chain although the crash came before that was stored.
  await edit(f, "UPDATE dash_deliveries SET state='sent' WHERE message=1; DELETE FROM dash_chain_agents; " +
    "INSERT OR REPLACE INTO dash_chain_texts (message, depth) VALUES (1, 50)");
  const again = await chat(f, iris.identity);
  assert.equal((await write(again, { agent: sableId }, "On")).error, "chain_ended");
  await again.reads({ repeat: true });
  assert.equal((await write(again, { agent: sableId }, "On")).error, "chain_ended");
  await revoke(f, sableId);
  assert.deepEqual(await again.reads({ repeat: true }), ["Cut off", "Was seen"]);
});

test("a repeat goes on after the text that it names", slow, async t => {
  const { f, iris, irisId } = await pair(t);
  for (let count = 0; count < 12; count++) await tell(f, irisId, `Text ${count}`);
  await iris.reads();
  await iris.reads();
  const first = (await iris.call("inbox", { repeat: true })).texts!;
  assert.equal(first.length, 10);
  const after = first.at(-1)!.message;
  await iris.call("acknowledge", { message: after });
  const rest = await iris.call("inbox", { repeat: true, after });
  assert.deepEqual(rest.texts!.map(item => item.text), ["Text 10", "Text 11"]);
  assert.deepEqual(await iris.reads({ repeat: true, after: rest.texts![1]!.message }), []);
  for (const fields of [{ after }, { repeat: true, after: "10" }]) assert.equal((await iris.call("inbox", fields)).error, "invalid");
});

test("two agents that name one chat for waking get no wake, and the view marks both", slow, async t => {
  const f = await assembled(t);
  const [sable, iris] = [await chat(f, undefined, null), await chat(f, undefined, null)];
  const wake = { route: "codex", thread: threadId("iris") };
  await iris.call("hello", { client: "codex", version: "0.180.0", folder: "/work/site", wake });
  f.settled("a claim");
  const said = { client: "codex", version: "0.180.0", folder: "/work/site", wake: "codex" };
  assert.deepEqual(f.view().clients.map(item => item.claims), [null, said]);
  await sable.call("hello", { client: "codex", wake: { ...wake, thread: threadId("iris").toUpperCase() } });
  const irisId = await f.start(iris, "Iris", "reviewer");
  // A key without a session is no agent and takes nothing from one.
  assert.deepEqual(f.app.claimsOf(irisId)!.wake, wake);
  assert.deepEqual([f.agent("Iris").claims, f.agent("Iris").wakeShared], [said, undefined]);
  const sableId = await f.start(sable, "Sable", "builder");
  assert.deepEqual([f.app.claimsOf(irisId), f.app.claimsOf(sableId)], [null, null]);
  assert.deepEqual([f.agent("Iris").wakeShared, f.agent("Sable").wakeShared], [true, true]);
  // One that is away still counts, so the other claim never stands alone.
  await sable.leave();
  await until(() => f.agent("Sable").claims === null, "the end of the second connection");
  f.settled("a chat that is away");
  assert.deepEqual([f.app.claimsOf(irisId), f.agent("Iris").wakeShared, f.agent("Sable").wakeShared], [null, true, true]);
  // It is over when it says something else, or its session ends.
  const back = await chat(f, sable.identity, null);
  assert.equal(f.app.claimsOf(irisId), null);
  await back.call("hello", { client: "codex", wake: { ...wake, thread: threadId("sable") } });
  assert.deepEqual([f.app.claimsOf(irisId)!.wake, f.agent("Iris").wakeShared], [wake, undefined]);
  await back.leave();
  const third = await chat(f, sable.identity, null);
  await third.call("hello", { client: "codex", wake });
  await third.leave();
  assert.equal(f.app.claimsOf(irisId), null);
  await revoke(f, sableId);
  f.settled("a revoked claim");
  assert.deepEqual([f.app.claimsOf(irisId)!.wake, f.agent("Iris").wakeShared], [wake, undefined]);
  assert.ok(!JSON.stringify(f.view()).includes(threadId("iris")));
});

test("closing a route fails the text that waits at once, and nobody hears of it", slow, async t => {
  const { f, sable, iris, irisId } = await pair(t);
  await write(sable, { agent: irisId }, "Too late");
  await route(f, "builder", "reviewer", null);
  assert.deepEqual([stateOf(f, "Too late").state, f.agent("Iris").textsWaiting], ["failed", 0]);
  const watch = iris.start("wait", { handover: false });
  await settle();
  assert.equal(watch.done, false);
  // It does not come back with the route.
  await route(f, "builder", "reviewer", "B");
  await settle();
  assert.equal(watch.done, false);
  assert.deepEqual(await iris.reads(), []);
  // The same for a role that nobody holds.
  await route(f, "builder", "orchestrator", "B");
  await write(sable, { role: "orchestrator" }, "For nobody yet");
  await route(f, "builder", "orchestrator", null);
  assert.equal(stateOf(f, "For nobody yet").state, "failed");
});

test("a text waits while its sender is paused, holds nobody back, and goes on after the resume", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  await write(sable, { agent: irisId }, "From Sable");
  await pause(f, sableId, true);
  assert.deepEqual([stateOf(f, "From Sable").state, f.agent("Iris").textsWaiting], ["queued", 0]);
  assert.match(stateOf(f, "From Sable").reason!, /sender is paused/);
  const watch = iris.start("wait", { handover: false });
  await settle();
  assert.equal(watch.done, false);
  await tell(f, irisId, "From the operator");
  assert.deepEqual(await iris.reads(), ["From the operator"]);
  assert.equal((await watch.answer()).end, "waiting");
  // Also over a restart. The resume tells a watcher and an open wait.
  await iris.leave();
  await f.restart();
  const back = await chat(f, iris.identity);
  const [quiet, open] = [back.start("wait", { handover: false }), back.start("wait")];
  await settle();
  assert.deepEqual([quiet.done, open.done], [false, false]);
  await pause(f, sableId, false);
  assert.deepEqual((await open.answer()).texts!.map(item => item.text), ["From Sable"]);
  assert.equal(quiet.done, false);
});

test("a text of a sender whose session has ended is handed over", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  await act(f, { kind: "session", agentId: irisId, confirmed: false, durationMs: 8 * hour });
  f.time.advance(f.agent("Sable").session!.expires! - f.time.clock() - minute);
  assert.equal((await write(sable, { agent: irisId }, "Before the end")).error, undefined);
  f.time.advance(2 * minute);
  assert.ok(f.view().agents.find(item => item.id === sableId)!.session!.expires! < f.time.clock());
  assert.deepEqual(await iris.reads(), ["Before the end"]);
});

test("a text that the pause of its sender held over a restart ends a wait when the sender is resumed", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  await write(sable, { agent: irisId }, "Held over a restart");
  await pause(f, sableId, true);
  await f.restart();
  const back = await chat(f, iris.identity);
  const wait = back.start("wait");
  await settle();
  assert.equal(wait.done, false);
  await pause(f, sableId, false);
  assert.deepEqual((await wait.answer()).texts?.map(item => item.text), ["Held over a restart"]);
});

test("a text that a pause held back goes on waiting when the session of its reader ends, and arrives once that is extended", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  confirmed(await f.submit({ kind: "text_wait", hours: 12, failing: 0 }));
  confirmed(await f.submit({ kind: "session", agentId: sableId, durationMs: 168 * hour, confirmed: false }));
  await pause(f, irisId, true);
  await write(sable, { agent: irisId }, "Held, then over");
  f.time.advance(2 * hour + minute);
  await until(() => f.agent("Iris").state === "expired", "the end");
  await pause(f, irisId, false);
  await settle();
  assert.equal(stateOf(f, "Held, then over").state, "queued");
  confirmed(await f.submit({ kind: "session", agentId: irisId, durationMs: 8 * hour, confirmed: false }));
  assert.deepEqual(await iris.reads(), ["Held, then over"]);
});

test("texts of a session that is over for good fail, and those of one that can be extended wait", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  await act(f, { kind: "session", agentId: sableId, confirmed: false, durationMs: 8 * hour });
  f.time.advance(f.agent("Iris").session!.expires! - f.time.clock() - minute);
  await tell(f, irisId, "From the operator");
  await write(sable, { agent: irisId }, "From Sable");
  f.time.advance(2 * minute);
  await route(f, "builder", "builder");
  assert.deepEqual([stateOf(f, "From the operator").state, stateOf(f, "From Sable").state], ["queued", "queued"]);
  // The same key gets a new session, which is another agent.
  const nextId = await f.start(iris, "Iris again", "reviewer");
  assert.notEqual(nextId, irisId);
  for (const text of ["From the operator", "From Sable"]) {
    assert.deepEqual([stateOf(f, text).state, /over for good/.test(stateOf(f, text).reason!)], ["failed", true]);
  }
  await tell(f, nextId, "To the new one");
  await revoke(f, nextId);
  assert.equal(stateOf(f, "To the new one").state, "failed");
});

test("the reason of a waiting text follows a resume, also after a restart and while its agent is away", slow, async t => {
  const { f, iris, irisId } = await pair(t);
  await pause(f, irisId, true);
  await tell(f, irisId, "Waits");
  assert.match(stateOf(f, "Waits").reason!, /This agent is paused/);
  await iris.leave();
  await f.restart();
  await pause(f, irisId, false);
  assert.match(stateOf(f, "Waits").reason!, /until this agent looks/);
});

test("a start fails texts that a commit before the end of the last service had forbidden", slow, async t => {
  const { f, sable, irisId } = await pair(t);
  await write(sable, { agent: irisId }, "Left over");
  await edit(f, "DELETE FROM task_routes");
  assert.deepEqual([stateOf(f, "Left over").state, f.agent("Iris").textsWaiting], ["failed", 0]);
});

test("a former primary does not hear that text of the role waits", slow, async t => {
  const { f, sable, iris, irisId } = await pair(t);
  await write(sable, { role: "reviewer" }, "For the reviewer");
  assert.equal(f.agent("Iris").textsWaiting, 1);
  await act(f, { kind: "role", agentId: irisId, role: "reviewer", primary: false });
  assert.equal(f.agent("Iris").textsWaiting, 0);
  const watch = iris.start("wait", { handover: false });
  await settle();
  assert.equal(watch.done, false);
  assert.equal((await iris.call("inbox")).waiting, 0);
  await act(f, { kind: "role", agentId: irisId, role: "reviewer", primary: true });
  assert.equal((await watch.answer()).end, "waiting");
});

test("an agent on a machine without trust gets no text and sends none", slow, async t => {
  const { f, sable, iris, sableId, irisId } = await pair(t);
  await edit(f, `UPDATE dash_sessions SET machine='elsewhere' WHERE session='${irisId}'`);
  const [reader, writer] = [await chat(f, iris.identity), await chat(f, sable.identity)];
  assert.equal((await write(writer, { agent: irisId }, "Waits")).error, undefined);
  assert.equal((await write(reader, { agent: sableId }, "No")).error, "untrusted");
  for (const [name, fields] of [["inbox", {}], ["inbox", { repeat: true }], ["wait", {}]] as const) {
    assert.equal((await reader.call(name, fields)).error, "untrusted");
  }
  assert.equal(stateOf(f, "Waits").state, "queued");
});

test("a text that is no valid Unicode is refused", slow, async t => {
  const { sable, irisId } = await pair(t);
  for (const text of ["a\ud800b", "\udc00", "\u{1f600}\ud83d"]) assert.equal((await write(sable, { agent: irisId }, text)).error, "invalid");
  assert.equal((await write(sable, { agent: irisId }, "a\u{1f600}b")).error, undefined);
  assert.equal((await sable.call("hello", { client: "other", folder: "/a\ud800" })).error, "invalid");
});

test("a text of an agent that nobody read in time is counted for its reader", slow, async t => {
  const { f, sable, irisId, sableId } = await pair(t);
  await write(sable, { agent: irisId }, "Unread");
  await tell(f, irisId, "Also unread");
  assert.equal(f.agent("Iris").textsLapsed, 0);
  f.time.advance(2 * hour + 1);
  f.settled("a text that lapsed");
  const lapsed = (id: string) => f.view().agents.find(item => item.id === id)!.textsLapsed;
  assert.deepEqual([stateOf(f, "Unread").state, lapsed(irisId), lapsed(sableId)], ["failed", 1, 0]);
  await f.restart();
  assert.equal(lapsed(irisId), 1);
});

test("an answer that could not be sent leaves its text unknown, not delivered", () => {
  const db = new DatabaseSync(":memory:");
  const transport = createClientTransport({ stopOf: () => null, barrierOf: () => null });
  const messages = createMessageProvider({ db, transport: transport.transport, frozen: false, primary: () => null });
  const grant = { session: "iris", role: "reviewer", tier: "B", expires: Infinity, leads: 1 } as const;
  const calls = createClientCalls({ messages, transport, kinds: createKinds(db), clock: () => 1, stopOf: () => null,
    rules: { grantOfKey: () => grant, grantOf: () => grant, senderOf: () => ({ grant, lead: null }), holder: () => null, active: () => [], others: () => [], denial: () => null, limit: () => "A",
      judge: () => null, standing: () => { throw Error("not asked here"); } },
    timers: { set: () => 0, clear() {} }, isGuest: () => false, mayRead: () => true, isKept: () => false, isOwn: () => false, machineOf: () => null, changed() {},
    wakes: { tell: () => true, read() { looks++; }, look: () => ({ takes: () => true, count() {}, until: null }), mayHand: () => true, hasRoom: () => true, count() {}, limited: () => false, keepFolder() {} }, factsOf: () => ({ name: null, paused: false }), lastOf: () => null,
    prompts: { of: defaultRolePrompt } });
  let open = true, looks = 0;
  const frames: Answer[] = [];
  const caller = { fingerprint: "key", end() {}, send(frame: Answer) { frames.push(frame); return open; } };
  const state = (id: string) => messages.list(9).find(item => item.id === id)!.deliveries[0]!.state;
  const tellIris = () => messages.post({ operationId: opId(), sender: "operator", kind: "instruction", to: { kind: "agent", id: "iris" },
    text: "Look", taskId: null, replyTo: null, ackRequested: false }, ["iris"]);
  calls.receive(caller, { op: "text", call: "hello", id: 1, client: "other" });
  tellIris();
  open = false;
  calls.receive(caller, { op: "text", call: "inbox", id: 2 });
  assert.equal(state("m-1"), "unknown");
  // And the chat has not looked, so no wake counts as read.
  assert.equal(looks, 0);
  // Nor does a repeat that did not leave settle it.
  calls.receive(caller, { op: "text", call: "inbox", id: 3, repeat: true });
  assert.equal(state("m-1"), "unknown");
  open = true;
  calls.receive(caller, { op: "text", call: "inbox", id: 4, repeat: true });
  assert.equal(state("m-1"), "delivered");
  tellIris();
  calls.receive(caller, { op: "text", call: "inbox", id: 5 });
  assert.equal(state("m-2"), "delivered");
  assert.equal(looks, 1);
  calls.close();
  messages.close();
  db.close();
});

test("an open wait ends with its session by its own timer, with that reason", () => {
  const db = new DatabaseSync(":memory:");
  let now = 1, due = { run: () => {}, ms: 0 };
  const stopOf = () => now < 1_000 ? null : { code: "expired" as const, reason: "over" };
  const transport = createClientTransport({ stopOf, barrierOf: () => null });
  const messages = createMessageProvider({ db, transport: transport.transport, frozen: false, primary: () => null });
  const grant = { session: "iris", role: "reviewer", tier: "B", expires: 1_000, leads: 1 } as const;
  const calls = createClientCalls({ messages, transport, kinds: createKinds(db), clock: () => now, stopOf,
    rules: { grantOfKey: () => grant, grantOf: () => grant, senderOf: () => ({ grant, lead: null }), holder: () => null, active: () => [], others: () => [], denial: () => null, limit: () => "A",
      judge: () => null, standing: () => { throw Error("not asked here"); } },
    timers: { set(run: () => void, ms: number) { due = { run, ms }; return 0; }, clear() {} }, isGuest: () => false, mayRead: () => true, isKept: () => false, isOwn: () => false, machineOf: () => null, changed() {},
    wakes: { tell: () => false, read() {}, look: () => ({ takes: () => true, count() {}, until: null }), mayHand: () => false, hasRoom: () => true, count() {}, limited: () => false, keepFolder() {} }, factsOf: () => ({ name: null, paused: false }), lastOf: () => null,
    prompts: { of: defaultRolePrompt } });
  const ends: unknown[] = [];
  const caller = { fingerprint: "key", end() {}, send(frame: Answer) { if ("end" in frame) ends.push(frame.end); return true; } };
  calls.receive(caller, { op: "text", call: "hello", id: 1, client: "other" });
  for (const handover of [true, false]) {
    now = 1;
    calls.receive(caller, { op: "text", call: "wait", id: 2, handover });
    assert.equal(due.ms, 999);
    now = 1_000;
    due.run();
  }
  assert.deepEqual(ends, ["expired", "expired"]);
  calls.close();
  messages.close();
  db.close();
});

// The calls alone, with a clock and a grant that a test sets. Nothing looks at the
// sessions by itself here, so only the call that comes can notice what changed.
function callsAlone(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  const at = { now: 1_000_000, expires: Infinity };
  const transport = createClientTransport({ stopOf: () => null, barrierOf: () => null });
  const messages = createMessageProvider({ db, transport: transport.transport, frozen: false, primary: () => null });
  const grant = () => ({ session: "iris", role: "reviewer", tier: "B", expires: at.expires, leads: 1 }) as const;
  const calls = createClientCalls({ messages, transport, kinds: createKinds(db), clock: () => at.now, stopOf: () => null,
    rules: { grantOfKey: grant, grantOf: grant, senderOf: () => ({ grant: grant(), lead: null }), holder: () => null, active: () => [], others: () => [], denial: () => null, limit: () => "A",
      judge: () => null, standing: () => { throw Error("not asked here"); } },
    timers: { set: () => 0, clear() {} }, isGuest: () => false, mayRead: () => true, isKept: () => false, isOwn: () => false, machineOf: () => null, changed() {},
    wakes: { tell: () => false, read() {}, look: () => ({ takes: () => true, count() {}, until: null }), mayHand: () => true, hasRoom: () => true, count() {}, limited: () => false, keepFolder() {} }, factsOf: () => ({ name: null, paused: false }), lastOf: () => null,
    prompts: { of: defaultRolePrompt } });
  t.after(() => { calls.close(); messages.close(); db.close(); });
  const frames: Answer[] = [];
  const caller = { fingerprint: "key", end() {}, send(frame: Answer) { frames.push(frame); return true; } };
  let id = 0;
  const call = (name: string, fields: object = {}) => {
    calls.receive(caller, { op: "text", call: name, id: ++id, ...fields });
    return frames.at(-1) as Answer & { error?: string; role?: object };
  };
  assert.equal(call("hello", { client: "other" }).error, undefined);
  return { at, call };
}

test("a refusal for an ended session counts as told, before anything else looked at the session", t => {
  const { at, call } = callsAlone(t);
  assert.ok(call("agents").role);
  assert.equal(call("agents").role, undefined);
  at.expires = at.now;
  assert.equal(call("agents").error, "expired");
  at.expires = Infinity;
  assert.ok(call("agents").role);
});

test("a clock that was set back holds no key at the limit of calls for longer than a minute", t => {
  const { at, call } = callsAlone(t);
  let error: string | undefined;
  for (let count = 0; count < 121; count++) ({ error } = call("agents"));
  assert.equal(error, "rate");
  at.now -= 30 * minute;
  assert.equal(call("agents").error, "rate");
  at.now += minute;
  assert.equal(call("agents").error, undefined);
});
