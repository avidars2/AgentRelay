// What the Today page says, derived from one workspace view. No React here.
// Alerts decide what needs the operator, so this page and the alert bell agree.
import type { Agent, Machine, TaskView, WorkspaceView } from "../../contracts";
import { identityCase } from "../../features/machines/status";
import type { Alert } from "../../features/notifications";
import { waitingOn } from "../../features/tasks/model";
import { identityOpen } from "../../shared/attention";
import { agentStatus, ago, isOpen, left, resetText, type Tone } from "../../shared/format";

const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const spoken = (count: number) => words[count] ?? String(count);
export const count = (n: number, one: string, many = one + "s") => `${spoken(n)} ${n === 1 ? one : many}`;
export const list = (parts: string[]) => parts.length < 2 ? parts.join("")
  : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

const agentOf = (view: WorkspaceView, id: string | null) => view.agents.find(agent => agent.id === id);
const taskOf = (view: WorkspaceView, id: string | null | undefined) => view.tasks.find(task => task.id === id);
const nameOf = (view: WorkspaceView, id: string | null, nobody: string) =>
  id === null ? nobody : agentOf(view, id)?.name ?? id;

// An attempt that may have had effects, or was asked to stop, and has no confirmed
// end. A reported result is not one of these. It waits for a check.
export const unsettled = (task: TaskView) => isOpen(task) && task.phase !== "verification" &&
  (task.activeRevision !== null || task.hold === "partial" || task.phase === "uncertain" || task.phase === "cancelling");
export const unsettledText = (n: number) => `the outcome of ${count(n, "task")} is not confirmed`;

// Open work in the order an operator reads it. A task that an alert names is
// only in the first group, so an unknown outcome never counts as active.
export function groupWork(view: WorkspaceView, alerts: Alert[]) {
  const asked = new Set(alerts.flatMap(alert => alert.target.selection.task ?? []));
  const rest = view.tasks.filter(task => isOpen(task) && !asked.has(task.id));
  const active = (task: TaskView) => !task.hold && (task.phase === "running" || task.phase === "verification");
  return {
    unsettled: view.tasks.filter(task => asked.has(task.id) && unsettled(task)),
    active: rest.filter(active).sort((a, b) =>
      Number(a.phase !== "running") - Number(b.phase !== "running") || b.changedAt - a.changedAt),
    waiting: rest.filter(task => !active(task)).sort((a, b) =>
      Number(b.overdue) - Number(a.overdue) || Number(!!b.hold) - Number(!!a.hold) ||
      (a.priority ?? 4) - (b.priority ?? 4) || a.changedAt - b.changedAt)
  };
}
export type Work = ReturnType<typeof groupWork>;

export function headline(view: WorkspaceView, alerts: Alert[], online: boolean) {
  const n = alerts.length;
  if (n) {
    return alerts.every(alert => alert.kind === "approval")
      ? `${capital(count(n, "decision"))} ${n === 1 ? "waits" : "wait"} for you`
      : `${capital(count(n, "thing"))} ${n === 1 ? "needs" : "need"} you`;
  }
  if (!online) return "Nothing needed you when this page last heard";
  if (!view.tasks.length) return "No tasks yet";
  return view.tasks.some(isOpen) ? "Nothing needs you right now" : "Everything here is finished";
}

export function summary(view: WorkspaceView, work: Work) {
  const running = work.active.filter(task => task.phase === "running");
  const people = [...new Set(running.map(task => nameOf(view, task.owner, "An unnamed agent")))];
  const checking = work.active.length - running.length;
  const done = view.tasks.filter(task => task.phase === "completed").length;
  // The noun is said once: "six tasks are waiting and two are done".
  const states = [
    ...work.unsettled.length ? [unsettledText(work.unsettled.length)] : [],
    ...checking ? [`${count(checking, "result")} ${checking === 1 ? "is" : "are"} being checked`] : [],
    ...work.waiting.length ? [`${count(work.waiting.length, "task")} ${work.waiting.length === 1 ? "is" : "are"} waiting`] : [],
    ...done ? [`${work.waiting.length ? spoken(done) : count(done, "task")} ${done === 1 ? "is" : "are"} done`] : []
  ];
  return [
    // Only what was reported. A silent agent may still be busy.
    people.length ? `${list(people)} ${people.length === 1 ? "is" : "are"} working.` : "No agent reports work in progress.",
    ...states.length ? [`${capital(list(states))}.`] : []
  ].join(" ");
}

