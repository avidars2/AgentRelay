import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { PassThrough, duplexPair as pair } from "node:stream";
import { Client } from "../src/client.js";
import { diagnostics } from "../src/diagnostics.js";
import { Relay } from "../src/relay.js";
import { Store } from "../src/store.js";
import { Identity, receive, send } from "../src/wire.js";
import { adapter, disposable } from "./helpers.js";

test("independent MCP processes, cold restart, redelivery and no idle polling", { timeout: 15000 }, async t => {
  const path = disposable(t) + "/store.sqlite";
  let restartRequested = false;
  let relay = new Relay(new Store(path), () => { restartRequested = true; });
  t.after(() => relay.close());
  const [game, unreal] = await Promise.all([adapter(t), adapter(t)]);
  relay.connect(game.socket());
  relay.connect(unreal.socket());
  const a = (await game.call("status")).fingerprint as string;
  const b = (await unreal.call("status")).fingerprint as string;
  assert.match(a, /^[a-f0-9]{32}$/);
  assert.notEqual(a, b);
  assert.equal((await game.call("inbox")).error, "unpaired");
  relay.pair("game", a);
  relay.pair("unreal", b);
  assert.throws(() => relay.pair("game", b));
  assert.equal((await game.call("status")).role, "game");
  assert.equal((await unreal.call("status")).role, "unreal");
  const id = randomUUID();
  const sha = "a".repeat(40);
  for (const extra of [{ sender: "game" }, { role: "game" }, { workspace: "other" }, { command: "x" }]) {
    assert.equal((await game.call("submit", { id, ...extra })).error, "invalid");
  }
  assert.equal((await unreal.call("submit", { id })).error, "forbidden");
  assert.equal((await game.call("claim", { id })).error, "forbidden");
  assert.equal((await unreal.call("wait", { ms: 45001 })).error, "invalid");
  const timeout = await unreal.call("wait", { ms: 35 });
  assert.equal(timeout.timeout, true);
  const baseline = relay.status();
  const cpu = process.cpuUsage();
  const start = performance.now();
  await delay(200);
  const idle = { ms: performance.now() - start, cpuUs: process.cpuUsage(cpu), rss: process.memoryUsage().rss };
  const after = relay.status();
  assert.deepEqual(after.metrics, { ...baseline.metrics, sql: baseline.metrics.sql + 3 });
  const waiting = unreal.call("wait", { ms: 2000 });
  await t.waitFor(() => assert.equal(relay.status().waiting, 1), { interval: 5 });
  const sent = performance.now();
  const submission = await game.call("submit", { id });
  assert.equal(submission.duplicate, false);
  const request = await waiting;
  const latency = performance.now() - sent;
  assert.equal(request.id, id);
  assert.equal(request.sender, "game");
  assert.deepEqual(await game.call("inbox", { id }), { empty: true });
  assert.equal((await game.call("ack", { id })).error, "missing");
  assert.equal((await unreal.call("claim", { id })).error, "receipt_required");
  assert.equal((await unreal.call("reply", { id, sha })).error, "not_owner");
  await unreal.call("ack", { id });
  assert.equal((await unreal.call("ack", { id })).duplicate, true);
  assert.equal((await unreal.call("claim", { id })).execute, true);
  assert.equal((await unreal.call("claim", { id })).execute, false);
  const answer = game.call("wait", { id, ms: 2000 });
  await unreal.call("reply", { id, sha });
  assert.equal((await answer).sha, sha);
  assert.equal((await unreal.call("reply", { id, sha: "b".repeat(40) })).error, "conflict");
  assert.equal((await unreal.call("reply", { id, sha: "x" })).error, "invalid");
  assert.equal((await game.call("ack", { id })).duplicate, false);
  const closed = once(unreal.socket(), "close");
  await unreal.call("disconnect", { ms: 20 });
  await closed;
  assert.deepEqual(relay.status().online, ["game"]);
  const second = randomUUID();
  await game.call("submit", { id: second });
  assert.equal(restartRequested, true);
  t.diagnostic(JSON.stringify({ idle, timeout, latency, waitedMs: request.waitedMs, before: relay.status() }));
  const gameClosed = once(game.socket(), "close");
  relay.close();
  await gameClosed;
  relay = new Relay(new Store(path));
  relay.connect(game.socket(4));
  relay.connect(unreal.socket(4));
  assert.equal((await unreal.call("inbox")).id, second);
  assert.equal((await game.call("submit", { id: second })).duplicate, true);
  await unreal.call("ack", { id: second });
  assert.equal((await unreal.call("claim", { id: second })).execute, true);
  await unreal.call("reply", { id: second, sha });
  assert.equal((await game.call("inbox")).sha, sha);
  // Withhold the game receipt and replay both deliveries.
  assert.equal((await game.call("submit", { id: second })).sha, sha);
  assert.equal((await game.call("inbox")).id, second);
  assert.equal((await unreal.call("claim", { id: second })).execute, false);
  assert.equal((await unreal.call("reply", { id: second, sha })).duplicate, true);
  await game.call("ack", { id: second });
  assert.deepEqual(await game.call("inbox"), { empty: true });
  assert.deepEqual({ ...relay.status().totals! }, {
    requests: 2, receipts: 2, claims: 2, replies: 2, acknowledgments: 2, unknown: 0
  });
  const outstanding = unreal.call("wait", { ms: 3000 });
  await t.waitFor(() => assert.equal(relay.status().waiting, 1), { interval: 5 });
  relay.revoke("unreal");
  assert.equal((await outstanding).error, "unpaired");
  assert.equal((await unreal.call("inbox", { id })).error, "unpaired");
  t.diagnostic(JSON.stringify({ after: relay.status() }));
});

