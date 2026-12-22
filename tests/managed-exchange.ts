import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "../src/client.js";
import { Relay } from "../src/relay.js";
import { Store } from "../src/store.js";

// Only the isolated probe supplies this local authorization. A Git HEAD
// request on a real service never authorizes a workspace change.
export async function exchange(
  home: string,
  prepareRevision: () => Promise<string>,
  verifyRevision: (sha: string) => void
) {
  const socket = join(home, "worker.sock");
  const db = join(home, "worker.sqlite");
  let relay = new Relay(new Store(db));
  const server = createServer(stream => relay.connect(stream));
  const sender = new Client(() => connect(socket));
  const worker = new Client(() => connect(socket));
  const id = randomUUID();
  let executions = 0;

  async function respond() {
    const delivery = await worker.call({ op: "inbox", id });
    assert.equal(delivery.id, id);
    assert.equal(delivery.kind, "git_head_request");
    assert.equal(delivery.workspace, "ar1");
    assert.equal(delivery.sender, "game");
    assert.equal(delivery.recipient, "unreal");
    assert.equal(delivery.revision, 1);
    const receipt = await worker.call({ op: "ack", id });
    assert.equal(receipt.id, id);
    const claim = await worker.call({ op: "claim", id });
    if (claim.execute === false) return claim.state;
    assert.equal(claim.execute, true);
    assert.equal(delivery.state, "pending");
    assert.equal(++executions, 1);
    const sha = await prepareRevision();
    const reply = await worker.call({ op: "reply", id, sha });
    assert.equal(reply.state, "completed");
    return reply.state;
  }

  function restart() {
    sender.close();
    worker.close();
    relay.close();
    relay = new Relay(new Store(db));
  }

  try {
    server.listen(socket);
    await once(server, "listening");
    for (const [role, client] of [["game", sender], ["unreal", worker]] as const) {
      const identity = await client.call({ op: "status" });
      assert.ok(typeof identity.fingerprint === "string");
      relay.pair(role, identity.fingerprint);
      assert.equal((await client.call({ op: "status" })).role, role);
    }
    const waiting = worker.call({ op: "wait", id, ms: 5000 });
    for (let i = 0; i < 100 && relay.status().waiting === 0; i++) await delay(10);
    assert.equal(relay.status().waiting, 1);
    const start = performance.now();
    const submitted = await sender.call({ op: "submit", id });
    assert.equal(submitted.duplicate, false);
    assert.equal((await waiting).id, id);

    try {
      await respond();
    } catch (error) {
      restart();
      const saved = await worker.call({ op: "inbox", id });
      if (executions && saved.state !== "completed") {
        assert.equal(saved.state, "outcome_unknown");
        assert.equal((await worker.call({ op: "claim", id })).execute, false);
      }
      throw error;
    }
    const result = await sender.call({ op: "inbox", id });
    assert.equal(result.kind, "git_head_result");
    assert.equal(result.id, id);
    assert.ok(typeof result.sha === "string");
    verifyRevision(result.sha);
    const acknowledged = await sender.call({ op: "ack", id });
    assert.ok(acknowledged.acknowledged);
    const durationMs = Math.round(performance.now() - start);

    restart();
    assert.equal((await sender.call({ op: "submit", id })).duplicate, true);
    assert.equal(await respond(), "completed");
    assert.equal((await sender.call({ op: "inbox", id })).sha, result.sha);
    assert.equal((await sender.call({ op: "inbox" })).empty, true);
    assert.equal((await worker.call({ op: "inbox" })).empty, true);
    assert.equal(executions, 1);
    assert.equal(relay.status().waiting, 0);
    return { durationMs, executions, replayBlocked: true, acknowledged: true };
  } finally {
    sender.close();
    worker.close();
    relay.close();
    server.close();
  }
}
