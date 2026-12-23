// What the agent views and previews derive from one workspace view. Nothing
// here grants anything: the service rechecks every rule when an action arrives.
import {
  roles, type Agent, type Capability, type Intent, type Role, type TaskView, type WorkspaceView
} from "../../contracts";
import { isOpen } from "../../shared/format";

export const position = (role: Role, primary: boolean) => `${primary ? "primary" : "supporting"} ${role}`;
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const roleName = (agent: Pick<Agent, "role" | "primary">) => capital(position(agent.role, agent.primary));
export const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export const findAgent = (view: WorkspaceView, id: string | null | undefined) =>
  view.agents.find(agent => agent.id === id);

export const hasActiveSession = (view: WorkspaceView, agent: Agent) =>
  !!agent.session && agent.session.expires > view.now;

// A primary whose session is about to end. A preview that relies on it can be
// overtaken, because an ended session changes no version.
const soon = 600_000;
export const endsSoon = (view: WorkspaceView, agent: Agent) =>
  hasActiveSession(view, agent) && agent.session!.expires - view.now <= soon;

// Null is not reported, so it is counted apart and never as no machine.
export function spread(view: WorkspaceView) {
  const known = new Set(view.agents.flatMap(agent => agent.machine ?? [])).size;
  const unknown = view.agents.filter(agent => agent.machine === null).length;
  return count(view.agents.length, "agent") + (known || !unknown ? ` on ${count(known, "machine")}` : "") +
    (unknown ? `, machine not reported for ${unknown}` : "");
}

// Only a session that still runs can take a role or new work.
export function sessionGate(view: WorkspaceView, agent: Agent): Capability {
  if (!agent.session) return { available: false, reason: `${agent.name} has no working session.` };
  if (agent.session.expires <= view.now) {
    return { available: false, reason: `The working session of ${agent.name} has ended. Extend it in Machines first.` };
  }
  return { available: true };
}
// Only a builder owns handed-over work.
export const takeoverGate = (view: WorkspaceView, agent: Agent): Capability => agent.role === "builder"
  ? sessionGate(view, agent) : { available: false, reason: "Only a builder can take over a task." };
export const firstBlock = (...gates: Capability[]): Capability =>
  gates.find(gate => !gate.available) ?? { available: true };

export const ownedWork = (view: WorkspaceView, agentId: string) =>
  view.tasks.filter(task => task.owner === agentId && isOpen(task));
export const directedWork = (view: WorkspaceView, agentId: string) =>
  view.tasks.filter(task => task.origin === agentId && isOpen(task));
export const finishedWork = (view: WorkspaceView, agentId: string) =>
  view.tasks.filter(task => task.owner === agentId && !isOpen(task)).sort((a, b) => b.changedAt - a.changedAt);
// A replacement takes over what an orchestrator directs and what others own.
export const transferable = (view: WorkspaceView, agent: Agent) =>
  agent.role === "orchestrator" ? directedWork(view, agent.id) : ownedWork(view, agent.id);
// Offered and not yet accepted. The primary builder is the one who accepts it.
export const offeredWork = (view: WorkspaceView) =>
  view.tasks.filter(task => task.phase === "delivered" && task.owner === null);

export const byRank = (a: Agent, b: Agent) =>
  roles.indexOf(a.role) - roles.indexOf(b.role) || Number(b.primary) - Number(a.primary) ||
  a.name.localeCompare(b.name);

export type Branch = { agent: Agent; reports: Branch[] };
// Directed delegation from reportsTo. A missing or circular line still shows
// every agent exactly once, at the top.
export function hierarchy(view: WorkspaceView): Branch[] {
  const known = new Set(view.agents.map(agent => agent.id));
  const placed = new Set<string>();
  const grow = (agent: Agent): Branch => {
    placed.add(agent.id);
    return { agent, reports: view.agents.filter(other => other.reportsTo === agent.id && !placed.has(other.id)).map(grow) };
  };
  const top = view.agents.filter(agent => agent.reportsTo === null || !known.has(agent.reportsTo)).map(grow);
  for (const agent of view.agents) if (!placed.has(agent.id)) top.push(grow(agent));
  return top;
}

// Who gives up the primary position when somebody else takes it.
const holder = (view: WorkspaceView, role: Role, except: string) =>
  view.agents.find(agent => agent.role === role && agent.primary && agent.id !== except) ?? null;
