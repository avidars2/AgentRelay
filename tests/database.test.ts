// The journal file of the stores. A write may make no new file, and a process that is killed
// in the middle of one must leave a store that goes back, whichever version opens it next.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { openDatabase } from "../src/database.js";
import { Store } from "../src/store.js";
import { serveTasks } from "../src/task-socket.js";
import { cleanupChild, disposable } from "./helpers.js";
import { journalWith } from "./store-journal.js";

// Each store here has the mode that its version opened it with.
journalWith(() => {});

const slow = { timeout: 60_000 };
// The version before this one set no journal mode.
const openers = { new: (file: string) => openDatabase(file, 1_000), old: (file: string) => new DatabaseSync(file, { timeout: 1_000 }) };
type Version = keyof typeof openers;
const other = (version: Version): Version => version === "new" ? "old" : "new";
const journalOf = (file: string) => existsSync(file + "-journal") ? statSync(file + "-journal").size : null;
const modeOf = (db: DatabaseSync) => db.prepare("PRAGMA journal_mode").get()!.journal_mode;
const whole = (db: DatabaseSync) => assert.equal(db.prepare("PRAGMA integrity_check").get()!.integrity_check, "ok");

function store(t: TestContext) {
  const file = join(disposable(t), "a.sqlite"), open: DatabaseSync[] = [];
  t.after(() => { for (const db of open) if (db.isOpen) db.close(); });
  return { file, open(version: Version) {
    const db = openers[version](file);
    open.push(db);
    return db;
  } };
}

// Opens the store in a process of its own, changes more than its memory holds, so that the file
// has half of it, and is killed before it commits.
async function killedInside(t: TestContext, file: string, version: Version, change: string) {
  const before = readFileSync(file);
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    import { openDatabase } from ${JSON.stringify(new URL("../src/database.js", import.meta.url).href)};
    const file = ${JSON.stringify(file)};
    const db = ${version === "new"} ? openDatabase(file, 1000) : new DatabaseSync(file);
    db.exec("PRAGMA cache_size=1; BEGIN IMMEDIATE");
    db.exec(${JSON.stringify(change)});
    db.exec("CREATE TABLE half(x)");
    for (let row = 0; row < 200; row++) db.prepare("INSERT INTO half VALUES(randomblob(3000))").run();
    console.log("inside");
    setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "inherit"] });
  cleanupChild(t, child);
  const ended = once(child, "exit");
  assert.equal(String((await once(child.stdout!, "data"))[0]).trim(), "inside");
  child.kill("SIGKILL");
  await ended;
  assert.notDeepEqual(readFileSync(file), before, "the file has half of the change");
  // The first bytes of a journal that undoes something.
  assert.equal(readFileSync(file + "-journal").subarray(0, 8).toString("hex"), "d9d505f920a163d7");
}

test("a hundred writes of the task service make one journal file, and it is empty after each", slow, async t => {
  const home = disposable(t), file = join(home, "tasks.sqlite");
  const service = await serveTasks(home);
  try {
    const first = statSync(file + "-journal");
    for (let write = 0; write < 100; write++) {
      assert.equal(service.operator({ op: "freeze", enabled: write % 2 === 0 }).error, undefined);
      const now = statSync(file + "-journal");
      assert.deepEqual([now.size, now.ino, now.birthtimeMs], [0, first.ino, first.birthtimeMs]);
    }
    // As private as the store itself.
    if (process.platform !== "win32") assert.equal(first.mode & 0o777, statSync(file).mode & 0o777);
    assert.equal(service.db.prepare("PRAGMA synchronous").get()!.synchronous, 2);
    assert.equal(modeOf(service.db), "truncate");
  } finally {
    await service.close();
  }
});

test("the exchange keeps one journal file too", t => {
  const file = join(disposable(t), "relay.sqlite"), exchange = new Store(file);
  t.after(() => { exchange.close(); });
  const { ino } = statSync(file + "-journal");
  for (const role of ["game", "unreal"] as const) {
    exchange.pair(role, role.repeat(8));
    assert.deepEqual([statSync(file + "-journal").ino, journalOf(file)], [ino, 0]);
  }
});

test("only one place in the services opens a store", () => {
  const found = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".ts"))
    .filter(name => /new\s+DatabaseSync\b|import\s*\{[^}]*\bDatabaseSync\b(?![^}]*\}\s*from\s*"\.)/.test(readFileSync(join("src", name), "utf8").replace(/import type[^;]*;/g, "")));
  assert.deepEqual(found, ["database.ts"]);
});

