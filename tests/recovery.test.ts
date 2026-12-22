import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { Store } from "../src/store.js";
import { disposable } from "./helpers.js";

function crash(path: string, id: string, step: string) {
  const child = spawnSync(process.execPath, ["dist/tests/crash.js", path, id, step],
    { timeout: 5000, killSignal: "SIGKILL" });
  assert.ifError(child.error);
  assert.equal(child.status, 75);
}

test("lost submit response and crash after claim require reconciliation", t => {
  const path = disposable(t) + "/store.sqlite";
  const id = randomUUID();
  crash(path, id, "submit");
  let store = new Store(path);
  assert.equal(store.change(store.session("a")!, { op: "submit", id }).duplicate, true);
  assert.equal(store.inbox("unreal")?.id, id);
  store.close();
  crash(path, id, "claim");
  store = new Store(path);
  t.after(() => store.close());
  assert.equal(store.inbox("unreal")?.state, "outcome_unknown");
  assert.equal(store.change(store.session("b")!, { op: "claim", id }).execute, false);
  store.revoke("unreal");
  store.pair("unreal", "c");
  assert.equal(store.change(store.session("c")!, { op: "claim", id }).execute, false);
  assert.throws(() => store.change(store.session("c")!, { op: "reply", id, sha: "a".repeat(40) }), /not_owner/);
});

test("lost reply response preserves the original result", t => {
  const path = disposable(t) + "/store.sqlite";
  const id = randomUUID();
  crash(path, id, "submit");
  crash(path, id, "reply");
  const store = new Store(path);
  t.after(() => store.close());
  const sha = "f".repeat(40);
  assert.equal(store.inbox("game")?.sha, sha);
  assert.equal(store.change(store.session("b")!, { op: "reply", id, sha }).duplicate, true);
  assert.equal(store.change(store.session("b")!, { op: "claim", id }).execute, false);
});

test("two concurrent SQLite claim writers yield one execution grant", { timeout: 10000 }, async t => {
  const path = disposable(t) + "/store.sqlite";
  const id = randomUUID();
  crash(path, id, "submit");
  const store = new Store(path);
  store.change(store.session("b")!, { op: "ack", id });
  store.close();
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const workers = [1, 2].map(() => new Worker(new URL("./racer.js", import.meta.url),
    { workerData: { path, id, gate } }));
  await Promise.all(workers.map(worker => once(worker, "message")));
  const results = Promise.all(workers.map(worker => once(worker, "message")));
  Atomics.store(gate, 0, 1);
  Atomics.notify(gate, 0);
  assert.deepEqual((await results).flat().sort(), [false, true]);
});
