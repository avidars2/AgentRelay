import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import type { Grant, Role } from "./task-protocol.js";
import type { Tier } from "./task-policy.js";
import { runs, type End } from "../dashboard/src/shared/session-end.js";
import { Denied } from "./protocol.js";

export type Principal = {
  session: string;
  role: Role;
  tier: Tier;
  // null: no end.
  expires: End;
};

// The condition of every query for a grant that still runs. A plain expires>? leaves out
// one without an end. Not for the optional side of a join: no grant is NULL there as well.
export const running = (column = "expires", now = "?") => `(${column} IS NULL OR ${column}>${now})`;

// expires: NULL is no end, 0 one that has passed for every clock.
const grantColumns = `(
        session TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL,
        role TEXT NOT NULL, tier TEXT NOT NULL, expires INTEGER
      )`;
export const oldStore = "The store of this workspace could not be changed for working sessions without an end, so none can be started. " +
  "Everything else works. AgentRelay tries again at its next start.";
// A store from before there were such sessions takes no NULL there, and SQLite cannot
// change that in place. All or nothing: after a failure the old table is whole.
// Returns whether a grant can be stored without an end.
export function openEnds(db: DatabaseSync) {
  if (!db.prepare("SELECT 1 FROM pragma_table_info('task_grants') WHERE name='expires' AND \"notnull\"=1").get()) return true;
  // Never inside the work of somebody else, which a failure here would undo as well.
  if (db.isTransaction) return false;
  try {
    db.exec("BEGIN IMMEDIATE");
    // They go with the table. rowid is the order in which the sessions began.
    const triggers = db.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND tbl_name='task_grants'").all();
    db.exec(`CREATE TABLE task_grants_new ${grantColumns};
      INSERT INTO task_grants_new (rowid, session, fingerprint, role, tier, expires)
        SELECT rowid, session, fingerprint, role, tier, expires FROM task_grants;
      DROP TABLE task_grants;
      ALTER TABLE task_grants_new RENAME TO task_grants;`);
    for (const { sql } of triggers) db.exec(String(sql));
    db.exec("COMMIT");
    return true;
  } catch {
    if (db.isTransaction) db.exec("ROLLBACK");
    return false;
  }
}

// The service has more than one Authority on the same store. Whether it takes no end is one
// answer for all of them, and the last look at the table is the one that counts.
const opened = new WeakMap<DatabaseSync, boolean>();
// A time that can be stored. NaN would become NULL, which is no end, and Infinity one that
// no query for NULL finds.
function checkEnd(at: number) {
  if (!Number.isSafeInteger(at) || at < 0) throw new Denied("invalid");
  return at;
}

// Use grant IDs, never keys or role names, for ownership. A new pairing
// cannot take over the prior session's accepted work or approvals.
export class Authority {
  // Called before every freeze, whoever asks for it, and never for a resume. Only this class writes
  // frozen, so there is no list of ways to freeze.
  onFreeze: (() => void) | null = null;