export type Need = {
  title: string;
  text: string | null;
  // The agent it is about. Null for a machine or a message of the operator.
  person: string | null;
  // Text of the button that opens it.
  open: string;
};
const sectionText: Partial<Record<Alert["target"]["section"], string>> = {
  Agents: "Open agent", Machines: "Open machine", Messages: "Open message", Tasks: "Open task"
};
// A name alone does not say what is wrong with it.
const named: Partial<Record<Alert["kind"], (name: string) => string>> = {
  quota: name => `${name} has used up its quota`
};
const kindText: Partial<Record<Alert["kind"], string>> = {
  conflict: "Decide what stands", uncertain: "Check what happened", failure: "See what failed"
};

// A refused key is no new identity, and an approval to repeat is neither.
const identityText = (machine: Machine) => machine.trust === "changed" && ["new", "different"].includes(identityCase(machine))
  ? `The identity of ${machine.name} changed` : identityCase(machine) === "again" ? `${machine.name} needs approval again`
  : `Another key was shown for ${machine.name}`;

// Says who asks for what. The shared alert names only the action.
export function describeNeed(view: WorkspaceView, alert: Alert): Need {
  const { section, selection } = alert.target;
  const approval = view.approvals.find(item => item.id === selection.approval);
  const task = taskOf(view, selection.task);
  if (approval) {
    const who = nameOf(view, approval.requester, "An agent that is not reported");
    const asks = approval.kind === "assignment" ? `${who} wants to give this to ${approval.target}.`
      : approval.kind === "human_check" ? `${who} reported a result. Only you can confirm it, and that closes the task.`
      : `${who} asks to start this ${task ? `${task.work} ` : ""}work.`;
    return { title: task?.title ?? approval.action,
      text: approval.kind === "human_check" ? asks : `${asks} ${approval.impact}`, person: approval.requester,
      open: approval.kind === "human_check" ? "Check the result" : "Review request" };
  }
  const question = view.transferQuestions?.find(item => item.id === selection.question);
  if (question) return { title: alert.title, text: alert.detail, person: question.from, open: "Look at it" };
  const machine = alert.kind === "identity" ? view.machines.find(item => item.id === selection.machine) : undefined;
  return { title: machine ? identityText(machine) : named[alert.kind]?.(alert.title) ?? alert.title, text: alert.detail, person: task?.owner ?? selection.agent ?? null,
    // An alert about no single agent leads to all of them, and one about no single transfer to the page Files.
    open: selection.transfer ? "See the transfer" : section === "Agents" && !selection.agent ? "Open Agents" : (section === "Tasks" ? kindText[alert.kind] : undefined) ?? sectionText[section] ?? `Open ${section}` };
}

const checkText: Record<TaskView["check"], string> = {
  self: "The owner checks it next.", review: "It waits for a review.", build: "It waits for a build check.",
  independent: "It waits for an independent review.", human: "It waits for your check."
};
export function activeText(view: WorkspaceView, task: TaskView): { text: string; doubt: string | null } {
  const owner = agentOf(view, task.owner);
  const machine = view.machines.find(item => item.id === owner?.machine);
  const who = nameOf(view, task.owner, "Owner not reported");
  const where = machine ? ` on ${machine.name}` : "";
  return {
    text: task.phase === "running" ? `${who}${where}, last change ${ago(view, task.changedAt)}`
      : `${who} reported a result ${ago(view, task.changedAt)}. ${checkText[task.check]}`,
    doubt: task.phase === "running" && machine?.connected !== true ? "Connection not confirmed" : null
  };
}

