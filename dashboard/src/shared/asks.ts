// What asks the operator, worked out from a view. Only explains and previews:
// the task service decides, and the tests compare both.
import type { Agent, TaskView, Tier, Work, WorkspaceView } from "../contracts";
import { runs } from "./session-end";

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

// While nobody owns a task, a builder without a running working session counts
// as B at most, as in the task service.
export const unknownBuilder = { role: "builder", tier: "B" } as const satisfies Party;
export const builderAtSend = (view: WorkspaceView, builder: Agent | null | undefined): Party => !builder?.session ? unknownBuilder
  : runs(builder.session.expires, view.now) ? builder : { role: builder.role, tier: strictest(builder.tier, "B") };

// Whether the work of a task asks once it moved to a new builder or to a new
// orchestrator. What applied to the task before and between the old two counts too.
export function asksAfterMove(view: WorkspaceView, task: TaskView, next: Agent): boolean {
  const origin = find(view, task.origin), owner = find(view, task.owner);
  const from = next.role === "orchestrator" ? next : origin;
  const to = from !== next ? next : task.owner ? owner?.session ? owner : unknownBuilder
    : builderAtSend(view, view.agents.find(agent => agent.role === "builder" && agent.primary));
  const before = origin?.session && owner?.session ? effectiveTier(view, origin, owner) : "C";
  return asks(strictest(task.under?.work ?? "B", before, from?.session ? effectiveTier(view, from, to) : "B"), task.work);
}

// What the operator reads before he moves a task. Null where nothing is certain.
export function moveText(view: WorkspaceView, task: TaskView, next: Agent) {
  // Its attempt goes on. What follows is decided when that is settled.
  if (task.activeRevision !== null) return null;
  if (task.work === "spend" || task.work === "upload") return "This work does not start at any tier, because no profile for it can be set up yet.";
  const needs = (who: string) => `${who} needs your approval before it starts this ${task.work} work.`;
  const says = (who: string) => asksAfterMove(view, task, next) ? needs(who) : `${who} may start this ${task.work} work without asking you.`;
  if (next.role !== "orchestrator") return says(next.name);
  if (task.owner) return says("The builder");
  // Nobody accepted it, so its assignment may ask first.
  const origin = find(view, task.origin);
  const assigning = asks(strictest(task.under?.assign ?? "C", origin?.session ? assignmentTier(view, origin) : "C", assignmentTier(view, next)), "assign");
  const work = task.phase !== "created" ? says("The builder")
    : asks(task.under?.work ?? "C", task.work) ? needs("The builder")
    : `Whether the builder needs your approval to start this ${task.work} work is decided when the task is sent.`;
  return `${assigning ? "Its assignment needs your approval first. " : ""}${work}`;
}
