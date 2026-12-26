import type { DatabaseSync } from "node:sqlite";
import type { Role, Tier } from "../../../dashboard/src/contracts.js";
import type { Facts } from "../../../dashboard/src/shared/remote-role.js";
import { isHidden } from "../../../dashboard/src/shared/secret.js";

// The stored facts that the rule for a remote browser asks for. They are read from the shared
// database at each question, without a transaction, and nothing is kept. Null means not known,
// and the rule then takes the stricter move. Whoever creates this has opened the tables of the
// task service, the working sessions, the operator's own computers and the kinds of agents
// before.
export function createRoleFacts({ db, clock, trusted, frozenAt, wakeOf, numberOf, restarts }: {
  db: DatabaseSync;
  // The clock of the working sessions, which never goes back.
  clock: () => number;
  // Whether that machine has trust now. True for the machine of the service.
  trusted(machineId: string): boolean;
  // Whether everything is frozen on that machine. Null: not known, as while it is not linked, because
  // its freeze is forgotten with the link. False for the machine of the service: while that one is
  // frozen the task service refuses every handoff.
  frozenAt(machineId: string): boolean | null;
  // Asked of the parts that own them.
  wakeOf: Facts["wakeOf"]; numberOf: Facts["numberOf"]; restarts: Facts["restarts"];
}): { facts(): Facts; policy(): number } {
  const agent = db.prepare(`SELECT g.role, g.tier, g.expires, s.machine, s.paused, c.paused AS home FROM task_grants AS g
    LEFT JOIN dash_sessions AS s ON s.session = g.session LEFT JOIN dash_own_chats AS c ON c.session = g.session WHERE g.session = ?`);
  const limit = db.prepare("SELECT tier FROM task_routes WHERE sender = ? AND recipient = ?");
  // evidence is the one that the view shows: the last note that was not a result report,
  // which can be older than the newest version. See latest() in task-journal.ts.
  const task = db.prepare(`SELECT h.snapshot, (SELECT json_extract(e.snapshot, '$.evidence') FROM task_history AS e
      WHERE e.task_id = h.task_id AND e.action <> 'report' AND json_extract(e.snapshot, '$.evidence') IS NOT NULL
      ORDER BY e.version DESC LIMIT 1) AS evidence
    FROM task_history AS h WHERE h.task_id = ? ORDER BY h.version DESC LIMIT 1`);
  // Whom an approval page can name: who asks and who gets the task. A name stays when the access goes.
  const names = db.prepare(`SELECT asked.value AS id, s.name FROM json_each(?) AS asked LEFT JOIN dash_sessions AS s ON s.session = asked.value
    UNION ALL SELECT p.session, s.name FROM task_primaries AS p LEFT JOIN dash_sessions AS s ON s.session = p.session WHERE p.role = 'builder'`);
  // A client joined on this computer, and a guest gets its messages from this service. Any other
  // agent is a chat on another computer, or nobody knows.
  const kind = db.prepare("SELECT k.kind FROM task_grants AS g JOIN dash_text_kinds AS k ON k.session = g.session WHERE g.session = ?");
  const isHere = (id: string | undefined) => id !== undefined && ["client", "guest"].includes(String(kind.get(id)?.kind));
  // Who gets a message for a role now. A holder whose working session has ended is none: the
  // message would wait, and nobody knows who holds the role next.
  const holder = db.prepare(`SELECT p.session FROM task_primaries AS p JOIN task_grants AS g ON g.session = p.session
    WHERE p.role = ? AND g.role = p.role AND g.expires > ?`);
  const version = db.prepare("SELECT version FROM task_policy WHERE singleton = 1");

  return {
    policy: () => Number(version.get()!.version),
    facts() {
      const now = clock();
      return {
        now, numberOf, restarts,
        // A setting can be kept after the access was revoked. In a view such an agent has none.
        wakeOf: id => agent.get(id) ? wakeOf(id) : null,
        // Never "keeps_limits": no computer can say yet that such a message lifts no limit there.
        elsewhere(to) {
          const readers = to.kind === "agent" ? [to.id] : to.kind === "group" ? to.ids
            : [holder.get(to.role, now)?.session as string | undefined];
          return readers.length > 0 && readers.every(isHere) ? "no" : "yes";
        },
        // The service stores 0 once it has seen the end. Before that the end itself is there.
        endOf(id) { const row = agent.get(id); return row ? Number(row.expires) : null; },
        agentOf(id) { const row = agent.get(id); return row ? { role: row.role as Role, tier: row.tier as Tier } : null; },
        // machine is the stored one. The working sessions also check the machine that the connection
        // comes from. A session without a machine may work, as there.
        stoppedOf(id) {
          const row = agent.get(id);
          // No record of its working session, so nobody knows whether it is paused.
          if (!row || row.paused === null) return null;
          return Number(row.expires) <= now || row.paused !== 0 || (row.home !== null && row.home !== 0) ||
            (row.machine !== null && (trusted(String(row.machine)) !== true || frozenAt(String(row.machine)) !== false));
        },
        limitOf(from, to) { return (limit.get(from, to)?.tier ?? null) as Tier | null; },
        taskOf(id) {
          const row = task.get(id);
          if (!row) return null;
          const { version, owner, origin, title, instruction, alternative, report, repository, milestone, resources } =
            JSON.parse(String(row.snapshot)) as { version: number; owner: string | null; origin: string | null; resources: string[] } & Record<string, string | null | undefined>;
          // A task without a title is called by its id.
          const texts = [title ?? id, instruction, alternative, report, row.evidence as string | null, repository, milestone, ...resources,
            ...names.all(JSON.stringify([origin, owner])).map(row => (row.name ?? row.id) as string | null)];
          return { version, owner, hidden: texts.some(text => isHidden(text ?? null)) };
        }
      };
    }
  };
}
