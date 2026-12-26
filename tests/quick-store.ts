// Lets the stores that this process opens skip the work that protects a file against a crash.
// By default SQLite makes, syncs and deletes a journal file for every commit. That took about
// 3 ms on a quiet disk and often 40 ms or more on a busy one, and some tests commit thousands
// of times. Here the journal is in memory and nothing waits for the disk. The store is still a
// file with the same locks and transactions, a rollback still undoes everything, and a later
// connection or a restart in the test reads what was committed.
// If this process is killed in the middle of a commit, the file can be broken. So a test that
// kills a service runs it in a process of its own, which must not import this.
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";

const seen = new WeakSet<DatabaseSync>();
let lockWait: number | undefined;
// A store that another connection has locked is asked again for 3 seconds, and the whole
// process stands still meanwhile. A test about what follows that wait makes it short. It
// counts for the stores that are opened until the end of this test.
export function shortLockWait(t: Pick<TestContext, "after">) {
  lockWait = 50;
  t.after(() => { lockWait = undefined; });
}
const { exec, prepare } = DatabaseSync.prototype;
// Before the first statement, because a change of the journal inside a transaction does nothing.
// The lock wait comes first, because the change of the journal can meet a lock too. If it fails,
// so does the statement, and the next one tries again.
function quicken(db: DatabaseSync) {
  if (seen.has(db)) return;
  if (db.location() !== null) {
    if (lockWait !== undefined) exec.call(db, `PRAGMA busy_timeout=${lockWait}`);
    exec.call(db, "PRAGMA journal_mode=MEMORY; PRAGMA synchronous=OFF");
  }
  seen.add(db);
}
DatabaseSync.prototype.exec = function (sql) {
  quicken(this);
  const done = exec.call(this, sql);
  // The product chooses its journal when it opens a store. The one above counts here.
  if (sql.includes("journal_mode")) {
    seen.delete(this);
    quicken(this);
  }
  return done;
};
DatabaseSync.prototype.prepare = function (...args) {
  quicken(this);
  return prepare.apply(this, args);
};
