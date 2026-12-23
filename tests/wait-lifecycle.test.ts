import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { duplexPair } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "../src/client.js";
import { Relay } from "../src/relay.js";
import { Store } from "../src/store.js";
import { adapter, cleanupChild, disposable } from "./helpers.js";

// Long enough that only an early release can finish within the bound.
const longWait = 30_000;
const bound = 5000;
const sha = "a".repeat(40);

function fixture(t: TestContext) {
  const path = disposable(t) + "/store.sqlite";
  let relay = new Relay(new Store(path));
  const clients: Client[] = [];
  t.after(() => {
    for (const client of clients) client.close();
    relay.close();
  });
  return {
    get relay() { return relay; },
    restart() {
      relay.close();
      relay = new Relay(new Store(path));
    },
    async client(role: "game" | "unreal") {
      // Each dial reaches the current relay, so a call after a drop reconnects.
      const client = new Client(() => {
        const [near, far] = duplexPair();
        relay.connect(far);
        return near;
      });
      clients.push(client);
      relay.pair(role, String((await client.call({ op: "status" })).fingerprint));
      return client;
    },
    waiters: (count: number) =>
      t.waitFor(() => assert.equal(relay.status().waiting, count), { interval: 5 })
  };
}

// Complete one request and prove that nothing is left to deliver again.
async function finishOnce(relay: () => Relay, unreal: Client, id: string) {
  await unreal.call({ op: "ack", id });
  assert.equal((await unreal.call({ op: "claim", id })).execute, true);
  assert.equal((await unreal.call({ op: "claim", id })).execute, false);
  assert.equal((await unreal.call({ op: "reply", id, sha })).duplicate, false);
  assert.equal((await unreal.call({ op: "wait", ms: 20 })).timeout, true);
  assert.deepEqual({ ...relay().status().totals! }, {
    requests: 1, receipts: 1, claims: 1, replies: 1, acknowledgments: 0, unknown: 0
  });
}

test("an expired wait is released and never answers a later submission", { timeout: bound }, async t => {
  const f = fixture(t);
  const game = await f.client("game");
  const unreal = await f.client("unreal");
  assert.equal((await unreal.call({ op: "wait", ms: 20 })).timeout, true);
  assert.equal(f.relay.status().waiting, 0);
  const { expired, cancelled, connections } = f.relay.status().metrics;
  assert.deepEqual([expired, cancelled], [1, 0]);

  const id = randomUUID();
  assert.equal((await game.call({ op: "submit", id })).duplicate, false);
  // The client drops its connection on an unsolicited frame. Keeping the
  // same connection shows the expired waiter stayed silent.
  assert.equal((await unreal.call({ op: "wait", ms: longWait })).id, id);
  assert.equal(f.relay.status().metrics.connections, connections);
  await finishOnce(() => f.relay, unreal, id);
});

test("an answered wait stays silent when its original deadline passes", { timeout: bound }, async t => {
  const f = fixture(t);
  const game = await f.client("game");
  const unreal = await f.client("unreal");
  const id = randomUUID();
  await game.call({ op: "submit", id });
  const { connections } = f.relay.status().metrics;
  assert.equal((await unreal.call({ op: "wait", ms: 50 })).id, id);
  // A second answer would make the client drop this connection.
  await delay(120);
  assert.equal((await unreal.call({ op: "status" })).role, "unreal");
  assert.equal(f.relay.status().metrics.connections, connections);
  assert.equal(f.relay.status().metrics.expired, 0);
});

