// A new conversation that joins with the name of an agent whose chat is gone. It
// stays a stranger. The page needs its name and the old fingerprint to offer a new
// session for it, and then sends the same actions as the form does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { taskEndpoint } from "../src/dashboard/sessions/ipc.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled, minute } from "./ar4-assembly-fixture.js";
import { memoryCredentials, until } from "./ar4-devices-kit.js";
import { fakeChatService } from "./ar12-fake-chat-service.js";
import { chat as connector, threadId } from "./ar12-connector-kit.js";
import { lied } from "./ar12-machines-kit.js";
import { chat, tell } from "./ar12-text-kit.js";

test("the operator sees the name that a chat says, and nothing follows from it", async t => {
  const f = await assembled(t);
  const old = await chat(f, undefined, { client: "codex", name: "sable" });
  const waiting = () => f.view().clients.find(item => item.fingerprint === old.fingerprint);
  assert.deepEqual(waiting()?.claims, { client: "codex", version: null, folder: null, wake: "none", name: "sable" });
  for (const name of ["", "Sable", ".sable", "sable one", "s".repeat(41), "sable\n", 7, null]) {
    assert.equal((await old.call("hello", { client: "codex", name })).error, "invalid", JSON.stringify(name));
  }
  const id = await f.start(old, "Sable", "builder");
  assert.deepEqual([f.agent("Sable").claims?.name, f.agent("Sable").fingerprint], ["sable", old.fingerprint]);
  await tell(f, id, "For the first Sable only");

  const thief = await chat(f, undefined, { client: "codex", name: "sable" });
  assert.equal((await thief.call("hello", { client: "codex", name: "sable" })).agent, null);
  assert.equal((await thief.call("inbox")).error, "no_session");
  // The claim goes with the connection. The fingerprint is that of the session.
  await old.leave();
  await until(() => f.agent("Sable").state === "offline", "the old chat to be away");
  assert.deepEqual([f.agent("Sable").claims, f.agent("Sable").fingerprint], [null, old.fingerprint]);
  assert.equal((await thief.call("inbox")).error, "no_session");
  // A chat that says no name shows none.
  const plain = await chat(f);
  assert.equal("name" in f.view().clients.find(item => item.fingerprint === plain.fingerprint)!.claims!, false);
});

test("a new chat gets the place of a gone one through the actions of the form, one after the other", async t => {
  const f = await assembled(t);
  const old = await chat(f, undefined, { client: "codex", name: "sable" });
  const oldId = await f.start(old, "Sable", "builder");
  confirmed(await f.submit({ kind: "role", agentId: oldId, role: "builder", primary: true }));
  await tell(f, oldId, "For the first Sable only");
  confirmed(await f.submit({ kind: "pause", agentId: oldId, paused: true }));
  await old.leave();
  await until(() => f.agent("Sable").state === "offline", "the old chat to be away");
  const next = await chat(f, undefined, { client: "codex", name: "sable" });

  confirmed(await f.submit({ kind: "grant", clientId: next.fingerprint, name: "Sable", role: "builder", tier: "B", confirmed: false, durationMs: 7_200_000 }));
  const now = () => f.view().agents.find(agent => agent.fingerprint === next.fingerprint)!;
  const then = () => f.view().agents.find(agent => agent.id === oldId);
  assert.deepEqual([now().name, now().role, now().tier, then()?.primary], ["Sable", "builder", "B", true]);
  assert.notEqual(now().id, oldId);
  // The page pauses first, so that a paused agent does not work in between.
  confirmed(await f.submit({ kind: "pause", agentId: now().id, paused: true }));
  confirmed(await f.submit({ kind: "role", agentId: now().id, role: "builder", primary: true }));
  confirmed(await f.submit({ kind: "revoke", agentId: oldId }));
  assert.deepEqual([now().primary, now().session?.paused, then()?.session ?? null, then()?.primary ?? false], [true, true, null, false]);

  // What waited for the old one is not for the new one.
  confirmed(await f.submit({ kind: "pause", agentId: now().id, paused: false }));
  assert.deepEqual(await next.reads(), []);
  // The old conversation is a stranger now.
  const back = await chat(f, old.identity, { client: "codex", name: "sable" });
  assert.equal((await back.call("inbox")).error, "no_session");
});

test("the name stays on this computer, and a chat of another one shows no fingerprint", async t => {
  const { f, line, malloryId } = await lied(t);
  const sable = await chat(f, undefined, { client: "codex", folder: "/work/named", name: "sable" });
  await f.start(sable, "Named", "builder");
  await until(() => line.last("chat_list")!.chats.some(item => item.claims?.folder === "named"), "the chat in the list");
  assert.deepEqual([f.agent("Named").claims?.name, f.agent("Named").fingerprint], ["sable", sable.fingerprint]);
  assert.equal(JSON.stringify(line.frames).includes("sable"), false);
  assert.equal(f.view().agents.find(agent => agent.id === malloryId)!.fingerprint, undefined);
});

