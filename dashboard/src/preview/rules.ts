// The rules of src/task-policy.ts and task-authority.ts, without a database.
// rules.test.ts compares the policy tables with the originals.
import type {
  Agent, Approval, Delivery, Role, TaskView, Tier, WakeTotal, Work, WorkspaceView
} from "../contracts";
import { limits } from "../live/contracts/wire";
import { assignmentTier, effectiveTier, strictest } from "../shared/asks";
import { ownOperator } from "../shared/elsewhere";
import { clockFrom } from "../shared/format";
import { endedOf, held } from "../shared/held";
import { reachOfYours } from "../shared/own-text";
import { runs } from "../shared/session-end";
import { isOver, keyOf } from "../shared/transfers";
import { agreed, reportOwn } from "./own";
import { reportReceives } from "./received";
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
  !!agent?.session && runs(agent.session.expires, view.now);
export const primaryOf = (view: WorkspaceView, role: Role) =>
  view.agents.find(agent => agent.role === role && agent.primary && isActive(view, agent));

// Who holds a role, also after the session ended or lost its access.
export const holderOf = ({ view, revokedHolders }: State, role: Role) =>
  view.agents.find(agent => agent.role === role && agent.primary)?.id ?? revokedHolders[role] ?? null;

export function activeAgent(view: WorkspaceView, id: string | null) {
  const agent = findAgent(view, id);
  // The service knows only sessions, so an unknown one reads as an ended one.
  need(agent, "expired", "That agent has no active working session. Start a new one first.");
  need(agent.session, "expired", `${agent.name} no longer has access. Start a new working session for it first.`);
  need(isActive(view, agent), "expired", `The working session of ${agent.name} has ended. Extend it first.`);
  return agent;
}

// The conversation of a chat of this computer was closed. Nothing is known of it then.
export const isAway = (agent: Agent) => agent.kind === "client" && agent.claims === null;
export const isReachable = (view: WorkspaceView, agent: Agent) =>
  !agent.unlisted && !isAway(agent) && view.machines.some(machine => machine.id === agent.machine && machine.connected);
export const isOutOfUsage = ({ usage }: Agent) =>
  !!usage && usage.limit !== null && usage.used >= usage.limit;

type Stop = Pick<Delivery, "state" | "reason">;
const waits = (reason: string): Stop => ({ state: "queued", reason });

// Why a new text to this agent cannot leave now, in the order of the service.
// Null means it can.
export function deliveryBarrier(view: WorkspaceView, agent: Agent, sender?: string): Stop | null {
  if (!agent.messaging.available) return { state: "unsupported", reason: agent.messaging.reason };
  if (!agent.session) return { state: "failed", reason: `${agent.name} no longer has access.` };
  if (!isActive(view, agent)) return { state: "unsupported", reason: endedOf(agent) };
  if (view.frozen) return waits(held.frozen);
  if (agent.session.paused) return waits(held.paused);
  if (isOutOfUsage(agent)) return waits(held.usage);
  const machine = view.machines.find(item => item.id === agent.machine);
  if (machine && !machine.host && machine.trust !== "paired") return waits(held.untrusted);
  if (!machine || machine.connected === null) return waits("It is not known whether this agent is connected.");
  if (!machine.connected) return waits(held.offline);
  return (sender === "operator" ? reachOfYours(agent) : agent.reach)?.reason ? waits(held.looks) : null;
}

// The words of src/dashboard/wake. chats.test.ts compares them.
export const wakeReasons = {
  expired: "The working session of this agent has ended.",
  frozen: "Everything is frozen, or the machine of this agent.",
  paused: "This agent is paused.",
  usage: "This agent has used up its usage.",
  untrusted: "The machine of this agent is not trusted now.",
  away: "This chat is not connected. After a restart of the service it connects again by itself within a few minutes, while its client runs. If it does not, ask the chat to call status.",
  all: "You turned waking off for the whole workspace.",
  agent: "You turned waking off for this agent.",
  shared: "Another agent named the same chat, so nobody knows whose it is.",
  contested: "It is not clear whose chat this is. Another agent has named it too, or this agent named another chat before. " +
    "Revoke the access of the agent that is false or old.",
  ignored: "This chat did not read its last two wake-ups. It gets no further notice before it looks at its inbox itself.",
  none: "Its connector named no way to wake it."
};
export const hourMs = 3_600_000;
// The wakes of all agents in the last hour, also of those that are gone since.
function totalOf({ view, woken }: State) {
  const { total } = view.waking!;
  const times = Object.values(woken).flat().filter(at => at > view.now - hourMs).sort((a, b) => a - b);
  const over = times.length - total.perHour;
  return { ...total, lastHour: times.length, roomAt: over < 0 ? null : times[over]! + hourMs };
}
function noRoom({ perHour, lastHour, roomAt }: WakeTotal) {
  return roomAt === null ? null : `The whole workspace had ${lastHour} ${lastHour === 1 ? "wake-up" : "wake-ups"} in the last hour, and its limit is ${perHour}. ` +
    `There is room again at ${clockFrom(roomAt)}.`;
}

