// #38. Working sessions: how long an agent may work and whether it takes new
// work. Being connected or trusted never starts, renews or resumes one. The
// end is stored as a time, so a restart restores it and cannot extend it. One without
// an end is stored as such, and only the operator starts one. See no-end.ts.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  defaultSession, sessionPresets, type Agent, type Client, type Machine, type Outcome, type Role, type Tier, type WorkSession
} from "../../../dashboard/src/contracts.js";
import type { DeviceProvider } from "../../../dashboard/src/live/contracts/service.js";
import { runs, type End } from "../../../dashboard/src/shared/session-end.js";
import { Denied } from "../../protocol.js";
import { Authority } from "../../task-authority.js";
import type { OperatorConsole, TaskService } from "../../task-service.js";
import { Refusal } from "../actions/refusal.js";
import { openLedger } from "../actions/ledger.js";
import type { WorkingSessions } from "../actions/sessions.js";
import type { Commit } from "../devices/records.js";
import type { MirroredSessions } from "../text/own.js";
import { checkPlace, noEndCapability, type Asked, type PlaceOf } from "./no-end.js";

// An authenticated client connection. The owner of the channel reports it.
export type Link = {
  // From the proven key, never from what the client says about itself.
  fingerprint: string;
  machine: string | null;
  // A chat that another machine speaks for. It is never the primary
  // orchestrator here, because copies do not cross. It starts as a supporting
  // builder, because tasks cross only between two computers of one operator, who
  // can give it the place there afterwards. Not set for a guest.
  remoteChat?: true;
  // Which start of its program this is, as the client says. Null: it did not say.
  run?: string | null;
  // Closes the connection. Called when its session is revoked.
  end(): void;
};
export type Connected = { fingerprint: string; machine: string | null; connectedAt: number; remoteChat?: true };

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

type Guardable = Pick<DeviceProvider, "capability"> & {
  list(): Machine[];
  // See DeviceService. approve holds the commit of another key for a machine, and
  // settle runs in the commit of an approval with currentSettings.
  act(intent: Parameters<DeviceProvider["act"]>[0], approve?: Commit, settle?: (version: string) => string): Promise<Outcome>;
};

export type Timers = { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
const systemTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms).unref(),
  clear: handle => clearTimeout(handle as NodeJS.Timeout)
};
// Longer waits overflow a timer.
const longestWait = 2_147_483_647;
// How much time may pass before the time is stored again.
const markEvery = 60_000;

export type SessionOptions = {
  // The one shared handle, also used by the task service.
  db: DatabaseSync;
  // The computer's clock. Give everything else the clock that this returns.
  clock: () => number;
  timers?: Timers;
  // Device trust. Needed for work from another machine, and never enough.
  trusted(machineId: string): boolean;
  // Where a chat joined. Without it nobody knows, so every session has an end.
  placeOf?: PlaceOf;
};

const amount = z.number().nonnegative().max(1e15);
const usageReport = z.strictObject({
  op: z.literal("usage"), used: amount, limit: amount.nullable(),
  unit: z.string().trim().regex(/^[\p{L}\p{N} %/_.-]{1,24}$/u), resetsAt: z.int().nonnegative().nullable()
});

