// Transfers that go on between this computer and others, as they are stored (AR7, slice 4b). The record is for
// reading. What is needed to go on is here: the exact list, the paths and states of the files that go out, the key
// that the transfer was allowed for, and how far each side is. No page and no other computer gets a row.
import type { DatabaseSync } from "node:sqlite";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import type { SpaceTold, TransferEnd, TransferProgress } from "../../../dashboard/src/shared/progress.js";
import type { LeftOut, TransferRow } from "../../../dashboard/src/shared/transfer.js";
import { printFrom, printText, type DecidedFile } from "./contract.js";
import type { Offered } from "./wire.js";

export const runningLimits = {
  // As long as the other computer keeps an unfinished part.
  kept: 7 * 86_400_000,
  // Words for each other computer that a transfer is over, while it is away. The oldest go first.
  over: 50
};
// machine: the computer that sends. other: the one at the other end.
export type RunningKey = { machine: string; id: string };
export type Running = RunningKey & {
  out: boolean; other: string; key: string; offered: Offered;
  // The two chats by their working sessions here. offered has the names that the two computers use for them.
  from: string; to: string;
  // Of a transfer that came in: its number in the received folder.
  part: string | null;
  // The folder that is sent, to list it again at the end, and the fingerprint of what was allowed.
  root: string | null; print: string | null;
  // The other computer may know of it. checking: all files went or came. asking: it waits for a new yes.
  opened: boolean; checking: boolean; asking: boolean;
  // The most complete files that the other computer named. tries: how many in a row brought no new one.
  there: number; tries: number; waits: number;
  // Complete files and their bytes, as they were when it last stood still.
  doneFiles: number; doneBytes: number;
  // When it was made and when it came to the end of the queue. moved: when the last try that brought a byte stopped.
  made: number; queued: number; offeredAt: number; moved: number;
  // Null: not before the link is there again.
  nextTry: number | null;
  carried: number; reason: TransferEnd | null; space: SpaceTold | null;
  // Set when it is over. The row stays, so the other computer can ask how it ended.
  over: number | null; state: TransferProgress["state"]; saidBy: TransferProgress["saidBy"]; digest: string | null;
};
type Lists = { rows: TransferRow[]; left: LeftOut[]; files: DecidedFile[] };
const packed = (value: unknown) => deflateRawSync(JSON.stringify(value));
const unpacked = (value: unknown) => JSON.parse(inflateRawSync(value as Uint8Array).toString("utf8")) as unknown;
const flags = ["out", "opened", "checking", "asking"] as const, objects = ["offered", "space"] as const;
const columns: Record<Exclude<keyof Running, "machine" | "id">, string> = {
  out: "out", other: "other", key: "peer_key", offered: "offered", from: "from_chat", to: "to_chat", part: "part", root: "root", print: "print", opened: "opened", checking: "checking", asking: "asking",
  there: "there", tries: "tries", waits: "waits", doneFiles: "done_files", doneBytes: "done_bytes", made: "made", queued: "queued", offeredAt: "offered_at", moved: "moved", nextTry: "next_try", carried: "carried",
  reason: "reason", space: "space", over: "over", state: "state", saidBy: "said_by", digest: "digest"
};
const names = Object.keys(columns) as (keyof typeof columns)[];

// Whether a database is known to have no transfer and no word. The rows are asked for after each commit of the service and for each view,
// so until there is one that costs no query. A stale "none" would hide a transfer from a freeze or a new rule. So:
// - It begins only with a query at the opening that found nothing. A row, an error or a step that is still open turns it off.
// - add() and tell() alone begin a row, and both turn it off before they write. It never comes back, also when that step is undone.
// - Every opening of the same file in this process shares it. Another process cannot have the store open: serveTasks() listens on the
//   address of the workspace before it opens the store, and a second service is refused there.
type Known = { none: boolean };
const inMemory = new WeakMap<DatabaseSync, Known>(), inFile = new Map<string, Known>();
function knownOf(db: DatabaseSync): Known {
  const file = db.location(), before = file === null ? inMemory.get(db) : inFile.get(file);
  let none = false;
  try { none = !db.isTransaction && db.prepare("SELECT (SELECT COUNT(*) FROM dash_transfer_running) + (SELECT COUNT(*) FROM dash_transfer_over) AS rows").get()?.rows === 0; } catch { /* Then each question is asked. */ }
  const known = before ?? { none };
  known.none &&= none;
  if (file === null) inMemory.set(db, known); else inFile.set(file, known);
  return known;
}

