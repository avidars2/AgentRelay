// How the stores that this process opens keep their journal. The product opens its own in
// src/database.ts with TRUNCATE: the file stays and a commit cuts it to nothing. Many tests open
// a store themselves, and SQLite would then make a journal file for every commit and delete it
// again. The tests of remote access alone made more than 20,000 files in one run that way. So
// here every store gets the mode of the product, or the one that journalWith() sets.
// It counts for this process only.
import { DatabaseSync } from "node:sqlite";

const seen = new WeakSet<DatabaseSync>();
const { exec, prepare } = DatabaseSync.prototype;
// A store that is locked or damaged stays as it is. The statement itself then says so.
let setUp = (db: DatabaseSync) => {
  try { exec.call(db, "PRAGMA journal_mode=TRUNCATE"); } catch { /* See above. */ }
};
// quick-store.ts sets another way. With a way that does nothing, each store has the mode that
// it was opened with.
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
  const done = exec.call(this, sql);
  // The product sets its mode when it opens a store, after the way above. The way counts.
  if (sql.includes("journal_mode") && this.location() !== null) setUp(this);
  return done;
};
DatabaseSync.prototype.prepare = function (...args) {
  first(this);
  return prepare.apply(this, args);
};
