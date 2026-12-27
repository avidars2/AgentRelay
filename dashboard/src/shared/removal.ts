// Removing a chat from the list. The service checks each of these rules again in the
// transaction of the change, see src/dashboard/actions/remove.ts, which takes its words from
// here. The page and the preview read the same rules from the view.
import type { Agent, DenialCode, Role, TaskView, WorkspaceView } from "../contracts.js";
import { runs as stillRuns, type End } from "./session-end.js";

const several = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;
export const mostClosed = 50;
export const closedNote = "Closed because its chat was removed from the list.";
export const removal = {
  runs: (end: End) => end === null ? "It has a working session without an end. Revoke it first." : "Its working session still runs. Revoke it first.",
  primary: (role: Role) => `It holds the place of primary ${role}. Revoke its working session first, or make another chat the primary ${role}.`,
  connected: "This chat is connected now. Close it first, or revoke its working session.",
  transfers: (count: number) => `It takes part in ${several(count, "transfer")} of files that ${count === 1 ? "is" : "are"} not over, and stays on the list as long. ` +
    `Answer ${count === 1 ? "it" : "them"} in Approvals or cancel ${count === 1 ? "it" : "them"} in Files. If everything was sent already, you can only wait. A transfer without progress ends by itself after 7 days.`,
  none: "Nothing holds this chat on the list any more. There is nothing to remove.",
  many: (count: number) => `It has ${count} open tasks, and at most ${mostClosed} close at once. Close or move some in Tasks first.`,
  unsettled: "One of its tasks runs, waits for a check or has an unknown outcome. Settle that in Tasks first.",
  shared: "Another chat with a running working session takes part in one of its tasks. Move or close that task first, or replace this agent.",
  changed: "The open tasks of this chat changed after you opened this. Look at them and decide again.",
  fails: (count: number) => `This would fail ${several(count, "waiting message")} now. Look at the latest state and decide again.`,
  done: (closed: number, failed: number) => `${several(closed, "open task")} closed as replaced.` +
    (failed ? ` ${several(failed, "waiting message")} failed because of this.` : "")
};

const isOpen = (task: TaskView) => !["completed", "cancelled", "failed", "superseded"].includes(task.phase);
const runs = (view: WorkspaceView, agent: Agent | undefined) => !!agent?.session && stillRuns(agent.session.expires, view.now);
// Only of an agent that still has a working session, also an ended one. After a revoke the
// same chat is a client of its own.
export const isConnected = (agent: Agent) => agent.session !== null && agent.state !== "offline" && agent.state !== "unknown";
// Every open task that this chat owns or directs.
export const heldTasks = (view: WorkspaceView, agentId: string) =>
  view.tasks.filter(task => isOpen(task) && (task.owner === agentId || task.origin === agentId));
// Open tasks of others that require one of these, so they could never start.
export const stranded = (view: WorkspaceView, closing: TaskView[]) => view.tasks.filter(task => isOpen(task) &&
  !closing.includes(task) && task.requires.some(id => closing.some(item => item.id === id)));

// Why this chat cannot be removed now, in the order of the service. Null when it can.
export function removalBar(view: WorkspaceView, agent: Agent): [DenialCode, string] | null {
  if (runs(view, agent)) return ["conflict", removal.runs(agent.session!.expires)];
  if (agent.primary) return ["conflict", removal.primary(agent.role)];
  if (isConnected(agent)) return ["conflict", removal.connected];
  if (agent.transfersOpen) return ["conflict", removal.transfers(agent.transfersOpen)];
  const tasks = heldTasks(view, agent.id);
  if (!tasks.length) return ["unknown_target", removal.none];
  if (tasks.length > mostClosed) return ["capacity", removal.many(tasks.length)];
  if (tasks.some(task => task.activeRevision !== null)) return ["conflict", removal.unsettled];
  const others = tasks.flatMap(task => [task.owner, task.origin]).filter(id => id !== agent.id);
  if (others.some(id => runs(view, view.agents.find(item => item.id === id)))) return ["conflict", removal.shared];
  return null;
}
