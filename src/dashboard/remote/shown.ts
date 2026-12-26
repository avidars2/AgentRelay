import type { DatabaseSync } from "node:sqlite";
import { plainSent, stricterSent } from "../../../dashboard/src/shared/remote-view.js";
import type { RemoteSent } from "../host/requests.js";

// Which of the two sets of remote-view.ts a remote browser gets. There is one of these in a
// service: the door, the facts of the rule, the action and the view all have to ask the same one.
export type Shown = ReturnType<typeof createShown>;

const stricter = { stricter: true, damaged: true } as const;

// A table of its own. An older build writes the row of dash_remote_self by position, so that one
// can get no new column. Create this while no transaction is open.
export function createShown({ db }: { db: DatabaseSync }) {
  const table = "dash_remote_shown";
  const create = "CREATE TABLE IF NOT EXISTS dash_remote_shown (slot INTEGER PRIMARY KEY CHECK(slot = 1), stricter INTEGER NOT NULL CHECK(stricter IN (0, 1)))";
  const put = "INSERT INTO dash_remote_shown (slot, stricter) VALUES (1, ?) ON CONFLICT (slot) DO UPDATE SET stricter = excluded.stricter";
  const has = (name: string) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
  // One without these two columns can hold no value, so it is made anew.
  function isRight() {
    const columns = new Map(db.prepare(`PRAGMA table_info(${table})`).all().map(({ name, pk }) => [name, pk]));
    return columns.get("slot") === 1 && columns.has("stricter");
  }
  // Only 0 in the row of remote access says that it was never set up.
  const wasSetUp = () => has("dash_remote_self") && db.prepare("SELECT keySet FROM dash_remote_self WHERE slot = 1").get()?.keySet !== 0;

  // The one moment at which nobody has to choose the plain view: the table is new, and no browser
  // can have been added yet. Together with the row, or a crash between the two would look like a
  // row that somebody deleted.
  function begin() {
    if (has(table)) return;
    db.exec("BEGIN IMMEDIATE");
    try {
      if (!has(table)) {
        db.exec(create);
        db.prepare(put).run(wasSetUp() ? 1 : 0);
      }
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
  // Whatever is not there, cannot be read or is no such value means the stricter view.
  function read(): { stricter: boolean; damaged?: true } {
    try {
      const value = db.prepare("SELECT stricter FROM dash_remote_shown WHERE slot = 1").get()?.stricter;
      return value === 0 ? { stricter: false } : value === 1 ? { stricter: true } : stricter;
    } catch { return stricter; }
  }

  try { begin(); } catch { /* read() says that nothing is there */ }
  // What counts now. Only changed() moves it, so nothing changes before the commit.
  let position = read();
  let pages: { end(): void; open(): boolean } | null = null;
  const now = () => position.stricter ? stricterSent : plainSent;
  // The door keeps this one object. Each part asks anew, and the search is asked in the same turn
  // as the page that it is for.
  const sent: RemoteSent = Object.freeze({
    view: (view: Parameters<RemoteSent["view"]>[0]) => now().view(view),
    page: (page: Parameters<RemoteSent["page"]>[0]) => now().page(page),
    answer: (outcome: Parameters<RemoteSent["answer"]>[0]) => now().answer(outcome),
    get search() { return now().search; }
  });

  return {
    sent,
    // For remoteView of the view.
    view: () => ({ ...position }),
    // For whoever holds the pages: how to end them all, and whether one is open. There is one such
    // place. A second one would take the pages of the first out of reach.
    onChange(end: () => void, open: () => boolean) {
      if (pages) throw Error("The view of a remote browser has its pages already");
      pages = { end, open };
    },
    // For the receipt.
    hasPages: () => pages?.open() ?? false,
    // In the transaction of the action. It also repairs what is damaged.
    set(stricter: boolean) {
      if (!db.isTransaction) throw Error("The view of a remote browser is written outside a transaction");
      if (has(table) && !isRight()) db.exec(`DROP TABLE ${table}`);
      db.exec(create);
      db.prepare(put).run(stricter ? 1 : 0);
    },
    // After the commit, in the same turn and before anybody is told of a new view. It goes by what
    // is stored and never by an action, because an action can be followed up late, after another
    // one. Then every page ends. What it still gets was handed over before, and the next page
    // starts with a whole view. Throws when a page could not be ended or nothing could be read.
    changed() {
      position = read();
      pages?.end();
      if (position.damaged) throw Error("The view of a remote browser could not be read.");
    }
  };
}
