// What the agent views and previews derive from one workspace view. Nothing
// here grants anything: the service rechecks every rule when an action arrives.
import {
  roles, type Agent, type Capability, type Intent, type Role, type TaskView, type WorkspaceView
} from "../../contracts";
import { describeIntent } from "../../shared/describe";
import { elsewhere, onlySupporting, ownerChecks, primaryBar, taskBar } from "../../shared/elsewhere";
import { isOpen } from "../../shared/format";
import { runs, timerEnd } from "../../shared/session-end";

export const position = (role: Role, primary: boolean) => `${primary ? "primary" : "supporting"} ${role}`;
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const roleName = (agent: Pick<Agent, "role" | "primary">) => capital(position(agent.role, agent.primary));
// Whose request in a message counts as one from an orchestrator. The rule of the service.
export const whoDirects = "In messages every orchestrator on this computer directs work, a supporting one too, and no order between them is enforced. " +
  "So does one on another computer that is marked as your own on both computers. One on any other computer does not direct work here.";
// Of the one that loses the primary place, or null where it directs nothing after that: another
// role, no running session, a pause, or a chat of another computer, which never has that place.
export const stillDirects = (view: WorkspaceView, agent: Agent, role: Role) =>
  view.rolePrompts && role === "orchestrator" && agent.kind === "client" && hasActiveSession(view, agent) && !agent.session!.paused
    ? `${agent.name} goes on directing work in messages until it is paused, revoked, given another role or its working session ends.` : null;
export const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export const findAgent = (view: WorkspaceView, id: string | null | undefined) =>
  view.agents.find(agent => agent.id === id);

export const hasActiveSession = (view: WorkspaceView, agent: Agent) =>
  !!agent.session && runs(agent.session.expires, view.now);

// A primary whose session is about to end. A preview that relies on it can be
// overtaken, because an ended session changes no version.
const soon = 600_000;
export const endsSoon = (view: WorkspaceView, agent: Agent) =>
  hasActiveSession(view, agent) && timerEnd(agent.session!.expires) - view.now <= soon;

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
  if (!runs(agent.session.expires, view.now)) {
    return { available: false, reason: `The working session of ${agent.name} has ended. Extend it in Machines first.` };
  }
  return { available: true };
}
// Only a builder owns handed-over work: of this computer, a guest, or of another computer of the operator.
export function takeoverGate(view: WorkspaceView, agent: Agent): Capability {
  const reason = taskBar(view, agent) ?? (agent.role === "builder" ? null : "Only a builder can take over a task.");
  return reason ? { available: false, reason } : sessionGate(view, agent);
}
export const firstBlock = (...gates: Capability[]): Capability =>
  gates.find(gate => !gate.available) ?? { available: true };

export const ownedWork = (view: WorkspaceView, agentId: string) =>
  view.tasks.filter(task => task.owner === agentId && isOpen(task));
export const directedWork = (view: WorkspaceView, agentId: string) =>
  view.tasks.filter(task => task.origin === agentId && isOpen(task));
export const finishedWork = (view: WorkspaceView, agentId: string) =>
  view.tasks.filter(task => task.owner === agentId && !isOpen(task)).sort((a, b) => b.changedAt - a.changedAt);
// The role of the replacement decides what it takes over: an orchestrator what
// the agent directs, a builder what it owns. A reviewer takes over no task.
export const transferable = (view: WorkspaceView, agent: Agent, role: Role = agent.role) =>
  role === "orchestrator" ? directedWork(view, agent.id) : role === "builder" ? ownedWork(view, agent.id) : [];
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
  // Tier C was confirmed for the old role, so it does not follow into another.
  lowered: boolean;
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
    offered: builders ? offeredWork(view) : [],
    lowered: agent.role !== role && agent.tier === "C"
  };
}

// A new session becomes primary only when no primary of its role has an
// active session. A chat on another computer starts as primary only as reviewer:
// whoever holds another place keeps it, also after an ended session.
export function startPosition(view: WorkspaceView, role: Role, away = false) {
  if (away && onlySupporting[role]) return { becomesPrimary: false, demoted: null, stays: holder(view, role, "") };
  const stays = activePrimary(view, role);
  return { becomesPrimary: !stays, demoted: stays ? null : holder(view, role, ""), stays };
}