function local(relay: Relay) {
  return new Client(() => {
    const [client, server] = pair();
    relay.connect(server);
    return client;
  });
}


test("disconnect cancels a pending wait", async t => {
  const relay = new Relay(new Store(disposable(t) + "/store.sqlite"));
  t.after(() => relay.close());
  const client = local(relay);
  const { fingerprint } = await client.call({ op: "status" });
  relay.pair("unreal", String(fingerprint));
  const controller = new AbortController();
  const waiting = client.call({ op: "wait", ms: 5000 }, controller.signal);
  await t.waitFor(() => assert.equal(relay.status().waiting, 1), { interval: 5 });
  controller.abort();
  assert.equal((await waiting).error, "disconnected");
  await t.waitFor(() => assert.equal(relay.status().metrics.cancelled, 1), { interval: 5 });
  assert.equal(relay.status().waiting, 0);
  client.close();
});

test("reject replayed registration proof and oversized frames", async t => {
  const relay = new Relay(new Store(disposable(t) + "/store.sqlite"));
  t.after(() => relay.close());
  for (const invalid of [new Identity().prove("a".repeat(64)), "x".repeat(5000)]) {
    const [client, server] = pair();
    const closed = once(server, "close");
    receive(client, () => send(client, invalid));
    relay.connect(server);
    await closed;
    assert.equal(relay.status().metrics.registrations, 0);
    client.destroy();
  }
});

test("interactive diagnostics use the same registration and authorization", async t => {
  const relay = new Relay(new Store(disposable(t) + "/store.sqlite"));
  t.after(() => relay.close());
  const input = new PassThrough();
  const output = new PassThrough();
  const finished = diagnostics(local(relay), input, output);
  const [first] = await once(output, "data");
  const initial = JSON.parse(first);
  assert.equal(initial.role, "unpaired");
  relay.pair("game", initial.fingerprint);
  const response = once(output, "data");
  input.write('{"op":"status"}\n');
  const status = JSON.parse((await response)[0]);
  assert.equal(status.role, "game");
  const denied = once(output, "data");
  input.write(JSON.stringify({ op: "claim", id: status.newRequestId }) + "\n");
  assert.equal(JSON.parse((await denied)[0]).error, "forbidden");
  const bad = once(output, "data");
  input.end("malformed\n");
  assert.equal(JSON.parse((await bad)[0]).error, "invalid");
  await finished;
});

test("strict service validation and pairing expiry protect stored state", async t => {
  const store = new Store(disposable(t) + "/store.sqlite");
  const relay = new Relay(store);
  t.after(() => relay.close());
  const [client, server] = pair();
  const key = new Identity();
  let phase = 0;
  const records: Record<string, unknown>[] = [];
  receive(client, frame => {
    if (phase++ === 0) send(client, key.prove(frame));
    else if (phase === 2) send(client, { op: "status" });
    else records.push(frame as Record<string, unknown>);
  });
  relay.connect(server);
  await delay(10);
  const fingerprint = String(records.shift()?.fingerprint);
  relay.pair("game", fingerprint);
  const id = randomUUID();
  send(client, { op: "submit", id, sender: "unreal" });
  send(client, { op: "submit", id, workspace: "other" });
  send(client, { op: "submit", id });
  send(client, { op: "submit", id, payload: "other" });
  await delay(10);
  assert.deepEqual(records.map(r => r.error ?? r.duplicate), ["invalid", "invalid", false, "invalid"]);
  const session = store.session(fingerprint)!;
  t.mock.method(Date, "now", () => session.expires);
  send(client, { op: "inbox" });
  await delay(10);
  assert.equal(records.at(-1)?.error, "unpaired");
  client.destroy();
});

test("a second thread on a paired MCP adapter cannot inherit or disconnect it", { timeout: 5000 }, async t => {
  const relay = new Relay(new Store(disposable(t) + "/store.sqlite"));
  t.after(() => relay.close());
  const host = await adapter(t);
  const other = { threadId: randomUUID() };
  for (const meta of [{}, { threadId: "" }, { threadId: 1 }, { threadId: " " }]) {
    assert.deepEqual(await host.call("status", other, meta), { error: "thread_required" });
  }
  assert.equal(relay.status().metrics.calls, 0);
  relay.connect(host.socket());
  const { fingerprint, threadBound } = await host.call("status");
  assert.equal(threadBound, true);
  relay.pair("game", String(fingerprint));
  assert.equal((await host.call("status")).role, "game");
  const id = randomUUID();
  const before = relay.status().metrics.calls;
  for (const op of ["status", "inbox", "wait", "submit", "ack", "claim", "reply", "disconnect"]) {
    assert.deepEqual(await host.call(op, { id }, other), { error: "thread_mismatch" });
  }
  assert.deepEqual(await host.call("submit", { id }, {}), { error: "thread_required" });
  assert.deepEqual(await host.call("status", other), { error: "invalid" });
  assert.equal(relay.status().metrics.calls, before);
  assert.deepEqual(relay.status().online, ["game"]);
  assert.equal((await host.call("submit", { id })).duplicate, false);
  const closed = once(host.socket(), "close");
  await host.call("disconnect", { ms: 1 });
  await closed;
  relay.connect(host.socket(4));
  assert.deepEqual(await host.call("status", {}, other), { error: "thread_mismatch" });
  const reconnected = await host.call("status");
  assert.equal(reconnected.fingerprint, fingerprint);
  assert.equal(reconnected.role, "game");
});
