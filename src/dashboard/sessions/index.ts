// #38. Working sessions: how long an agent may work and whether it takes new
// work. Being connected or trusted never starts, renews or resumes one. The
// end is stored as a time, so a restart restores it and cannot extend it.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { sessionPresets, type Agent, type Client, type WorkSession } from "../../../dashboard/src/contracts.js";
import { Denied } from "../../protocol.js";
import { Authority } from "../../task-authority.js";
import type { OperatorConsole } from "../../task-service.js";
import { Refusal } from "../actions/refusal.js";
import type { WorkingSessions } from "../actions/sessions.js";

// An authenticated client connection. The owner of the channel reports it.
export type Link = {
  // From the proven key, never from what the client says about itself.
  fingerprint: string;
  machine: string | null;
  // Closes the connection. Called when its session is revoked.
  end(): void;
};
export type Connected = { fingerprint: string; machine: string | null; connectedAt: number };

export type SessionFacts = {
  // A label for people. It identifies nobody. Null when none was given.
  name: string | null;
  machine: string | null;
  connected: boolean;
  // Null once access was revoked. An ended session keeps its past end.
  session: WorkSession | null;
  // What the client last reported.
  usage: Agent["usage"];
  // What keeps the agent from new work, in the order that the view shows.
  // Null when nothing does. Whether it is working is for the reader to say.
  state: Extract<Agent["state"], "offline" | "expired" | "paused" | "usage limited"> | null;
};

export type SessionOptions = {
  // The one shared handle, also used by the task service.
  db: DatabaseSync;
  // The same clock as the task service.
  clock: () => number;
  // Device trust. Needed for work from another machine, and never enough.
  trusted(machineId: string): boolean;
};

const amount = z.number().nonnegative().max(1e15);
const usageReport = z.strictObject({
  op: z.literal("usage"), used: amount, limit: amount.nullable(),
  unit: z.string().trim().regex(/^[\p{L}\p{N} %/_.-]{1,24}$/u), resetsAt: z.int().nonnegative().nullable()
});

