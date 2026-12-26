// What the console derives from one workspace view. No React here.
import type { Agent, TaskView, WorkspaceView } from "../../contracts";
import { ago, isOpen, sessionLeft, taskStatus, type Tone } from "../../shared/format";
import { runs } from "../../shared/session-end";
import { count, directedWork, hierarchy, ownedWork, type Branch } from "../../features/agents/model";
import { deriveAlerts, type Alert } from "../../features/notifications/alerts";
import { pendingText, waitingOn } from "../../features/tasks/model";

// An attempt that may have had effects and that nobody can vouch for. It is
// never counted or listed as active work.
export const isUnsettled = (task: TaskView) => isOpen(task) && (task.phase === "uncertain" ||
  task.phase === "cancelling" || task.hold === "partial" ||
  (task.phase === "correction" && task.activeRevision !== null));

export type Needs = { first: Alert[]; unknown: Alert[]; stopped: Alert[]; held: Alert[] };
// The shared alert order, cut into four groups. Only a stop that is not
// confirmed moves up. It is settled the same way as an unknown outcome.
export function needs(view: WorkspaceView): Needs {
  const unsettled = new Set(view.tasks.filter(isUnsettled).map(task => task.id));
  const groups: Needs = { first: [], unknown: [], stopped: [], held: [] };
  for (const alert of deriveAlerts(view)) {
    const task = alert.target.section === "Tasks" ? alert.target.selection.task : null;
    const group = alert.kind === "uncertain" || (task && unsettled.has(task)) ? "unknown"
      : alert.kind === "conflict" ? "first" : alert.urgent ? "stopped" : "held";
    groups[group].push(alert);
  }
  return groups;
}

export type Live = { running: TaskView[]; waiting: TaskView[]; unsent: TaskView[] };
const byPriority = (a: TaskView, b: TaskView) => (a.priority ?? 4) - (b.priority ?? 4) || b.changedAt - a.changedAt;
export function live(view: WorkspaceView): Live {
  const open = view.tasks.filter(task => isOpen(task) && !isUnsettled(task)).sort(byPriority);
  const running = open.filter(task => task.phase === "running" && !task.hold);
  const unsent = open.filter(task => task.phase === "created" && !task.hold);
  return {
    running, unsent, waiting: open.filter(task => !running.includes(task) && !unsent.includes(task))
  };
}

const closedShown = 4;
// A failure still needs a decision, so it stands with the alerts instead.
export const lastClosed = (view: WorkspaceView) =>
  view.tasks.filter(task => !isOpen(task) && task.phase !== "failed").sort((a, b) => b.changedAt - a.changedAt).slice(0, closedShown);

const unstarted = ["created", "delivered", "accepted", "correction"];
// What a task waits for, most binding first.
export function waitsFor(view: WorkspaceView, task: TaskView): { label: string; tone: Tone } {
  const status = taskStatus(task);
  if (!isOpen(task) || task.hold) return status;
  if (task.pending) return { label: pendingText[task.pending], tone: "warn" };
  const required = unstarted.includes(task.phase) ? waitingOn(view, task) : [];
  if (required.length === 1) {
    const title = view.tasks.find(item => item.id === required[0])?.title ?? required[0];
    return { label: `After “${title}”`, tone: "neutral" };
  }
  return required.length ? { label: `After ${required.length} other tasks`, tone: "neutral" } : status;
}

export type Work = { title: string; note: string; tone: Tone; more: number };
// The one thing an agent is on now, and how much more it holds.
export function currentWork(view: WorkspaceView, agent: Agent): Work | null {
  const owned = ownedWork(view, agent.id).sort(byPriority);
  const task = owned.find(item => item.phase === "running" && !item.hold) ?? owned.find(isUnsettled) ?? owned[0];
  if (task) {
    const { label, tone } = taskStatus(task);
    const progress = task.phase !== "running" || task.hold ? ""
      : task.progress === null ? ", progress not reported" : ` ${task.progress}%`;
    return { title: task.title, tone, note: label + progress, more: owned.length - 1 };
  }
  const directed = directedWork(view, agent.id).length;
  return directed ? { title: `Directs ${count(directed, "open task")}`, note: "Owns none itself", tone: "neutral", more: 0 } : null;
}

export const sessionLine = (view: WorkspaceView, { session }: Agent) => !session ? "No working session"
  : !runs(session.expires, view.now) ? `Ended ${ago(view, session.expires)}` : sessionLeft(view, session.expires);

// One line of the hierarchy. rails says, per level below the top, whether the
// line of that branch still runs past this row.
export type Link = { agent: Agent; boss: Agent | null; level: number; position: number; siblings: number; rails: boolean[] };
export function chain(view: WorkspaceView): Link[] {
  const walk = (branches: Branch[], boss: Agent | null, above: boolean[]): Link[] => branches.flatMap((branch, index) => {
    const rails = boss ? [...above, index < branches.length - 1] : [];
    return [
      { agent: branch.agent, boss, level: rails.length + 1, position: index + 1, siblings: branches.length, rails },
      ...walk(branch.reports, branch.agent, rails)
    ];
  });
  return walk(hierarchy(view), null, []);
}
