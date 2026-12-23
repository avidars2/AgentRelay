// The rules of src/task-policy.ts and task-authority.ts, without a database.
// rules.test.ts compares the policy tables with the originals.
import type {
  Agent, Approval, Delivery, Role, TaskView, Tier, Work, WorkspaceView
} from "../contracts";
import { limits } from "../live/contracts/wire";
import { need, type Meta, type State } from "./types";

const outward: Work[] = ["push", "merge", "upload", "spend", "deploy", "destructive"];
const final: Work[] = ["deploy", "destructive"];
export const taskTimeout = 7_200_000;
export const activeLimit = 3;
export const messageLimit = 100;

export const needsApproval = (tier: Tier, work: Work) =>
  tier === "A" || (tier === "B" ? outward : final).includes(work);

export function requiredCheck(work: Work): TaskView["check"] {
  if (work === "research" || work === "documentation") return "self";
  if (work === "security") return "independent";
  if (work === "build") return "build";
  return final.includes(work) ? "human" : "review";
}

export type Checker = "operator" | "origin" | "owner" | "reviewer";
export function mayVerify(check: TaskView["check"], actor: Checker) {
  return check === "self" ? actor === "owner"
    : check === "review" ? actor === "origin" || actor === "operator"
    : check === "build" ? actor === "origin"
    : check === "independent" ? actor === "reviewer"
    : actor === "operator";
}

export const isClosed = (task: TaskView) =>
  ["completed", "cancelled", "failed", "superseded"].includes(task.phase);

export const findAgent = (view: WorkspaceView, id: string | null) =>
  view.agents.find(agent => agent.id === id);
export const isActive = (view: WorkspaceView, agent: Agent | undefined): agent is Agent =>
  !!agent?.session && agent.session.expires > view.now;
export const primaryOf = (view: WorkspaceView, role: Role) =>
  view.agents.find(agent => agent.role === role && agent.primary && isActive(view, agent));

// Who holds a role, also after the session ended or lost its access.
export const holderOf = ({ view, revokedHolders }: State, role: Role) =>
  view.agents.find(agent => agent.role === role && agent.primary)?.id ?? revokedHolders[role] ?? null;

export function activeAgent(view: WorkspaceView, id: string | null) {
  const agent = findAgent(view, id);
  // The service knows only sessions, so an unknown one reads as an ended one.
  need(agent, "expired", "That agent has no active working session. Start a new one first.");
  need(agent.session, "expired", `${agent.name} no longer has access. Start a new session for it first.`);
  need(isActive(view, agent), "expired", `The working session of ${agent.name} has ended. Extend it first.`);
  return agent;
}

// The narrowest of both grants and the directed routes. An orchestrator issues
// every task and a builder accepts it. That route keeps binding the task when
// either session changes its role later, so a role change never lifts a limit.
// A route between their present roles can only narrow it further.
type Party = Pick<Agent, "role" | "tier">;
export function effectiveTier(view: WorkspaceView, origin: Party, owner: Party): Tier {
  const routes = view.routes.filter(({ from, to }) => (from === "orchestrator" && to === "builder") ||
    (from === origin.role && to === owner.role));
  return [origin.tier, owner.tier, ...routes.map(route => route.tier)].sort()[0]!;
}
export const assignmentTier = (view: WorkspaceView, origin: Agent) =>
  effectiveTier(view, origin, { role: "builder", tier: "C" });

export const isReachable = (view: WorkspaceView, agent: Agent) =>
  view.machines.some(machine => machine.id === agent.machine && machine.connected);
export const isOutOfUsage = ({ usage }: Agent) =>
  !!usage && usage.limit !== null && usage.used >= usage.limit;

// Why no new text goes to an agent that takes no new work. It waits and is
// sent once after that. Such an agent can still answer what it got before.
export function deliveryHold(agent: Agent): Pick<Delivery, "state" | "reason"> | null {
  return agent.session?.paused ? { state: "queued", reason: `${agent.name} is paused. It is sent after you resume it.` }
    : isOutOfUsage(agent) ? { state: "queued",
        reason: `${agent.name} has used up its usage. It is sent after its client reports that there is some again.` } : null;
}

// Why a message to this agent cannot move now. Null means it can.
export function deliveryBarrier(view: WorkspaceView, agent: Agent): Pick<Delivery, "state" | "reason"> | null {
  if (!agent.messaging.available) return { state: "unsupported", reason: agent.messaging.reason };
  if (!agent.session) return { state: "failed", reason: `${agent.name} no longer has access.` };
  if (view.frozen) return { state: "queued", reason: "Everything is frozen. It is sent after you resume." };
  if (agent.session.expires <= view.now) {
    return { state: "queued", reason: `The session of ${agent.name} has ended. It is sent after you extend it.` };
  }
  const machine = view.machines.find(item => item.id === agent.machine);
  if (!machine || machine.connected === null) {
    return { state: "queued", reason: `It is not known whether ${agent.name} is connected.` };
  }
  if (!machine.connected) {
    return { state: "queued", reason: `${agent.name} is offline. It is sent when the machine is back.` };
  }
  return null;
}

