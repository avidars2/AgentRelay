// What the task views derive from a workspace view. No React here.
// The service decides every action again. These rules only choose what to
// offer and explain, from what the operator can already see.
import type { Agent, Capability, IntentBody, Phase, TaskView, WorkspaceView } from "../../contracts";
import { needsAttention } from "../../shared/attention";
import { taskBar } from "../../shared/elsewhere";
import { agentStatus, isOpen, taskStatus } from "../../shared/format";
import { runs } from "../../shared/session-end";
import type { TaskFilters } from "../../shared/workspace";

export type TaskAction =
  "deliver" | "correct" | "cancel" | "interrupt" | "verify" | "resolve" | "reconcile" | "handoff" | "retire";
export type ReconcileOutcome = "no_effect" | "effect_observed" | "partial" | "stopped";

export const findTask = (view: WorkspaceView, id: string | null) =>
  view.tasks.find(task => task.id === id);
export const findAgent = (view: WorkspaceView, id: string | null) =>
  view.agents.find(agent => agent.id === id);
const hasSession = (view: WorkspaceView, agent: Agent | undefined) =>
  !!agent?.session && runs(agent.session.expires, view.now);

// Open before closed, then the lowest priority number, then the most recent change.
const byUrgency = (a: TaskView, b: TaskView) => Number(!isOpen(a)) - Number(!isOpen(b)) ||
  (a.priority ?? 4) - (b.priority ?? 4) || b.changedAt - a.changedAt || a.id.localeCompare(b.id);

// Agent matches the owner or the directing agent. Machine is where the owner runs.
export function filterTasks(view: WorkspaceView, filters: TaskFilters) {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  return view.tasks.filter(task => {
    const owner = findAgent(view, task.owner);
    if (filters.agent && task.owner !== filters.agent && task.origin !== filters.agent) return false;
    if (filters.repository && task.repository !== filters.repository) return false;
    if (filters.machine && owner?.machine !== filters.machine) return false;
    if (filters.milestone && task.milestone !== filters.milestone) return false;
    if (filters.priority && String(task.priority) !== filters.priority) return false;
    const text = [task.title, task.instruction, task.id, task.repository, task.milestone,
      owner?.name, findAgent(view, task.origin)?.name].join("\n").toLowerCase();
    return words.every(word => text.includes(word));
  }).sort(byUrgency);
}

const filterNames = ["search", "agent", "repository", "machine", "milestone", "priority"] as const;
export const activeFilters = (filters: TaskFilters) => filterNames.filter(name => filters[name]);

type Option = { value: string; label: string };
// A chosen value that left the view stays listed, so it can be seen and cleared.
function options(found: Option[], chosen: string): Option[] {
  const list = [...new Map(found.map(item => [item.value, item])).values()]
    .sort((a, b) => a.label.localeCompare(b.label));
  return !chosen || list.some(item => item.value === chosen) ? list
    : [...list, { value: chosen, label: `${chosen} (not in this view)` }];
}
export function filterOptions(view: WorkspaceView, filters: TaskFilters) {
  const named = (values: (string | null)[]) =>
    values.flatMap(value => value === null ? [] : [{ value, label: value }]);
  const used = new Set(view.agents.map(agent => agent.machine));
  return {
    agent: options(view.agents.map(agent => ({ value: agent.id, label: agent.name })), filters.agent),
    repository: options(named(view.tasks.map(task => task.repository)), filters.repository),
    machine: options(view.machines.filter(machine => used.has(machine.id))
      .map(machine => ({ value: machine.id, label: machine.name })), filters.machine),
    milestone: options(named(view.tasks.map(task => task.milestone)), filters.milestone)
  };
}

export const columns = [
  { id: "attention", name: "Needs attention", hint: "On hold, outcome unknown or waiting for you to settle" },
  { id: "unsent", name: "Not sent", hint: "Created and not offered to a builder" },
  { id: "queued", name: "Waiting to start", hint: "Offered, accepted or changed" },
  { id: "working", name: "In progress", hint: "An agent is working" },
  { id: "checking", name: "Needs checking", hint: "A result was reported" },
  { id: "closed", name: "Closed", hint: "Done, cancelled, failed or replaced" }
] as const;
type ColumnId = typeof columns[number]["id"];