export function waitingText(view: WorkspaceView, task: TaskView) {
  const owner = nameOf(view, task.owner, "Its owner");
  if (task.hold) return `On hold. ${unsettled(task) ? "An earlier attempt may still have effects. " : ""}${task.evidence ?? "Reason not reported."}`;
  if (task.pending === "inactive_grant") return "Waits for a working session that ended.";
  const before = waitingOn(view, task);
  if (before.length) {
    const first = taskOf(view, before[0])?.title ?? before[0];
    return `Waits for “${first}”${before.length > 1 ? ` and ${count(before.length - 1, "other task")}` : ""}.`;
  }
  switch (task.phase) {
    case "created": return "Ready to send to a builder.";
    case "delivered": return "Offered. No builder has accepted it yet.";
    case "correction": return `Changed. ${owner} has not acknowledged it yet.`;
    default: return `${owner} accepted it and has not started.`;
  }
}

// Why the tasks that are not listed wait, as one sentence.
export function restText(view: WorkspaceView, tasks: TaskView[]) {
  const held = tasks.filter(task => task.hold).length;
  const free = tasks.filter(task => !task.hold);
  const chained = free.filter(task => waitingOn(view, task).length).length;
  const unsent = free.filter(task => !waitingOn(view, task).length && task.phase === "created").length;
  const other = tasks.length - held - chained - unsent;
  return list([
    ...held ? [`${spoken(held)} on hold`] : [],
    ...chained ? [`${spoken(chained)} waiting for another task`] : [],
    ...unsent ? [`${spoken(unsent)} not sent yet`] : [],
    ...other ? [`${spoken(other)} with a builder`] : []
  ]);
}

export type Person = { agent: Agent; text: string; tone: Tone };
// Agents that work or cannot work, each with a sentence, then the names of the rest.
export function team(view: WorkspaceView): { shown: Person[]; available: Agent[] } {
  const shown: Person[] = [];
  const available: Agent[] = [];
  for (const agent of view.agents) {
    if (agent.state === "waiting") {
      available.push(agent);
      continue;
    }
    const { label, tone } = agentStatus(agent);
    const running = view.tasks.filter(task => task.owner === agent.id && task.phase === "running");
    const text = agent.state === "working"
      ? `Working on ${running[0]?.title ?? "a task that is not in this view"}${running.length > 1 ? ` and ${spoken(running.length - 1)} more` : ""}`
      : agent.state === "usage limited"
        ? `${label}. ${resetText(view, agent.usage?.resetsAt ?? null)}`
      : agent.state === "expired" ? agent.session ? `${label} ${ago(view, agent.session.expires)}` : "No working session"
      : agent.state === "paused" && agent.session ? `${label}. Working session has ${agent.session.expires === null ? "no end" : left(view, agent.session.expires)}`
      : label;
    shown.push({ agent, text, tone });
  }
  const order: Tone[] = ["active", "danger", "warn", "unknown", "neutral"];
  shown.sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone) || a.agent.name.localeCompare(b.agent.name));
  return { shown, available };
}

export function machinesText(view: WorkspaceView) {
  const paired = view.machines.filter(machine => machine.trust === "paired");
  const names = (state: boolean | null) => paired.filter(machine => machine.connected === state).map(machine => machine.name);
  const off = names(false);
  const silent = names(null);
  // The others are left out of "all", so say why.
  const undecided = view.machines.filter(identityOpen).map(machine => machine.name);
  return [
    ...!paired.length ? ["No machine is paired."] : off.length || silent.length ? []
      : [paired.length === 1 ? "The paired machine is connected." : `All ${spoken(paired.length)} paired machines are connected.`],
    ...off.length ? [`${list(off)} ${off.length === 1 ? "is" : "are"} offline.`] : [],
    ...silent.length ? [`The connection of ${list(silent)} is not known.`] : [],
    ...undecided.length ? [`${list(undecided)} ${undecided.length === 1 ? "needs" : "need"} your decision.`] : []
  ].join(" ");
}

export function results(view: WorkspaceView) {
  const newest = (tasks: TaskView[]) => tasks.sort((a, b) => b.changedAt - a.changedAt || a.id.localeCompare(b.id));
  const closed = (phase: TaskView["phase"]) => view.tasks.filter(task => task.phase === phase);
  const cancelled = closed("cancelled").length;
  const replaced = closed("superseded").length;
  return {
    done: newest(closed("completed")),
    // Failures are in the first group. These two ask nothing.
    also: list([...cancelled ? [`${spoken(cancelled)} cancelled`] : [], ...replaced ? [`${spoken(replaced)} replaced`] : []])
  };
}