const activePrimary = (view: WorkspaceView, role: Role) =>
  view.agents.find(agent => agent.role === role && agent.primary && hasActiveSession(view, agent)) ?? null;

export type RoleImpact = {
  unchanged: boolean;
  // Stops being primary because the agent takes that position.
  demoted: Agent | null;
  // Left without a primary. Nobody moves up by itself.
  vacated: Role | null;
  // Accepted and directed work stays where it is.
  kept: TaskView[];
  directed: TaskView[];
  demotedKeeps: TaskView[];
  // Offered builder work that a different primary accepts, or that waits.
  offered: TaskView[];
};
export function roleImpact(view: WorkspaceView, agent: Agent, role: Role, primary: boolean): RoleImpact {
  const unchanged = agent.role === role && agent.primary === primary;
  const demoted = primary && !unchanged ? holder(view, role, agent.id) : null;
  const vacated = agent.primary && !unchanged ? agent.role : null;
  const builders = !unchanged && ((primary && role === "builder") || vacated === "builder");
  return {
    unchanged, demoted, vacated,
    kept: ownedWork(view, agent.id), directed: directedWork(view, agent.id),
    demotedKeeps: demoted ? ownedWork(view, demoted.id) : [],
    offered: builders ? offeredWork(view) : []
  };
}

// An agent that starts as or replaces a role becomes primary only when the
// replaced one was primary, or when no primary has an active session.
export function promotion(view: WorkspaceView, role: Role, incoming: string | null, replaced: Agent | null) {
  const current = activePrimary(view, role);
  const becomesPrimary = !!replaced?.primary || !current;
  return {
    becomesPrimary,
    demoted: becomesPrimary ? holder(view, role, incoming ?? "") : null,
    stays: becomesPrimary ? null : current
  };
}

export const replacements = (view: WorkspaceView, agent: Agent) =>
  view.agents.filter(other => other.id !== agent.id && other.role === agent.role && hasActiveSession(view, other));

// Never work that the builder directs itself.
export const handoffTargets = (view: WorkspaceView, task: TaskView) =>
  view.agents.filter(agent => agent.role === "builder" && agent.id !== task.owner &&
    agent.id !== task.origin && hasActiveSession(view, agent));
export const handoffTasks = (view: WorkspaceView, target: Agent) =>
  view.tasks.filter(task => isOpen(task) && task.owner !== null && task.owner !== target.id && task.origin !== target.id);
// Why the service will probably refuse to move this task now. It still decides.
export function handoffCaution(view: WorkspaceView, task: TaskView) {
  if (view.frozen) return "Everything is frozen. No work is handed over until you resume.";
  if (task.hold) return "On hold. Resolve the hold in Tasks first.";
  if (task.activeRevision !== null) return "May still have effects. Settle its outcome in Tasks first.";
  return null;
}

// Messages to a role that still wait follow the role to its new primary.
export const waitingFor = (view: WorkspaceView, role: Role, next: string | null) =>
  view.messages.filter(message => message.to.kind === "role" && message.to.role === role &&
    message.deliveries.some(item => item.state === "queued" && item.agent !== next)).length;

// Agents and clients named by an action. Used to mark an unconfirmed change.
export function touched(view: WorkspaceView, intent: Intent): string[] {
  switch (intent.kind) {
    case "role": case "pause": case "tier": case "session": case "revoke": return [intent.agentId];
    case "replace": return [intent.agentId, intent.replacementId];
    case "handoff": {
      const owner = view.tasks.find(task => task.id === intent.taskId)?.owner;
      return owner ? [intent.target, owner] : [intent.target];
    }
    case "grant": return [intent.clientId];
    default: return [];
  }
}

export function describe(view: WorkspaceView, intent: Intent): string | null {
  const name = (id: string) => findAgent(view, id)?.name ?? id;
  switch (intent.kind) {
    case "role": return `Make ${name(intent.agentId)} ${position(intent.role, intent.primary)}`;
    case "replace": return `Replace ${name(intent.agentId)} with ${name(intent.replacementId)}`;
    case "pause": return `${intent.paused ? "Pause" : "Resume"} ${name(intent.agentId)}`;
    case "handoff": return `Hand “${view.tasks.find(task => task.id === intent.taskId)?.title ?? intent.taskId}” to ${name(intent.target)}`;
    case "grant": return `Start a working session for ${intent.name}`;
    default: return null;
  }
}
