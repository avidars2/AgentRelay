import type { DatabaseSync } from "node:sqlite";
import type { Address, Role, Tier, WorkspaceView } from "../../../dashboard/src/contracts.js";
import { areReadersShown, partsOf, textsOf, workOf } from "../../../dashboard/src/shared/remote-parts.js";
import type { Facts } from "../../../dashboard/src/shared/remote-role.js";
import { runs, timerEnd, type End } from "../../../dashboard/src/shared/session-end.js";
import { running } from "../../task-authority.js";
import type { Shown } from "./shown.js";

// The stored facts that the rule for a remote browser asks for. They are read from the shared
// database at each question, without a transaction, and nothing is kept. Null means not known,
// and the rule then takes the stricter move. Whoever creates this has opened the tables of the
// task service, the working sessions, the operator's own computers and the kinds of agents
// before.
export function createRoleFacts({ db, clock, view, shown, trusted, frozenAt, wakeOf, numberOf, restarts }: {
  db: DatabaseSync;
  // The view of the workspace as it is now, and what of it a remote browser gets.
  view(): WorkspaceView; shown: Pick<Shown, "sent">;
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
  // It stays after the access was revoked, as in the view.
  const nameOf = db.prepare("SELECT name FROM dash_sessions WHERE session = ?");
  const limit = db.prepare("SELECT tier FROM task_routes WHERE sender = ? AND recipient = ?");
  // evidence is the one that the view shows: the last note that was not a result report,
  // which can be older than the newest version. See latest() in task-journal.ts.
  const task = db.prepare(`SELECT h.snapshot, (SELECT json_extract(e.snapshot, '$.evidence') FROM task_history AS e
      WHERE e.task_id = h.task_id AND e.action <> 'report' AND json_extract(e.snapshot, '$.evidence') IS NOT NULL
      ORDER BY e.version DESC LIMIT 1) AS evidence
    FROM task_history AS h WHERE h.task_id = ? ORDER BY h.version DESC LIMIT 1`);
  // A client joined on this computer, and a guest gets its messages from this service. Any other
  // agent is a chat on another computer, or nobody knows.
  const kind = db.prepare("SELECT k.kind FROM task_grants AS g JOIN dash_text_kinds AS k ON k.session = g.session WHERE g.session = ?");
  const isHere = (id: string | undefined) => id !== undefined && ["client", "guest"].includes(String(kind.get(id)?.kind));
  // Who gets a message for a role now. A holder whose working session has ended is none: the
  // message would wait, and nobody knows who holds the role next.
  const holder = db.prepare(`SELECT p.session FROM task_primaries AS p JOIN task_grants AS g ON g.session = p.session
    WHERE p.role = ? AND g.role = p.role AND ${running("g.expires")}`);
  // Also after the end of its working session. Without access it has no role, as in the view.
  const primary = db.prepare("SELECT p.session FROM task_primaries AS p JOIN task_grants AS g ON g.session = p.session WHERE p.role = ? AND g.role = p.role");
  const readersOf = (to: Address, now: number) => to.kind === "agent" ? [to.id] : to.kind === "group" ? to.ids
    : [holder.get(to.role, now)?.session as string | undefined];
  const version = db.prepare("SELECT version FROM task_policy WHERE singleton = 1");

  // The view as a remote browser would get it now. It throws when there is none.
  const seen = () => shown.sent.view(view());
  // Whether a remote browser gets every text whole that is stored for this version of the task.
  // The door sends the same view, so what was masked, cut or left out there counts as hidden
  // here. Without a view nobody has read anything. The rest of what is known of the task stays,
  // so whatever does not hang on its texts goes on.
  function partsFor(id: string, version: number, stored: (string | null)[]): { hidden: boolean; cut?: true } {
    try {
      const sent = seen(), row = sent.tasks.find(item => item.id === id);
      if (!row || row.version !== version) return { hidden: true };
      const parts = partsOf(sent, row), texts = textsOf(row);
      return texts.length === stored.length && texts.every((text, place) => text === stored[place]) ? parts : { ...parts, hidden: true };
    } catch { return { hidden: true }; }
  }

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
          const readers = readersOf(to, now);
          return readers.length > 0 && readers.every(isHere) ? "no" : "yes";
        },
        primaryOf(role) { return (primary.get(role)?.session ?? null) as string | null; },
        // The shown name has to be the stored one, as with the texts of a task.
        readersShown(to) {
          try {
            const sent = seen(), readers = readersOf(to, now);
            return areReadersShown(sent, readers) && readers.every(id => sent.agents.find(item => item.id === id)!.name === nameOf.get(id!)?.name);
          } catch { return false; }
        },
        // The service stores 0 once it has seen the end. Before that the end itself is there.
        endOf(id) { const row = agent.get(id); return row ? timerEnd(row.expires as End) : null; },
        agentOf(id) { const row = agent.get(id); return row ? { role: row.role as Role, tier: row.tier as Tier } : null; },
        // machine is the stored one. The working sessions also check the machine that the connection
        // comes from. A session without a machine may work, as there.
        stoppedOf(id) {
          const row = agent.get(id);
          // No record of its working session, so nobody knows whether it is paused.
          if (!row || row.paused === null) return null;
          return !runs(row.expires as End, now) || row.paused !== 0 || (row.home !== null && row.home !== 0) ||
            (row.machine !== null && (trusted(String(row.machine)) !== true || frozenAt(String(row.machine)) !== false));
        },
        limitOf(from, to) { return (limit.get(from, to)?.tier ?? null) as Tier | null; },
        taskOf(id) {
          const row = task.get(id);
          if (!row) return null;
          const { version, owner, title, instruction, alternative = null, report = null, repository = null, milestone = null, resources, work } =
            JSON.parse(String(row.snapshot)) as { version: number; owner: string | null; instruction: string; resources: string[]; work?: unknown } & Record<"title" | "alternative" | "report" | "repository" | "milestone", string | null | undefined>;
          // A task without a title is called by its id, as in the view.
          return { version, owner, ...partsFor(id, version, textsOf({ title: title ?? id, instruction, alternative, report,
            evidence: row.evidence as string | null, repository, milestone, resources })), work: workOf(work) };
        }
      };
    }
  };
}