test("the connector says the name that its chat joined with, also when it connects again, and none otherwise", async t => {
  const service = await fakeChatService(t);
  const own = await connector(t, service, { meta: { threadId: threadId("1") } });
  await own.ok("join", { name: "sable" });
  await own.ok("status");
  assert.deepEqual([...new Set(service.calls("hello").map(frame => (frame as { name?: string }).name))], ["sable"]);
  const before = service.calls("hello").length;
  const plain = await connector(t, service, { meta: { threadId: threadId("2") } });
  await plain.ok("join");
  assert.ok(service.calls("hello").slice(before).every(frame => !("name" in frame)));
});

test("through the connector a second conversation with the name is shown with it, and is a stranger", async t => {
  const f = await assembled(t);
  const { store } = memoryCredentials();
  const start = (conversation: string) => connector(t, { endpoint: () => taskEndpoint(f.stateDirectory), store },
    { meta: { "antigravity.google/conversation_id": conversation } });
  const old = await start("one");
  const { fingerprint } = await old.ok("join", { name: "sable" });
  await f.start({ fingerprint: String(fingerprint) }, "Sable", "builder");
  await old.close();
  await until(() => f.agent("Sable").state === "offline", "the old chat to be away");
  const next = await start("two");
  const joined = await next.ok("join", { name: "sable" });
  assert.equal(joined.agent, null);
  const client = f.view().clients.find(item => item.fingerprint === joined.fingerprint)!;
  assert.equal(client.claims?.name, "sable");
  assert.notEqual(client.fingerprint, f.agent("Sable").fingerprint);
});

test("the view says since when a chat is away, also after a short return and a restart of the service", async t => {
  const f = await assembled(t);
  const old = await chat(f, undefined, { client: "codex", name: "sable" });
  await f.start(old, "Sable", "builder");
  const since = () => f.agent("Sable").awaySince;
  const away = () => until(() => f.agent("Sable").state === "offline", "the chat to be away");
  assert.equal(since(), undefined);
  f.time.advance(minute);
  await old.leave();
  await away();
  const first = since()!;
  assert.equal(first, f.view().now);
  f.time.advance(4 * minute);
  assert.equal(since(), first);
  // It was here in between, so the time begins again.
  const back = await chat(f, old.identity, { client: "codex", name: "sable" });
  assert.equal(since(), undefined);
  await back.leave();
  await away();
  assert.equal(since(), f.view().now);
  assert.ok(since()! >= first + 4 * minute);
  // Nothing is known of the time before the start, so it counts from there.
  f.time.advance(10 * minute);
  await f.restart();
  assert.equal(f.agent("Sable").state, "offline");
  assert.ok(f.view().now - since()! < minute);
});

test("neither the service nor the connector prints the name", async t => {
  const printed: string[] = [];
  for (const how of ["log", "info", "warn", "error", "debug"] as const) t.mock.method(console, how, (...words: unknown[]) => { printed.push(words.map(String).join(" ")); });
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream) as (...input: unknown[]) => boolean;
    t.mock.method(stream, "write", (...input: unknown[]) => { printed.push(String(input[0])); return write(...input); });
  }
  const f = await assembled(t);
  const options = { endpoint: () => taskEndpoint(f.stateDirectory), store: memoryCredentials().store };
  const own = await connector(t, options, { meta: { threadId: threadId("quiet") } });
  const { fingerprint } = await own.ok("join", { name: "zq7quiet" });
  await f.start({ fingerprint: String(fingerprint) }, "Sable", "builder");
  await own.ok("status");
  await own.close();
  await until(() => f.agent("Sable").state === "offline", "the chat to be away");
  assert.deepEqual(printed.filter(text => text.includes("zq7quiet")), []);
});

test("an older dashboard that refuses the name gets the chat the advice to restart it", async t => {
  const service = await fakeChatService(t);
  service.order.refuse.set("hello", "invalid");
  const advice = /Restart the dashboard after updating AgentRelay/;
  const named = await connector(t, service, { meta: { threadId: threadId("1") } });
  const refused = await named.call("join", { name: "sable" });
  assert.equal(refused.value.error, "invalid");
  assert.match(String(refused.value.reason), advice);
  // Without a name the older one has nothing to refuse, so the reason is another.
  const plain = await connector(t, service, { meta: { threadId: threadId("2") } });
  assert.doesNotMatch(String((await plain.call("join")).value.reason), advice);
  // The same when it met the older one only at a later hello.
  service.order.refuse.clear();
  await named.ok("join", { name: "sable" });
  service.order.refuse.set("hello", "invalid");
  assert.match(String((await named.call("status")).value.reason), advice);
});