export function createWorkingSessions({ db, clock, trusted }: SessionOptions) {
  const authority = new Authority(db);
  // The end, role and tier stay in task_grants. This holds only the rest.
  db.exec(`CREATE TABLE IF NOT EXISTS dash_sessions (
    session TEXT PRIMARY KEY, name TEXT, machine TEXT, paused INTEGER NOT NULL DEFAULT 0,
    used REAL, quota REAL, unit TEXT, resets INTEGER
  )`);
  // session is the grant that this connection was last seen with.
  const links = new Map<string, Link & { connectedAt: number; session: string | null }>();
  const listeners = new Set<() => void>();

  function changed() {
    for (const listener of [...listeners]) {
      // The change is stored. A listener that fails cannot undo it.
      try { listener(); } catch { /* The listener owns its errors. */ }
    }
  }

  // The stored grant of each connected key, also an ended one.
  function granted(keys = [...links.keys()]) {
    const rows = db.prepare("SELECT fingerprint, session FROM task_grants " +
      "WHERE fingerprint IN (SELECT value FROM json_each(?))").all(JSON.stringify(keys));
    return new Map(rows.map(row => [String(row.fingerprint), String(row.session)]));
  }

  // Facts about these agents, in one statement. Also for revoked ones, which
  // keep their name while their tasks wait to be moved.
  function facts(agentIds: readonly string[]): Map<string, SessionFacts> {
    const now = clock();
    const rows = db.prepare(`SELECT asked.value AS id, fingerprint, expires, name, machine, paused, used, quota, unit, resets
      FROM json_each(?) AS asked LEFT JOIN task_grants AS g ON g.session=asked.value
      LEFT JOIN dash_sessions AS s ON s.session=asked.value`).all(JSON.stringify(agentIds));
    return new Map(rows.map(row => {
      const link = row.expires === null ? undefined : links.get(String(row.fingerprint));
      const session = row.expires === null ? null : { expires: Number(row.expires), paused: row.paused === 1 };
      const usage = row.used === null ? null : { used: Number(row.used), unit: String(row.unit),
        limit: row.quota as number | null, resetsAt: row.resets as number | null };
      const state = !session ? "expired" : !link ? "offline" : session.expires <= now ? "expired"
        : session.paused ? "paused" : usedUp(usage) ? "usage limited" : null;
      return [String(row.id), {
        name: row.name as string | null, machine: link?.machine ?? row.machine as string | null,
        connected: !!link, session, usage, state
      }];
    }));
  }

  // A reset time that has passed proves nothing. Only a new report does.
  function usedUp(usage: SessionFacts["usage"]) {
    return !!usage && usage.limit !== null && usage.used >= usage.limit;
  }

  function mayTakeWork(agentId: string) {
    const { session, usage, machine } = facts([agentId]).get(agentId)!;
    // Trust is asked again here, because a crash can separate the removal of
    // trust from the end of the sessions on that machine.
    return !!session && session.expires > clock() && !session.paused && !usedUp(usage) &&
      (machine === null || trusted(machine));
  }

  // Grants a session to a connected key. An ended session of the same key is
  // revoked first, so that work it left running is recorded as unknown.
  function grant(tx: OperatorConsole, input: { fingerprint: string; [field: string]: unknown }, name: string | null) {
    const link = links.get(input.fingerprint);
    if (!link) throw new Refusal("unknown_target", "That client is not waiting any more.");
    if (link.machine !== null && !trusted(link.machine)) {
      throw new Refusal("unavailable", "Trust the machine of this client before you start a session on it.");
    }
    const prior = db.prepare("SELECT session, expires FROM task_grants WHERE fingerprint=?").get(link.fingerprint);
    if (prior && Number(prior.expires) <= tx.now) tx.run({ op: "revoke", session: prior.session });
    const result = tx.run({ ...input, op: "grant" });
    db.prepare("INSERT INTO dash_sessions (session, name, machine) VALUES (?,?,?)")
      .run(String(result.session), name, link.machine);
    return result;
  }

  function preset(durationMs: number) {
    if (!sessionPresets.some(item => item === durationMs)) {
      throw new Refusal("invalid", "Choose one of the listed session lengths.");
    }
  }

  const working: WorkingSessions = {
    start(tx, { clientId, name, role, tier, durationMs }) {
      preset(durationMs);
      return String(grant(tx, { fingerprint: clientId, role, tier, ttlMs: durationMs }, name).session);
    },
    extend(tx, agentId, durationMs) {
      preset(durationMs);
      authority.extend(agentId, tx.now + durationMs);
    },
    pause(_tx, agentId, paused) {
      const { session } = facts([agentId]).get(agentId)!;
      if (!session) throw new Refusal("unknown_target", "That agent has no working session in this workspace.");
      // Saying it twice changes nothing, so it must not end approvals.
      if (session.paused === paused) return;
      db.prepare("INSERT INTO dash_sessions (session, paused) VALUES (?,?) " +
        "ON CONFLICT(session) DO UPDATE SET paused=excluded.paused").run(agentId, Number(paused));
      authority.changed();
    },
    mayTakeWork,
    onMachine(_tx, machineId) {
      const here = [...links.values()].filter(link => link.machine === machineId).map(link => link.fingerprint);
      return db.prepare(`SELECT g.session AS session FROM task_grants AS g LEFT JOIN dash_sessions AS s USING (session)
        WHERE s.machine=? OR g.fingerprint IN (SELECT value FROM json_each(?))`)
        .all(machineId, JSON.stringify(here)).map(row => String(row.session));
    }
  };

  return {
    ...working,
    facts,
    // For the operator input of the task service, which has no names or presets.
    grant: (tx: OperatorConsole, input: { fingerprint: string }) => grant(tx, input, null),

    // Reports a connection after its key was proven. Returns what to call when
    // it closes. It finds the session of the key and changes nothing about it.
    connect(link: Link): () => void {
      if (links.has(link.fingerprint)) throw Error("Already connected");
      const session = granted([link.fingerprint]).get(link.fingerprint) ?? null;
      const entry = { ...link, connectedAt: clock(), session };
      links.set(link.fingerprint, entry);
      changed();
      return () => {
        if (links.get(link.fingerprint) !== entry) return;
        links.delete(link.fingerprint);
        changed();
      };
    },
    isConnected: (fingerprint: string) => links.has(fingerprint),

    // Every authenticated connection, with or without a session. This and
    // onChange are the clients option of the state provider.
    connected: (): Connected[] => [...links.values()]
      .map(({ fingerprint, machine, connectedAt }) => ({ fingerprint, machine, connectedAt })),

    // The clients that wait for a first session. One whose session ended is
    // still that agent and is shown as expired, so it is not listed here.
    waiting(): Client[] {
      const keys = granted();
      return [...links.values()].filter(link => !keys.has(link.fingerprint)).map(link => ({
        id: link.fingerprint, machine: link.machine, fingerprint: link.fingerprint, connectedAt: link.connectedAt
      }));
    },

    // Call after each commit that may have revoked a session. Closes the open
    // connections that lost theirs. The authority itself ended in the commit.
    dropRevoked() {
      if (!links.size) return;
      const keys = granted();
      for (const link of [...links.values()]) {
        const session = keys.get(link.fingerprint) ?? null;
        if (link.session && !session) {
          links.delete(link.fingerprint);
          link.end();
        } else link.session = session;
      }
    },

    // What an authenticated client says about its own usage. Used-up usage
    // stops new work until the client reports that there is some again.
    reportUsage(fingerprint: string, input: unknown) {
      const report = usageReport.safeParse(input);
      if (!report.success) throw new Denied("invalid");
      const { used, limit, unit, resetsAt } = report.data;
      const { changes } = db.prepare(`INSERT INTO dash_sessions (session, used, quota, unit, resets)
        SELECT session, ?, ?, ?, ? FROM task_grants WHERE fingerprint=?
        ON CONFLICT(session) DO UPDATE SET used=excluded.used, quota=excluded.quota,
          unit=excluded.unit, resets=excluded.resets`).run(used, limit, unit, resetsAt, fingerprint);
      if (!changes) throw new Denied("unpaired");
      changed();
      return { recorded: true };
    },

    // Connections, usage and commits that no operator action announces.
    changed,
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
}