// A replacement gets the primary position only from the agent that holds it.
// An empty position is no reason to promote anyone. The view never shows a
// revoked agent as primary, although the service may still keep the position
// for its replacement. Then this says "maybe" and does not guess.
export function promotion(view: WorkspaceView, role: Role, replaced: Agent) {
  const current = holder(view, role, "");
  const becomesPrimary = current ? current.id === replaced.id : !replaced.session && "maybe" as const;
  return { becomesPrimary, stays: becomesPrimary ? null : current };
}

// Agents of the same role. An agent that changed its role can still direct or
// own open tasks from before, so whoever may take those over is listed too.
// A chat on another computer directs nothing here, and it takes tasks only from
// another computer of the operator. Otherwise it is listed only where it can take
// the primary place.
export const replacements = (view: WorkspaceView, agent: Agent) =>
  view.agents.filter(other => other.id !== agent.id && hasActiveSession(view, other) && (taskBar(view, other) || (other.role === "orchestrator" && elsewhere(view, other) !== null)
    ? other.role === agent.role && mayLead(view, other, other.role) && !!promotion(view, other.role, agent).becomesPrimary
    : other.role === agent.role || transferable(view, agent, other.role).length > 0));
// Whether the operator can make this agent the primary one of a role.
export const mayLead = (view: WorkspaceView, agent: Agent, role: Role) =>
  !primaryBar(view, agent, role);

// Never work that the builder directs itself.
export const handoffTargets = (view: WorkspaceView, task: TaskView) =>
  view.agents.filter(agent => agent.role === "builder" && agent.id !== task.owner &&
    agent.id !== task.origin && hasActiveSession(view, agent) && !taskBar(view, agent, task));
export const handoffTasks = (view: WorkspaceView, target: Agent) =>
  view.tasks.filter(task => isOpen(task) && task.owner !== null && task.owner !== target.id && task.origin !== target.id && taskBar(view, target, task) !== ownerChecks);
// Why the service will probably refuse to move this task now. It still decides.
export function handoffCaution(view: WorkspaceView, task: TaskView) {
  if (view.frozen) return "Everything is frozen. No work is handed over until you resume.";
  if (task.hold) return "On hold. Resolve the hold in Tasks first.";
  if (task.activeRevision !== null) return "May still have effects. Settle its outcome in Tasks first.";
  return null;
}
// The same for a task that a replacement would take over.
export function moveCaution(view: WorkspaceView, task: TaskView, next: Agent) {
  if (next.role === "orchestrator") {
    return task.owner === next.id ? `${next.name} owns this task, so it cannot direct it.` : null;
  }
  return task.origin === next.id ? `${next.name} directs this task, so it cannot own it.` : taskBar(view, next, task) ?? handoffCaution(view, task);
}

// Messages to a role that still wait follow the role to its new primary. What
// that agent wrote itself does not come back to it.
export const waitingFor = (view: WorkspaceView, role: Role, next: string | null) =>
  view.messages.filter(message => message.to.kind === "role" && message.to.role === role && message.sender !== next &&
    message.deliveries.some(item => item.state === "queued" && item.agent !== next)).length;

// Agents and clients named by an action. Used to mark an unconfirmed change.
export function touched(view: WorkspaceView, intent: Intent): string[] {
  switch (intent.kind) {
    case "role": case "pause": case "tier": case "session": case "revoke": case "remove": case "wake": return [intent.agentId];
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
    case "wake": return `Turn waking ${intent.enabled ? "on" : "off"} for ${name(intent.agentId)}`;
    case "wake_all": return `Turn waking ${intent.enabled ? "on" : "off"} for the whole workspace`;
    case "wake_total": return `Allow up to ${intent.perHour} wake-ups an hour in the whole workspace`;
    case "inbox_hold": return `Let a look at the inbox get messages once in ${intent.minutes} minutes at a limit`;
    case "forget_folder": return "Remove a remembered folder of a chat";
    case "chain": return `Set the limit of a chain to ${intent.limit}`;
    case "chain_resume": return "Let agents go on writing to each other";
    case "own_restarts": return "Change how often your messages from your other computers lift a limit here";
    case "unattended": return intent.hours === null ? "Stop chains at their limit again" : `Let agents work without you for ${count(intent.hours, "hour")}`;
    case "write_limit": return `Let one agent write up to ${count(intent.limit, "message")}`;
    case "text_wait": return `Let a message wait up to ${count(intent.hours, "hour")}`;
    case "grant": case "role_prompt": case "role_reminder": return describeIntent(view, intent);
    default: return null;
  }
}
