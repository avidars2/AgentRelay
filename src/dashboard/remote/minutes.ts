import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

// For how many minutes one proof counts for most actions in the same browser. 0: for one action.
// Here is only the stored number. Whoever keeps such a time running asks now() before each use, see
// change below. No seal covers the store, so the highest number stands here.
export const proofMinutes = { first: 5, most: 120 } as const;
const allowed = z.int().min(0).max(proofMinutes.most);
const mostChange = 1e15, counted = z.int().min(1).max(mostChange);
const strictest = { minutes: 0, change: null, damaged: true } as const;
// change is a new number with every choice, also with one of the same minutes. What began under
// another change, or finds null now, is over. So a time that a lower number ended does not go on when
// the number is raised again. New means since the start of the service, so keep such a time only in memory.
export type ProofMinutes = { minutes: number; change: number } | typeof strictest;
export type Minutes = ReturnType<typeof createMinutes>;

// A table of its own. An older build writes the row of dash_remote_self by position. Create this
// while no transaction is open, and once in a service.
export function createMinutes({ db }: { db: DatabaseSync }) {
  const table = "dash_remote_minutes";
  const create = "CREATE TABLE dash_remote_minutes (slot INTEGER PRIMARY KEY CHECK(slot = 1), minutes INTEGER NOT NULL, change INTEGER NOT NULL)";
  const put = `INSERT INTO dash_remote_minutes (slot, minutes, change) VALUES (1, ?, ?)
    ON CONFLICT (slot) DO UPDATE SET minutes = excluded.minutes, change = excluded.change`;
  // Every change that anybody was told of since the start. No choice gets one of them again.
  const told = new Set<number>();
  // One more than the highest. Only a number that was put in by hand can leave no room above it.
  function next() {
    let change = Math.max(0, ...told) + 1;
    if (change > mostChange) for (change = 1; told.has(change);) change++;
    return change;
  }
  const has = () => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
  // Exactly as it is made here. Another key or type could refuse a number or change it.
  const isRight = () => db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)?.sql === create;
  // The table and its row together, so a table without a row is always one that lost it.
  function begin() {
    if (has()) return;
    db.exec("BEGIN IMMEDIATE");
    try {
      if (!has()) {
        db.exec(create);
        db.prepare(put).run(proofMinutes.first, 1);
      }
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
  try { begin(); } catch { /* now() says that nothing is there */ }

  // What counts, for everybody who asks. Whatever is missing, cannot be read or is no such number
  // means 0.
  function now(): ProofMinutes {
    try {
      const row = db.prepare("SELECT minutes, change FROM dash_remote_minutes WHERE slot = 1").get();
      const minutes = allowed.safeParse(row?.minutes), change = counted.safeParse(row?.change);
      if (change.success) told.add(change.data);
      return minutes.success && change.success ? { minutes: minutes.data, change: change.data } : strictest;
    } catch { return strictest; }
  }

  return {
    now,
    // For remoteMinutes of the view.
    view() {
      const { minutes, ...rest } = now();
      return { minutes, most: proofMinutes.most, ..."damaged" in rest && { damaged: true as const } };
    },
    // In the transaction of the action. It also repairs what is damaged, and throws when the
    // number would not count afterwards.
    set(minutes: number) {
      if (!db.isTransaction) throw Error("The minutes of a proof are written outside a transaction");
      const value = allowed.parse(minutes);
      const damaged = now().change === null, change = next();
      if (has() && (!isRight() || damaged)) db.exec(`DROP TABLE ${table}`);
      if (!has()) db.exec(create);
      db.prepare(put).run(value, change);
      const stored = now();
      if (stored.minutes !== value || stored.change !== change) throw Error("The minutes of a proof were not stored");
    }
  };
}
