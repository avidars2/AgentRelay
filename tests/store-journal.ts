// How the stores that this process opens keep their journal. By default SQLite makes a journal
// file for every commit and deletes it again, so the tests of remote access alone made more
// than 20,000 files in one run. With TRUNCATE the file stays and a commit cuts it to nothing.
// The rest is as before: the same locks, the same syncing, and a process that is killed in the
// middle leaves the same journal, which the next one uses to go back.
// One thing differs: in a folder that may not be written, a commit works when the journal file
// is there already, where the product's own journal makes it fail. A test of that needs journalWith().
// It counts for this process only. A service in a process of its own that loads no helper of
// the tests keeps the journal of the product.
import { DatabaseSync } from "node:sqlite";

const seen = new WeakSet<DatabaseSync>();
const { exec, prepare } = DatabaseSync.prototype;
// A store that is locked or damaged stays as it is. The statement itself then says so.
let setUp = (db: DatabaseSync) => {
  try { exec.call(db, "PRAGMA journal_mode=TRUNCATE"); } catch { /* See above. */ }
};
// quick-store.ts sets another way, and a program that a test kills keeps that of the product.
// If the way throws, so does the statement, and the next one tries again.
export function journalWith(way: (run: (sql: string) => void) => void) {
  setUp = db => { way(sql => { exec.call(db, sql); }); };
}
// Before the first statement, because a change of the journal inside a transaction does nothing.
function first(db: DatabaseSync) {
  if (seen.has(db)) return;
  if (db.location() !== null) setUp(db);
  seen.add(db);
}
DatabaseSync.prototype.exec = function (sql) {
  first(this);
  return exec.call(this, sql);
};
DatabaseSync.prototype.prepare = function (...args) {
  first(this);
  return prepare.apply(this, args);
};
