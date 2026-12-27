import type { DatabaseSync } from "node:sqlite";
import { readsAsOperator, type Role, type Tier } from "../../../dashboard/src/contracts.js";
import { runs, timerEnd } from "../../../dashboard/src/shared/session-end.js";
import type { OperatorConsole } from "../../task-service.js";
import { checkOrigin, checkTierC } from "../sessions/no-end.js";
import { needsProof, type Backing } from "./afar.js";
import { activeSessions } from "./authority.js";
import type { Committed } from "./ledger.js";
import { checkPolicy, need } from "./refusal.js";
import type { Body, Done, Step } from "./tasks.js";

// How long a working session lasts, and whether it takes new work. #38
// implements this. Every method runs inside the transaction of the action
// and uses its console for service commands, so a throw undoes everything.
// Throw Refusal, or the service's Denied, to refuse.
export interface WorkingSessions {
  // Starts a session for a connected client that waits for one. Returns the
  // id of the new agent. When its key still has an ended session, revoke that
  // one through tx first, so that work it left running becomes unknown. A
  // grant alone replaces the ended session without settling its work.
  start(tx: OperatorConsole, request: {
    clientId: string; name: string; role: Role; tier: Tier; durationMs: number | null;
  }): string;
  // Sets the end to now plus the duration, also for an ended session. null takes the
  // end away. Both methods refuse that for a chat that may not have it. Keeps
  // the agent id, role, tier and work. Tier C was confirmed before this call.
  extend(tx: OperatorConsole, agentId: string, durationMs: number | null): void;
  // A paused agent takes no new work. It can still report.
  pause(tx: OperatorConsole, agentId: string, paused: boolean): void;
  // False while the agent is paused or its reported usage is used up. Pass the
  // same function to the TaskService constructor, which enforces it. It reads
  // the shared handle, because it also runs inside the task transaction.
  mayTakeWork(agentId: string): boolean;
  // Every agent on that machine whose grant is still stored, also an ended
  // one. The action revokes them when the machine loses its trust.
  onMachine(tx: OperatorConsole, machineId: string): string[];
  // Whether this device provider ends sessions before it changes trust. When
  // this exists, the action layer accepts no other one.
  guards?(devices: object): boolean;
}

export const noSessions = "Working-session controls are not connected to this workspace service yet.";

// The collaborator decides how. This checks that the service ended up with
// exactly the authority that the operator confirmed, and not more.
function confirmSession(tx: OperatorConsole, agentId: string, durationMs: number | null) {
  const session = activeSessions(tx).find(item => item.session === agentId);
  // Asked both ways: no end is never the answer to a length, nor a time to no end.
  const right = session && (durationMs === null || session.expires === null ? durationMs === session.expires
    : session.expires <= tx.now + durationMs);
  if (!right) throw Error("Session does not match the request");
  return session;
}

const stored = (db: DatabaseSync) =>
  db.prepare("SELECT session FROM task_grants").all().map(row => String(row.session));

// A grant for a key with an ended session replaces that session. Work that it
// left running must be settled first, or nobody could ever report it.
function checkReplaced(db: DatabaseSync, before: string[]) {
  const now = new Set(stored(db));
  const gone = before.filter(session => !now.has(session));
  if (!gone.length) return;
  const left = db.prepare(`SELECT 1 FROM task_history WHERE (task_id, version) IN (
      SELECT task_id, max(version) FROM task_history GROUP BY task_id
    ) AND json_extract(snapshot, '$.phase')='running'
      AND json_extract(snapshot, '$.owner') IN (SELECT value FROM json_each(?)) LIMIT 1`).get(JSON.stringify(gone));
  if (left) throw Error("A replaced session still runs work");
}

export function grant({ tx }: Step, intent: Body<"grant">, sessions: WorkingSessions, db: DatabaseSync): Done {
  const { clientId, name, role, tier, durationMs } = intent;
  checkOrigin(intent);
  checkPolicy(tx, intent.policyVersion);
  need(!readsAsOperator(name), "invalid", "Choose another name. This one could be read as you, the operator.");
  need(tier !== "C" || intent.confirmed, "confirmation_required",
    "Confirm that this agent may work with few questions.");
  checkTierC(tier, durationMs === null, intent);
  const from = tx.holder(role);
  const before = stored(db);
  const agentId = sessions.start(tx, { clientId, name, role, tier, durationMs });
  checkReplaced(db, before);
  const session = confirmSession(tx, agentId, durationMs);
  if (session.role !== role || session.tier !== tier) throw Error("Session does not match the request");
  return {
    target: agentId, ...(session.primary ? { primary: { role, from, to: agentId } } : {}),
    result: { policyVersion: tx.policy().version, role, tier, primary: session.primary, expires: session.expires },
    summary: `Started a working session as ${session.primary ? "primary " : ""}${role}, tier ${tier}.${durationMs === null ? " It has no end." : ""}`
  };
}

// free: nobody gave a proof for this very action, because the rule for a remote browser took the
// new end for an earlier one. It read the clock before this. No end is never an earlier one.
export function extend({ tx }: Step, intent: Body<"session">, sessions: WorkingSessions, backing: Backing): Committed {
  const free = backing === "nothing" || backing === "covered";
  checkOrigin(intent, true);
  checkPolicy(tx, intent.policyVersion);
  need(!free || intent.durationMs !== null, "forbidden", needsProof);
  const held = tx.session(intent.agentId);
  need(held, "unknown_target", "That agent has no working session in this workspace.");
  // An ended session gave its authority back. Tier C returns only when asked for.
  need(held.tier !== "C" || runs(held.expires, tx.now) || intent.confirmed, "confirmation_required",
    "This working session has ended. Confirm that the agent may work with few questions again.");
  // Also when it had none before: he confirms what holds from now on.
  checkTierC(held.tier, intent.durationMs === null, intent);
  if (free && intent.durationMs !== null && tx.now + intent.durationMs > timerEnd(held.expires)) {
    return { target: intent.agentId, result: { policyVersion: tx.policy().version, expires: held.expires, tier: held.tier },
      summary: "The working session keeps its end, which is the earlier one." };
  }
  sessions.extend(tx, intent.agentId, intent.durationMs);
  const { expires, role, tier } = confirmSession(tx, intent.agentId, intent.durationMs);
  if (role !== held.role || tier !== held.tier) throw Error("Session does not match the request");
  return { target: intent.agentId, result: { policyVersion: tx.policy().version, expires, tier },
    summary: `${expires === null ? "The working session has no end now." : "Set a new end for the working session."} The agent keeps its work.` };
}

export function pause({ tx }: Step, intent: Body<"pause">, sessions: WorkingSessions): Committed {
  // Stopping new work must always work, also from a view that is out of date.
  if (!intent.paused) checkPolicy(tx, intent.policyVersion);
  sessions.pause(tx, intent.agentId, intent.paused);
  // The task service enforces a pause, so its own answer is the one that counts.
  if (intent.paused && tx.mayTakeWork(intent.agentId)) throw Error("The agent was not paused");
  return { target: intent.agentId, result: { policyVersion: tx.policy().version, paused: intent.paused },
    summary: intent.paused ? "Paused the agent. It takes no new work, but it can report."
      : "The agent can take work again." };
}