  // False on an old store that could not be changed. See openEnds.
  get takesNoEnd() { return opened.get(this.db) === true; }

  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS task_grants ${grantColumns};
      CREATE TABLE IF NOT EXISTS task_primaries (
        role TEXT PRIMARY KEY, session TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS task_principals (
        session TEXT PRIMARY KEY, fingerprint TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS task_routes (
        sender TEXT, recipient TEXT, tier TEXT, PRIMARY KEY(sender,recipient)
      );
      CREATE TABLE IF NOT EXISTS task_policy (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), version INTEGER, frozen INTEGER
      );
      INSERT OR IGNORE INTO task_policy VALUES (1,1,0);
    `);
    opened.set(db, openEnds(db));
  }

  policy() {
    const row = this.db.prepare("SELECT * FROM task_policy WHERE singleton=1").get()!;
    return { frozen: row.frozen !== 0, version: Number(row.version) };
  }

  // Every change of what a session may do ends approvals given before it.
  changed() {
    this.db.exec("UPDATE task_policy SET version=version+1");
    return this.policy();
  }

  // What it ends stays ended when the write then fails. What it throws stops no freeze.
  freeze(enabled: boolean, keepVersion = false) {
    if (enabled) try { this.onFreeze?.(); } catch { /* the freeze goes on */ }
    // A new version also puts every open dialog out of date, so only whoever asks for it goes without.
    const now = enabled && keepVersion ? this.policy() : null;
    if (now?.frozen) return now;
    this.db.prepare("UPDATE task_policy SET frozen=?").run(Number(enabled));
    return this.changed();
  }

  grant(command: Grant, now: number) {
    const { role, fingerprint, tier, ttlMs, supporting } = command;
    const expires = checkEnd(now + ttlMs);
    const prior = this.db.prepare(
      "SELECT expires FROM task_grants WHERE fingerprint=?"
    ).get(fingerprint);
    if (prior && runs(prior.expires as End, now)) throw new Denied("already_paired");
    if (prior) this.db.prepare("DELETE FROM task_grants WHERE fingerprint=?").run(fingerprint);
    const session = randomUUID();
    this.db.prepare("INSERT INTO task_grants VALUES (?,?,?,?,?)")
      .run(session, fingerprint, role, tier, expires);
    this.db.prepare("INSERT INTO task_principals VALUES (?,?)").run(session, fingerprint);
    const priorPrimary = this.db.prepare(
      "SELECT 1 FROM task_primaries JOIN task_grants USING(session) " +
      `WHERE task_primaries.role=? AND ${running()}`
    ).get(role, now);
    // A holder whose session has ended keeps the place next to a supporting one.
    const primary = !priorPrimary && !supporting;
    if (primary) this.primary(session, now);
    else this.changed();
    return { session, role, tier, expires, primary };
  }

  // Sets the end of a session, also of one that has ended. null: no end. Only the
  // operator decides this. Nothing else about the grant changes.
  extend(session: string, expires: End) {
    if (expires === null && !this.takesNoEnd) throw new Denied("old_store");
    if (expires !== null) checkEnd(expires);
    const { changes } = this.db.prepare("UPDATE task_grants SET expires=? WHERE session=?").run(expires, session);
    if (!changes) throw new Denied("unknown_grant");
    return this.changed();
  }

  // Records each end that the service has seen. An end of 0 is in the past for
  // every clock, so setting the clock back cannot bring the session back. Only
  // extend() or a new grant can. NULL matches neither condition, so no end stays.
  // Returns the ends that were stored before.
  closeEnded(now: number) {
    const ended = this.db.prepare("SELECT session, expires FROM task_grants WHERE expires>0 AND expires<=?").all(now);
    if (ended.length) this.db.prepare("UPDATE task_grants SET expires=0 WHERE expires>0 AND expires<=?").run(now);
    return ended.map(row => ({ session: String(row.session), expires: Number(row.expires) }));
  }

  primary(session: string, now: number) {
    const { role } = this.active(session, now);
    this.db.prepare("INSERT OR REPLACE INTO task_primaries VALUES (?,?)").run(role, session);
    return this.changed();
  }

  // Moves a session to a role as primary or supporting. Accepted work stays
  // with its owner. Tier C never follows a session into another role.
  assign(session: string, role: Role, primary: boolean, now: number) {
    const current = this.active(session, now);
    const moved = current.role !== role;
    const tier: Tier = moved && current.tier === "C" ? "B" : current.tier;
    if (moved || !primary) {
      this.db.prepare("DELETE FROM task_primaries WHERE session=?").run(session);
    }
    if (moved) {
      this.db.prepare("UPDATE task_grants SET role=?, tier=? WHERE session=?").run(role, tier, session);
    }
    if (primary) {
      this.db.prepare("INSERT OR REPLACE INTO task_primaries VALUES (?,?)").run(role, session);
    }
    return { ...this.changed(), role, tier, primary, lowered: tier !== current.tier };
  }

  // The session that holds a role, also after its working session ended.
  holder(role: Role) {
    const row = this.db.prepare("SELECT session FROM task_primaries WHERE role=?").get(role);
    return row ? String(row.session) : null;
  }

  // A grant as it is stored, also after it expired. Null once it is revoked.
  stored(session: string) {
    const row = this.db.prepare(
      "SELECT session, role, tier, expires FROM task_grants WHERE session=?"
    ).get(session);
    return row ? row as Principal : null;
  }

  // The operator console creates tasks through this session.
  activePrimary(role: Role, now: number) {
    const row = this.db.prepare(
      "SELECT session, task_grants.role AS role, tier, expires FROM task_primaries " +
      `JOIN task_grants USING(session) WHERE task_primaries.role=? AND ${running()}`
    ).get(role, now);
    if (!row) throw new Denied("no_primary");
    return row as Principal;
  }

  isPrimary(actor: Principal) {
    return !!this.db.prepare("SELECT 1 FROM task_primaries WHERE role=? AND session=?")
      .get(actor.role, actor.session);
  }

  distinct(a: string, b: string) {
    const result = this.db.prepare(
      "SELECT COUNT(DISTINCT fingerprint) AS n FROM task_principals WHERE session IN (?,?)"
    ).get(a, b);
    return result?.n === 2;
  }

  independent(session: string, id: string) {
    // Ignore role changes and handoffs when checking prior participation.
    const match = this.db.prepare(`
      SELECT 1 FROM task_history AS h JOIN task_principals AS prior
        ON prior.session IN (json_extract(h.snapshot, '$.owner'),
                             json_extract(h.snapshot, '$.origin'))
      JOIN task_principals AS reviewer ON reviewer.fingerprint=prior.fingerprint
      WHERE h.task_id=? AND reviewer.session=? LIMIT 1
    `).get(id, session);
    return !match;
  }

  sessions(now: number) {
    return this.db.prepare(
      `SELECT session,role,tier,expires FROM task_grants WHERE ${running()} ORDER BY role`
    ).all(now).map(row => ({ ...row, primary: this.isPrimary(row as Principal) }));
  }

  update(session: string, tier?: Tier) {
    const result = tier
      ? this.db.prepare("UPDATE task_grants SET tier=? WHERE session=?").run(tier, session)
      : this.db.prepare("DELETE FROM task_grants WHERE session=?").run(session);
    if (!result.changes) throw new Denied("unknown_grant");
    return this.changed();
  }

  // The role communication limit from one role to another, if there is one.
  limit(from: Role, to: Role) {
    const row = this.db.prepare("SELECT tier FROM task_routes WHERE sender=? AND recipient=?").get(from, to);
    return row ? row.tier as Tier : null;
  }

  route(from: Role, to: Role, tier: Tier | null) {
    const { changes } = tier
      ? this.db.prepare("INSERT OR REPLACE INTO task_routes VALUES (?,?,?)").run(from, to, tier)
      : this.db.prepare("DELETE FROM task_routes WHERE sender=? AND recipient=?").run(from, to);
    // Removing nothing must not raise the policy version and end approvals.
    if (!changes) throw new Denied("unknown_route");
    return this.changed();
  }

  private lookup(column: "fingerprint" | "session", value: string, now: number) {
    const row = this.db.prepare(
      `SELECT session, role, tier, expires FROM task_grants WHERE ${column}=? AND ${running()}`
    ).get(value, now);
    if (!row) throw new Denied("unpaired");
    return row as Principal;
  }

  authenticate(fingerprint: string, now: number) {
    return this.lookup("fingerprint", fingerprint, now);
  }

  active(session: string, now: number) {
    return this.lookup("session", session, now);
  }

  // A directed override can narrow either endpoint's grant, never
  // silently restore trusted authority on a replacement session. Every task
  // is issued by an orchestrator and accepted by a builder, so that route
  // always applies, whatever role either session has now. A route between
  // their present roles can only narrow it further.
  effective(sender: Principal, recipient: Pick<Principal, "role" | "tier">): Tier {
    const route = this.db.prepare(
      "SELECT min(tier) AS tier FROM task_routes WHERE (sender,recipient) IN " +
      "(('orchestrator','builder'),(?,?))"
    ).get(sender.role, recipient.role);
    return [sender.tier, recipient.tier, (route?.tier ?? "C") as Tier].sort()[0]!;
  }
}