export function createWorkingSessions({ db, clock: source, timers = systemTimers, trusted, placeOf = () => "unknown" }: SessionOptions) {
  const authority = new Authority(db);
  // The end, role and tier stay in task_grants. This holds only the rest.
  db.exec(`CREATE TABLE IF NOT EXISTS dash_sessions (
    session TEXT PRIMARY KEY, name TEXT, machine TEXT, paused INTEGER NOT NULL DEFAULT 0,
    used REAL, quota REAL, unit TEXT, resets INTEGER, ended INTEGER
  );
  CREATE TABLE IF NOT EXISTS dash_clock (singleton INTEGER PRIMARY KEY CHECK(singleton=1), seen INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS dash_past_sessions (session TEXT PRIMARY KEY, role TEXT NOT NULL, tier TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS dash_runs (session TEXT PRIMARY KEY, run TEXT NOT NULL) WITHOUT ROWID;
  CREATE TRIGGER IF NOT EXISTS dash_past_session AFTER DELETE ON task_grants BEGIN
    INSERT OR REPLACE INTO dash_past_sessions VALUES (old.session, old.role, old.tier);
  END;
  CREATE TRIGGER IF NOT EXISTS dash_past_run AFTER DELETE ON task_grants BEGIN
    DELETE FROM dash_runs WHERE session=old.session;
  END`);
  const ledger = openLedger(db);
  // session is the grant that this connection was last seen with.
  const links = new Map<string, Link & { connectedAt: number; session: string | null }>();
  // When the last connection of a key with a session ended, in memory only.
  const left = new Map<string, number>();
  const listeners = new Set<() => void>();

  // Machines that a device action is changing now. No session starts there.
  const busy: string[] = [];
  // Device providers made by guardDevices. Until there is one, no machine
  // counts as trusted, because nothing would end its sessions with its trust.
  const guarded = new WeakSet<object>();
  let hasGuard = false;

  // The latest time that was seen. The mark is what is stored of it.
  let seen = Number(db.prepare("SELECT seen FROM dash_clock WHERE singleton=1").get()?.seen ?? 0);
  let mark = seen;
  // How far this clock runs ahead of the computer's while that one is behind.
  let ahead = 0;
  // The next stored end. Null when it must be read again.
  let nextEnd: number | null = null;
  let timer: unknown;
  let closed = false;

  // The time for sessions. It never goes back, also not across a restart: when
  // the computer's clock is set back, this one goes on from the latest time
  // seen. So an end that was reached stays reached.
  // Accepted limit: a session that ends while the service is down, when the
  // clock is set back before the next start. Nothing here saw that time pass.
  function clock() {
    const outside = source();
    if (outside >= seen) ahead = 0;
    else ahead = Math.max(seen, outside + ahead) - outside;
    seen = outside + ahead;
    if (nextEnd === null || seen >= nextEnd || seen - mark >= markEvery) {
      // The time can still be asked for after the store closed.
      if (closed || !db.isOpen) return seen;
      // The caller's transaction may roll back, so the record waits for its end.
      if (db.isTransaction) queueMicrotask(record);
      else record();
    }
    return seen;
  }

  // Stores the time, and each end that has passed by then.
  function record() {
    if (closed || !db.isOpen) return;
    try {
      db.exec("BEGIN IMMEDIATE");
      const keep = db.prepare("INSERT INTO dash_sessions (session, ended) VALUES (?,?) " +
        "ON CONFLICT(session) DO UPDATE SET ended=excluded.ended");
      const over = authority.closeEnded(seen);
      for (const { session, expires } of over) keep.run(session, expires);
      const next = db.prepare("SELECT min(expires) AS next FROM task_grants WHERE expires>0").get()?.next;
      db.prepare("INSERT INTO dash_clock VALUES (1,?) ON CONFLICT(singleton) DO UPDATE SET seen=max(seen,excluded.seen)")
        .run(seen);
      db.exec("COMMIT");
      // Later, because the time is also asked for in the middle of other work.
      if (over.length) queueMicrotask(() => { if (!closed) changed(); });
      mark = seen;
      nextEnd = next === null ? Infinity : Number(next);
      arm(nextEnd);
    } catch {
      // Telling the time must still work. This process keeps the time that it
      // saw, and the next call or the timer writes it.
      if (db.isOpen && db.isTransaction) db.exec("ROLLBACK");
      arm(seen + markEvery);
    }
  }

  // One timer, for the next end. A real wait also passes while the computer's
  // clock is set back, so what it waited for counts as reached.
  function arm(due: number) {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
    if (due === Infinity) return;
    const wait = Math.min(Math.max(0, due - seen), longestWait);
    const reached = seen + wait;
    timer = timers.set(() => {
      timer = undefined;
      seen = Math.max(seen, reached);
      clock();
      // Nothing was due when the wait was cut short. It goes on then.
      if (timer === undefined && nextEnd !== null) arm(nextEnd);
    }, wait);
  }

  // A grant or extension moves the next end once its transaction is over.
  function endsMoved() {
    nextEnd = null;
    queueMicrotask(record);
  }

  // Within together(): whether there is something to tell after it.
  let quiet: { changed: boolean } | null = null;
  function changed() {
    if (quiet) return void (quiet.changed = true);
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

  const allowed = (machine: string | null) => machine === null || (hasGuard && !busy.includes(machine) && trusted(machine));

  // The facts, and whether each machine that the session belongs to has trust.
  function inspect(agentIds: readonly string[]): Map<string, { facts: SessionFacts; allowed: boolean }> {
    const now = clock();
    const rows = db.prepare(`SELECT asked.value AS id, g.session AS held, fingerprint, expires, ended, name, machine,
      paused, used, quota, unit, resets
      FROM json_each(?) AS asked LEFT JOIN task_grants AS g ON g.session=asked.value
      LEFT JOIN dash_sessions AS s ON s.session=asked.value`).all(JSON.stringify(agentIds));
    return new Map(rows.map(row => {
      // No end is NULL in the store, and so is everything of a grant that is not there.
      const link = row.held === null ? undefined : links.get(String(row.fingerprint));
      const over = !runs(row.expires as End, now);
      const expires = row.expires === 0 ? Number(row.ended) : row.expires as End;
      const session = row.held === null ? null : { expires, paused: row.paused === 1 };
      const usage = row.used === null ? null : { used: Number(row.used), unit: String(row.unit),
        limit: row.quota as number | null, resetsAt: row.resets as number | null };
      const state = !session ? "expired" : !link ? "offline" : over ? "expired"
        : session.paused ? "paused" : usedUp(usage) ? "usage limited" : null;
      const machine = row.machine as string | null;
      return [String(row.id), { allowed: allowed(machine) && allowed(link?.machine ?? null), facts: {
        name: row.name as string | null, machine: link?.machine ?? machine,
        connected: !!link, session, usage, state
      } }];
    }));
  }

  // Facts about these agents, in one statement. Also for revoked ones, which
  // keep their name while their tasks wait to be moved.
  const facts = (agentIds: readonly string[]) =>
    new Map([...inspect(agentIds)].map(([id, item]) => [id, item.facts]));

  // The last role and tier of revoked sessions. The trigger above keeps them
  // whichever way a grant goes, because the grant itself is deleted.
  function past(agentIds: readonly string[]) {
    return new Map(db.prepare("SELECT * FROM dash_past_sessions WHERE session IN (SELECT value FROM json_each(?))")
      .all(JSON.stringify(agentIds)).map(row => [String(row.session), { role: row.role as Role, tier: row.tier as Tier }]));
  }

  // A reset time that has passed proves nothing. Only a new report does.
  function usedUp(usage: SessionFacts["usage"]) {
    return !!usage && usage.limit !== null && usage.used >= usage.limit;
  }

  function mayTakeWork(agentId: string) {
    const { facts: { session, usage }, allowed } = inspect([agentId]).get(agentId)!;
    // Trust can also go without an operator action, when an identity changes.
    return !!session && runs(session.expires, clock()) && !session.paused && !usedUp(usage) && allowed;
  }

  // Grants a session to a connected key. An ended session of the same key is
  // revoked first, so that work it left running is recorded as unknown.
  function grant(tx: OperatorConsole, input: { fingerprint: string; [field: string]: unknown }, name: string | null,
    link: Pick<Link, "fingerprint" | "machine" | "remoteChat" | "run"> | undefined = links.get(input.fingerprint)) {
    if (!link) throw new Refusal("unknown_target", "That client is not waiting any more.");
    if (!allowed(link.machine)) {
      throw new Refusal("unavailable", "Trust the machine of this client before you start a working session on it.");
    }
    endsMoved();
    const prior = db.prepare("SELECT session, expires FROM task_grants WHERE fingerprint=?").get(link.fingerprint);
    if (prior && !runs(prior.expires as End, tx.now)) tx.run({ op: "revoke", session: prior.session });
    const supporting = input.supporting || (link.remoteChat && input.role !== "reviewer");
    const result = tx.run({ ...input, op: "grant", ...supporting ? { supporting } : {} });
    db.prepare("INSERT INTO dash_sessions (session, name, machine) VALUES (?,?,?)")
      .run(String(result.session), name, link.machine);
    if (link.run) keepRun(String(result.session), link.run);
    return result;
  }

  // The last run that the client of a session named. Without one the next connection is a new run.
  function keepRun(session: string, run: string | null) {
    if (run === null) db.prepare("DELETE FROM dash_runs WHERE session=?").run(session);
    else db.prepare("INSERT OR REPLACE INTO dash_runs VALUES (?,?)").run(session, run);
  }

  // Whether the service recorded this agent as a chat, which it does once its client has said hello.
  // Read from the store and not asked of placeOf: a chat can come back while the service still
  // starts, and nobody knows its place then. Without a dashboard there may be no such table.
  function isChat(session: string) {
    return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='dash_text_kinds'").get() &&
      db.prepare("SELECT kind FROM dash_text_kinds WHERE session=?").get(session)?.kind === "client";
  }

  // An agent whose program was started again is the same agent, and the operator has not seen what
  // runs there now. So tier C needs his word again, and what he approved for its tasks ends. The
  // key of a chat belongs to one conversation, so a chat is left alone.
  // This guards against an ordinary restart and no more. The client chooses its run and may say
  // hello, so a program that wants to keep tier C for this session can.
  function restarted(tasks: Pick<TaskService, "batch">, { fingerprint, run = null }: Link) {
    const row = db.prepare("SELECT g.session, r.run FROM task_grants AS g LEFT JOIN dash_runs AS r USING (session) WHERE g.fingerprint=?")
      .get(fingerprint);
    if (!row || (run !== null && row.run === run)) return;
    const session = String(row.session);
    if (isChat(session)) return;
    tasks.batch(tx => {
      keepRun(session, run);
      // Also when its time is over, or an extension would bring tier C back.
      if (tx.session(session)!.tier === "C") {
        const { version } = tx.run({ op: "tier", session, tier: "B" });
        ledger.lowered(session, tx.now, Number(version));
      // A new version ends the approvals of everybody, so not without a reason.
      } else if (tx.hasApproval(session)) authority.changed();
    });
  }

  function checkLength(durationMs: number | null, asked: Asked, machine: string | null) {
    if (durationMs === null) checkPlace(placeOf(asked, machine));
    else if (!sessionPresets.some(item => item === durationMs)) {
      throw new Refusal("invalid", "Choose one of the listed working session lengths.");
    }
  }

  const working: WorkingSessions = {
    start(tx, { clientId, name, role, tier, durationMs }) {
      const link = links.get(clientId);
      if (link || durationMs !== null) checkLength(durationMs, { key: clientId, ...link?.remoteChat && { remoteChat: true } }, link?.machine ?? null);
      const session = String(grant(tx, { fingerprint: clientId, role, tier, ttlMs: durationMs ?? defaultSession }, name).session);
      // In the same transaction, so nobody ever sees the length.
      if (durationMs === null) authority.extend(session, null);
      return session;
    },
    extend(tx, agentId, durationMs) {
      const { allowed, facts: { machine } } = inspect([agentId]).get(agentId)!;
      if (!allowed) {
        throw new Refusal("unavailable", "The machine of this agent is not trusted. Trust it, then start a new working session.");
      }
      checkLength(durationMs, { agent: agentId }, machine);
      endsMoved();
      authority.extend(agentId, durationMs === null ? null : tx.now + durationMs);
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

  // Sessions of chats that the operator's other computer keeps. See text/own.ts.
  // They need no connection, because their home is the one that decides.
  const mirrored: MirroredSessions = {
    start: (tx, { fingerprint, machine, name, role, tier, ttlMs }) => String(grant(tx,
      { fingerprint, role, tier, ttlMs, supporting: true }, name, { fingerprint, machine, remoteChat: true }).session),
    takesNoEnd: () => authority.takesNoEnd,
    setEnd(session, expires) {
      // The same rule as for his own choice. The chat is known by its home before it has a kind here.
      if (expires === null) {
        const { fingerprint } = db.prepare("SELECT fingerprint FROM task_grants WHERE session=?").get(session)!;
        checkPlace(placeOf({ key: String(fingerprint), remoteChat: true }, facts([session]).get(session)!.machine));
      }
      endsMoved();
      authority.extend(session, expires);
    },
    pause(session) { db.prepare("UPDATE dash_sessions SET paused=1 WHERE session=?").run(session); },
    setName(session, name) { db.prepare("UPDATE dash_sessions SET name=? WHERE session=? AND name IS NOT ?").run(name, session, name); }
  };

  // Closes the open connections that lost their session. The authority itself
  // ended in the commit.
  function dropRevoked() {
    if (!links.size) return;
    const keys = granted();
    for (const link of [...links.values()]) {
      const session = keys.get(link.fingerprint) ?? null;
      if (link.session && !session) {
        links.delete(link.fingerprint);
        // One connection that cannot close must not keep the others open.
        try { link.end(); } catch { /* It has no authority any more. */ }
      } else link.session = session;
    }
  }

  // Closes every connection from this machine, also of a client that only
  // waits. It came with the key that does not count any more.
  function dropFrom(machine: string) {
    const here = [...links.values()].filter(link => link.machine === machine);
    for (const link of here) {
      links.delete(link.fingerprint);
      try { link.end(); } catch { /* It is not listed any more and gets no session. */ }
    }
    if (here.length) changed();
  }

  // Revokes every session on these machines. Their running work becomes
  // unknown, as for any revoke. Returns how many there were.
  function revokeOn(tx: OperatorConsole, machines: string[]) {
    const ids = [...new Set(machines.flatMap(machine => working.onMachine(tx, machine)))];
    for (const session of ids) tx.run({ op: "revoke", session });
    return ids.length;
  }

  function endOn(tasks: Pick<TaskService, "batch">, machines: string[], before = (_machine: string) => {}) {
    const ended = tasks.batch(tx => {
      for (const machine of machines) before(machine);
      return revokeOn(tx, machines);
    });
    if (ended) {
      dropRevoked();
      changed();
    }
    return ended;
  }

  // The sessions without an end on this machine, or on any. Asked of the grants themselves,
  // so one that no other part of the service knows of is among them.
  const withoutEnd = db.prepare("SELECT g.session, s.machine FROM task_grants AS g LEFT JOIN dash_sessions AS s USING (session) WHERE g.expires IS NULL");
  const endless = () => withoutEnd.all().map(row => ({ session: String(row.session), machine: row.machine as string | null }));

  // Reports a connection after its key was proven. Returns what to call when
  // it closes. It finds the session of the key and changes nothing about it.
  function connect(link: Link): () => void {
    if (links.has(link.fingerprint)) throw Error("Already connected");
    const session = granted([link.fingerprint]).get(link.fingerprint) ?? null;
    const entry = { ...link, connectedAt: clock(), session };
    links.set(link.fingerprint, entry);
    left.delete(link.fingerprint);
    changed();
    return () => {
      if (links.get(link.fingerprint) !== entry) return;
      links.delete(link.fingerprint);
      if (entry.session !== null && db.isOpen) {
        left.set(link.fingerprint, clock());
        const keys = granted([...left.keys()]);
        for (const key of left.keys()) if (!keys.has(key)) left.delete(key);
      }
      changed();
    };
  }

  // Ends what passed while the service was down, before anybody is served.
  const startedAt = clock();

  return {
    ...working,
    mirrored,
    facts,
    past,
    clock,
    // The same answer for an orchestrator that creates or delivers work.
    mayStartWork: mayTakeWork,

    // The device provider for the action layer. A revoke ends the sessions
    // before the trust, so a crash or a late answer cannot leave one alive, and
    // trust that returns finds none to revive. Another key ends them in the
    // commit that accepts it, so a decision that is refused changes nothing.
    // chatsOf: the sessions of the chats of that machine. They end with its mark as
    // the operator's own computer, and those of its guests do not.
    // approved: the operator chose the settings of now. See settle in devices/provider.ts.
    guardDevices(tasks: Pick<TaskService, "batch">, devices: Guardable, chatsOf: (machine: string) => string[] = () => [],
      approved?: (machine: string, version: string) => string):
      Pick<DeviceProvider, "act" | "capability"> {
      const guard: Pick<DeviceProvider, "act" | "capability"> = {
        capability: () => devices.capability(),
        async act(intent) {
          const { machineId, action } = intent;
          // Refused here as well, before a session ends and whatever the provider would say.
          if (intent.currentSettings && action !== "accept_change") return { status: "denied", code: "invalid", message: "This action is not valid." };
          // The provider refuses to change the machine that runs the service.
          const machine = devices.list().find(item => item.id === machineId);
          if (machine?.host) return devices.act(intent);
          const open = machine?.identityWarning;
          // A decision about an open warning must name exactly that one. It is
          // checked before any session ends, so a refusal changes nothing.
          if (action === "accept_change" && open && (intent.warning?.firstAt !== open.firstAt ||
              intent.warning.fingerprint !== open.fingerprint)) {
            return { status: "denied", code: "stale", message: `The identity warning of ${machine.name} is not the one that ` +
              "you decided on. Nothing changed. Look at the machine and decide again." };
          }
          // Sessions belong to the approved key. Another one never takes them over.
          let ended = 0;
          const approve: Commit = write => {
            const result = tasks.batch(tx => {
              if (action !== "disown") ended = revokeOn(tx, [machineId]);
              else {
                const chats = chatsOf(machineId);
                for (const session of chats) tx.run({ op: "revoke", session });
                ended = chats.length;
              }
              return write();
            });
            if (action === "disown") dropRevoked();
            else dropFrom(machineId);
            return result;
          };
          busy.push(machineId);
          try {
            if (action === "revoke" || (action === "trust" && !trusted(machineId))) ended = endOn(tasks, [machineId]);
            if (action === "revoke") dropFrom(machineId);
            const outcome = await devices.act(intent, approve, approved && (version => approved(machineId, version)));
            // Who arrived while the provider was still at work.
            if (action === "revoke" && !trusted(machineId)) dropFrom(machineId);
            // Nothing of a commit that failed has happened.
            if ((action === "accept_change" || action === "disown") && outcome.status === "denied") return outcome;
            if (!ended) return outcome;
            const note = ` ${ended} working ${ended === 1 ? "session" : "sessions"} ended.`;
            return outcome.status === "confirmed" ? { ...outcome, summary: outcome.summary + note }
              : { ...outcome, message: outcome.message + note } as Outcome;
          } finally {
            busy.splice(busy.indexOf(machineId), 1);
            // Also after a refusal: agents on that machine may work again.
            changed();
          }
        }
      };
      guarded.add(guard);
      hasGuard = true;
      return guard;
    },
    // The action layer refuses to be built with any other device provider.
    guards: (devices: object) => guarded.has(devices),

    // Call once at start, after device trust has loaded and not before. Ends
    // what an interrupted service left on machines without trust.
    // before: runs for each of them in the same transaction, while its sessions are still there.
    endUntrusted(tasks: Pick<TaskService, "batch">, before?: (machine: string) => void) {
      const stored = db.prepare("SELECT DISTINCT machine FROM dash_sessions JOIN task_grants USING (session) " +
        "WHERE machine IS NOT NULL").all().map(row => String(row.machine));
      const here = [...links.values()].flatMap(link => link.machine ?? []);
      return endOn(tasks, [...new Set([...stored, ...here])].filter(machine => !trusted(machine)), before);
    },
    // Whether one without an end can be stored here, for the view and the terminal.
    noEnd: () => noEndCapability(authority.takesNoEnd),
    withoutEndOn: (machine: string) => endless().flatMap(item => item.machine === machine ? item.session : []),
    // Call once at start as well. Ends those without an end on a machine where none may be:
    // nothing else would ever end one that a crash or an older AgentRelay left behind.
    // before: as above, with the session.
    endStrays(tasks: Pick<TaskService, "batch">, mayBe: (machine: string) => boolean, before: (machine: string, session: string) => void) {
      const strays = endless().filter(({ machine }) => machine === null || !mayBe(machine));
      if (!strays.length) return 0;
      tasks.batch(tx => {
        for (const { session, machine } of strays) {
          if (machine !== null) before(machine, session);
          tx.run({ op: "revoke", session });
        }
      });
      dropRevoked();
      changed();
      return strays.length;
    },
    // For the operator input of the task service, which has no names or presets.
    grant: (tx: OperatorConsole, input: { fingerprint: string }) => grant(tx, input, null),

    // For the private socket: as connect(), after what a restart of the client changes. A second
    // connection with a key in use is refused first, so its run counts for nothing.
    arrive(tasks: Pick<TaskService, "batch">, link: Link): () => void {
      if (links.has(link.fingerprint)) throw Error("Already connected");
      restarted(tasks, link);
      return connect(link);
    },
    connect,
    // Since when this key has had no connection, or null while it has one. For one
    // that has not come since the start of the service that is the start, because
    // nothing is known of the time before.
    awaySince: (fingerprint: string) => links.has(fingerprint) ? null : left.get(fingerprint) ?? startedAt,
    isConnected: (fingerprint: string) => links.has(fingerprint),
    // One notice for all connections that come and go in this work.
    together(work: () => void) {
      if (quiet) return work();
      const told = quiet = { changed: false };
      try { work(); } finally {
        quiet = null;
        if (told.changed) changed();
      }
    },

    // Every authenticated connection, with or without a session. This and
    // onChange are the clients option of the state provider.
    connected: (): Connected[] => [...links.values()]
      .map(({ fingerprint, machine, connectedAt, remoteChat }) => ({ fingerprint, machine, connectedAt, ...remoteChat && { remoteChat } })),

    // The clients that wait for a first session. One whose session ended is
    // still that agent and is shown as expired, so it is not listed here.
    waiting(): Client[] {
      const keys = granted();
      return [...links.values()].filter(link => !keys.has(link.fingerprint)).map(link => ({
        id: link.fingerprint, machine: link.machine, fingerprint: link.fingerprint, connectedAt: link.connectedAt
      }));
    },

    // Call after each commit that may have revoked a session.
    dropRevoked,

    // What an authenticated client says about its own usage. Used-up usage
    // stops new work until the client reports that there is some again.
    reportUsage(fingerprint: string, input: unknown) {
      const report = usageReport.safeParse(input);
      if (!report.success) throw new Denied("invalid");
      const { used, limit, unit, resetsAt } = report.data;
      const { session } = authority.authenticate(fingerprint, clock());
      const { changes } = db.prepare(`INSERT INTO dash_sessions (session, used, quota, unit, resets) VALUES (?,?,?,?,?)
        ON CONFLICT(session) DO UPDATE SET used=excluded.used, quota=excluded.quota,
          unit=excluded.unit, resets=excluded.resets
        WHERE (used, quota, unit, resets) IS NOT (excluded.used, excluded.quota, excluded.unit, excluded.resets)`)
        .run(session, used, limit, unit, resetsAt);
      // A repeated report must not make every reader build the view again.
      if (changes) changed();
      return { recorded: true };
    },

    // Call before the store closes. Stores the time and what ended by then.
    close() {
      clock();
      record();
      closed = true;
      if (timer !== undefined) timers.clear(timer);
      timer = undefined;
    },

    // Connections, usage and commits that no operator action announces.
    changed,
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
}
