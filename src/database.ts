import { DatabaseSync } from "node:sqlite";

// The one way that the services open a store. While a transaction runs, SQLite keeps what
// was there before in a journal file. By default it makes that file for every write and
// deletes it again, and the system tells everybody who watches files of each one. TRUNCATE
// keeps the file and empties it, which commits just as well: an empty journal undoes nothing.
// With FULL, SQLite also syncs the emptied file. On a Mac that is fsync, which does not empty
// the drive's own cache. The same was true before. The mode is not stored in the database, and
// a connection without it is just as safe.
// By SQLite's source, this connection holds the journal open on Windows. A program that writes
// there in the default mode gets "disk I/O error" and leaves a journal that undoes its write.
// Until this connection uses the store again or closes, everybody else gets that error too,
// also when opening it here. Nothing is lost. A second service never gets so far, because it
// is refused before it opens the store.
export function openDatabase(path: string, timeout: number) {
  const db = new DatabaseSync(path, { timeout });
  try {
    db.exec("PRAGMA synchronous=FULL; PRAGMA journal_mode=TRUNCATE");
  } catch (error) {
    // Locked or damaged. The first statement of the caller would have said the same.
    db.close();
    throw error;
  }
  return db;
}
