import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

// For how many minutes one proof counts for most actions in the same browser. 0: for one action.
// Here is only the stored number. Whoever keeps such a time running asks now() before each use, see
// change below. No seal covers the store, so the highest number stands here.
export const proofMinutes = { first: 5, most: 15 } as const;
const allowed = z.int().min(0).max(proofMinutes.most);
const counted = z.int().min(1).max(1e15);
const strictest = { minutes: 0, change: null, damaged: true } as const;
// change goes up with every choice, also with one of the same number. What began under another change,
// or finds null now, is over. So a time that a lower number ended does not go on when the number is
// raised again.
export type ProofMinutes = { minutes: number; change: number } | typeof strictest;
export type Minutes = ReturnType<typeof createMinutes>;

// A table of its own. An older build writes the row of dash_remote_self by position. Create this
// while no transaction is open, and once in a service.
export function createMinutes({ db }: { db: DatabaseSync }) {
  const table = "dash_remote_minutes";
  const create = "CREATE TABLE IF NOT EXISTS dash_remote_minutes (slot INTEGER PRIMARY KEY CHECK(slot = 1), minutes INTEGER NOT NULL, change INTEGER NOT NULL)";
  const put = `INSERT INTO dash_remote_minutes (slot, minutes, change) VALUES (1, ?, ?)
    ON CONFLICT (slot) DO UPDATE SET minutes = excluded.minutes, change = excluded.change`;
  // The highest change that anybody was told of. A choice after damage goes above it.
  let highest = 0;
  const has = () => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
  function isRight() {
    const columns = new Map(db.prepare(`PRAGMA table_info(${table})`).all().map(({ name, pk }) => [name, pk]));
    return columns.get("slot") === 1 && columns.has("minutes") && columns.has("change");
  }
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
      if (change.success) highest = Math.max(highest, change.data);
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
    // In the transaction of the action. It also repairs what is damaged.
    set(minutes: number) {
      if (!db.isTransaction) throw Error("The minutes of a proof are written outside a transaction");
      const value = allowed.parse(minutes);
      now();
      if (has() && !isRight()) db.exec(`DROP TABLE ${table}`);
      db.exec(create);
      db.prepare(put).run(value, ++highest);
    }
  };
}
