// The switch for receiving (AR7, M34): from which computers this one takes files. It is off until
// the operator switches it on here, for one computer at a time. A row means on, and only for the
// key and the two marks of that moment. Each use compares them with those of now. So a new mark
// or a new key never switches it on again, also when this service did not run meanwhile.
import type { DatabaseSync } from "node:sqlite";
import type { Machine, ReceivesFrom } from "../../../dashboard/src/contracts.js";
import { keptRows } from "./kept.js";

// The numbers of the two marks "my own computer". Each new mark has another one.
export type Marks = { mine: string; theirs: string };
export type ReceivesOptions = {
  db: DatabaseSync;
  devices: { list(): Machine[]; capability(): { available: boolean } };
  own: {
    // Both marks, while neither was taken back. The link may be down.
    marks(machine: string): Marks | null;
    // Whether both computers have confirmed them over the link of now.
    counts(machine: string): boolean;
  };
};

export function createReceives({ db, devices, own }: ReceivesOptions) {
  db.exec("CREATE TABLE IF NOT EXISTS dash_receives (machine TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, mine TEXT NOT NULL, theirs TEXT NOT NULL, changed INTEGER NOT NULL) WITHOUT ROWID");
  type Row = Marks & { machine: string; fingerprint: string; changed: number };
  const shown = keptRows(db, () => db.prepare("SELECT * FROM dash_receives").all() as Row[]);
  const change = (what: string, ...values: (string | number)[]) => { try { return Number(db.prepare(what).run(...values).changes); } finally { shown.drop(); } };
  // The approved key of a computer that is paired now.
  const keyOf = (id: string, list = devices.list()) => list.find(item => item.id === id && !item.host && item.trust === "paired")?.fingerprint ?? null;
  function holds(row: Row, list?: Machine[]) {
    const marks = own.marks(row.machine);
    return marks !== null && marks.mine === row.mine && marks.theirs === row.theirs && keyOf(row.machine, list) === row.fingerprint;
  }
  // For each computer how often receiving from it was switched off in this run, also when it was off already, and how
  // many actions wait for the folder to switch it on. An "off" wins over every "on" that began before it.
  const offs = new Map<string, number>(), trying = new Map<string, number>();
  function bar(machine: string): ReceivesFrom["bar"] {
    if (!devices.capability().available || keyOf(machine) === null) return "pairing";
    return !own.marks(machine) ? "not_own" : own.counts(machine) ? null : "not_connected";
  }
  return {
    // Whether files of this computer are taken now. For each moment of a transfer.
    isOn(machine: string): boolean {
      const row = db.prepare("SELECT * FROM dash_receives WHERE machine=?").get(machine) as Row | undefined;
      return row !== undefined && devices.capability().available && holds(row);
    },
    // The same without the question whether pairing works now. While it does not, nothing comes, and what is there waits.
    isKept(machine: string): boolean {
      const row = db.prepare("SELECT * FROM dash_receives WHERE machine=?").get(machine) as Row | undefined;
      return row !== undefined && holds(row);
    },
    bar,
    // What the switch would be bound to. Null: it cannot be switched on.
    boundTo: (machine: string): string | null => bar(machine) === null ? JSON.stringify([keyOf(machine), own.marks(machine)]) : null,
    // Before the wait for the folder. isWanted: nobody switched it off since then. over: the wait ended.
    startOn(machine: string): { isWanted(): boolean; over(): void } {
      const began = offs.get(machine) ?? 0;
      trying.set(machine, (trying.get(machine) ?? 0) + 1);
      return {
        isWanted: () => (offs.get(machine) ?? 0) === began,
        over() { const left = trying.get(machine)! - 1; if (left) trying.set(machine, left); else trying.delete(machine); }
      };
    },
    // For the action of the operator, in its step and after the folder passed its test.
    switchOn(machine: string, at: number) {
      const marks = own.marks(machine), key = keyOf(machine);
      if (!db.isTransaction || bar(machine) !== null || !marks || key === null) throw Error("Receiving cannot be switched on");
      change("INSERT OR REPLACE INTO dash_receives VALUES (?,?,?,?,?)", machine, key, marks.mine, marks.theirs, at);
    },
    // False when it was off already and nothing was about to switch it on. It needs no disk and waits for nothing.
    switchOff(machine: string): boolean {
      offs.set(machine, (offs.get(machine) ?? 0) + 1);
      return change("DELETE FROM dash_receives WHERE machine=?", machine) === 1 || trying.has(machine);
    },
    // After each change of marks and machines. A row that does not hold any more is over for good.
    sweep(): boolean {
      const all = shown.get();
      if (!all.length) return false;
      const list = devices.list(), over = all.filter(row => !holds(row, list));
      for (const { machine } of over) change("DELETE FROM dash_receives WHERE machine=?", machine);
      return over.length > 0;
    },
    view(): ReceivesFrom[] {
      const list = devices.list(), { available } = devices.capability(), on = new Map(!available ? [] : shown.get().filter(row => holds(row, list)).map(row => [row.machine, row.changed]));
      return list.filter(item => !item.host && item.trust === "paired").map(({ id }) => ({ machine: id, on: on.has(id), changedAt: on.get(id) ?? null, bar: on.has(id) ? null : bar(id) }));
    }
  };
}
export type Receives = ReturnType<typeof createReceives>;
