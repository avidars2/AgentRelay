// Another program reads the store of an assembled service at the moment when the news of a transfer, or the received folder, is stored. ar7-news-told.test.ts starts
// this in a process of its own with a time limit, because the fault that it looks for keeps the whole process busy for ever, and then no
// time limit in here would work. No client, no model.
import "./no-client.js";
import "./no-store.js";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { transferNotices } from "../dashboard/src/shared/transfer.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { between } from "./ar7-assembled-kit.js";
import { settle, type Reply, type Service } from "./ar12-text-kit.js";
import { shortLockWait } from "./quick-store.js";

test("the service goes on, and the notice of the desk is told later", async t => {
  shortLockWait(t);
  const said: unknown[][] = [], { error } = console;
  console.error = (...line) => { said.push(line); };
  t.after(() => { console.error = error; });
  const f = await between(t), host = f.host as Service, db = f.store(host), { exec } = db;
  await f.receive(true);
  await f.tier(host, f.sable.id, "A");
  const id = await f.send(await f.folder(1));
  let reader: DatabaseSync | undefined;
  t.after(() => { if (reader?.isOpen) reader.close(); });
  // It begins to read right after his answer was committed, and goes on for a while.
  db.exec = sql => {
    if (!reader && !db.isTransaction && sql === "SAVEPOINT dash_transfer_news") {
      reader = new DatabaseSync(join(host.stateDirectory, "tasks.sqlite"));
      reader.exec("BEGIN");
      reader.prepare("SELECT count(*) FROM sqlite_master").get();
    }
    return exec.call(db, sql);
  };
  confirmed(await host.submit({ kind: "transfer_refuse", questionId: id, silence: false }));
  await until(() => said.length, "the line in the terminal");
  await settle(100);
  const rows = () => db.prepare("SELECT count(*) AS n FROM dash_transfer_news").get()!.n;
  assert.deepEqual([reader!.isOpen, db.isTransaction, rows(), said], [true, false, 0, [["AgentRelay could not store the news of a transfer for its chat (ERR_SQLITE_ERROR)."]]]);
  // While it still reads, a chat gets an answer.
  assert.equal((await f.sable.call("agents")).error, undefined);
  reader!.close();
  host.app.sessions.changed();
  await until(() => rows() === 1, "the line of the notice");
  const { transfers } = await f.sable.call("inbox") as Reply & { transfers?: { lines: { transfer: string; words: string }[] } };
  assert.deepEqual([transfers!.lines.map(({ transfer, words }) => [transfer, words]), said.length], [[[id, transferNotices.refused]], 1]);
});

test("the received folder: the choice is refused, the service goes on, and the next choice works", async t => {
  shortLockWait(t);
  const f = await between(t), away = f.away as Service, db = f.store(away), { exec } = db;
  let reader: DatabaseSync | undefined;
  t.after(() => { if (reader?.isOpen) reader.close(); });
  db.exec = sql => {
    if (!reader && !db.isTransaction && sql === "SAVEPOINT received_choose") {
      reader = new DatabaseSync(join(away.stateDirectory, "tasks.sqlite"));
      reader.exec("BEGIN");
      reader.prepare("SELECT count(*) FROM sqlite_master").get();
    }
    return exec.call(db, sql);
  };
  await assert.rejects(f.receive(true));
  away.app.sessions.changed();
  await settle(100);
  assert.deepEqual([reader!.isOpen, db.isTransaction, away.view().received!.path], [true, false, null]);
  assert.equal((await f.iris.call("agents")).error, undefined);
  reader!.close();
  away.app.sessions.changed();
  await settle(100);
  assert.equal(db.isTransaction, false);
  await f.receive(true);
  assert.notEqual(away.view().received!.path, null);
});
