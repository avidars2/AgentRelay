import { DatabaseSync } from "node:sqlite";

// The one way that the services open a store. While a transaction runs, SQLite keeps what
// was there before in a journal file. By default it makes that file for every write and
// deletes it again, and the system tells everybody who watches files of each one. TRUNCATE
// keeps the file and empties it, which commits just as well: an empty journal undoes nothing.
// With FULL, SQLite also waits until the disk has the empty file. The mode is not stored in
// the database, and a connection without it is just as safe. On Windows this one holds the
// journal open, so there another program in the default mode cannot commit until it is closed.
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
