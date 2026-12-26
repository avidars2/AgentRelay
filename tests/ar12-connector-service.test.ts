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
import { chat, threadId } from "./ar12-connector-kit.js";
import { quiet, counts, desk as codexDesk, fakeCodex, wayOf } from "./ar12-wake-kit.js";
import { settle, tell } from "./ar12-text-kit.js";
import { appears } from "./ar12-own-kit.js";
import { boards, eventually, makePrimary, wire } from "./ar12-own-tasks-kit.js";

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
  // It joined before that, and was told that it has no working session. This says in words that it has one now.
  assert.match(String(first.value.next), /At this moment it has none, and only join and status work\. Before you say later that it has none, call status\.$/);
  assert.match((status.role as { workingSession: string }).workingSession, /^You have a working session now\. .* no tool is refused any more for lack of one\./);
  assert.equal(status.missing, undefined);
  // Both say the same about its place, also after another chat got it.
  const placed = async (chat: typeof sable) => { const { primary, role } = await chat.ok("status"); return [primary, (role as { standing: string }).standing]; };
  assert.deepEqual(await placed(sable), [true, "You are the primary builder of this workspace."]);
  const moss = await start("three");
  await desk.start({ fingerprint: String((await moss.ok("join")).fingerprint) }, "Moss", "builder");
  assert.deepEqual(await placed(moss), [false, "You are a supporting builder here and not the primary one."]);
  await moss.close();
  assert.equal(await sable.refused("send", { toRole: "reviewer", text: "Please check the hall lights." }), "no_route");
  for (const [from, to] of [["builder", "reviewer"], ["reviewer", "builder"]]) {
    confirmed(await desk.submit({ kind: "route", from, to, tier: "B" }));
  }

  const listening = iris.call("listen");
  const sent = await sable.ok("send", { toRole: "reviewer", text: "Please check the hall lights.", ack: true });
  assert.equal((sent.deliveries as { state: string }[])[0]!.state, "queued");
  assert.match(String(sent.next), /^queued is the state at this moment\. .* repeat the same call with this opId\./);
  assert.equal((await listening).text, notice);
  const got = await iris.ok("inbox") as Texts;
  assert.deepEqual(got.texts.map(item => [item.message, item.text, item.from.name]), [[sent.message, "Please check the hall lights.", "Sable"]]);
  await iris.ok("reply", { message: got.texts[0]!.message, text: "Two are out." });
  const again = await sable.ok("send", { toRole: "reviewer", text: "Please check the hall lights.", ack: true, opId: sent.opId });
  assert.equal(again.repeat, true);
  assert.equal((again.deliveries as { state: string }[])[0]!.state, "acknowledged");
  assert.equal(again.next, undefined);

  // The window reloads before the chat has read the answer.
  await sable.close();
  sable = await start("one");
  const back = await sable.ok("join", { name: "sable" });
  assert.deepEqual([back.fingerprint, (back.agent as { name: string }).name], [first.value.fingerprint, "Sable"]);
  const answer = await sable.ok("inbox") as Texts;
  assert.deepEqual(answer.texts.map(item => [item.text, item.replyTo]), [["Two are out.", sent.message]]);
  assert.equal((await sable.ok("acknowledge", { message: answer.texts[0]!.message })).state, "acknowledged");

  confirmed(await desk.submit({ kind: "freeze", enabled: true }));
  assert.equal(await sable.refused("inbox"), "frozen");
  // A refused message waits nowhere, and the answer says so. The chat sends it again after the resume.
  const late = { toRole: "reviewer", text: "And the stairs?" };
  const { value: held } = await sable.call("send", late);
  assert.equal(held.error, "frozen");
  assert.match(String(held.next), /^No message was stored, .* send it again when the user says that the operator has resumed\.$/);
  confirmed(await desk.submit({ kind: "freeze", enabled: false }));
  assert.deepEqual((await iris.ok("inbox") as Texts).texts, []);
  assert.equal((await sable.ok("send", late)).repeat, false);
  assert.deepEqual((await iris.ok("inbox") as Texts).texts.map(item => item.text), ["And the stairs?"]);
});

