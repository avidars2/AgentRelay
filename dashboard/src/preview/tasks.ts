// Mirrors src/task-service.ts and task-lifecycle.ts. Operator actions, the
// simulated agents and the seeds all pass through advance(), so no scenario
// can show a state that the real rules would not allow.
import { limits } from "../live/contracts/wire";
import type { Agent, HistoryEntry, NewTask, TaskView } from "../contracts";
import { assignmentTier, builderAtSend, effectiveTier, strictest, unknownBuilder } from "../shared/asks";
import {
  activeAgent, activeLimit, assignUnder, derive, findAgent, holderOf, isClosed, isOutOfUsage,
  mayVerify, needsApproval, primaryOf, requiredCheck, workUnder, type Checker
} from "./rules";
import { need, Refused, type State } from "./types";

export type Op =
  | "deliver" | "accept" | "start" | "progress" | "report" | "acknowledge" | "approve"
  | "verify" | "correct" | "block" | "conflict" | "resolve" | "cancel" | "interrupt"
  | "transferOrigin" | "handoff" | "reconcile" | "fail" | "supersede";
export type Details = {
  text?: string;
  target?: string;
  progress?: number;
  outcome?: "no_effect" | "effect_observed" | "partial" | "stopped";
};

const important: Op[] = [
  "approve", "block", "conflict", "resolve", "interrupt", "transferOrigin", "handoff",
  "reconcile", "fail", "supersede", "correct", "cancel"
];

export const nameOf = ({ view }: State, id: string | null) =>
  id === "operator" ? "You" : id === "service" ? "The service" : findAgent(view, id)?.name ?? "Nobody";

// Every accepted change ends here: one more version and one history entry.
export function record(state: State, entry: Pick<HistoryEntry, "actor" | "category" | "action" | "summary"> &
  Partial<HistoryEntry>) {
  state.view.version++;
  state.history.push({
    id: `h-${++state.sequence}`, at: state.view.now, taskId: null, revision: null, taskVersion: null,
    evidence: null, deliveries: null, important: false, ...entry
  });
  derive(state);
  return entry.summary;
}

export function findTask(state: State, id: string) {
  const task = state.view.tasks.find(item => item.id === id);
  need(task, "unknown_target", "That task is not in this workspace.");
  return task;
}

export function checkVersion(task: TaskView, version: number) {
  need(!isClosed(task), "terminal", `“${task.title}” is already closed.`);
  need(task.version === version, "stale",
    `“${task.title}” changed after you opened it. Look at the current version and decide again.`);
}

// Pausing and used-up quota stop new work, never reports about old work.
const takesWork = (agent: Agent) => !agent.session?.paused && !isOutOfUsage(agent);

export function createTask(state: State, actor: string, input: NewTask, id = `task-${state.sequence + 1}`) {
  const { view } = state;
  const origin = actor === "operator" ? primaryOf(view, "orchestrator") : activeAgent(view, actor);
  need(origin, "unavailable", "No primary orchestrator is active, so nobody can direct a new task.");
  need(origin.role === "orchestrator" && origin.primary, "forbidden", "Only the primary orchestrator creates tasks.");
  // A paused orchestrator hands out nothing new. The operator still may.
  need(actor === "operator" || takesWork(origin), "unavailable", `${origin.name} cannot hand out new work now.`);
  need(!view.frozen, "frozen", "Everything is frozen. Resume before you add work.");
  need(view.tasks.filter(task => !isClosed(task)).length < limits.openTasks, "capacity",
    "There are too many open tasks. Close some first.");
  for (const required of input.requires) {
    need(findTask(state, required).origin === origin.id, "prerequisite",
      `“${findTask(state, required).title}” is directed by another orchestrator, so it cannot be required here.`);
  }
  need(input.work !== "build" || input.resources.length, "invalid", "Name at least one resource that the build reserves.");
  view.tasks.push({
    ...structuredClone(input), id, version: 1, revision: 1, activeRevision: null, alternative: null, phase: "created",
    hold: null, owner: null, origin: origin.id, progress: null, check: requiredCheck(input.work), report: null,
    evidence: null, pending: null, overdue: false, changedAt: view.now,
    under: { assign: assignmentTier(view, origin), work: null }
  });
  state.meta[id] = { lastAction: "create", assignmentApproved: null, workApproved: null, priorHold: null,
    // The operator comes first, so the origin agent cannot correct over this.
    instructionFrom: actor === "operator" ? "operator" : null, participants: [origin.id], asked: null };
  return record(state, { actor, category: "task", action: "create", summary: `Created “${input.title}”.`,
    taskId: id, revision: 1, taskVersion: 1 });
}

