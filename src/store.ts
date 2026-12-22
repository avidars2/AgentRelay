import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { Denied, workspace, type Role, type Operation, type Result } from "./protocol.js";

type Session = { role: Role; fingerprint: string; policy: string; expires: number };
type Exchange = {
  workspace: string; revision: number; sender: Role; senderKey: string; recipient: Role; kind: string;
  id: string; sent: number; received: number | null; owner: string | null;
  claimed: number | null; uncertain: number; sha: string | null;
  replied: number | null; acknowledged: number | null;
};

// One fixed route and one immutable request type per AR1 store. Reply IDs
// are derived from the request UUID so a reply cannot change correlation.
export class Store {
  private db: DatabaseSync;
  sql = 0;
  constructor(path: string) {
    this.db = new DatabaseSync(path, { timeout: 1000 });
    for (const statement of [
      "PRAGMA synchronous=FULL",
      `CREATE TABLE IF NOT EXISTS sessions (
        role TEXT PRIMARY KEY CHECK(role IN ('game','unreal')),
        fingerprint TEXT UNIQUE NOT NULL, policy TEXT NOT NULL, expires INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS exchanges (
        workspace TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
        sender TEXT NOT NULL, senderKey TEXT NOT NULL,
        recipient TEXT NOT NULL, kind TEXT NOT NULL,
        id TEXT PRIMARY KEY, sent INTEGER NOT NULL, received INTEGER,
        owner TEXT, claimed INTEGER, uncertain INTEGER NOT NULL DEFAULT 0,
        sha TEXT, replied INTEGER, acknowledged INTEGER,
        submitPolicy TEXT NOT NULL, claimPolicy TEXT, replyPolicy TEXT,
        receiptPolicy TEXT, ackPolicy TEXT)`,
      "CREATE INDEX IF NOT EXISTS requests ON exchanges(sent) WHERE sha IS NULL",
      "CREATE INDEX IF NOT EXISTS replies ON exchanges(replied) WHERE acknowledged IS NULL AND sha IS NOT NULL",
      "UPDATE exchanges SET uncertain=1 WHERE owner IS NOT NULL AND sha IS NULL AND uncertain=0"
    ]) this.run(statement);
  }

  private run(sql: string, ...args: SQLInputValue[]) {
    this.sql++;
    return this.db.prepare(sql).run(...args).changes;
  }

  private get<T>(sql: string, ...args: SQLInputValue[]) {
    this.sql++;
    return this.db.prepare(sql).get(...args) as T | undefined;
  }

  close() { this.db.close(); }

  pair(role: Role, fingerprint: string) {
    if (!this.run("INSERT OR IGNORE INTO sessions VALUES(?,?,?,?)",
      role, fingerprint, randomUUID(), Date.now() + 7_200_000)) throw new Denied("already_paired");
  }

  revoke(role: Role) {
    this.run(`UPDATE exchanges SET uncertain=1 WHERE sha IS NULL
      AND owner=(SELECT fingerprint FROM sessions WHERE role=?)`, role);
    this.run("DELETE FROM sessions WHERE role=?", role);
  }

  session(fingerprint: string) {
    return this.get<Session>("SELECT * FROM sessions WHERE fingerprint=? AND expires>?", fingerprint, Date.now());
  }

  interrupted(fingerprint: string) {
    this.run("UPDATE exchanges SET uncertain=1 WHERE owner=? AND sha IS NULL AND uncertain=0", fingerprint);
  }

  counts() {
    return this.get(`SELECT count(*) AS requests, count(received) AS receipts,
      count(owner) AS claims, count(sha) AS replies, count(acknowledged) AS acknowledgments,
      count(*) FILTER (WHERE uncertain=1 AND sha IS NULL) AS unknown FROM exchanges`);
  }

  private read(row: Exchange, role: Role): Result {
    const reply = role === "game" && row.sha !== null;
    return {
      workspace: row.workspace, revision: row.revision,
      id: row.id, messageId: reply ? row.id + ".reply" : row.id,
      sender: reply ? row.recipient : row.sender, recipient: reply ? row.sender : row.recipient,
      kind: reply ? "git_head_result" : row.kind,
      sent: row.sent, received: row.received, claimed: row.claimed,
      replied: row.replied, acknowledged: row.acknowledged,
      state: row.sha ? "completed" : row.uncertain ? "outcome_unknown" : row.owner ? "claimed" : "pending",
      ...(row.sha ? { sha: row.sha } : {})
    };
  }

  inbox(role: Role, id?: string): Result | undefined {
    const row = id
      ? this.get<Exchange>("SELECT * FROM exchanges WHERE id=?", id)
      : this.get<Exchange>(role === "game"
        ? "SELECT * FROM exchanges WHERE acknowledged IS NULL AND sha IS NOT NULL ORDER BY replied, rowid LIMIT 1"
        : "SELECT * FROM exchanges WHERE sha IS NULL ORDER BY sent, rowid LIMIT 1");
    if (row && (role === "unreal" || row.sha)) return this.read(row, role);
  }

  // Each mutation is one autocommitted conditional statement. No external
  // effect or reply is allowed before the winning UPDATE has committed.
  change(session: Session, op: Extract<Operation, {id: string}>): Result {
    const { role, policy, fingerprint } = session;
    const { id } = op;
    const now = Date.now();
    let changed;
    switch (op.op) {
      case "submit":
        if (role !== "game") throw new Denied("forbidden");
        changed = this.run(`INSERT INTO exchanges
          (workspace,sender,senderKey,recipient,kind,id,sent,submitPolicy)
          VALUES(?,?,?,'unreal','git_head_request',?,?,?) ON CONFLICT(id) DO NOTHING`,
          workspace, role, fingerprint, id, now, policy);
        break;
      case "ack":
        changed = role === "game"
          ? this.run("UPDATE exchanges SET acknowledged=?,ackPolicy=? WHERE id=? AND sha IS NOT NULL AND acknowledged IS NULL", now, policy, id)
          : this.run("UPDATE exchanges SET received=?,receiptPolicy=? WHERE id=? AND received IS NULL", now, policy, id);
        break;
      case "claim":
        if (role !== "unreal") throw new Denied("forbidden");
        changed = this.run(`UPDATE exchanges SET owner=?,claimed=?,claimPolicy=?
          WHERE id=? AND owner IS NULL AND received IS NOT NULL`, fingerprint, now, policy, id);
        break;
      case "reply":
        if (role !== "unreal") throw new Denied("forbidden");
        changed = this.run(`UPDATE exchanges SET sha=?,replied=?,replyPolicy=?
          WHERE id=? AND owner=? AND sha IS NULL`, op.sha, now, policy, id, fingerprint);
        break;
    }
    const row = this.get<Exchange>("SELECT * FROM exchanges WHERE id=?", id);
    if (!row || (op.op === "ack" && role === "game" && !row.sha)) throw new Denied("missing");
    if (op.op === "submit" && row.senderKey !== fingerprint) throw new Denied("conflict");
    if (op.op === "claim" && !row.received) throw new Denied("receipt_required");
    if (op.op === "reply") {
      if (row.owner !== fingerprint) throw new Denied("not_owner");
      if (row.sha !== op.sha) throw new Denied("conflict");
    }
    return { ...this.read(row, role), duplicate: !changed, execute: op.op === "claim" && !!changed };
  }
}