function pendingFor(view: WorkspaceView, task: TaskView, meta: Meta): TaskView["pending"] {
  if (task.hold || isClosed(task)) return null;
  if (task.phase === "verification" && task.check === "human") return "human_check";
  const origin = findAgent(view, task.origin);
  if (task.phase === "created" || task.phase === "delivered") {
    if (!isActive(view, origin)) return "inactive_grant";
    return needsApproval(assignmentTier(view, origin), "assign") &&
      meta.assignmentApproved !== view.policyVersion ? "assignment_approval" : null;
  }
  if (task.phase === "accepted") {
    const owner = findAgent(view, task.owner);
    if (!isActive(view, origin) || !isActive(view, owner)) return "inactive_grant";
    if (task.work === "spend" || task.work === "upload") return "profile_required";
    return needsApproval(effectiveTier(view, origin, owner), task.work) &&
      meta.workApproved !== view.policyVersion ? "work_approval" : null;
  }
  return null;
}

const impacts: Partial<Record<Work, string>> = {
  build: "Uses the reserved build files until the build ends.",
  edit: "Changes files in the repository copy of this agent.",
  commit: "Adds a commit to the local branch.",
  push: "Other people can see the pushed branch.",
  merge: "Changes the main branch for everyone.",
  deploy: "Visitors see the new version at once.",
  destructive: "Deletes data. This may not be reversible.",
  security: "Reads security settings. Nothing is changed."
};

// A request keeps its time while it waits, also through a session that ends and
// is extended. A new revision, a hold or an answer ends it. Like the service, a
// request that only a change of the rules caused counts from the last change of
// its task.
function askedFor(task: TaskView, { asked }: Meta): Meta["asked"] {
  if (task.pending === "inactive_grant") return asked;
  if (task.pending === null || task.pending === "profile_required") return null;
  const now = `${task.pending} ${task.revision}`;
  return asked?.for === now ? asked : { for: now, at: task.changedAt };
}

function approvalFor(view: WorkspaceView, task: TaskView, { asked }: Meta): Approval | null {
  const kind = task.pending === "assignment_approval" ? "assignment" : task.pending === "work_approval" ? "work"
    : task.pending === "human_check" ? "human_check" : null;
  const origin = findAgent(view, task.origin);
  if (!kind || !origin) return null;
  const owner = findAgent(view, task.owner);
  return {
    id: `gate-${task.id}-${task.version}`, taskId: task.id, taskVersion: task.version,
    revision: task.revision, kind,
    action: { assignment: `Assign “${task.title}”`, work: `Start ${task.work} work for “${task.title}”`,
      human_check: `Confirm the ${task.work} result of “${task.title}”` }[kind],
    requester: kind === "assignment" ? origin.id : task.owner,
    target: kind === "assignment" ? primaryOf(view, "builder")?.name ?? "Primary builder"
      : task.repository ?? "No repository",
    scope: [task.work, ...task.resources],
    tier: kind === "assignment" || !owner ? assignmentTier(view, origin) : effectiveTier(view, origin, owner),
    impact: kind === "assignment" ? "The builder may accept it. Work that needs approval still asks again."
      : kind === "human_check" ? "Closes the task as done. Only you can confirm this kind of work."
      : impacts[task.work] ?? "Uses agent time. Nothing leaves this workspace.",
    requestedAt: asked?.at ?? task.changedAt
  };
}

// Bosses form a tree: primary orchestrator, other orchestrators and primaries, the rest.
function boss(view: WorkspaceView, agent: Agent) {
  const top = view.agents.find(item => item.role === "orchestrator" && item.primary)?.id ?? null;
  if (agent.id === top) return null;
  const current = findAgent(view, agent.reportsTo);
  const fits = current && current.id !== agent.id && (current.id === top ||
    (agent.role !== "orchestrator" && current.role === "orchestrator") ||
    (!agent.primary && current.role === agent.role && current.primary));
  return fits ? current.id : top;
}

// The oldest closed tasks leave the view, like old messages. One that open
// work still requires stays, so a prerequisite can always be checked.
function trimClosed(state: State) {
  const { view } = state;
  const closed = view.tasks.filter(isClosed);
  const extra = closed.length - limits.closedTasks;
  if (extra <= 0) return;
  const required = new Set(view.tasks.filter(task => !isClosed(task)).flatMap(task => task.requires));
  const out = new Set(closed.filter(task => !required.has(task.id))
    .sort((a, b) => a.changedAt - b.changedAt).slice(0, extra).map(task => task.id));
  view.tasks = view.tasks.filter(task => !out.has(task.id));
  view.omitted.tasks += out.size;
  state.following = state.following.filter(id => !out.has(id));
  for (const id of out) delete state.meta[id];
}

// Recomputes everything that follows from the recorded facts.
export function derive(state: State) {
  const { view, meta } = state;
  view.omitted.messages += Math.max(0, view.messages.length - messageLimit);
  view.messages = view.messages.slice(-messageLimit);
  trimClosed(state);
  for (const task of view.tasks) {
    task.overdue = !isClosed(task) && view.now - task.changedAt >= taskTimeout;
    const own = meta[task.id]!;
    task.pending = pendingFor(view, task, own);
    own.asked = askedFor(task, own);
  }
  view.approvals = view.tasks.flatMap(task => approvalFor(view, task, meta[task.id]!) ?? []);
  for (const agent of view.agents) {
    agent.reportsTo = boss(view, agent);
    const machine = view.machines.find(item => item.id === agent.machine);
    agent.state = !agent.session ? "expired"
      : !machine || machine.connected === null ? "unknown"
      : !machine.connected ? "offline"
      : !isActive(view, agent) ? "expired"
      : agent.session.paused ? "paused"
      : isOutOfUsage(agent) ? "usage limited"
      : view.tasks.some(task => task.owner === agent.id && task.phase === "running") ? "working" : "waiting";
  }
}
