// What is stored about the received folder: the chosen place, the space that stays free, the last
// number of a finished folder, and each transfer that came or is coming. Only the page of this
// computer may show the paths and names in here.
import type { DatabaseSync } from "node:sqlite";
import { receivedLimits } from "../../../dashboard/src/shared/received.js";
import { keptRows } from "./kept.js";

// open: files are missing. full: all files came. placing: it gets its final name. here: it has it.
export type PartState = "open" | "full" | "placing" | "here";
// id: made here. transfer: the id of the sending computer, which counts only together with the
// machine. done and got: complete files and their bytes. mark: the number of its folder on the disk.
// folder: the final name. at: when something last moved.
export type Part = {
  id: string; machine: string; transfer: string; place: string; state: PartState; first: string; kind: "file" | "folder"; digest: string;
  files: number; bytes: number; done: number; got: number; mark: string; folder: string | null; at: number;
};

export function openReceivedStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_received (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), path TEXT, reserve INTEGER NOT NULL, number INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dash_received_parts (
      id TEXT PRIMARY KEY, machine TEXT NOT NULL, transfer TEXT NOT NULL, place TEXT NOT NULL, state TEXT NOT NULL, first TEXT NOT NULL, kind TEXT NOT NULL,
      digest TEXT NOT NULL, files INTEGER NOT NULL, bytes INTEGER NOT NULL, done INTEGER NOT NULL, got INTEGER NOT NULL, mark TEXT NOT NULL,
      folder TEXT, at INTEGER NOT NULL, UNIQUE (machine, transfer)
    ) WITHOUT ROWID;`);
  db.prepare("INSERT OR IGNORE INTO dash_received VALUES (1,NULL,?,0)").run(receivedLimits.reserve);
  const setting = () => db.prepare("SELECT path, reserve FROM dash_received").get() as { path: string | null; reserve: number };
  const parts = () => db.prepare("SELECT * FROM dash_received_parts ORDER BY at, id").all() as Part[];
  const shown = keptRows(db, () => ({ setting: setting(), parts: parts() }));
  const change = (what: string, ...values: (string | number | null)[]) => { try { return Number(db.prepare(what).run(...values).changes); } finally { shown.drop(); } };
  return {
    setting,
    // The place and all transfers, for the view alone.
    shown: shown.get,
    // Another place, or the same one again. With another one the transfers of the old place are not known any more. One step.
    choose(path: string) {
      const same = setting().path === path;
      const inStep = db.isTransaction;
      db.exec("SAVEPOINT received_choose");
      try {
        if (!same) change("DELETE FROM dash_received_parts");
        change("UPDATE dash_received SET path=?", path);
        db.exec("RELEASE received_choose");
      } catch (error) {
        if (inStep) db.exec("ROLLBACK TO received_choose; RELEASE received_choose");
        // Outside a step the savepoint is the whole transaction, and a RELEASE would commit it. See add() in news.ts.
        else if (db.isTransaction) try { db.exec("ROLLBACK"); } catch { /* It has ended by itself. */ }
        throw error;
      } finally { shown.drop(); }
    },
    setReserve: (bytes: number) => { change("UPDATE dash_received SET reserve=?", bytes); },
    // A new one each time, also when the name was not used in the end.
    nextNumber: () => Number(db.prepare("UPDATE dash_received SET number=number+1 RETURNING number").get()!.number),
    parts,
    part: (id: string) => db.prepare("SELECT * FROM dash_received_parts WHERE id=?").get(id) as Part | undefined,
    // False: this machine has a transfer with this id here already.
    add: (part: Part) => change("INSERT OR IGNORE INTO dash_received_parts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", part.id, part.machine, part.transfer, part.place, part.state,
      part.first, part.kind, part.digest, part.files, part.bytes, part.done, part.got, part.mark, part.folder, part.at) === 1,
    setMark: (id: string, mark: string) => { change("UPDATE dash_received_parts SET mark=? WHERE id=?", mark, id); },
    came: (id: string, bytes: number, at: number) => { change("UPDATE dash_received_parts SET done=done+1, got=got+?, at=? WHERE id=?", bytes, at, id); },
    // Something moved, or was stopped.
    touch: (id: string, at: number) => { change("UPDATE dash_received_parts SET at=? WHERE id=?", at, id); },
    setState: (id: string, state: PartState, folder: string | null, at: number) => { change("UPDATE dash_received_parts SET state=?, folder=?, at=? WHERE id=?", state, folder, at, id); },
    remove: (id: string) => { change("DELETE FROM dash_received_parts WHERE id=?", id); }
  };
}