export function openRunning(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_transfer_running (
      machine TEXT NOT NULL, id TEXT NOT NULL, ${names.map(name => columns[name]).join(", ")}, lists BLOB, PRIMARY KEY (machine, id)
    );
    CREATE TABLE IF NOT EXISTS dash_transfer_running_files (machine TEXT NOT NULL, id TEXT NOT NULL, n INTEGER NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY (machine, id, n)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_transfer_over (other TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, failed INTEGER NOT NULL, PRIMARY KEY (other, id));`);
  const known = knownOf(db);
  type Cell = string | number | null;
  const cell = (name: string, value: unknown): Cell => (flags as readonly string[]).includes(name) ? value ? 1 : 0
    : (objects as readonly string[]).includes(name) ? value === null ? null : JSON.stringify(value) : value as Cell;
  const row = (stored: Record<string, unknown>): Running => Object.fromEntries([["machine", stored.machine], ["id", stored.id], ...names.map(name => {
    const value = stored[columns[name]];
    return [name, (flags as readonly string[]).includes(name) ? value === 1 : (objects as readonly string[]).includes(name) && value !== null ? JSON.parse(String(value)) : value];
  })]) as Running;
  const all = (where: string, ...values: Cell[]) =>
    db.prepare(`SELECT machine, id, ${names.map(name => columns[name]).join(", ")} FROM dash_transfer_running WHERE ${where} ORDER BY queued, rowid`).all(...values).map(row);
  const forget = ({ machine, id }: RunningKey) => { db.prepare("DELETE FROM dash_transfer_running_files WHERE machine=? AND id=?").run(machine, id); };
  return {
    get: ({ machine, id }: RunningKey) => all("machine=? AND id=?", machine, id)[0] ?? null,
    // Those that are not over, the one that waits longest first.
    live: () => known.none ? [] : all("over IS NULL"),
    // Computers with a transfer that is not over, or that have to be told of one.
    others: () => known.none ? [] : db.prepare("SELECT other FROM dash_transfer_running WHERE over IS NULL UNION SELECT other FROM dash_transfer_over").all().map(({ other }) => String(other)),
    since: (at: number, most: number) => known.none ? [] : all("over>?", at).sort((one, other) => other.over! - one.over!).slice(0, most),
    // False when this number was used before.
    add(one: Running, lists: Lists): boolean {
      known.none = false;
      const files = lists.files.map(({ print, ...file }) => ({ ...file, print: printText(print) }));
      return Number(db.prepare(`INSERT OR IGNORE INTO dash_transfer_running (machine, id, ${names.map(name => columns[name]).join(", ")}, lists) VALUES (?,?,${names.map(() => "?").join(",")},?)`)
        .run(one.machine, one.id, ...names.map(name => cell(name, one[name])), packed({ ...lists, files })).changes) === 1;
    },
    // A new yes for the same transfer: the paths and states of its files as the disk showed them now.
    setLists({ machine, id }: RunningKey, lists: Lists) {
      db.prepare("UPDATE dash_transfer_running SET lists=? WHERE machine=? AND id=?")
        .run(packed({ ...lists, files: lists.files.map(({ print, ...file }) => ({ ...file, print: printText(print) })) }), machine, id);
    },
    // Null once it is over.
    lists({ machine, id }: RunningKey): Lists | null {
      const stored = db.prepare("SELECT lists FROM dash_transfer_running WHERE machine=? AND id=?").get(machine, id)?.lists;
      if (!stored) return null;
      const { files, ...rest } = unpacked(stored) as Omit<Lists, "files"> & { files: (Omit<DecidedFile, "print"> & { print: string })[] };
      return { ...rest, files: files.map(file => ({ ...file, print: printFrom(file.print) })) };
    },
    set({ machine, id }: RunningKey, more: Partial<Omit<Running, "machine" | "id">>) {
      const given = Object.keys(more) as (keyof typeof columns)[];
      if (given.length) db.prepare(`UPDATE dash_transfer_running SET ${given.map(name => `${columns[name]}=?`).join(", ")} WHERE machine=? AND id=?`).run(...given.map(name => cell(name, more[name])), machine, id);
    },
    // Its long lists go. The row tells how it ended.
    end(key: RunningKey, more: Partial<Omit<Running, "machine" | "id">>) {
      this.set(key, more);
      db.prepare("UPDATE dash_transfer_running SET lists=NULL WHERE machine=? AND id=?").run(key.machine, key.id);
      forget(key);
    },
    // The contents of the first files, as far as they are known without a gap.
    digests({ machine, id }: RunningKey): string[] {
      const found = db.prepare("SELECT n, sha256 FROM dash_transfer_running_files WHERE machine=? AND id=? ORDER BY n").all(machine, id);
      const gap = found.findIndex(({ n }, at) => n !== at);
      return (gap < 0 ? found : found.slice(0, gap)).map(({ sha256 }) => String(sha256));
    },
    setDigest: ({ machine, id }: RunningKey, n: number, sha256: string) => { db.prepare("INSERT OR REPLACE INTO dash_transfer_running_files VALUES (?,?,?,?)").run(machine, id, n, sha256); },
    forget,
    sweep(now: number) {
      db.prepare("DELETE FROM dash_transfer_running WHERE over<?").run(now - runningLimits.kept);
      db.prepare("DELETE FROM dash_transfer_over WHERE at<?").run(now - runningLimits.kept);
    },

    // To be told at the next link that a transfer is over. failed: nobody cancelled it.
    tell(other: string, id: string, at: number, failed: boolean) {
      known.none = false;
      db.prepare("INSERT OR REPLACE INTO dash_transfer_over VALUES (?,?,?,?)").run(other, id, at, Number(failed));
      db.prepare("DELETE FROM dash_transfer_over WHERE other=?1 AND rowid NOT IN (SELECT rowid FROM dash_transfer_over WHERE other=?1 ORDER BY at DESC, rowid DESC LIMIT ?2)").run(other, runningLimits.over);
    },
    told: (other: string, id: string) => { db.prepare("DELETE FROM dash_transfer_over WHERE other=? AND id=?").run(other, id); },
    toTell: (other: string) => db.prepare("SELECT id, failed FROM dash_transfer_over WHERE other=? ORDER BY at, rowid").all(other).map(({ id, failed }) => ({ id: String(id), failed: failed === 1 }))
  };
}
export type RunningStore = ReturnType<typeof openRunning>;
