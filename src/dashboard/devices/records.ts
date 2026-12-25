import { randomBytes } from "node:crypto";
import type { DatabaseSync, SQLInputValue, StatementSync } from "node:sqlite";
import type { Machine } from "../../../dashboard/src/contracts.js";

// Non-secret facts about machines the operator has decided on. A machine
// that was only seen on the network is never written here.
export type StoredMachine = {
  machine: string;
  name: string;
  platform: Machine["platform"];
  // changed: the approval itself could not be verified. A claim by another
  // key is kept apart, in claimKey, and never changes this.
  trust: "paired" | "changed" | "revoked";
  // Full public key fingerprint that the operator approved.
  fingerprint: string;
  // Ties the approved key to the credential store. Null unless paired. See
  // seal() in identity.ts.
  seal: string | null;
  host: string | null;
  port: number | null;
  lastContact: number | null;
  // Another key it showed when it was revoked. Refused like the approved one.
  rejected: string | null;
  // 1 while the pin secret of a revoked machine may still be stored.
  cleanup: number;
  // The last other key that claimed this id since the operator last decided
  // on it, how often that happened, and when. Null and 0 without a claim.
  claimKey: string | null;
  claims: number;
  claimedFirst: number | null;
  claimedLast: number | null;
  // Keys that the operator replaced, separated by spaces. None of them can be
  // accepted for this machine again.
  replaced: string;
};
export type Receipt = { request: string; version: number; summary: string };

// Runs the writes of one decision in one transaction, or throws and keeps none.
export type Commit = <T>(write: () => T) => T;

const keptReceipts = 200;

export class DeviceRecords {
  private readonly statements = new Map<string, StatementSync>();
  private marks?: Map<string, { fingerprint: string; mark: string }>;

  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS dash_device_self (
      slot INTEGER PRIMARY KEY CHECK(slot = 1), machine TEXT NOT NULL,
      port INTEGER, revision INTEGER NOT NULL DEFAULT 0)`);
    db.exec(`CREATE TABLE IF NOT EXISTS dash_device_machines (
      machine TEXT PRIMARY KEY, name TEXT NOT NULL, platform TEXT,
      trust TEXT NOT NULL CHECK(trust IN ('paired','changed','revoked')),
      fingerprint TEXT NOT NULL, seal TEXT, host TEXT, port INTEGER, lastContact INTEGER,
      rejected TEXT, cleanup INTEGER NOT NULL DEFAULT 0,
      claimKey TEXT, claims INTEGER NOT NULL DEFAULT 0, claimedFirst INTEGER, claimedLast INTEGER,
      replaced TEXT NOT NULL DEFAULT '')`);
    // Own: machines that the operator marked as his own, each with the key that it
    // was marked with. mark is new each time, so an old one never counts again.
    db.exec(`CREATE TABLE IF NOT EXISTS dash_device_own (
      machine TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, mark TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS dash_device_receipts (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, operation TEXT UNIQUE NOT NULL,
      request TEXT NOT NULL, version INTEGER NOT NULL, summary TEXT NOT NULL, at INTEGER NOT NULL)`);
    this.marks = this.readMarks();
    this.run("INSERT OR IGNORE INTO dash_device_self(slot, machine) VALUES(1, ?)", randomBytes(16).toString("hex"));
  }

  private statement(sql: string) {
    let statement = this.statements.get(sql);
    if (!statement) this.statements.set(sql, statement = this.db.prepare(sql));
    return statement;
  }

  private run(sql: string, ...values: SQLInputValue[]) {
    return this.statement(sql).run(...values);
  }

  self() {
    return this.statement("SELECT machine, port FROM dash_device_self").get() as { machine: string; port: number | null };
  }

  listenedOn(port: number) {
    this.run("UPDATE dash_device_self SET port=?", port);
  }

  machines() {
    return this.statement("SELECT * FROM dash_device_machines ORDER BY name, machine").all() as StoredMachine[];
  }

  save(row: StoredMachine) {
    this.run(`INSERT INTO dash_device_machines VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(machine) DO UPDATE SET
      name=excluded.name, platform=excluded.platform, trust=excluded.trust, fingerprint=excluded.fingerprint,
      seal=excluded.seal, host=excluded.host, port=excluded.port, lastContact=excluded.lastContact,
      rejected=excluded.rejected, cleanup=excluded.cleanup, claimKey=excluded.claimKey,
      claims=excluded.claims, claimedFirst=excluded.claimedFirst, claimedLast=excluded.claimedLast,
      replaced=excluded.replaced`,
      row.machine, row.name, row.platform, row.trust, row.fingerprint, row.seal, row.host, row.port, row.lastContact,
      row.rejected, row.cleanup, row.claimKey, row.claims, row.claimedFirst, row.claimedLast,
      row.replaced);
  }

  remove(machine: string) {
    this.run("DELETE FROM dash_device_machines WHERE machine=?", machine);
  }

  private readMarks() {
    return new Map(this.statement("SELECT machine, fingerprint, mark FROM dash_device_own").all()
      .map(row => [String(row.machine), { fingerprint: String(row.fingerprint), mark: String(row.mark) }]));
  }

  // The mark of a machine for this key, or null. Asked for each text, so it is
  // read again only after a change, which may have been undone with its transaction.
  mark(machine: string, fingerprint: string) {
    const found = (this.marks ??= this.readMarks()).get(machine);
    return found?.fingerprint === fingerprint ? found.mark : null;
  }

  setMark(machine: string, fingerprint: string) {
    this.marks = undefined;
    this.run("INSERT OR REPLACE INTO dash_device_own VALUES(?,?,?)", machine, fingerprint, randomBytes(16).toString("hex"));
  }

  clearMark(machine: string) {
    if (this.marks && !this.marks.has(machine)) return;
    this.marks = undefined;
    this.run("DELETE FROM dash_device_own WHERE machine=?", machine);
  }

  receipt(operation: string) {
    return this.statement("SELECT request, version, summary FROM dash_device_receipts WHERE operation=?")
      .get(operation) as Receipt | undefined;
  }

  // The change and its receipt commit together or not at all. Returns the
  // new device revision and the summary. change must not await. commit runs the writes in a
  // transaction of the caller, which then holds or undoes them with its own. What change
  // returns is added to the summary, so the receipt has it too.
  confirm(operation: string, request: string, text: string, at: number, change: () => string | void,
    commit: Commit = write => this.atomic(write)) {
    return commit(() => {
      const summary = text + (change() ?? "");
      const { revision } = this.statement("UPDATE dash_device_self SET revision=revision+1 RETURNING revision")
        .get() as { revision: number };
      const { lastInsertRowid } = this.run(
        "INSERT INTO dash_device_receipts(operation, request, version, summary, at) VALUES(?,?,?,?,?)",
        operation, request, revision, summary, at);
      this.run("DELETE FROM dash_device_receipts WHERE sequence<=?", Number(lastInsertRowid) - keptReceipts);
      return { version: revision, summary };
    });
  }

  private atomic<T>(write: () => T): T {
    // Outside the try. When this fails there is nothing of ours to roll back.
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = write();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // SQLite may have rolled back by itself, for example on a full disk.
      }
      throw error;
    }
  }
}