// Agents that name the Codex thread of this one and still have access.
const rivals = ({ view, threads }: State, { id }: Agent) => threads[id] === undefined ? []
  : view.agents.filter(other => other.id !== id && other.session && threads[other.id] === threads[id]);

// How a waiting text reaches a chat that joined, and why it cannot be woken, in
// the order of the service. Other reasons of the service do not come up here.
function reachOf(state: State, agent: Agent): Agent["reach"] {
  const { view } = state;
  const { claims, wake, wakes } = agent;
  if (claims === undefined || !wake || !agent.session) return null;
  const { perHour } = wake;
  const machine = view.machines.find(item => item.id === agent.machine);
  const told = (reason: string | null): NonNullable<Agent["reach"]> =>
    ({ way: reason ? "on request" : claims?.wake === "listen" ? "wakes while it listens" : "wakes", reason });
  const stop = !isReachable(view, agent) ? wakeReasons.away
    : !claims || claims.wake === "none" ? wakeReasons.none
    : !isActive(view, agent) ? wakeReasons.expired
    : view.frozen ? wakeReasons.frozen
    : agent.session.paused ? wakeReasons.paused
    : isOutOfUsage(agent) ? wakeReasons.usage
    : machine && !machine.host && machine.trust !== "paired" ? wakeReasons.untrusted
    : !view.waking?.enabled ? wakeReasons.all
    : !wake.enabled ? wakeReasons.agent
    : agent.wakeShared ? wakeReasons.shared : null;
  if (stop) return told(stop);
  const limit = (wakes?.lastHour ?? 0) >= perHour ? `It had ${perHour} ${perHour === 1 ? "wake-up" : "wake-ups"} in the last hour, which is its wake limit.`
    : noRoom(view.waking!.total);
  const way = told(rivals(state, agent).length ? wakeReasons.contested
    : (state.ignored[agent.id] ?? 0) >= 2 ? wakeReasons.ignored : null);
  // A limit holds back texts of agents only.
  return limit ? { ...told(limit), yours: way } : way;
}

// Every text that waits, once for each reader. This preview keeps no time of a
// copy, only how many there are.
const mostSince = 500;
const waitingSince = (view: WorkspaceView) => view.messages
  .flatMap(message => message.deliveries.filter(item => item.state === "queued").map(() => message.at)).sort((a, b) => a - b).slice(0, mostSince);

