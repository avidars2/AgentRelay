import assert from "node:assert/strict";
import { once } from "node:events";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { TaskJournal } from "../src/task-journal.js";
import { disposable } from "./helpers.js";

test("competing acceptances have one durable winner", { timeout: 10000 }, async t => {
  const path = join(disposable(t), "tasks.sqlite");
  let db = new DatabaseSync(path);
  t.after(() => db.close());
  const journal = new TaskJournal(db);
  const created = journal.create("build", 1);
  journal.apply("build", created.version, { kind: "deliver" }, 2);

  const workers = ["mac", "laptop"].map(session => new Worker(
    new URL("./task-claimant.js", import.meta.url), { workerData: { path, session } }
  ));
  t.after(async () => { await Promise.all(workers.map(worker => worker.terminate())); });
  const ready = await Promise.all(workers.map(worker => once(worker, "message")));
  assert.deepEqual(ready.flat(), ["ready", "ready"]);
  const answers = workers.map(worker => once(worker, "message"));
  for (const worker of workers) worker.postMessage("go");
  const results = (await Promise.all(answers)).flat();
  assert.equal(results.filter(value => value === "stale").length, 1);
  const winner = results.find(value => value !== "stale");
  assert.ok(winner === "mac" || winner === "laptop");
  const accepted = journal.current("build");
  assert.equal(accepted.owner, winner);
  const start = { kind: "start", session: winner } as const;
  const active = journal.apply("build", accepted.version, start, 4);
  db.close();

  db = new DatabaseSync(path);
  const reopened = new TaskJournal(db);
  assert.deepEqual(reopened.current("build"), active);
  assert.throws(() => reopened.apply("build", accepted.version, start, 5), /stale/);
  assert.throws(() => reopened.apply("build", active.version, start, 5), /invalid/);
  assert.equal(db.isTransaction, false);
  assert.equal(db.prepare("SELECT count(*) AS n FROM task_history").get()?.n, 4);
  assert.equal(reopened.recoverRunning(6), 1);
  assert.equal(reopened.recoverRunning(7), 0);
  const paused = reopened.current("build");
  assert.equal(paused.phase, "uncertain");
  assert.equal(paused.owner, winner);
  assert.throws(() => reopened.apply("build", paused.version, start, 7));
});