// The steps of src/task-service.ts with the same names.
const granted = (view: State["view"], id: string | null) => {
  const agent = findAgent(view, id);
  return agent?.session ? agent : null;
};
function handOver(state: State, task: TaskView, sending = false) {
  const { view } = state;
  const sender = granted(view, task.origin);
  task.under = {
    assign: strictest(assignUnder(task), sender ? assignmentTier(view, sender) : "C"),
    work: strictest(sending && task.under ? task.under.work ?? "C" : workUnder(task),
      sender ? effectiveTier(view, sender, task.owner ? granted(view, task.owner) ?? unknownBuilder
        : builderAtSend(view, granted(view, holderOf(state, "builder")))) : "B")
  };
}
function keepPair({ view }: State, task: TaskView) {
  const sender = granted(view, task.origin), builder = granted(view, task.owner);
  if (!sender) return;
  task.under = {
    assign: strictest(assignUnder(task), assignmentTier(view, sender)),
    work: builder ? strictest(workUnder(task), effectiveTier(view, sender, builder)) : task.under?.work ?? null
  };
}

// Runs a change of tiers. Every task that asked before it goes on asking after it.
export function keepQuestions(state: State, change: () => void) {
  const { view } = state;
  const tierOf = (task: TaskView) => {
    const sender = granted(view, task.origin), builder = granted(view, task.owner);
    return !sender ? null : task.phase !== "accepted" ? assignmentTier(view, sender) : builder && effectiveTier(view, sender, builder);
  };
  const asking = view.tasks.flatMap(task => {
    if (!["created", "delivered", "accepted"].includes(task.phase)) return [];
    const starting = task.phase === "accepted", tier = tierOf(task);
    if (!tier || tier >= (starting ? workUnder(task) : assignUnder(task)) || (starting && ["spend", "upload"].includes(task.work))) return [];
    return needsApproval(tier, starting ? task.work : "assign") ? [{ task, starting, tier }] : [];
  });
  change();
  for (const { task, starting, tier } of asking) {
    const left = tierOf(task);
    if (left && left <= tier) continue;
    task.under = starting ? { assign: assignUnder(task), work: tier } : { assign: tier, work: task.under?.work ?? null };
    task.version++;
    task.changedAt = view.now;
    state.meta[task.id]!.lastAction = "keep";
    record(state, { actor: "operator", category: "task", action: "keep", taskId: task.id, revision: task.revision, taskVersion: task.version,
      summary: `The question about “${task.title}” stays open. ` + (starting
        ? `Its ${task.work} work still needs your approval before it starts.` : "Its assignment still needs your approval.") });
  }
}

