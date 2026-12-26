// The folders and stores that the other tests stand on: nothing stays behind, and a commit
// makes no new file. Each case is a small program of its own, because it is about its end.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { cleanupChild, disposable } from "./helpers.js";
import { sweep } from "./temp-home.js";

const slow = { timeout: 30_000 };
const helper = (name: string) => JSON.stringify(new URL(name, import.meta.url).href);
// Runs the lines, waits for the word that they print, and gives it with the process.
async function program(t: TestContext, lines: string) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", lines], { stdio: ["ignore", "pipe", "inherit"] });
  cleanupChild(t, child);
  const ended = once(child, "exit");
  const [word] = await once(child.stdout!, "data") as [Buffer];
  return { child, ended, said: String(word).trim() };
}
const homes = `import { temporaryHome } from ${helper("./temp-home.js")};
  import { mkdirSync, writeFileSync } from "node:fs";
  const all = [temporaryHome(), temporaryHome()];
  for (const home of all) { mkdirSync(home + "/state"); writeFileSync(home + "/state/file", "x"); }
  console.log(all.join(" "));`;

const unix = { ...slow, skip: process.platform === "win32" && "Windows has no owner of a folder and no signal that ends a program like this" };

for (const [how, more, code] of [["ends by itself", "", 0], ["fails", "setTimeout(() => process.exit(3), 20);", 3]] as const) {
  test(`a process that ${how} takes its folders with it and no other`, slow, async t => {
    const other = disposable(t);
    mkdirSync(join(other, "state"));
    const { ended, said } = await program(t, homes + more);
    assert.deepEqual(await ended, [code, null]);
    const made = said.split(" ");
    assert.equal(made.length, 2);
    assert.deepEqual(made.map(home => existsSync(home)), [false, false]);
    assert.deepEqual(readdirSync(other), ["state"]);
  });
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  test(`${signal} ends a process that loops for ever, and a later one removes its folders`, unix, async t => {
    const { child, ended, said } = await program(t, homes + "for (;;);");
    const made = said.split(" ");
    t.after(() => { for (const home of made) rmSync(home, { recursive: true, force: true }); });
    child.kill(signal);
    assert.deepEqual(await ended, [null, signal]);
    assert.deepEqual(made.map(home => existsSync(home)), [true, true]);
    // The first one was left long ago.
    const past = new Date(Date.now() - 11 * 60_000);
    utimesSync(made[0]!, past, past);
    await (await program(t, homes)).ended;
    assert.deepEqual(made.map(home => existsSync(home)), [false, true]);
  });
}

// A folder with folders in it that others could have left, each with a file. They are old, and
// no process has the number 7 unless the test says so.
function left(t: TestContext, ...names: string[]) {
  const parent = disposable(t);
  for (const name of names) {
    mkdirSync(join(parent, name));
    writeFileSync(join(parent, name, "file"), "x");
  }
  const later = Date.now() + 3_600_000;
  return { parent, names: () => readdirSync(parent).sort(),
    sweep: (more: Parameters<typeof sweep>[1] = {}) => { sweep(parent, { now: later, alive: () => false, ...more }); } };
}

test("the sweep takes only names of its own shape, and nothing below them", unix, t => {
  const others = ["ar1-AbC123", "ar1-p7", "ar1-p7-AbC12", "ar1-p7-AbC1234", "ar1-p7-AbC12_", "ar1-p-AbC123", "ar1-p0-AbC123", "ar1-p07-AbC123", "ar1-p7x-AbC123",
    "ar1-p12345678901-AbC123", "ar2-p7-AbC123", "x-ar1-p7-AbC123", "ar1-p7-AbC123.old"];
  const of = left(t, "ar1-p7-AbC123", ...others);
  mkdirSync(join(of.parent, others[0]!, "ar1-p7-inside"));
  of.sweep();
  assert.deepEqual(of.names(), others.sort());
  assert.deepEqual(readdirSync(join(of.parent, "ar1-AbC123")).sort(), ["ar1-p7-inside", "file"]);
});

test("the sweep leaves a folder whose process runs, that is new or that belongs to somebody else", unix, async t => {
  const of = left(t, "ar1-p7-AbC123", "ar1-p8-AbC123");
  of.sweep({ alive: pid => pid === 7 || pid === 8 });
  of.sweep({ now: Date.now() + 9 * 60_000 });
  of.sweep({ user: process.getuid!() + 1 });
  assert.deepEqual(of.names(), ["ar1-p7-AbC123", "ar1-p8-AbC123"]);
  of.sweep({ alive: pid => pid === 7 });
  assert.deepEqual(of.names(), ["ar1-p7-AbC123"]);
  of.sweep({ now: Date.now() + 11 * 60_000 });
  assert.deepEqual(of.names(), []);
});

