import assert from "node:assert/strict";
import { test } from "node:test";
import { disposable } from "./helpers.js";
import { serveTasks } from "../src/task-socket.js";
import { taskExchange } from "./task-exchange.js";
import { authenticate, challenge, Identity } from "../src/wire.js";

test("AR1 and AR3 signatures are isolated", () => {
  const key = new Identity();
  const nonce = challenge();
  assert.throws(() => authenticate(key.prove(nonce), nonce, "AR3"));
  assert.throws(() => authenticate(key.prove(nonce, "AR3"), nonce));
});

test("local CLI exchange, replay, forced operator death, restart and freeze", { timeout: 20000 }, async t => {
  let starts = 0;
  await taskExchange(disposable(t), async () => {
    starts++;
    return "checked-revision";
  }, sha => assert.equal(sha, "checked-revision"), true);
  assert.equal(starts, 1);
});

test("second operator and offline pairing fail without disturbing the listener", async t => {
  const home = disposable(t);
  const service = await serveTasks(home);
  try {
    await assert.rejects(serveTasks(home), { code: "EADDRINUSE" });
    assert.equal(service.operator({
      op: "grant", fingerprint: "a".repeat(32), role: "builder"
    }).error, "not_connected");
    assert.equal(service.operator({ op: "status" }).frozen, false);
  } finally {
    await service.close();
  }
});