for (const version of ["new", "old"] as const) {
  test(`the task service goes back to what was committed after the ${version} version was killed inside a write`, slow, async t => {
    const home = disposable(t), file = join(home, "tasks.sqlite");
    let service = await serveTasks(home);
    assert.equal(service.operator({ op: "freeze", enabled: true }).error, undefined);
    await service.close();
    await killedInside(t, file, version, "UPDATE task_policy SET frozen=0");
    service = await serveTasks(home);
    try {
      assert.equal(service.operator({ op: "status" }).frozen, true);
      assert.equal(service.db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='half'").get()!.n, 0);
      whole(service.db);
      assert.equal(journalOf(file), 0);
      assert.equal(service.operator({ op: "freeze", enabled: false }).error, undefined);
    } finally {
      await service.close();
    }
  });

  test(`what the ${version} version wrote, the ${other(version)} one reads and goes on with, also after a kill`, slow, async t => {
    const { file, open } = store(t);
    let db = open(version);
    db.exec("CREATE TABLE rows(x); INSERT INTO rows VALUES('first')");
    db.close();
    // The new version leaves an empty file, which the old one takes for no journal and then deletes.
    assert.equal(journalOf(file), version === "new" ? 0 : null);
    const rows = () => db.prepare("SELECT x FROM rows ORDER BY rowid").all().map(row => row.x);
    db = open(other(version));
    assert.deepEqual(rows(), ["first"]);
    db.exec("INSERT INTO rows VALUES('second')");
    db.close();
    assert.equal(journalOf(file), other(version) === "new" ? 0 : null);
    await killedInside(t, file, version, "DELETE FROM rows");
    db = open(other(version));
    assert.deepEqual(rows(), ["first", "second"]);
    whole(db);
    db.exec("INSERT INTO rows VALUES('third')");
    db.close();
    db = open(version);
    assert.deepEqual(rows(), ["first", "second", "third"]);
  });

  test(`a journal with old content and no head beside the store undoes nothing in the ${version} version`, t => {
    const { file, open } = store(t);
    let db = open("old");
    db.exec("PRAGMA journal_mode=PERSIST; CREATE TABLE rows(x); INSERT INTO rows VALUES('before')");
    db.exec("UPDATE rows SET x='after'");
    db.close();
    assert.ok(journalOf(file)! > 512 && readFileSync(file + "-journal").includes("before"));
    db = open(version);
    assert.equal(db.prepare("SELECT x FROM rows").get()!.x, "after");
    db.exec("INSERT INTO rows VALUES('more')");
    assert.equal(journalOf(file), version === "new" ? 0 : null);
    whole(db);
  });
}

test("two connections with different modes use one store at once",
  { skip: process.platform === "win32" && "There the newer one holds the journal open and the older one cannot commit beside it" }, t => {
  const { file, open } = store(t);
  const kept = open("new"), deleted = open("old");
  kept.exec("CREATE TABLE rows(x INTEGER)");
  for (let turn = 0; turn < 40; turn++) {
    const [writer, reader] = turn % 2 ? [kept, deleted] : [deleted, kept];
    writer.exec("BEGIN IMMEDIATE");
    writer.prepare("INSERT INTO rows VALUES(?)").run(turn);
    // Nobody else writes meanwhile, and the other one takes the journal for no reason to go back.
    reader.exec("PRAGMA busy_timeout=0");
    assert.throws(() => { reader.exec("BEGIN IMMEDIATE"); }, /locked/);
    assert.equal(reader.prepare("SELECT count(*) AS n FROM rows").get()!.n, turn);
    // One of four goes back.
    if (turn % 4 === 3) {
      writer.exec("ROLLBACK");
      writer.prepare("INSERT INTO rows VALUES(?)").run(-turn);
    } else writer.exec("COMMIT");
    assert.equal(reader.prepare("SELECT count(*) AS n FROM rows").get()!.n, turn + 1);
    assert.equal(journalOf(file), writer === kept ? 0 : null);
  }
  assert.deepEqual([modeOf(kept), modeOf(deleted)], ["truncate", "delete"]);
  assert.equal(kept.prepare("SELECT count(*) AS n FROM rows WHERE x < 0").get()!.n, 10);
  whole(kept);
});

test("after a commit and after a kill the journal keeps nothing of a text that was taken back", slow, async t => {
  const { file, open } = store(t), secret = "words that were taken back";
  let db = open("new");
  db.exec("PRAGMA secure_delete=ON; CREATE TABLE rows(x)");
  db.prepare("INSERT INTO rows VALUES(?)").run(secret);
  db.exec("DELETE FROM rows");
  assert.equal(readFileSync(file + "-journal").length, 0);
  db.prepare("INSERT INTO rows VALUES(?)").run(secret);
  db.close();
  await killedInside(t, file, "new", "PRAGMA secure_delete=ON; DELETE FROM rows");
  // In between it has to be there: it is what the next start goes back to.
  assert.ok(readFileSync(file + "-journal").includes(secret));
  db = open("new");
  assert.equal(db.prepare("SELECT x FROM rows").get()!.x, secret);
  // Going back happens before the mode is set, so it takes the file away as ever.
  assert.equal(journalOf(file), null);
  db.exec("DELETE FROM rows");
  assert.equal(journalOf(file), 0);
});

test("in a folder that may not be written the service does not start, and an open store with a journal file goes on",
  { skip: process.platform === "win32" ? "Windows has other rules for folders" : process.getuid!() === 0 && "Root may write everywhere" }, async t => {
    const { file, open } = store(t), home = join(file, "..");
    const db = open("new"), old = open("old");
    db.exec("CREATE TABLE rows(x)");
    chmodSync(home, 0o500);
    try {
      // The file is there, so the write needs nothing of the folder.
      db.exec("INSERT INTO rows VALUES(1)");
      // The older version could not take the journal away again, and said so.
      assert.throws(() => { old.exec("INSERT INTO rows VALUES(2)"); }, /disk I\/O error|readonly|unable to open/);
      // It committed nothing. Its journal cannot be taken away, so nobody else gets in.
      assert.throws(() => old.prepare("SELECT x FROM rows").all(), /disk I\/O error/);
      assert.throws(() => openDatabase(file, 0), /disk I\/O error/);
      // Until the newer version, which has the store open, goes back and goes on.
      assert.deepEqual(db.prepare("SELECT x FROM rows").all().map(row => row.x), [1]);
      db.exec("INSERT INTO rows VALUES(3)");
      const late = open("new");
      assert.equal(late.prepare("SELECT count(*) AS n FROM rows").get()!.n, 2);
      late.close();
      await assert.rejects(serveTasks(home), { code: "EACCES" });
    } finally {
      chmodSync(home, 0o700);
    }
    old.close();
    assert.deepEqual(open("new").prepare("SELECT x FROM rows").all().map(row => row.x), [1, 3]);
    whole(db);
  });

test("a store without a journal file in a folder that may not be written opens, and a write is refused",
  { skip: process.platform === "win32" ? "Windows has other rules for folders" : process.getuid!() === 0 && "Root may write everywhere" }, t => {
    const { file, open } = store(t), home = join(file, "..");
    const old = open("old");
    old.exec("CREATE TABLE rows(x); INSERT INTO rows VALUES(1)");
    old.close();
    assert.equal(journalOf(file), null);
    chmodSync(home, 0o500);
    try {
      const db = open("new");
      assert.throws(() => { db.exec("INSERT INTO rows VALUES(2)"); }, /attempt to write a readonly database/);
      assert.deepEqual(db.prepare("SELECT x FROM rows").all().map(row => row.x), [1]);
      assert.equal(journalOf(file), null);
      whole(db);
    } finally {
      chmodSync(home, 0o700);
    }
  });

test("a store that is damaged or locked is refused with the same words as before, and let go", t => {
  const { file, open } = store(t);
  // The files that this process has open. Windows has no such list.
  const opened = () => existsSync("/dev/fd") ? readdirSync("/dev/fd").length : 0;
  writeFileSync(file, "x".repeat(5_000));
  let before = opened();
  for (let turn = 0; turn < 20; turn++) assert.throws(() => openDatabase(file, 0), /file is not a database/);
  assert.equal(opened(), before);
  writeFileSync(file, "");
  const holder = open("old");
  holder.exec("CREATE TABLE rows(x); BEGIN EXCLUSIVE");
  before = opened();
  for (let turn = 0; turn < 20; turn++) assert.throws(() => openDatabase(file, 0), /database is locked/);
  // SQLite closes a file only when nobody in this process holds a lock on it any more.
  holder.exec("COMMIT");
  assert.ok(opened() <= before);
  assert.equal(modeOf(open("new")), "truncate");
});

test("a locked store is waited for as long as the caller says", async t => {
  const { file, open } = store(t);
  const holder = open("old");
  holder.exec("CREATE TABLE rows(x); BEGIN EXCLUSIVE");
  const begun = performance.now();
  assert.throws(() => openDatabase(file, 300), /database is locked/);
  assert.ok(performance.now() - begun >= 250);
  holder.exec("COMMIT");
  // What the two services ask for.
  const waits = (db: DatabaseSync) => db.prepare("PRAGMA busy_timeout").get()!.timeout;
  const service = await serveTasks(disposable(t));
  t.after(() => service.close());
  assert.equal(waits(service.db), 3_000);
  const exchange = new Store(join(disposable(t), "relay.sqlite"));
  t.after(() => { exchange.close(); });
  assert.equal(waits((exchange as unknown as { db: DatabaseSync }).db), 1_000);
});
