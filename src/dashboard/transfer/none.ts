// Whether the tables of a store are known to have no row, so that a commit or a call without one asks them nothing. A stale "none" would
// hide what is there. So:
// - It begins only with a query at the opening that found nothing. A row, an error or a step that is still open turns it off.
// - Whoever begins a row turns it off before the write. It never comes back, also when that step is undone.
// - Every opening of the same file in this process shares it. Another process cannot have the store open: serveTasks() listens on the
//   address of the workspace before it opens the store, and a second service is refused there.
import type { DatabaseSync } from "node:sqlite";

export type Known = { none: boolean };
// count: a query that gives the number of all rows as "rows". Each store calls this once, for its own tables.
export function memoryOfNone(count: string) {
  const inMemory = new WeakMap<DatabaseSync, Known>(), inFile = new Map<string, Known>();
  return function knownOf(db: DatabaseSync): Known {
    const file = db.location(), before = file === null ? inMemory.get(db) : inFile.get(file);
    let none = false;
    try { none = !db.isTransaction && db.prepare(count).get()?.rows === 0; } catch { /* Then each question is asked. */ }
    const known = before ?? { none };
    known.none &&= none;
    if (file === null) inMemory.set(db, known); else inFile.set(file, known);
    return known;
  };
}
