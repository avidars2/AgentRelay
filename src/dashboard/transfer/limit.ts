// How many transfers the chats of this computer may take part in without the operator, sent and
// received together (M30). One stored number for this computer. A transfer counts once: when it
// runs for the first time, or when it ends without having run and the operator did not end it here.
// Going on after a break does not count. Each computer counts for itself.
// The acts of the operator that let chains of messages start again start this count again too:
// messages/provider.ts calls reset(). Nothing else does, and no time does.
import type { DatabaseSync } from "node:sqlite";
import type { StoppedTransfer, TransferLimit } from "../../../dashboard/src/contracts.js";
import { transferLimitBounds } from "../../../dashboard/src/shared/transfer.js";
import { keptRows } from "./kept.js";

// Each computer has its own places, so the other one cannot fill those of this one.
const mostStopped = 50;

export function openTransferLimit(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_transfer_limit (singleton INTEGER PRIMARY KEY CHECK (singleton=1), most INTEGER NOT NULL, count INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS dash_transfer_stopped (
      at INTEGER NOT NULL, place TEXT NOT NULL, machine TEXT NOT NULL, sender TEXT NOT NULL, reader TEXT NOT NULL, kind TEXT, PRIMARY KEY (place, machine, sender, reader)
    ) WITHOUT ROWID`);
  db.prepare("INSERT OR IGNORE INTO dash_transfer_limit VALUES (1,?,0)").run(transferLimitBounds.first);
  const read = db.prepare("SELECT most, count FROM dash_transfer_limit"), now = () => read.get() as { most: number; count: number };
  const shown = keptRows(db, (): TransferLimit => {
    const { most, count } = now();
    return { limit: most, most: transferLimitBounds.most, count, stopped: db.prepare("SELECT * FROM dash_transfer_stopped ORDER BY at, place, machine, sender, reader").all().map(row => ({
      at: Number(row.at), where: row.place as StoppedTransfer["where"], machine: String(row.machine), from: String(row.sender) || null, to: String(row.reader) || null,
      kind: row.kind as StoppedTransfer["kind"] })) };
  });
  const change = (what: string, ...values: (string | number | null)[]) => { try { return Number(db.prepare(what).run(...values).changes); } finally { shown.drop(); } };
  const stopped = (place: string) => db.prepare("SELECT 1 FROM dash_transfer_stopped WHERE place LIKE ? LIMIT 1").get(place) !== undefined;
  // Whoever waits for room hears that there is some again. It can be told inside a step that is still undone, so a listener
  // looks again after it.
  const listeners = new Set<() => void>(), told = () => { for (const listener of listeners) listener(); };
  // Two parts of one decision, so both belong to the step of whoever asks.
  const inStep = () => { if (!db.isTransaction) throw Error("Limit of transfers outside transaction"); };
  return {
    most: () => now().most,
    isFull() { const { most, count } = now(); return count >= most; },
    // One more transfer counts, at its first run or when it ends without having run. False: there is no room, and nothing was counted.
    count(): boolean {
      inStep();
      return change("UPDATE dash_transfer_limit SET count=count+1 WHERE count<most") === 1;
    },
    // The count stays. Once there is room again, whoever the lower limit stopped here may go on, so that is no news any more.
    set(most: number) {
      if (!Number.isSafeInteger(most) || most < 1 || most > transferLimitBounds.most) throw Error("No limit of transfers");
      const was = now();
      if (most > was.most && most > was.count) change("DELETE FROM dash_transfer_stopped WHERE place='here'");
      change("UPDATE dash_transfer_limit SET most=?", most);
      if (was.count >= was.most && most > was.count) told();
    },
    // Remembers whom the limit stopped, each pair once. True when that is news.
    stop({ at, where, machine, from, to, kind }: StoppedTransfer): boolean {
      return change(`INSERT OR IGNORE INTO dash_transfer_stopped SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM dash_transfer_stopped WHERE place=?)<${mostStopped}`,
        at, where, machine, from ?? "", to ?? "", kind, where) === 1;
    },
    // The other computers on the list of those that this limit stopped. It lasts over a start of the service.
    stoppedHere: (): string[] => [...new Set(shown.get().stopped.flatMap(({ where, machine }) => where === "here" ? [machine] : []))],
    // The other computer takes new transfers again, so what its limit stopped is no news any more. False when nothing was there.
    goesOn: (machine: string): boolean => change("DELETE FROM dash_transfer_stopped WHERE place='there' AND machine=?", machine) > 0,
    onRoom(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    // The view freezes what it gets, so each time it is a new one.
    view: (): TransferLimit => structuredClone(shown.get()),

    // For the messages of the operator. Whether reset() would do nothing.
    isEmpty: () => now().count === 0 && !stopped("%"),
    // Whether the limit of this computer stopped somebody. Of the other computer, a new start here helps nobody.
    isStopped: () => stopped("here"),
    // False when there was nothing to start again.
    reset(): boolean {
      const was = now(), counts = change("UPDATE dash_transfer_limit SET count=0 WHERE count>0"), all = change("DELETE FROM dash_transfer_stopped");
      if (was.count >= was.most) told();
      return counts + all > 0;
    }
  };
}
export type TransferLimits = ReturnType<typeof openTransferLimit>;
