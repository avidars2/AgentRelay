// Both sides of docs/ar12/frames.md together: connectors against the assembled
// service, with its real store and private socket in a temporary directory.
// Skipped while the service has no frames for chats (issue #60). Nothing has to
// be changed here when it gets them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { notice } from "../src/connector/chat.js";
import { taskEndpoint } from "../src/dashboard/sessions/ipc.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { memoryCredentials, until } from "./ar4-devices-kit.js";
import { chat } from "./ar12-connector-kit.js";
import { quiet, counts, desk as codexDesk, fakeCodex, wayOf } from "./ar12-wake-kit.js";
import { settle, tell } from "./ar12-text-kit.js";

const older = "The service has no frames for chats yet. Issue #60 adds them.";
type Texts = { texts: { message: string; text: string; from: { name: string }; replyTo: string | null }[] };

test("two chats join, write, listen, answer and come back after a restart", async t => {
  const desk = await assembled(t);
  const { store } = memoryCredentials();
  const options = { endpoint: () => taskEndpoint(desk.stateDirectory), store };
  const start = (conversation: string) => chat(t, options, { meta: { "antigravity.google/conversation_id": conversation } });
  let sable = await start("one");
  const first = await sable.call("join", { name: "sable" });
  if (first.value.error === "no_chats") return t.skip(older);
  assert.equal(first.isError, false, first.text);
  const iris = await start("two");
  const second = await iris.ok("join", { name: "iris" });
  assert.equal(first.value.agent, null);
  assert.equal(await sable.refused("inbox"), "no_session");

  await desk.start({ fingerprint: String(first.value.fingerprint) }, "Sable", "builder");
  await desk.start({ fingerprint: String(second.fingerprint) }, "Iris", "reviewer");
  const status = await sable.ok("status");
  assert.equal((status.agent as { name: string }).name, "Sable");
  assert.equal(await sable.refused("send", { toRole: "reviewer", text: "Please check the hall lights." }), "no_route");
  for (const [from, to] of [["builder", "reviewer"], ["reviewer", "builder"]]) {
    confirmed(await desk.submit({ kind: "route", from, to, tier: "B" }));
  }

  const listening = iris.call("listen");
  const sent = await sable.ok("send", { toRole: "reviewer", text: "Please check the hall lights.", ack: true });
  assert.equal((await listening).text, notice);
  const got = await iris.ok("inbox") as Texts;
  assert.deepEqual(got.texts.map(item => [item.message, item.text, item.from.name]), [[sent.message, "Please check the hall lights.", "Sable"]]);
  await iris.ok("reply", { message: got.texts[0]!.message, text: "Two are out." });
  const again = await sable.ok("send", { toRole: "reviewer", text: "Please check the hall lights.", ack: true, opId: sent.opId });
  assert.equal(again.repeat, true);
  assert.equal((again.deliveries as { state: string }[])[0]!.state, "acknowledged");

  // The window reloads before the chat has read the answer.
  await sable.close();
  sable = await start("one");
  const back = await sable.ok("join", { name: "sable" });
  assert.deepEqual([back.fingerprint, (back.agent as { name: string }).name], [first.value.fingerprint, "Sable"]);
  const answer = await sable.ok("inbox") as Texts;
  assert.deepEqual(answer.texts.map(item => [item.text, item.replyTo]), [["Two are out.", sent.message]]);
  assert.equal((await sable.ok("acknowledge", { message: answer.texts[0]!.message })).state, "acknowledged");

  const frozen = iris.call("listen");
  // Answered only after the service has the wait that came before it.
  await iris.ok("status");
  confirmed(await desk.submit({ kind: "freeze", enabled: true }));
  assert.match((await frozen).text, /listening ended\. The operator froze/);
  assert.equal(await sable.refused("inbox"), "frozen");
});

const as = (conversation: string) => ({ meta: { "antigravity.google/conversation_id": conversation } });

