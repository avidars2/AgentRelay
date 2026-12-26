// What asks the operator, worked out from a view. Only explains and previews:
// the task service decides, and the tests compare both.
import type { Agent, TaskView, Tier, Work, WorkspaceView } from "../contracts";

// The first tier that does this work without asking. Null: every tier asks.
const freeFrom: Record<Work, Tier | null> = {
  research: "B", documentation: "B", edit: "B", security: "B", build: "B", commit: "B", assign: "B",
  push: "C", merge: "C", upload: "C", spend: "C", deploy: null, destructive: null
};
export function asks(tier: Tier, work: Work) {
  const from = freeFrom[work];
  return from === null || tier < from;
}
export const strictest = (...tiers: Tier[]) => tiers.reduce((a, b) => b < a ? b : a);

// The narrowest of both grants and the directed routes. An orchestrator issues
// every task and a builder accepts it. That route keeps binding the task when
// either session changes its role later, so a role change never lifts a limit.
// A route between their present roles can only narrow it further.
type Party = Pick<Agent, "role" | "tier">;
export function effectiveTier(view: WorkspaceView, origin: Party, owner: Party): Tier {
  const routes = view.routes.filter(({ from, to }) => (from === "orchestrator" && to === "builder") ||
    (from === origin.role && to === owner.role));
  return strictest(origin.tier, owner.tier, ...routes.map(route => route.tier));
}
export const assignmentTier = (view: WorkspaceView, origin: Party) =>
  effectiveTier(view, origin, { role: "builder", tier: "C" });

const find = (view: WorkspaceView, id: string | null) => view.agents.find(agent => agent.id === id);

// Why a task asks although the tiers of today would not. Null when they would.
export function askedBefore(view: WorkspaceView, task: TaskView) {
  const origin = find(view, task.origin), owner = find(view, task.owner);
  const assigning = task.pending === "assignment_approval";
  if (!origin || !task.under || (!assigning && (task.pending !== "work_approval" || !owner))) return null;
  const before = assigning ? task.under.assign : task.under.work;
  const work = assigning ? "assign" : task.work;
  const now = assigning ? assignmentTier(view, origin) : effectiveTier(view, origin, owner!);
  return before && !asks(now, work) && asks(before, work)
    ? `A stricter tier applied to this task before (tier ${before}), so it still asks you.` : null;
}

// Whether the work of a task asks once it moved to a new builder or to a new
// orchestrator. What applied to the task before and between the old two counts too.
export function asksAfterMove(view: WorkspaceView, task: TaskView, next: Agent): boolean {
  const directs = next.role === "orchestrator";
  const origin = find(view, task.origin);
  const owner = find(view, task.owner) ?? (directs && !task.owner
    ? view.agents.find(agent => agent.role === "builder" && agent.primary) : undefined);
  const between = (from?: Agent, to?: Agent) => from?.session && to?.session ? effectiveTier(view, from, to) : null;
  const before = task.owner ? between(origin, owner) : null;
  const after = (directs ? between(next, owner) : between(origin, next)) ?? "B";
  // Before it is sent, the send decides.
  return asks(strictest(task.under?.work ?? (task.phase === "created" ? "C" : "B"), before ?? "C", after), task.work);
}
export function moveText(view: WorkspaceView, task: TaskView, next: Agent) {
  // Its attempt goes on. What follows is decided when that is settled.
  if (task.activeRevision !== null) return null;
  if (task.work === "spend" || task.work === "upload") return "This work does not start at any tier, because no profile for it can be set up yet.";
  const builder = next.role === "orchestrator" ? "The builder" : next.name;
  return asksAfterMove(view, task, next) ? `${builder} needs your approval before it starts this ${task.work} work.`
    : `${builder} may start this ${task.work} work without asking you.`;
}