test("the sweep asks the system whether a process runs, and keeps the folder when the answer is not clear", unix, async t => {
  const { child, ended } = await program(t, "console.log('here'); setInterval(() => {}, 1000);");
  // The first process of the system belongs to another user, so a signal to it is refused.
  // No process can have the last number.
  const mine = `ar1-p${child.pid}-AbC123`, kept = ["ar1-p1-AbC123", "ar1-p9999999999-AbC123"].filter(name => name !== "ar1-p1-AbC123" || process.getuid!() !== 0);
  const of = left(t, mine, ...kept);
  of.sweep({ alive: undefined });
  assert.deepEqual(of.names(), [mine, ...kept].sort());
  child.kill("SIGKILL");
  await ended;
  of.sweep({ alive: undefined });
  assert.deepEqual(of.names(), kept.sort());
});

test("the sweep follows no link, neither instead of a folder nor inside one", unix, t => {
  const target = left(t, "kept"), of = left(t, "ar1-p7-AbC123");
  symlinkSync(join(target.parent, "kept"), join(of.parent, "ar1-p7-linked"));
  symlinkSync(join(target.parent, "kept"), join(of.parent, "ar1-p7-AbC123", "inside"));
  writeFileSync(join(of.parent, "ar1-p7-aFile1"), "x");
  of.sweep();
  assert.deepEqual(of.names(), ["ar1-p7-aFile1", "ar1-p7-linked"]);
  assert.deepEqual(readdirSync(join(target.parent, "kept")), ["file"]);
});

test("the sweep goes on after a folder that it cannot remove, and needs no parent", { ...unix, skip: unix.skip || process.getuid!() === 0 && "Root can remove everything" }, t => {
  const of = left(t, "ar1-p7-AAAAAA", "ar1-p7-BBBBBB");
  chmodSync(join(of.parent, "ar1-p7-AAAAAA"), 0o500);
  try {
    of.sweep();
    assert.deepEqual(of.names(), ["ar1-p7-AAAAAA"]);
  } finally {
    chmodSync(join(of.parent, "ar1-p7-AAAAAA"), 0o700);
  }
  sweep(join(of.parent, "nowhere"));
});

test("a commit leaves the journal in place and empty", t => {
  const home = disposable(t), file = join(home, "a.sqlite"), journal = file + "-journal";
  const db = new DatabaseSync(file);
  t.after(() => { db.close(); });
  db.exec("CREATE TABLE rows(x)");
  const { ino, size } = statSync(journal);
  assert.equal(size, 0);
  for (let turn = 0; turn < 5; turn++) db.prepare("INSERT INTO rows VALUES(?)").run(turn);
  assert.deepEqual([statSync(journal).ino, statSync(journal).size], [ino, 0]);
  // As careful as the product: FULL.
  assert.equal(db.prepare("PRAGMA synchronous").get()!.synchronous, 2);
});

// If the product's mode won, the tests with the quick store would pass as before and only be slow.
for (const [name, lines, ours, plain] of [
  ["the quick store", `await import(${helper("./quick-store.js")});`, "memory 0", "memory 0"],
  ["no way of its own", `await import(${helper("./store-journal.js")});`, "truncate 2", "truncate 2"],
  ["a way that does nothing", `(await import(${helper("./store-journal.js")})).journalWith(() => {});`, "truncate 2", "delete 2"],
] as const) {
  test(`with ${name}, a store of the product and one of a test have the mode that is meant`, slow, async t => {
    const { ended, said } = await program(t, `${lines}
      const { DatabaseSync } = await import("node:sqlite");
      const { openDatabase } = await import(${helper("../src/database.js")});
      const mode = db => {
        db.exec("CREATE TABLE rows(x)");
        const said = db.prepare("PRAGMA journal_mode").get().journal_mode + " " + db.prepare("PRAGMA synchronous").get().synchronous;
        db.close();
        return said;
      };
      const home = ${JSON.stringify(disposable(t))};
      console.log([mode(openDatabase(home + "/a.sqlite", 1000)), mode(new DatabaseSync(home + "/b.sqlite"))].join(", "));`);
    assert.deepEqual(await ended, [0, null]);
    assert.equal(said, `${ours}, ${plain}`);
  });
}

test("a process that is killed in a transaction leaves a store that goes back", slow, async t => {
  const file = join(disposable(t), "a.sqlite");
  const { child, ended } = await program(t, `import ${helper("./store-journal.js")};
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(${JSON.stringify(file)});
    db.exec("CREATE TABLE rows(x); PRAGMA cache_size=5; BEGIN");
    for (let row = 0; row < 200; row++) db.prepare("INSERT INTO rows VALUES(zeroblob(900))").run();
    db.exec("COMMIT");
    // More than the memory holds, so changed pages are in the file already.
    db.exec("BEGIN; UPDATE rows SET x=randomblob(900)");
    console.log("changed");
    setInterval(() => {}, 1000);`);
  child.kill("SIGKILL");
  await ended;
  assert.ok(statSync(file + "-journal").size > 0, "the change was in the middle");
  const db = new DatabaseSync(file);
  t.after(() => { db.close(); });
  assert.deepEqual({ ...db.prepare("SELECT count(*) AS n, sum(x = zeroblob(900)) AS old FROM rows").get() }, { n: 200, old: 200 });
  assert.equal(db.prepare("PRAGMA integrity_check").get()!.integrity_check, "ok");
});
