// The store of running transfers says "none" without a query as long as there never was one. A stale "none" would hide a transfer
// from a freeze, a cancel or a new rule, so these tests look for each way in which it could be stale.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { openRunning, type Running } from "../src/dashboard/transfer/running-store.js";
import { serveTasks } from "../src/task-socket.js";
import { ownFolder } from "./ar7-kit.js";
import { disposable } from "./helpers.js";

const other = "o".repeat(32), over = crypto.randomUUID(), lists = { rows: [], left: [], files: [] };
const one = (id: string, more: Partial<Running> = {}): Running => ({
  machine: "m".repeat(32), id, out: true, other, key: "k", from: "a", to: "b", part: null, root: null, print: null, state: "offered", opened: false, checking: false, asking: false,
  offered: { id, from: "a", to: "b", kind: "file", first: "f", files: 1, bytes: 1, rows: 1, digest: "d", left: 0, asked: false },
  there: 0, tries: 0, waits: 0, doneFiles: 0, doneBytes: 0, made: 1, queued: 1, offeredAt: 1, moved: 1, nextTry: 0, carried: 0, reason: null, space: null, over: null, saidBy: null, digest: null, ...more
});
type Store = ReturnType<typeof openRunning>;
// What live(), since() and others() find.
const seen = (store: Store) => [store.live().length, store.since(0, 9).length, store.others().length];
const none = [0, 0, 0];
function open(t: TestContext, path = ":memory:") {
  const db = new DatabaseSync(path);
  t.after(() => { if (db.isOpen) db.close(); });
  return db;
}
// How many questions the store asks for work.
function asks(db: DatabaseSync, work: () => unknown) {
  const { prepare } = db;
  let count = 0;
  db.prepare = (...what) => { count++; return prepare.apply(db, what); };
  try { work(); } finally { db.prepare = prepare; }
  return count;
}
const begins = {
  add: (store: Store) => { assert.equal(store.add(one(crypto.randomUUID()), lists), true); },
  tell: (store: Store) => { store.tell(other, over, 1, false); }
};
const found = { add: [1, 0, 1], tell: [0, 0, 1] };

test("without a transfer nothing is asked, and add() and tell() end that before they write, also when the write fails or is undone", t => {
  for (const how of ["add", "tell"] as const) {
    const db = open(t), store = openRunning(db);
    assert.equal(asks(db, () => assert.deepEqual(seen(store), none)), 0);
    // The write itself fails.
    const { prepare } = db;
    let during = -1;
    db.prepare = () => { db.prepare = prepare; during = asks(db, () => seen(store)); throw new Error("disk"); };
    assert.throws(() => begins[how](store), /disk/);
    // It was off already when the write began, and it stays off.
    assert.deepEqual([during, asks(db, () => assert.deepEqual(seen(store), none))], [3, 3]);
    begins[how](store);
    assert.deepEqual(seen(store), found[how]);

    // The step is undone. In it and after it the database is asked.
    const again = open(t), second = openRunning(again);
    again.exec("BEGIN");
    begins[how](second);
    assert.deepEqual(seen(second), found[how]);
    again.exec("ROLLBACK");
    assert.equal(asks(again, () => assert.deepEqual(seen(second), none)), 3);
    begins[how](second);
    assert.deepEqual(seen(second), found[how]);
  }
});

test("a row that another opening of the same database wrote is found, over the same connection, over another one and through a link to the file", t => {
  const folder = ownFolder(t);
  for (const how of ["add", "tell"] as const) {
    const db = open(t), first = openRunning(db), second = openRunning(db);
    begins[how](second);
    assert.deepEqual(seen(first), found[how]);

    const path = join(folder, `${how}.sqlite`), link = join(folder, `${how}-link.sqlite`), mine = openRunning(open(t, path));
    symlinkSync(path, link);
    for (const [at, where] of [path, link].entries()) {
      const theirs = openRunning(open(t, where));
      if (at) theirs.tell(`${at}`, crypto.randomUUID(), 1, false); else begins[how](theirs);
      assert.equal(seen(mine)[2], at + 1);
    }
    assert.equal(seen(mine)[0], found[how][0]);
  }
  // The other one through the link alone.
  const path = join(folder, "alone.sqlite"), link = join(folder, "alone-link.sqlite"), mine = openRunning(open(t, path));
  symlinkSync(path, link);
  begins.add(openRunning(open(t, link)));
  assert.deepEqual(seen(mine), found.add);
});

test("only a query that finds nothing begins it: not a row, not one that is over, not an error, and not a step that is still open", t => {
  for (const fill of [begins.add, begins.tell, (store: Store) => { store.add(one(crypto.randomUUID(), { state: "arrived", over: 5 }), lists); }]) {
    // Another process wrote it before this one opened the store, so nothing here knows of it.
    const path = join(ownFolder(t), "store.sqlite"), away = join(ownFolder(t), "away.sqlite"), db = open(t, away);
    fill(openRunning(db));
    db.exec(`VACUUM INTO '${path}'`);
    const store = openRunning(open(t, path));
    assert.notDeepEqual(seen(store), none);
  }
  const failing = open(t), { prepare } = failing;
  failing.prepare = () => { failing.prepare = prepare; throw new Error("locked"); };
  const store = openRunning(failing);
  assert.equal(asks(failing, () => seen(store)), 3);
  // The last row was deleted in a step that is undone afterwards.
  const db = open(t);
  openRunning(db);
  db.exec("INSERT INTO dash_transfer_over VALUES ('x', 'y', 1, 0); BEGIN; DELETE FROM dash_transfer_over");
  const during = openRunning(db);
  db.exec("ROLLBACK");
  assert.deepEqual(seen(during), [0, 0, 1]);
  // Once off it stays off, also for the next opening and with an empty table.
  db.exec("DELETE FROM dash_transfer_over");
  const last = openRunning(db);
  assert.equal(asks(db, () => assert.deepEqual(seen(last), none)), 3);
});

test("no second service gets as far as opening the store, and nothing else in the program writes these rows", async t => {
  const folder = disposable(t), service = await serveTasks(folder);
  t.after(() => service.close());
  await assert.rejects(serveTasks(folder), { code: "EADDRINUSE" });
  const src = join(import.meta.dirname, "../../src"), files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".ts"));
  const holding = (word: RegExp) => files.filter(name => word.test(readFileSync(join(src, name), "utf8"))).map(name => name.replaceAll("\\", "/")).sort();
  assert.deepEqual(holding(/dash_transfer_(running|over)/), ["dashboard/transfer/running-store.ts"]);
  assert.deepEqual(holding(/openRunning\(/), ["dashboard/transfer/running-store.ts", "dashboard/transfer/running.ts"]);
  // Rows begin in add() and tell() alone.
  const text = readFileSync(join(src, "dashboard/transfer/running-store.ts"), "utf8");
  assert.deepEqual(text.match(/INSERT[A-Z ]*INTO dash_transfer_(running|over) /g), ["INSERT OR IGNORE INTO dash_transfer_running ", "INSERT OR REPLACE INTO dash_transfer_over "]);
});