export function columnOf(task: TaskView): ColumnId {
  if (!isOpen(task)) return "closed";
  if (needsAttention(task)) return "attention";
  if (task.phase === "created") return "unsent";
  if (task.phase === "running") return "working";
  return task.phase === "verification" ? "checking" : "queued";
}

// Prerequisites that are not done. A name that left the view counts as waiting.
export const waitingOn = (view: WorkspaceView, task: TaskView) =>
  task.requires.filter(id => findTask(view, id)?.phase !== "completed");
export const dependents = (view: WorkspaceView, task: TaskView) =>
  view.tasks.filter(other => isOpen(other) && other.requires.includes(task.id));

export const pendingText: Record<NonNullable<TaskView["pending"]>, string> = {
  assignment_approval: "Assignment needs your approval",
  work_approval: "Work needs your approval",
  human_check: "Result needs your check",
  profile_required: "No profile for this work",
  inactive_grant: "A working session has ended"
};
export const checkText: Record<TaskView["check"], string> = {
  self: "Own check. The owner checks its own result.",
  review: "Review. The directing agent or you check the result.",
  build: "Build check. The directing agent checks the build.",
  independent: "Independent review. A reviewer who did not work on it checks the result.",
  human: "Your check. Only you can confirm the result."
};

const phaseActions: Record<Phase, TaskAction[]> = {
  created: ["deliver", "correct", "cancel", "retire"],
  delivered: ["correct", "cancel", "retire"],
  accepted: ["correct", "handoff", "cancel", "retire"],
  running: ["interrupt", "correct", "cancel"],
  verification: ["verify", "correct", "cancel"],
  correction: ["correct", "handoff", "cancel", "retire"],
  cancelling: ["reconcile"],
  // No new instruction, owner or closing before the evidence is reconciled.
  uncertain: ["reconcile", "cancel"],
  completed: [], cancelled: [], failed: [], superseded: []
};
const refusedOnHold: TaskAction[] = ["deliver", "handoff", "verify"];

// The actions that fit the phase and hold, most likely first. A closed task
// can still carry its last hold, which asks nothing any more.
export function offered(task: TaskView): TaskAction[] {
  if (!isOpen(task)) return [];
  if (task.hold === "partial") return task.phase === "cancelling" ? ["reconcile"] : ["reconcile", "cancel"];
  let actions = phaseActions[task.phase];
  if (task.phase === "correction" && task.activeRevision !== null) actions = ["reconcile", "correct", "cancel"];
  // Other checks belong to an agent. The required check names it.
  if (task.check !== "review" && task.check !== "human") actions = actions.filter(action => action !== "verify");
  if (!task.hold) return actions;
  return ["resolve", ...actions.filter(action => !refusedOnHold.includes(action))];
}

export function handoffTargets(view: WorkspaceView, task: TaskView) {
  return view.agents.filter(agent => agent.role === "builder" && agent.id !== task.owner &&
    agent.id !== task.origin && hasSession(view, agent) && !taskBar(view, agent, task));
}
export const agentLine = (view: WorkspaceView, agent: Agent) => [agent.name, agentStatus(agent).label,
  view.machines.find(machine => machine.id === agent.machine)?.name ?? "machine not reported"].join(" · ");

const frozen = "Everything is frozen. Resume before you start or hand over work.";
// A refusal that the view already shows. Null when nothing visible stands in the way.
export function barrier(view: WorkspaceView, task: TaskView, action: TaskAction): string | null {
  if (action === "deliver") {
    if (view.frozen) return frozen;
    if (task.pending === "assignment_approval") return "Approve the assignment first. It waits in Approvals.";
    if (task.pending === "inactive_grant") {
      return "The working session of the agent that directs this task has ended. Extend it first.";
    }
  }
  if (action === "handoff") {
    if (view.frozen) return frozen;
    if (!handoffTargets(view, task).length) return "No other builder with a working session can take this task.";
  }
  return null;
}