export function advance(state: State, actor: string, op: Op, id: string, version: number, details: Details = {}) {
  const { view } = state;
  const task = findTask(state, id);
  const meta = state.meta[id]!;
  const agent = actor === "operator" || actor === "service" ? null : activeAgent(view, actor);
  const origin = !agent || agent.id === task.origin;
  const owner = !!agent && agent.id === task.owner;
  const text = details.text ?? "";
  const title = `“${task.title}”`;
  const wrong = (message: string) => new Refused("unavailable", message);
  const was = { phase: task.phase, active: task.activeRevision };
  let summary = "";

  const finish = () => {
    task.version++;
    task.changedAt = view.now;
    if (task.phase !== "running") task.progress = task.phase === "completed" ? 100 : null;
    if (op !== "correct" && op !== "report" && text) task.evidence = text;
    meta.lastAction = op;
    for (const person of [task.owner, task.origin]) {
      if (person && !meta.participants.includes(person)) meta.participants.push(person);
    }
    return record(state, {
      actor, category: "task", action: op, summary, taskId: id, revision: task.revision,
      taskVersion: task.version, evidence: text || null, important: important.includes(op)
    });
  };

  // An agent that left the orchestrator role may still stop and check its tasks,
  // but it cannot send them or change what they ask for.
  const needOrchestrator = (issuer: Agent) => need(issuer.role === "orchestrator", "unavailable",
    `${issuer.name} directs ${title} but is no longer an orchestrator. Move the task to another one first.`);
  if (op === "correct" && agent && origin && !isClosed(task)) needOrchestrator(agent);

  // Two instructions from the same source crossed. Ask instead of guessing.
  if (op === "correct" && origin && !isClosed(task) && meta.lastAction === "correct" &&
      version === task.version - 1 && text !== task.instruction && !task.hold &&
      meta.instructionFrom === (agent ? "origin" : "operator")) {
    task.hold = "conflict";
    task.alternative = text;
    summary = `${title} has two different instructions. Work waits for your decision.`;
    return finish();
  }
  checkVersion(task, version);
  if (["deliver", "accept", "start", "handoff", "acknowledge", "approve"].includes(op)) {
    need(!view.frozen, "frozen", "Everything is frozen. Resume before you start or hand over work.");
    need(!task.hold, "held", `${title} is on hold. Resolve the hold first.`);
  }
  const needAssignment = () => need(
    !needsApproval(strictest(assignmentTier(view, activeAgent(view, task.origin)), assignUnder(task)), "assign") ||
    meta.assignmentApproved === view.policyVersion,
    "approval_required", `Approve the assignment of ${title} first.`);
  const needOwner = () => need(owner, "forbidden", `Only the owner of ${title} can do that.`);
  const needOrigin = () => need(origin, "forbidden", `Only the agent that directs ${title} can do that.`);
  const needReady = () => need(agent && takesWork(agent),
    "unavailable", `${nameOf(state, actor)} cannot take new work now.`);

  switch (op) {
    case "deliver":
      needOrigin();
      needOrchestrator(activeAgent(view, task.origin));
      need(!agent || takesWork(agent), "unavailable", `${nameOf(state, actor)} cannot hand out new work now.`);
      needAssignment();
      if (task.phase !== "created") throw wrong(`${title} was already sent.`);
      task.phase = "delivered";
      handOver(state, task, true);
      summary = `Offered ${title} to the primary builder.`;
      break;
    case "accept":
      need(agent?.role === "builder" && agent.primary, "forbidden", "Only the primary builder accepts offered work.");
      need(agent.id !== task.origin, "forbidden", "An agent cannot accept its own assignment.");
      needReady();
      needAssignment();
      if (task.phase !== "delivered" || task.owner) throw wrong(`${title} is not on offer.`);
      task.phase = "accepted";
      task.owner = agent.id;
      handOver(state, task);
      summary = `${agent.name} accepted ${title}.`;
      break;
    case "start": {
      needOwner();
      needReady();
      const tier = strictest(effectiveTier(view, activeAgent(view, task.origin), agent!), workUnder(task));
      need(!["spend", "upload"].includes(task.work), "unavailable",
        "No spending or upload profile is set up, so this work cannot start.");
      need(!needsApproval(tier, task.work) || meta.workApproved === view.policyVersion,
        "approval_required", `Approve the work on ${title} first.`);
      for (const required of task.requires) {
        need(findTask(state, required).phase === "completed", "prerequisite",
          `“${findTask(state, required).title}” must be done first.`);
      }
      need(agent!.id !== task.origin, "forbidden", "An agent cannot do work that it assigned.");
      if (task.phase !== "accepted" || task.activeRevision !== null) throw wrong(`${title} is not ready to start.`);
      const active = view.tasks.filter(item => item.activeRevision !== null);
      need(active.length < activeLimit, "capacity", `Only ${activeLimit} tasks can be in progress at once.`);
      need(!active.some(item => item.resources.some(name => task.resources.includes(name))),
        "resource_busy", `Another task uses files that ${title} needs.`);
      task.phase = "running";
      task.activeRevision = task.revision;
      meta.workApproved = null;
      summary = `${agent!.name} started ${title}.`;
      break;
    }
    case "progress":
      // Not a decision, so the task version that an operator saw stays valid.
      needOwner();
      if (task.phase !== "running") throw wrong(`${title} is not running.`);
      task.progress = details.progress ?? null;
      return record(state, { actor, category: "task", action: op, taskId: id, revision: task.revision,
        taskVersion: task.version, evidence: text || null,
        summary: `${nameOf(state, actor)} reports ${task.progress}% of ${title}.` });
    case "report":
      needOwner();
      if (task.phase !== "running" || task.activeRevision !== task.revision) throw wrong(`${title} is not running.`);
      task.phase = "verification";
      task.report = text;
      summary = `${agent!.name} reported a result for ${title}.`;
      break;
    case "acknowledge":
      needOwner();
      needReady();
      if (task.phase !== "correction" || task.activeRevision !== null) throw wrong(`${title} has no change to take on.`);
      task.phase = "accepted";
      summary = `${agent!.name} took on the current version of ${title}.`;
      break;
    case "approve":
      keepPair(state, task);
      if (task.phase === "created" || task.phase === "delivered") {
        meta.assignmentApproved = view.policyVersion;
        summary = `Approved the assignment of ${title}.`;
      } else if (task.phase === "accepted") {
        meta.workApproved = view.policyVersion;
        summary = `Approved the ${task.work} work for ${title}.`;
      } else throw wrong(`${title} is not waiting for approval.`);
      break;
    case "verify": {
      need(!task.hold, "held", `${title} is on hold. Resolve the hold first.`);
      need(task.report, "unavailable", `${title} has no result to check yet.`);
      const role: Checker | null = !agent ? "operator" : owner ? "owner" : origin ? "origin"
        : agent.role === "reviewer" ? "reviewer" : null;
      need(role && mayVerify(task.check, role), "forbidden", {
        self: `The owner checks ${title}.`, build: `The agent that assigned ${title} checks the build.`,
        independent: `An independent reviewer checks ${title}.`, human: `Only you can check ${title}.`,
        review: `The agent that assigned ${title}, or you, can check it.`
      }[task.check]);
      need(role !== "reviewer" || !meta.participants.includes(actor), "forbidden",
        `${nameOf(state, actor)} worked on ${title} before, so it cannot review it.`);
      if (task.phase !== "verification" || task.activeRevision !== task.revision) {
        throw wrong(`${title} is not waiting for a check.`);
      }
      task.phase = "completed";
      task.activeRevision = null;
      summary = `${nameOf(state, actor)} checked ${title}. It is done.`;
      break;
    }
    case "correct":
      needOrigin();
      if (task.phase === "cancelling") throw wrong(`${title} is being stopped.`);
      need(!agent || meta.instructionFrom !== "operator", "forbidden", "The operator instruction has priority.");
      if (task.phase !== "created") handOver(state, task);
      task.phase = task.owner ? "correction" : "created";
      task.revision++;
      task.instruction = text;
      task.report = null;
      meta.instructionFrom = agent ? "origin" : "operator";
      meta.assignmentApproved = meta.workApproved = null;
      summary = `Changed the instruction for ${title}.`;
      break;
    case "block":
    case "conflict":
      need(owner || origin, "forbidden", `Only an agent on ${title} can do that.`);
      need(!task.hold, "held", `${title} is already on hold.`);
      task.hold = op === "block" ? "blocked" : "conflict";
      if (op === "conflict") task.alternative = details.target ?? null;
      meta.workApproved = null;
      summary = op === "block" ? `${title} is blocked.` : `${nameOf(state, actor)} found conflicting instructions for ${title}.`;
      break;
    case "resolve":
      need(task.hold, "unavailable", `${title} is not on hold.`);
      need(task.hold !== "partial", "held", `${title} is partly done. Settle the outcome instead.`);
      task.hold = null;
      task.alternative = null;
      summary = `Resolved the hold on ${title}.`;
      break;
    case "interrupt":
      need(origin || owner, "forbidden", `Only an agent on ${title} can do that.`);
      if (task.phase !== "running") throw wrong(`${title} is not running.`);
      task.phase = "uncertain";
      summary = `Interrupted ${title}. Its outcome is unknown.`;
      break;
    case "cancel":
      needOrigin();
      if (task.phase === "cancelling") throw wrong(`${title} is already being stopped.`);
      task.phase = task.activeRevision === null ? "cancelled" : "cancelling";
      summary = task.phase === "cancelled" ? `Cancelled ${title}.`
        : `Asked to stop ${title}. Settle its outcome to finish.`;
      break;
    case "transferOrigin": {
      const next = activeAgent(view, details.target ?? null);
      need(next.role === "orchestrator", "forbidden", `${next.name} is not an orchestrator.`);
      need(next.id !== task.owner, "forbidden", `${next.name} owns ${title}, so it cannot direct it.`);
      keepPair(state, task);
      task.origin = next.id;
      if (task.phase !== "created") handOver(state, task);
      meta.assignmentApproved = meta.workApproved = null;
      summary = `${next.name} now directs ${title}.`;
      break;
    }
    case "handoff": {
      need(task.owner, "unavailable", `${title} has no owner yet.`);
      need(task.activeRevision === null, "conflict", `${title} may still have effects. Settle its outcome first.`);
      const next = activeAgent(view, details.target ?? null);
      need(next.role === "builder", "forbidden", `${next.name} is not a builder.`);
      need(next.id !== task.owner, "invalid", `${next.name} already owns ${title}.`);
      need(next.id !== task.origin, "forbidden", `${next.name} directs ${title}, so it cannot own it.`);
      summary = `Handed ${title} from ${nameOf(state, task.owner)} to ${next.name}.`;
      keepPair(state, task);
      task.owner = next.id;
      handOver(state, task);
      task.phase = "correction";
      meta.workApproved = null;
      break;
    }
    case "reconcile":
      need(task.activeRevision !== null, "unavailable", `${title} has no open outcome to settle.`);
      if (details.outcome === "stopped") {
        need(task.phase !== "running", "conflict", `${title} is still running. Interrupt it first.`);
        task.phase = task.phase === "cancelling" ? "cancelled" : "superseded";
        task.activeRevision = null;
        task.hold = meta.priorHold = null;
        summary = `Confirmed that ${title} stopped. It is closed.`;
      } else if (details.outcome === "partial") {
        if (task.phase === "running") task.phase = "uncertain";
        if (task.hold !== "partial") meta.priorHold = task.hold;
        task.hold = "partial";
        summary = `${title} is partly done. It stays on hold.`;
      } else {
        if (details.outcome === "effect_observed") {
          if (task.phase !== "uncertain") throw wrong(`Only an unknown outcome of ${title} can be reported as done.`);
          task.phase = "verification";
          task.report = text;
          summary = `Found the result of ${title}. It still needs a check.`;
        } else {
          const after = ({ cancelling: "cancelled", correction: "correction", uncertain: "accepted" } as const)[
            task.phase as "uncertain"];
          if (!after) throw wrong(`${title} has no unknown outcome.`);
          task.phase = after;
          task.activeRevision = null;
          summary = `Confirmed that ${title} had no effect.`;
        }
        if (task.hold === "partial") {
          task.hold = meta.priorHold;
          meta.priorHold = null;
        }
      }
      break;
    case "fail":
    case "supersede":
      need(task.activeRevision === null, "conflict", `${title} may still have effects. Settle its outcome first.`);
      task.phase = op === "fail" ? "failed" : "superseded";
      summary = op === "fail" ? `Closed ${title} as failed.` : `Closed ${title} as replaced.`;
      break;
  }
  if (actor === "service" && was.phase === "running" && was.active !== null) {
    summary = `Lost contact during ${title}. Its outcome is unknown.`;
  }
  return finish();
}
