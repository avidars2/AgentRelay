// How many messages that the operator wrote in remote browsers may wait for one chat, all of these
// browsers together. He sets it, and only the page at the machine can raise it.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { bounds } from "./input.js";

// most: as many as those that he writes at the machine have.
export const placesFromAfar = { first: 10, least: 1, most: bounds.waiting } as const;
const allowed = z.int().min(placesFromAfar.least).max(placesFromAfar.most);
const strictest = { places: placesFromAfar.least, damaged: true } as const;

// A table of its own. The table of the other limits gets a missing row back with its first value at
// every start, and here that would be more than what was stored. Create this while no transaction
// is open.
export function openPlaces(db: DatabaseSync) {
  const table = "dash_text_afar";
  const create = "CREATE TABLE IF NOT EXISTS dash_text_afar (slot INTEGER PRIMARY KEY CHECK(slot = 1), places INTEGER NOT NULL)";
  const put = "INSERT INTO dash_text_afar (slot, places) VALUES (1, ?) ON CONFLICT (slot) DO UPDATE SET places = excluded.places";
  const has = () => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
  function isRight() {
    const columns = new Map(db.prepare(`PRAGMA table_info(${table})`).all().map(({ name, pk }) => [name, pk]));
    return columns.get("slot") === 1 && columns.has("places");
  }
  // The table and its row together, so a table without a row is always one that lost it.
  function begin() {
    if (has()) return;
    db.exec("BEGIN IMMEDIATE");
    try {
      if (!has()) {
        db.exec(create);
        db.prepare(put).run(placesFromAfar.first);
      }
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
  try { begin(); } catch { /* now() says that nothing is there */ }

  return {
    // The number that counts, for everybody who asks. Whatever is missing, cannot be read or is no
    // such number means the fewest.
    now(): { places: number; damaged?: true } {
      try {
        const stored = allowed.safeParse(db.prepare("SELECT places FROM dash_text_afar WHERE slot = 1").get()?.places);
        return stored.success ? { places: stored.data } : strictest;
      } catch { return strictest; }
    },
    // In the transaction of the action. It also repairs what is damaged. A message that waits already
    // stays, also with fewer places than wait.
    set(places: number) {
      if (!db.isTransaction) throw Error("The places for messages from afar are written outside a transaction");
      const value = allowed.parse(places);
      if (has() && !isRight()) db.exec(`DROP TABLE ${table}`);
      db.exec(create);
      db.prepare(put).run(value);
    }
  };
}