// One of the actions that this button can lead to, to ask what a remote browser needs for it.
// Null where that depends on a choice in the dialog.
export function likely(task: TaskView, action: TaskAction): IntentBody | null {
  const at = { taskId: task.id, taskVersion: task.version }, evidence = "";
  switch (action) {
    case "deliver": case "cancel": case "interrupt": return { kind: action, ...at };
    case "verify": case "resolve": return { kind: action, evidence, ...at };
    case "correct": return { kind: action, instruction: "", ...at };
    case "reconcile": return { kind: action, outcome: "no_effect", evidence, ...at };
    case "retire": return { kind: action, outcome: "failed", evidence, ...at };
    case "handoff": return null;
  }
}

type Offer = { action: TaskAction; label: string; gate: Capability; tone: "primary" | "danger" | "plain" };
const labels: Record<TaskAction, string> = {
  deliver: "Send to builder", correct: "Change instruction", cancel: "Cancel task", interrupt: "Interrupt",
  verify: "Confirm result", resolve: "Resolve hold", reconcile: "Reconcile outcome", handoff: "Hand off",
  retire: "Close task"
};
export const actionLabel = (task: TaskView, action: TaskAction) =>
  action === "cancel" && task.activeRevision !== null ? "Ask to stop" : labels[action];
const leading: TaskAction[] = ["deliver", "verify", "resolve", "reconcile"];
const closing: TaskAction[] = ["cancel", "interrupt", "retire"];

export function offers(view: WorkspaceView, task: TaskView,
  can: (kind: TaskAction) => Capability): Offer[] {
  return offered(task).map((action, index) => {
    const allowed = can(action);
    const reason = barrier(view, task, action);
    return {
      action, label: actionLabel(task, action),
      gate: allowed.available && reason ? { available: false, reason } : allowed,
      tone: index === 0 && leading.includes(action) ? "primary" : closing.includes(action) ? "danger" : "plain"
    };
  });
}

type ReconcileChoice = { outcome: ReconcileOutcome; label: string; effect: string };
// What each finding leads to from this phase. Never offers a finding that
// the task cannot have.
export function reconcileChoices(task: TaskView, owner: string): ReconcileChoice[] {
  const check = checkText[task.check];
  const partial: ReconcileChoice = { outcome: "partial", label: "It is partly done",
    effect: "The task stays on hold as “Partly done”. Nothing is retried until you settle the rest." };
  const closes = (label: string, as: string): ReconcileChoice => ({ outcome: "stopped", label,
    effect: `Closes the task as ${as}. Nothing more runs under it and its resources are free again.` });
  const choices: ReconcileChoice[] = task.phase === "uncertain" ? [
    { outcome: "no_effect", label: "Nothing happened", effect:
      `The task returns to “Accepted”. ${owner} may then start it again. Approval for the work is asked again where it is required.` },
    { outcome: "effect_observed", label: "The work was done", effect:
      `Your evidence becomes the reported result. It then needs checking. ${check}` },
    partial, closes("It stopped and must not continue", "replaced")
  ] : task.phase === "cancelling" ? [
    { outcome: "no_effect", label: "Nothing happened", effect: "Closes the task as cancelled." },
    closes("It stopped", "cancelled"), partial
  ] : task.phase === "correction" ? [
    { outcome: "no_effect", label: "The earlier revision left nothing behind", effect:
      `Revision ${task.activeRevision} is settled. ${owner} can then acknowledge revision ${task.revision}.` },
    partial, closes("It stopped and must not continue", "replaced")
  ] : [partial, closes("It stopped and must not continue", "replaced")];
  return choices.filter(choice => task.hold !== "partial" || choice.outcome !== "partial");
}

export const phaseLabel = (phase: Phase) => taskStatus({ phase, hold: null }).label;
