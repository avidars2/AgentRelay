// Rows that change rarely and that each change of the view shows. They are kept in memory, so a
// message between two chats does not ask the database for them. Only for what the page shows: a
// decision reads the database. Only one file writes such a table, and it calls drop() after it.
import type { DatabaseSync } from "node:sqlite";

export function keptRows<T>(db: DatabaseSync, read: () => T) {
  let kept: { rows: T } | null = null;
  return {
    // In a step nothing is kept, because the step can still be undone.
    get: (): T => db.isTransaction ? read() : (kept ??= { rows: read() }).rows,
    drop() { kept = null; }
  };
}
