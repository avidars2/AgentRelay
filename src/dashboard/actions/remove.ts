// Takes an old chat off the list. The list keeps a chat while something holds it, see
// overview() in task-service.ts. So this ends what holds it, and the rule drops the chat.
// Nothing is deleted: its messages, its closed tasks and what it did stay. So does its key,
// so a chat that comes back cannot check its own work. Its tier and its limit on wake-ups
// are chosen again at the new start, as after a revoke.
import { roles } from "../../../dashboard/src/contracts.js";
import { closedNote, mostClosed, removal } from "../../../dashboard/src/shared/removal.js";
import { runs } from "../../../dashboard/src/shared/session-end.js";
import type { Committed } from "./ledger.js";
import { checkPolicy, command, need, refuse } from "./refusal.js";
import type { Body, Step } from "./tasks.js";

export const noRemoval = "Removing a chat is not connected to this workspace service.";

// All or nothing. Each rule is read here again, in the transaction of the change, so the
// greyed button of the page is no protection. The refusals come before the first write.
export function remove({ tx, name }: Step, { agentId, tasks, failing: seen, policyVersion }: Body<"remove">, { isConnected, transfers, refuseReturn, failing }: {
  isConnected: (agentId: string) => boolean;
  // In how many transfers of files that are not over the chat takes part.
  transfers: number;
  // A chat of another computer gets no session here again by itself. See text/own.ts.
  refuseReturn: (agentId: string) => void;
  // How many waiting messages fail with this.
  failing: number;
}): Committed {
  checkPolicy(tx, policyVersion);
  // A session that ended keeps its grant until it is revoked. Only with one can the chat
  // be connected as this agent or hold a primary place.
  const grant = tx.session(agentId);
  if (grant) {
    need(!runs(grant.expires, tx.now), "conflict", removal.runs(grant.expires));
    // First, because closing the chat does not free the place.
    const place = roles.find(role => tx.holder(role) === agentId);
    if (place) refuse("conflict", removal.primary(place));
    need(!isConnected(agentId), "conflict", removal.connected);
  }
  // Also without a grant: all files can be there, and only the other computer knows how it ended.
  need(!transfers, "conflict", removal.transfers(transfers));
  const open = tx.openFor(agentId);
  need(open.length, "unknown_target", removal.none);
  need(open.length <= mostClosed, "capacity", removal.many(open.length));
  const named = new Map(tasks.map(item => [item.taskId, item.taskVersion]));
  need(named.size === open.length && open.every(task => named.get(task.id) === task.version), "stale", removal.changed);
  need(open.every(task => task.activeRevision === null), "conflict", removal.unsettled);
  const isRunning = (session: string | null) => {
    const other = session === null || session === agentId ? null : tx.session(session);
    return !!other && runs(other.expires, tx.now);
  };
  need(!open.some(task => isRunning(task.origin) || isRunning(task.owner)), "conflict", removal.shared);
  need(failing <= seen, "stale", removal.fails(failing));

  // Before the revoke, which can write new versions of open tasks.
  open.forEach(({ id, version }, index) => {
    command(tx, { op: "supersede", opId: name(index + 1), id, version, evidence: closedNote });
  });
  refuseReturn(agentId);
  if (grant) command(tx, { op: "revoke", session: agentId });
  if (tx.openFor(agentId).length || tx.session(agentId)) throw Error("Something still holds the chat on the list");
  return { target: agentId, result: { policyVersion: tx.policy().version, closed: open.length, ended: !!grant, failed: failing },
    summary: `Removed from the list. ${removal.done(open.length, failing)}` };
}
