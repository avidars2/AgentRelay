import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { symlinkSync, writeFileSync } from "node:fs";
import { verifyEdit } from "./managed-fixture.js";
import { join } from "node:path";
import { test } from "node:test";
import { disposable } from "./helpers.js";
import { exchange } from "./managed-exchange.js";

function savedOutcome(home: string) {
  const db = new DatabaseSync(join(home, "worker.sqlite"), { readOnly: true });
  try {
    return db.prepare(
      "SELECT uncertain, sha, acknowledged FROM exchanges"
    ).all().map(row => ({ ...row }));
  } finally {
    db.close();
  }
}

const revision = "a".repeat(40);

test("worker executes once and verified result survives relay restart", async t => {
  const home = disposable(t);
  let edits = 0;
  let checks = 0;
  const result = await exchange(home, async () => {
    edits++;
    return revision;
  }, sha => {
    assert.equal(sha, revision);
    checks++;
  });
  assert.equal(edits, 1);
  assert.equal(checks, 1);
  assert.equal(result.replayBlocked, true);
  const [saved] = savedOutcome(home);
  assert.equal(saved?.sha, revision);
  assert.ok(saved?.acknowledged);
});

test("interrupted effect remains uncertain and cannot be claimed again", async t => {
  const home = disposable(t);
  let edits = 0;
  await assert.rejects(exchange(home, async () => {
    edits++;
    throw Error("lost worker after edit");
  }, () => assert.fail("No verified result")), /lost worker after edit/);
  assert.equal(edits, 1);
  assert.deepEqual(savedOutcome(home), [
    { uncertain: 1, sha: null, acknowledged: null }
  ]);
});

test("sender withholds final acknowledgment on incorrect content", async t => {
  const home = disposable(t);
  await assert.rejects(exchange(home, async () => revision, () => {
    throw Error("unexpected contents");
  }), /unexpected contents/);
  assert.deepEqual(savedOutcome(home), [
    { uncertain: 0, sha: revision, acknowledged: null }
  ]);
});

test("reject extra files, equal-length corruption and linked responses", t => {
  const directory = disposable(t);
  const file = join(directory, "message.txt");
  writeFileSync(file, "yes");
  verifyEdit(directory, "yes");
  assert.throws(() => verifyEdit(directory, "bad"), /Incorrect edit/);
  writeFileSync(join(directory, ".extra"), "");
  assert.throws(() => verifyEdit(directory, "yes"), /Unexpected file/);
  const other = disposable(t);
  symlinkSync(file, join(other, "message.txt"));
  assert.throws(() => verifyEdit(other, "yes"), /regular file/);
});