// In how many transfers that are not over each chat takes part, as holding() of src/dashboard/transfer/desk.ts.
export function takesPart(view: WorkspaceView) {
  const host = view.machines.find(machine => machine.host)?.id, counts = new Map<string, number>();
  const all = new Map((view.transferQuestions ?? []).map(({ id, from, to }) => [`${host} ${id}`, [from, to]]));
  for (const transfer of view.transfers ?? []) if (!isOver(transfer)) all.set(keyOf(transfer), [transfer.from.chat, transfer.to.chat]);
  for (const chats of all.values()) for (const id of new Set(chats)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

export function reportReach(state: State) {
  const { view } = state;
  reportOwn(state);
  reportReceives(state);
  const parts = takesPart(view);
  for (const agent of view.agents) {
    if (parts.has(agent.id)) agent.transfersOpen = parts.get(agent.id)!;
    else delete agent.transfersOpen;
    const ending = view.messages.reduce((sum, { sender, to, deliveries }) => sum + deliveries.filter(item => item.state === "queued" &&
      (sender === agent.id || (to.kind !== "role" && item.agent === agent.id))).length, 0);
    if (ending) agent.textsEnding = ending;
    else delete agent.textsEnding;
  }
  if (view.textWait) view.textWait.waitingSince = waitingSince(view);
  // Chats of another computer: nothing here wakes them, and only their own
  // operator writes to them.
  for (const [id, claims] of Object.entries(state.away)) {
    const agent = findAgent(view, id)!;
    // Marked on both sides, the operator writes to it from here as well.
    const mine = agreed(state, agent.machine);
    Object.assign(agent, { claims: isReachable(view, agent) ? { ...claims } : null, reach: null, wake: null, textsWaiting: 0,
      messaging: isActive(view, agent) && mine ? { available: true }
        : { available: false, reason: isActive(view, agent) ? ownOperator : held.over } });
  }
  if (view.waking) view.waking.total = totalOf(state);
  for (const agent of view.agents) {
    if ((!agent.claims && !isAway(agent)) || state.away[agent.id]) continue;
    if (agent.wakes) agent.wakes.lastHour = (state.woken[agent.id] ?? []).filter(at => at > view.now - hourMs).length;
    if (isActive(view, agent) && rivals(state, agent).some(other => isActive(view, other))) agent.wakeShared = true;
    else delete agent.wakeShared;
    agent.reach = reachOf(state, agent)!;
    const programs = view.waking?.codex?.programs ?? [];
    const same = programs.find(item => item.version === agent.claims?.version);
    const wanted = same ?? programs[0], used = wanted?.blockedBy ? programs.find(item => !item.blockedBy) : wanted;
    if (used && agent.claims?.wake === "codex" && isReachable(view, agent)) agent.wakeProgram = { program: used.program, from: used.from, fits: used === same, ...used !== wanted && { insteadOf: wanted!.program } };
    else delete agent.wakeProgram;
    // A copy counts as a text that waits. This preview keeps only its number.
    agent.textsWaiting = (state.copies[agent.id] ?? 0) + view.messages.filter(message =>
      message.deliveries.some(item => item.agent === agent.id && item.state === "queued")).length;
  }
}

// Whether an agent can still answer a text that it already has. A pause and
// used-up usage stop only new ones.
export const canAnswer = (view: WorkspaceView, agent: Agent) =>
  agent.messaging.available && isActive(view, agent) && !view.frozen && isReachable(view, agent);

// As in the task service: what applied to a task before still counts.
export const assignUnder = (task: TaskView) => task.under?.assign ?? "C";
export const workUnder = (task: TaskView) => task.under?.work ?? "B";

function pendingFor(view: WorkspaceView, task: TaskView, meta: Meta): TaskView["pending"] {
  if (task.hold || isClosed(task)) return null;
  if (task.phase === "verification" && task.check === "human") return "human_check";
  const origin = findAgent(view, task.origin);
  if (task.phase === "created" || task.phase === "delivered") {
    if (!isActive(view, origin)) return "inactive_grant";
    return needsApproval(strictest(assignmentTier(view, origin), assignUnder(task)), "assign") &&
      meta.assignmentApproved !== view.policyVersion ? "assignment_approval" : null;
  }
  if (task.phase === "accepted") {
    const owner = findAgent(view, task.owner);
    if (!isActive(view, origin) || !isActive(view, owner)) return "inactive_grant";
    if (task.work === "spend" || task.work === "upload") return "profile_required";
    return needsApproval(strictest(effectiveTier(view, origin, owner), workUnder(task)), task.work) &&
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
    tier: kind === "assignment" || !owner ? strictest(assignmentTier(view, origin), assignUnder(task))
      : strictest(effectiveTier(view, origin, owner), workUnder(task)),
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
    if (isClosed(task)) task.under = null;
    task.pending = pendingFor(view, task, own);
    own.asked = askedFor(task, own);
  }
  view.approvals = view.tasks.flatMap(task => approvalFor(view, task, meta[task.id]!) ?? []);
  for (const agent of view.agents) {
    agent.reportsTo = boss(view, agent);
    const machine = view.machines.find(item => item.id === agent.machine);
    // Nothing is known of it while its computer is away.
    if (state.unlisted.includes(agent.id) && machine?.connected) agent.unlisted = true;
    else delete agent.unlisted;
    agent.state = !agent.session ? "expired"
      : !machine || machine.connected === null ? "unknown"
      : !machine.connected || agent.unlisted || isAway(agent) ? "offline"
      : !isActive(view, agent) ? "expired"
      : agent.session.paused ? "paused"
      : isOutOfUsage(agent) ? "usage limited"
      : view.tasks.some(task => task.owner === agent.id && task.phase === "running") ? "working" : "waiting";
  }
  reportReach(state);
}
