// The folders and stores that the other tests stand on: nothing stays behind, and a commit
// makes no new file. Each case is a small program of its own, because it is about its end.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { cleanupChild, disposable } from "./helpers.js";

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

for (const [how, more, end] of [
  ["ends by itself", "", [0, null]],
  ["fails", "setTimeout(() => process.exit(3), 20);", [3, null]],
  ["is stopped", "setInterval(() => {}, 1000);", [null, "SIGTERM"]]
] as const) {
  test(`a process that ${how} takes its folders with it and no other`,
    { ...slow, skip: process.platform === "win32" && "Windows has no signal that a program can hear" }, async t => {
      const other = disposable(t);
      mkdirSync(join(other, "state"));
      const { child, ended, said } = await program(t, homes + more);
      if (end[1]) child.kill(end[1]);
      assert.deepEqual(await ended, end);
      const made = said.split(" ");
      assert.equal(made.length, 2);
      assert.deepEqual(made.map(home => existsSync(home)), [false, false]);
      assert.deepEqual(readdirSync(other), ["state"]);
    });
}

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
