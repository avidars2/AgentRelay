import type { DatabaseSync } from "node:sqlite";
import type { HistoryEntry, HistoryPage, HistoryQuery } from "../../../dashboard/src/contracts.js";

// What happened to an identity warning. repeated is written only when the
// number of attempts reaches 10, 100 and so on, so a flood adds a few rows.
export type WarningEvent = "opened" | "repeated" | "kept" | "accepted" | "removed";
// Short public fingerprints only. other is the key that claimed the machine.
type Warning = { machine: string; name: string; approved: string; other: string; attempts: number };

const mostRows = 50;
export const isMilestone = (attempts: number) => attempts >= 10 && /^10*$/.test(String(attempts));

const sentences: Record<WarningEvent, (name: string, approved: string, other: string, tries: string) => string> = {
  opened: (name, approved, other) => `Another key (${other}) claims to be ${name}. The recorded key is ${approved}. It was not let in.`,
  repeated: (name, _, other, tries) => `Another key claimed to be ${name} again, ${tries} so far, last with ${other}. It was not let in.`,
  kept: (name, approved, other, tries) => `The identity warning of ${name} ended after ${tries}. The recorded key ${approved} was kept, not ${other}.`,
  accepted: (name, approved, other, tries) =>
    `The identity warning of ${name} ended after ${tries}. The key ${other} was accepted instead of ${approved}.`,
  removed: (name, _, other, tries) => `The identity warning of ${name} about ${other} ended after ${tries}, because its trust was removed.`
};

// The record of identity warnings, for the history, and of what else the service
// itself has to tell about a machine. The warning that is open
// now stays with its machine.
export function openWarnings(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_device_warnings (
    seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, machine TEXT NOT NULL, event TEXT NOT NULL,
    approved TEXT NOT NULL, other TEXT NOT NULL, attempts INTEGER NOT NULL, summary TEXT NOT NULL)`);
  const add = db.prepare("INSERT INTO dash_device_warnings (at, actor, machine, event, approved, other, attempts, summary) " +
    "VALUES (?,?,?,?,?,?,?,?)");

  return {
    record(event: WarningEvent, at: number, { machine, name, approved, other, attempts }: Warning) {
      const summary = sentences[event](name, approved, other, `${attempts} ${attempts === 1 ? "attempt" : "attempts"}`);
      add.run(at, event === "opened" || event === "repeated" ? "service" : "operator", machine, event, approved, other, attempts, summary);
    },

    // What another computer of the operator changed here. See text/own.ts.
    note(at: number, machine: string, summary: string) {
      add.run(at, "service", machine, "own", "", "", 0, summary);
    },

    // The credential store kept the secret of a machine that the operator wanted to forget.
    notForgotten(at: number, machine: string, name: string) {
      add.run(at, "service", machine, "not_forgotten", "", "", 0,
        `${name} was not forgotten. Its stored secret could not be removed. It stays without trust.`);
    },

    // Newest first. The cursor is the number of the last row shown.
    history({ search, taskId, cursor, limit = 20 }: HistoryQuery): HistoryPage {
      if (taskId) return { entries: [], next: null };
      const size = Math.min(mostRows, Math.max(1, Math.trunc(limit) || 1));
      const before = cursor === undefined ? Number.MAX_SAFE_INTEGER : Number(cursor);
      // The task journal adds this function to the shared handle.
      const rows = search
        ? db.prepare("SELECT * FROM dash_device_warnings WHERE seq<? AND dash_matches(?, summary, CASE event WHEN 'own' THEN 'own_computer' WHEN 'not_forgotten' THEN 'not_forgotten' ELSE 'identity_warning' END, actor, machine) " +
          "ORDER BY seq DESC LIMIT ?").all(before, search.toUpperCase().normalize("NFC"), size + 1)
        : db.prepare("SELECT * FROM dash_device_warnings WHERE seq<? ORDER BY seq DESC LIMIT ?").all(before, size + 1);
      const page = rows.slice(0, size);
      return {
        entries: page.map((row): HistoryEntry => ({
          id: `identity-${row.seq}`, at: Number(row.at), actor: String(row.actor), category: "device",
          action: row.event === "own" ? "own_computer" : row.event === "not_forgotten" ? "not_forgotten" : "identity_warning",
          summary: String(row.summary), taskId: null, revision: null, taskVersion: null, evidence: null, deliveries: null,
          important: row.event !== "own"
        })),
        next: rows.length > size ? String(page.at(-1)!.seq) : null
      };
    }
  };
}