test("pause, tier, revoke, a used key, the operator's text and tasks work through the connector", async t => {
  const desk = await assembled(t);
  const { store } = memoryCredentials();
  const options = { endpoint: () => taskEndpoint(desk.stateDirectory), store };
  let own = await chat(t, options, as("th_1"));
  const first = await own.call("join", { name: "sable" });
  if (first.value.error === "no_chats") return t.skip(older);
  const id = await desk.start({ fingerprint: String(first.value.fingerprint) }, "Sable", "builder");
  const lead = await chat(t, options, as("th_2"));
  await desk.start({ fingerprint: String((await lead.ok("join")).fingerprint) }, "Fable", "orchestrator");
  const twin = await chat(t, options, as("th_1"));
  assert.equal(await twin.refused("join", { name: "sable" }), "key_refused");
  await twin.close();
  // Another conversation with the same name is a stranger, also while the
  // first one is closed and a text waits for it.
  confirmed(await desk.submit({ kind: "message", to: { kind: "agent", id }, text: "For Sable only", taskId: null, replyTo: null, ackRequested: false }));
  await own.close();
  const thief = await chat(t, options, as("th_9"));
  const taken = await thief.ok("join", { name: "sable" });
  assert.equal(taken.agent, null);
  assert.notEqual(taken.fingerprint, first.value.fingerprint);
  assert.equal(await thief.refused("inbox"), "no_session");
  await thief.close();
  own = await chat(t, options, as("th_1"));
  assert.equal((await own.ok("join", { name: "sable" })).fingerprint, first.value.fingerprint);
  assert.deepEqual((await own.ok("inbox") as Texts).texts.map(item => item.text), ["For Sable only"]);

  confirmed(await desk.submit({ kind: "message", to: { kind: "agent", id }, text: "Look at the roof.", taskId: null, replyTo: null, ackRequested: true }));
  const { texts } = await own.ok("wait", { ms: 1_000 }) as Texts;
  assert.equal(texts[0]!.text, "Look at the roof.");
  await own.ok("reply", { message: texts[0]!.message, text: "It is dry." });
  assert.ok(desk.view().messages.some(item => item.text === "It is dry."));
  assert.equal(await own.refused("send", { toAgent: "operator", text: "Hello" }), "unknown_agent");
  assert.equal(await own.refused("send", { toRole: "builder", text: "Hello" }), "self");
  confirmed(await desk.submit({ kind: "route", from: "builder", to: "orchestrator", tier: "A" }));
  assert.equal(await own.refused("send", { toRole: "orchestrator", text: "Hello" }), "route_tier");

  // A task from one chat to the other.
  const made = await lead.ok("task_create", { id: "roof", work: "research", instruction: "Look at the roof" });
  await lead.ok("task_update", { action: "deliver", id: "roof", version: made.version });
  const { job } = await own.ok("task_read", { id: "roof" }) as { job: { version: number } };
  const accepted = await own.ok("task_update", { action: "accept", id: "roof", version: job.version });
  const started = await own.ok("task_update", { action: "start", id: "roof", version: accepted.version });
  assert.equal(started.execute, true);
  const again = await own.ok("task_update", { action: "start", id: "roof", version: accepted.version, opId: started.opId });
  assert.deepEqual([again.duplicate, again.execute], [true, false]);
  await own.ok("report_usage", { used: 1, limit: 10, unit: "%", resetsAt: null });

  const listens = async () => {
    const open = own.call("listen");
    await own.ok("status");
    return open;
  };
  const paused = listens();
  await own.ok("status");
  confirmed(await desk.submit({ kind: "pause", agentId: id, paused: true }));
  assert.match((await paused).text, /The operator paused this agent/);
  assert.equal(await own.refused("inbox"), "paused");
  confirmed(await desk.submit({ kind: "pause", agentId: id, paused: false }));
  const revoked = listens();
  await own.ok("status");
  confirmed(await desk.submit({ kind: "revoke", agentId: id }));
  assert.match((await revoked).text, /the operator revoked this agent/);
  assert.equal(await own.refused("inbox"), "no_session");
  assert.equal((await own.ok("status")).fingerprint, first.value.fingerprint);
});