test("reconnecting after a cancelled wait delivers pending work once", { timeout: bound }, async t => {
  const f = fixture(t);
  const game = await f.client("game");
  const unreal = await f.client("unreal");
  const controller = new AbortController();
  const waiting = unreal.call({ op: "wait", ms: longWait }, controller.signal);
  await f.waiters(1);
  controller.abort();
  assert.equal((await waiting).error, "disconnected");
  await f.waiters(0);
  assert.equal(f.relay.status().metrics.cancelled, 1);
  assert.deepEqual(f.relay.status().online, ["game"]);

  const id = randomUUID();
  await game.call({ op: "submit", id });
  const { connections } = f.relay.status().metrics;
  assert.equal((await unreal.call({ op: "wait", ms: longWait })).id, id);
  assert.equal(f.relay.status().metrics.connections, connections + 1);
  assert.equal(f.relay.status().waiting, 0);
  await finishOnce(() => f.relay, unreal, id);
});

test("a relay restart releases waiters and resumes without a repeated delivery", { timeout: bound }, async t => {
  const f = fixture(t);
  const game = await f.client("game");
  const unreal = await f.client("unreal");
  const timers = () => process.getActiveResourcesInfo().filter(name => name === "Timeout").length;
  const before = timers();
  const waiting = unreal.call({ op: "wait", ms: longWait });
  await f.waiters(1);
  f.restart();
  assert.equal((await waiting).error, "disconnected");
  assert.equal(timers(), before);
  assert.equal(f.relay.status().waiting, 0);

  // The durable pairing survives. The interrupted wait itself does not.
  const resumed = unreal.call({ op: "wait", ms: longWait });
  await f.waiters(1);
  const id = randomUUID();
  await game.call({ op: "submit", id });
  assert.equal((await resumed).id, id);
  assert.equal((await game.call({ op: "submit", id })).duplicate, true);
  await finishOnce(() => f.relay, unreal, id);
});

test("a killed waiting process is released and its replacement receives the work", { timeout: 15_000 }, async t => {
  const relay = new Relay(new Store(disposable(t) + "/store.sqlite"));
  t.after(() => relay.close());
  const [game, lost, replacement] = await Promise.all([adapter(t), adapter(t), adapter(t)]);
  for (const peer of [game, lost, replacement]) relay.connect(peer.socket());
  relay.pair("game", String((await game.call("status")).fingerprint));
  relay.pair("unreal", String((await lost.call("status")).fingerprint));
  const successor = String((await replacement.call("status")).fingerprint);

  // The dead process cannot answer. The test adapter reads end of output
  // and fails to parse it, so the call settles instead of hanging.
  const abandoned = assert.rejects(lost.call("wait", { ms: longWait }), SyntaxError);
  await t.waitFor(() => assert.equal(relay.status().waiting, 1), { interval: 5 });
  const started = performance.now();
  lost.kill();
  await abandoned;
  await t.waitFor(() => assert.equal(relay.status().waiting, 0), { interval: 5, timeout: bound });
  assert.ok(performance.now() - started < bound);
  assert.equal(relay.status().metrics.cancelled, 1);

  const id = randomUUID();
  await game.call("submit", { id });
  // A new process is a new identity and needs fresh approval.
  assert.equal((await replacement.call("wait", { ms: longWait })).error, "unpaired");
  relay.revoke("unreal");
  relay.pair("unreal", successor);
  assert.equal((await replacement.call("wait", { ms: longWait })).id, id);
  await replacement.call("ack", { id });
  assert.equal((await replacement.call("claim", { id })).execute, true);
  await replacement.call("reply", { id, sha });
  assert.equal((await replacement.call("wait", { ms: 20 })).timeout, true);
  assert.equal(relay.status().metrics.claims, 1);
});

test("failure cleanup stops a child that ignores termination", { timeout: bound }, async t => {
  const child = spawn(process.execPath,
    ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('ready')"],
    { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  await once(child.stdout, "data");
  // Run the shared hook directly, as the runner would after a failed test.
  const hooks: Array<() => unknown> = [];
  cleanupChild({ after: (hook: () => unknown) => hooks.push(hook) } as unknown as TestContext, child);
  assert.equal(hooks.length, 1);
  await hooks[0]!();
  assert.equal(child.signalCode, "SIGKILL");
});
