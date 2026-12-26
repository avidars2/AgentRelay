import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import type { Grant, Role } from "./task-protocol.js";
import type { Tier } from "./task-policy.js";
import { Denied } from "./protocol.js";

export type Principal = {
  session: string;
  role: Role;
  tier: Tier;
  expires: number;
};

// Use grant IDs, never keys or role names, for ownership. A new pairing
// cannot take over the prior session's accepted work or approvals.
export class Authority {
  // Called before every freeze, whoever asks for it, and never for a resume. Only this class writes
  // frozen, so there is no list of ways to freeze.
  onFreeze: (() => void) | null = null;

  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS task_grants (
        session TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL,
        role TEXT NOT NULL, tier TEXT NOT NULL, expires INTEGER NOT NULL
      );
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
    const prior = this.db.prepare(
      "SELECT expires FROM task_grants WHERE fingerprint=?"
    ).get(fingerprint);
    if (prior && Number(prior.expires) > now) throw new Denied("already_paired");
    if (prior) this.db.prepare("DELETE FROM task_grants WHERE fingerprint=?").run(fingerprint);
    const session = randomUUID();
    this.db.prepare("INSERT INTO task_grants VALUES (?,?,?,?,?)")
      .run(session, fingerprint, role, tier, now + ttlMs);
    this.db.prepare("INSERT INTO task_principals VALUES (?,?)").run(session, fingerprint);
    const priorPrimary = this.db.prepare(
      "SELECT 1 FROM task_primaries JOIN task_grants USING(session) " +
      "WHERE task_primaries.role=? AND expires>?"
    ).get(role, now);
    // A holder whose session has ended keeps the place next to a supporting one.
    const primary = !priorPrimary && !supporting;
    if (primary) this.primary(session, now);
    else this.changed();
    return { session, role, tier, expires: now + ttlMs, primary };
  }

  // Sets the end of a session, also of one that has ended. Only the operator
  // decides this. Nothing else about the grant changes.
  extend(session: string, expires: number) {
    const { changes } = this.db.prepare("UPDATE task_grants SET expires=? WHERE session=?").run(expires, session);
    if (!changes) throw new Denied("unknown_grant");
    return this.changed();
  }

  // Records each end that the service has seen. An end of 0 is in the past for
  // every clock, so setting the clock back cannot bring the session back. Only
  // extend() or a new grant can. Returns the ends that were stored before.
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
      "JOIN task_grants USING(session) WHERE task_primaries.role=? AND expires>?"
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
      "SELECT session,role,tier,expires FROM task_grants WHERE expires>? ORDER BY role"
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
      "SELECT session, role, tier, expires FROM task_grants WHERE " + column + "=? AND expires>?"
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