test("the limits of the service reach the chat, and an operator text lifts them", async t => {
  const desk = await assembled(t);
  const options = { endpoint: () => taskEndpoint(desk.stateDirectory), store: memoryCredentials().store };
  const own = await chat(t, options, { meta: { threadId: "th_1" } });
  const first = await own.call("join");
  if (first.value.error === "no_chats") return t.skip(older);
  const iris = await chat(t, options, { meta: { threadId: "th_2" } });
  const id = await desk.start({ fingerprint: String(first.value.fingerprint) }, "Sable", "builder");
  await desk.start({ fingerprint: String((await iris.ok("join")).fingerprint) }, "Iris", "reviewer");
  for (const [from, to] of [["builder", "reviewer"], ["reviewer", "builder"]]) {
    confirmed(await desk.submit({ kind: "route", from, to, tier: "B" }));
  }
  const write = () => own.call("send", { toRole: "reviewer", text: "Hello" });
  const sent: unknown[] = [];
  for (let round = 0; round < 3; round++) {
    for (let count = 0; count < 10; count++) sent.push((await write()).value.message);
    if (round === 0) {
      const full = await write();
      assert.equal(full.value.error, "reader_full");
      assert.match(String(full.value.next), /do not try again/);
    }
    assert.equal((await iris.ok("inbox") as Texts).texts.length, 10);
  }
  const stopped = await write();
  assert.equal(stopped.value.error, "write_limit");
  assert.match(String(stopped.value.next), /Only the operator/);

  // All thirty once more, page by page.
  const got: string[] = [];
  for (let page = 0; page < 4; page++) {
    const { texts } = await iris.ok("inbox", { repeat: true, ...(got.length ? { after: got.at(-1) } : {}) }) as Texts;
    got.push(...texts.map(item => item.message));
  }
  assert.deepEqual(got, sent);

  const speak = async () => confirmed(await desk.submit({ kind: "message", to: { kind: "agent", id }, text: "Go on.", taskId: null, replyTo: null, ackRequested: false }));
  await speak();
  await own.ok("inbox");
  // Now both answer each other until the chain ends.
  let message = String((await write()).value.message);
  let last = await iris.call("inbox");
  for (let turn = 0; !last.isError && turn < 20; turn++) {
    const who = turn % 2 ? own : iris;
    last = await who.call("reply", { message, text: "And you?" });
    if (!last.isError) {
      message = String(last.value.message);
      await (turn % 2 ? iris : own).ok("inbox");
    }
  }
  assert.equal(last.value.error, "chain_ended");
  await speak();
  assert.equal((await write()).isError, false);
});

test("old texts again are no look at what waits, so a chat that listens is told once", async t => {
  const desk = await assembled(t);
  const options = { endpoint: () => taskEndpoint(desk.stateDirectory), store: memoryCredentials().store };
  const own = await chat(t, options, { client: "antigravity-client", meta: { "antigravity.google/conversation_id": "one" } });
  const id = await desk.start({ fingerprint: String((await own.ok("join")).fingerprint) }, "Sable", "builder");
  confirmed(await desk.submit({ kind: "message", to: { kind: "agent", id }, text: "One", taskId: null, replyTo: null, ackRequested: false }));
  assert.equal((await own.call("listen")).text, notice);
  await own.ok("inbox", { repeat: true });
  let over = false;
  const next = own.call("listen").then(reply => { over = true; return reply; });
  await own.ok("status");
  assert.equal(over, false);
  assert.equal((await own.ok("inbox") as Texts).texts.length, 1);
  await own.close();
  await next.catch(() => {});
});

test("after a restart of the service a joined chat comes back alone and is woken, with no tool call in between",
  { timeout: 60_000, skip: process.platform === "win32" && "The stand-in for Codex is a script with a first line" }, async t => {
    const codex = fakeCodex(t);
    const { f } = await codexDesk(t, "", codex);
    const options = { endpoint: () => taskEndpoint(f.stateDirectory), store: memoryCredentials().store, returnMs: [20, 100] as const };
    const own = await chat(t, options, { client: "codex-mcp-client", meta: { threadId: "th_sable" } });
    const { fingerprint } = await own.ok("join") as { fingerprint: string };
    const id = await f.start({ fingerprint }, "Sable", "builder");
    for (const count of [1, 2]) {
      await f.restart();
      // Down long enough for more than one attempt.
      await until(() => f.app.sessions.isConnected(fingerprint) && wayOf(f, "Sable").way === "wakes", "the chat that came back");
      await tell(f, id, `Text ${count}`);
      await codex.ran(count);
      assert.deepEqual((await own.ok("inbox") as Texts).texts.map(item => item.text), [`Text ${count}`]);
      quiet(f);
    }
    assert.deepEqual(codex.threads(), ["th_sable", "th_sable"]);
    assert.deepEqual(counts(f, "Sable"), { "codex read": 2 });

    // Without access it does not come back.
    confirmed(await f.submit({ kind: "revoke", agentId: id }));
    await settle(400);
    assert.equal(f.app.sessions.isConnected(fingerprint), false);
    assert.deepEqual(f.view().clients, []);
    // The chat itself may still ask, and the operator may start again.
    assert.equal((await own.ok("status")).agent, null);
    await f.start({ fingerprint }, "Sable again", "builder");
    await f.restart();
    await until(() => f.app.sessions.isConnected(fingerprint), "the chat with its new session");

    // Nor does it when its client has gone.
    await own.close();
    await f.restart();
    await settle(400);
    assert.equal(f.app.sessions.isConnected(fingerprint), false);
  });