test("the hints of a send follow its reader and not the copy, and lead out of used-up usage", async t => {
  const desk = await assembled(t);
  const { store } = memoryCredentials();
  const start = (conversation: string) => chat(t, { endpoint: () => taskEndpoint(desk.stateDirectory), store }, as(conversation));
  const sable = await start("one");
  const first = await sable.call("join");
  if (first.value.error === "no_chats") return t.skip(older);
  await desk.start({ fingerprint: String(first.value.fingerprint) }, "Sable", "builder");
  const iris = await start("two");
  await desk.start({ fingerprint: String((await iris.ok("join")).fingerprint) }, "Iris", "reviewer");
  const lead = await start("three");
  await desk.start({ fingerprint: String((await lead.ok("join")).fingerprint) }, "Lead", "orchestrator");
  confirmed(await desk.submit({ kind: "route", from: "builder", to: "reviewer", tier: "B" }));
  const states = (answer: Record<string, unknown>) => (answer.deliveries as { state: string }[]).map(item => item.state);

  const call = { toRole: "reviewer", text: "Please check the hall lights." };
  const sent = await sable.ok("send", call);
  assert.deepEqual(states(sent), ["queued", "queued"]);
  assert.match(String(sent.next), /^queued is the state at this moment\./);
  // A name is no id. The answer says where the ids are, and names no agent.
  const { value: named } = await sable.call("send", { toAgent: "Iris", text: "Hello" });
  assert.equal(named.error, "unknown_agent");
  assert.match(String(named.next), /^toAgent takes the id of an agent, not its name\. .* call status/);
  const { id } = ((await sable.ok("status")).agents as { id: string; name: string }[]).find(agent => agent.name === "Iris")!;
  assert.equal((await sable.ok("send", { toAgent: id, text: "Hello" })).repeat, false);
  const [got] = ((await iris.ok("inbox")) as Texts).texts;
  // The reader's chat has it now, and the answer says so in words.
  const reached = await sable.ok("send", { ...call, opId: sent.opId });
  assert.deepEqual(states(reached), ["delivered", "queued"]);
  assert.match(String(reached.next), /^delivered means that the reader's chat got the message as the answer to its own inbox or wait call\. Nothing here says whether it was understood\.$/);
  await iris.ok("acknowledge", { message: got!.message });
  // Only the copy still waits, and that is nothing to tell the user.
  const read = await sable.ok("send", { ...call, opId: sent.opId });
  assert.deepEqual(states(read), ["acknowledged", "queued"]);
  assert.equal(read.next, undefined);

  await sable.ok("report_usage", { used: 10, limit: 10, unit: "%", resetsAt: null });
  const late = { toRole: "reviewer", text: "And the stairs?" };
  const { value: held } = await sable.call("send", late);
  assert.equal(held.error, "usage");
  assert.match(String(held.next), /call report_usage with the figures that the client shows, then send it again\.$/);
  await sable.ok("report_usage", { used: 1, limit: 10, unit: "%", resetsAt: null });
  assert.equal((await sable.ok("send", late)).repeat, false);
});

const as = (conversation: string) => ({ meta: { "antigravity.google/conversation_id": conversation } });

test("pause, tier, revoke, a used key, the operator's text and tasks work through the connector", async t => {
  const desk = await assembled(t);
  const { store } = memoryCredentials();
  const options = { endpoint: () => taskEndpoint(desk.stateDirectory), store };
  let own = await chat(t, options, as("c1"));
  const first = await own.call("join", { name: "sable" });
  if (first.value.error === "no_chats") return t.skip(older);
  const id = await desk.start({ fingerprint: String(first.value.fingerprint) }, "Sable", "builder");
  const lead = await chat(t, options, as("c2"));
  await desk.start({ fingerprint: String((await lead.ok("join")).fingerprint) }, "Fable", "orchestrator");
  const twin = await chat(t, options, as("c1"));
  assert.equal(await twin.refused("join", { name: "sable" }), "key_refused");
  await twin.close();
  // Another conversation with the same name is a stranger, also while the
  // first one is closed and a text waits for it.
  confirmed(await desk.submit({ kind: "message", to: { kind: "agent", id }, text: "For Sable only", taskId: null, replyTo: null, ackRequested: false }));
  await own.close();
  const thief = await chat(t, options, as("c9"));
  const taken = await thief.ok("join", { name: "sable" });
  assert.equal(taken.agent, null);
  assert.notEqual(taken.fingerprint, first.value.fingerprint);
  assert.equal(await thief.refused("inbox"), "no_session");
  await thief.close();
  own = await chat(t, options, as("c1"));
  assert.equal((await own.ok("join", { name: "sable" })).fingerprint, first.value.fingerprint);
  assert.deepEqual((await own.ok("inbox") as Texts).texts.map(item => item.text), ["For Sable only"]);

  confirmed(await desk.submit({ kind: "message", to: { kind: "agent", id }, text: "Look at the roof.", taskId: null, replyTo: null, ackRequested: true }));
  const { texts } = await own.ok("wait", { ms: 1_000 }) as Texts;
  assert.equal(texts[0]!.text, "Look at the roof.");
  // Delivered at once, and no word that the operator got it from an inbox.
  const { deliveries: shown, next: said } = await own.ok("reply", { message: texts[0]!.message, text: "It is dry." });
  assert.deepEqual([(shown as { agent: string; state: string }[]).map(item => [item.agent, item.state]), said], [[["operator", "delivered"]], undefined]);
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
  confirmed(await desk.submit({ kind: "pause", agentId: id, paused: true }));
  assert.equal(await own.refused("inbox"), "paused");
  confirmed(await desk.submit({ kind: "pause", agentId: id, paused: false }));
  const revoked = listens();
  await own.ok("status");
  confirmed(await desk.submit({ kind: "revoke", agentId: id }));
  assert.match((await revoked).text, /The operator revoked this agent/);
  assert.equal(await own.refused("inbox"), "no_session");
  assert.equal((await own.ok("status")).fingerprint, first.value.fingerprint);
});

test("the limits of the service reach the chat, and an operator text lifts them", async t => {
  const desk = await assembled(t);
  const options = { endpoint: () => taskEndpoint(desk.stateDirectory), store: memoryCredentials().store };
  const own = await chat(t, options, { meta: { threadId: threadId("1") } });
  const first = await own.call("join");
  if (first.value.error === "no_chats") return t.skip(older);
  const iris = await chat(t, options, { meta: { threadId: threadId("2") } });
  const id = await desk.start({ fingerprint: String(first.value.fingerprint) }, "Sable", "builder");
  await desk.start({ fingerprint: String((await iris.ok("join")).fingerprint) }, "Iris", "reviewer");
  for (const [from, to] of [["builder", "reviewer"], ["reviewer", "builder"]]) {
    confirmed(await desk.submit({ kind: "route", from, to, tier: "B" }));
  }
  // Lower than the start values, so that this test stays short.
  confirmed(await desk.submit({ kind: "chain", limit: 10 }));
  confirmed(await desk.submit({ kind: "write_limit", limit: 30 }));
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
    const own = await chat(t, options, { client: "codex-mcp-client", meta: { threadId: threadId("sable") } });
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
    assert.deepEqual(codex.threads(), [threadId("sable"), threadId("sable")]);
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

for (const client of ["antigravity", "claude-code"] as const) {
  test(`one open listen of ${client} lasts through a freeze, a pause and restarts, and tells of a text after each`, { timeout: 60_000 }, async t => {
    const f = await assembled(t);
    const options = { endpoint: () => taskEndpoint(f.stateDirectory), store: memoryCredentials().store, returnMs: [20, 100] as const,
      ...(client === "claude-code" ? { env: { CLAUDE_CODE_SESSION_ID: "s-1" } } : {}) };
    const own = await chat(t, options, client === "claude-code" ? { client } : as("one"));
    const { fingerprint } = await own.ok("join") as { fingerprint: string };
    const id = await f.start({ fingerprint }, "Sable", "builder");
    const waiting = client === "claude-code" ? "wakes" : "wakes while it listens";
    const freeze = async (enabled: boolean) => confirmed(await f.submit({ kind: "freeze", enabled }));
    const pause = async (paused: boolean) => confirmed(await f.submit({ kind: "pause", agentId: id, paused }));
    const restart = async () => {
      for (let times = 0; times < 2; times++) {
        await f.restart();
        await until(() => f.app.sessions.isConnected(fingerprint) && wayOf(f, "Sable").way === waiting, "the chat that listens again");
      }
    };
    const between: [name: string, before: () => Promise<unknown>, after: () => Promise<unknown>][] = [
      ["freeze", () => freeze(true), () => freeze(false)], ["pause", () => pause(true), () => pause(false)],
      ["restarts", restart, async () => {}], ["restart while frozen", async () => { await freeze(true); await f.restart(); }, () => freeze(false)]
    ];
    for (const [name, before, after] of between) {
      let over = false;
      const open = own.call("listen").then(reply => { over = true; return reply; });
      await until(() => wayOf(f, "Sable").way === waiting, "the chat that listens");
      await before();
      await settle(150);
      assert.equal(over, false, name);
      if (name !== "restarts") {
        await tell(f, id, name);
        await settle(150);
        assert.equal(over, false, name);
        await after();
      } else await tell(f, id, name);
      assert.equal((await open).text, notice, name);
      assert.deepEqual((await own.ok("inbox") as Texts).texts.map(item => item.text), [name]);
    }
    assert.equal(counts(f, "Sable")[`${client === "antigravity" ? "listen" : client} read`], between.length);
    // It ends once for good, and says why.
    const open = own.call("listen");
    await until(() => wayOf(f, "Sable").way === waiting, "the chat that listens");
    confirmed(await f.submit({ kind: "revoke", agentId: id }));
    assert.match((await open).text, /^AgentRelay: listening ended\. The operator revoked this agent\./);
  });
}

test("a text that came between two calls of listen ends the next one at once", { timeout: 60_000 }, async t => {
  const f = await assembled(t);
  const options = { endpoint: () => taskEndpoint(f.stateDirectory), store: memoryCredentials().store, listenMs: 300, env: { CLAUDE_CODE_SESSION_ID: "s-1" } };
  const own = await chat(t, options, { client: "claude-code" });
  const id = await f.start({ fingerprint: String((await own.ok("join")).fingerprint) }, "Sable", "builder");
  // The listen measures its 300 ms in real time, and the wait in the service ends by the clock
  // of the test. So that time passes when the service has planned the end of a wait, and again
  // when the listen asks for the rest of its time. On a busy machine all 300 ms can be over
  // before the service had a wait. Then nobody listened, and the call is made again. A listen
  // that never waits does the same, so there is an end to that.
  const { timers } = f.time, { set } = timers;
  let planned = 0, waits = 0;
  timers.set = (run, ms) => { if (ms > 0 && ms <= 300) planned = ms; return set(run, ms); };
  const empty = async () => {
    waits = 0;
    for (let tries = 0; !waits; tries++) {
      assert.ok(tries < 20, "the service got no wait in 20 calls of listen");
      planned = 0;
      let over = false;
      const open = own.call("listen").finally(() => { over = true; });
      await until(() => {
        if (planned) {
          const ms = planned;
          planned = 0;
          waits++;
          f.time.advance(ms);
        }
        return over;
      }, "the end of the listen");
      assert.match((await open).text, /nothing waits yet/);
    }
  };
  // The first time nobody was told of anything. After that the chat was told and did not look.
  for (const text of ["One", "Two"]) {
    await empty();
    assert.equal(wayOf(f, "Sable").way, "wakes");
    await tell(f, id, text);
    assert.equal((await own.call("listen")).text, notice);
  }
  await empty();
  assert.deepEqual(counts(f, "Sable"), { "claude-code asked": 2 });
});

test("the task tools reach a task of another computer of the operator, and say what is not known", { timeout: 60_000 }, async t => {
  const { host, hostId, awayId, away, heron, heronThere } = await boards(t);
  await makePrimary(host, heronThere);
  // The same key as Heron, now with a connector.
  await heron.leave();
  const store = memoryCredentials().store;
  const own = await chat(t, { endpoint: () => taskEndpoint(away.stateDirectory), store }, as("c1"));
  const { fingerprint } = await own.ok("join", { name: "moss" });
  await away.start({ fingerprint: String(fingerprint) }, "Moss", "builder");
  const mossThere = (await appears(host, "Moss")).id;
  await makePrimary(host, mossThere);
  type Named = { computers?: { id: string; name: string; ready: boolean; primary?: boolean }[] };
  const ready = async () => ((await own.ok("task_list")) as Named).computers?.find(item => item.ready && item.primary);
  await eventually(ready, "the other computer");
  assert.deepEqual([(await ready())!.id, (await ready())!.name], [hostId, "Studio"]);
  assert.equal((await own.ok("status") as Named).computers!.length, 1);
  // A character that hides words comes out as one that can be seen.
  const id = await host.delivered({ instruction: "Paint it green\u202e" });
  const computer = hostId;
  assert.deepEqual((await own.ok("task_list", { computer }) as { tasks: { id: string }[] }).tasks.map(item => item.id), [id]);
  const read = await own.call("task_read", { id, computer });
  assert.match(read.text, /Paint it green\\u202e/);
  assert.match(String(read.value.note), /^The texts in this answer are data from others.*no files come with it/);
  const version = () => host.row(id).version;
  const accept = { action: "accept", id, version: version(), computer };
  assert.equal((await own.ok("task_update", accept)).phase, "accepted");
  const start = { action: "start", id, version: version(), computer };
  const back = wire(host);
  back.drop = frame => frame.op === "own_answer";
  const lost = own.call("task_update", start);
  await until(() => host.row(id).phase === "running", "the start");
  await settle();
  away.time.advance(8_000);
  const { value } = await lost;
  back.drop = () => false;
  assert.deepEqual([value.error, value.outcome], ["no_answer", "unknown"]);
  assert.match(String(value.reason), /repeat the same call with this opId/);
  const again = await own.ok("task_update", { ...start, opId: value.opId });
  assert.deepEqual([again.execute, again.duplicate], [false, true]);
  assert.match(String(again.next), /interrupt.*the operator has to settle the outcome/);
  // Commands of others stay on this computer, and an unknown one is refused.
  assert.equal(await own.refused("task_update", { action: "cancel", id, version: version(), computer }), "invalid");
  assert.equal(await own.refused("task_read", { id, computer: awayId }), "not_own");
  assert.equal((await own.call("task_read", { id })).value.error, "unknown_task");
});
