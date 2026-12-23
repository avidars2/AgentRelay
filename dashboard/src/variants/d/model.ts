// What the briefing derives from one view and the recorded activity after the
// mark. No React here. Nothing is guessed: an absent fact stays absent.
import type { HistoryEntry, Section, TaskView, WorkspaceView } from "../../contracts";
import { kindText } from "../../features/history/entry";
import type { Alert } from "../../features/notifications/alerts";
import { columnOf } from "../../features/tasks/model";
import { clock, isOpen } from "../../shared/format";

const minute = 60_000, hour = 60 * minute, day = 24 * hour;
// One arrow key moves the mark by the step of the chosen span.
export const spans = [
  { ms: 2 * hour, step: minute, label: "2 hours" }, { ms: 6 * hour, step: 2 * minute, label: "6 hours" },
  { ms: 12 * hour, step: 5 * minute, label: "12 hours" }, { ms: day, step: 10 * minute, label: "24 hours" },
  { ms: 3 * day, step: 30 * minute, label: "3 days" }, { ms: 7 * day, step: hour, label: "7 days" },
  { ms: 30 * day, step: 4 * hour, label: "30 days" }
] as const;
const longest = spans.at(-1)!;
const fallback = 12 * hour;

// Where the operator left off. `reason` says how the place was chosen, so the
// page never claims to know when the operator was really away.
export type Mark = {
  at: number;
  span: number;
  reason: "action" | "none" | "moved";
  // Where it was before "Caught up", so that one click can be taken back.
  before: number | null;
};
// The smallest tape that shows the mark with some room before it.
export const spanFor = (age: number) => (spans.find(item => age <= item.ms * .8) ?? longest).ms;

// Time goes on while the mark stays, so the chosen span can become too short.
export const tapeSpan = (mark: Mark, now: number) =>
  spans.find(item => item.ms >= Math.max(mark.span, now - mark.at)) ?? longest;

export function firstMark(entries: HistoryEntry[], now: number): Mark {
  const mine = entries.find(entry => entry.actor === "operator" && now - entry.at <= longest.ms);
  const at = mine?.at ?? now - fallback;
  return { at, span: spanFor(now - at), reason: mine ? "action" : "none", before: null };
}

const date = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
// A bare clock time is only clear for the current day.
export const when = (now: number, at: number) => date(at) === date(now) ? clock(at) : `${date(at)}, ${clock(at)}`;
export const count = (total: number, one: string, more = one + "s") => `${total} ${total === 1 ? one : more}`;

// "Started → Progress ×3 → Interrupted", oldest first, in recorded words.
export function trail(entries: HistoryEntry[]) {
  const steps: { text: string; times: number }[] = [];
  for (const entry of entries.toReversed()) {
    // The kind of a task entry starts with its category, which is plain here.
    const text = kindText(entry).split(" · ").at(-1)!;
    const last = steps.at(-1);
    if (last?.text === text) last.times++;
    else steps.push({ text, times: 1 });
  }
  return steps.map(step => step.times > 1 ? `${step.text} ×${step.times}` : step.text);
}

export type Strip = {
  key: string;
  tone: Alert["tone"];
  label: string;
  title: string;
  detail: string | null;
  at: number | null;
  // Open tasks that this strip speaks for, and what they have in common.
  shared: string;
  tasks: TaskView[];
  // Recorded after the mark, newest first.
  since: HistoryEntry[];
  target: { section: Section; selection: Alert["target"]["selection"] };
};
export type Change = { key: string; task: TaskView | null; title: string; entries: HistoryEntry[] };
export type Briefing = {
  waits: Strip[];
  unknown: Strip[];
  // Null when the recorded activity is not available.
  changes: Change[] | null;
  // Changes after the mark that belong to a strip in waits or unknown.
  shownAbove: number;
  // Open tasks that ask nothing and did not change after the mark.
  quiet: TaskView[];
};

const kinds: Record<HistoryEntry["category"], string> = {
  task: "Other task activity", authority: "Access and permissions", message: "Messages", device: "Machines"
};

export function brief(view: WorkspaceView, alerts: Alert[], since: HistoryEntry[] | null): Briefing {
  const open = view.tasks.filter(isOpen);
  const agent = (id: string | null) => view.agents.find(item => item.id === id);
  const about = (id: string | null | undefined) => id ? since?.filter(entry => entry.taskId === id) ?? [] : [];

  // The open tasks behind an alert about an agent or a machine.
  const behind = ({ kind, target: { selection } }: Alert) => {
    if (selection.task) return open.filter(task => task.id === selection.task);
    if (selection.machine) return open.filter(task => agent(task.owner)?.machine === selection.machine);
    if (!selection.agent) return [];
    if (kind === "quota") return open.filter(task => task.owner === selection.agent && task.hold === "blocked");
    return open.filter(task => task.owner === selection.agent ||
      (task.origin === selection.agent && task.pending === "inactive_grant"));
  };
  // A stop that nobody confirmed is an outcome that nobody knows.
  const stopping = ({ target }: Alert) => open.some(task => task.id === target.selection.task && task.phase === "cancelling");
  const strips = alerts.map((alert): Strip => ({
    key: alert.key, tone: stopping(alert) ? "unknown" : alert.tone, label: alert.label, title: alert.title, detail: alert.detail, at: alert.at,
    tasks: behind(alert), shared: alert.kind === "quota" ? "On hold" : "Open work", since: about(alert.target.selection.task), target: alert.target
  }));
  const forTask = (task: TaskView, tone: Strip["tone"], label: string, detail: string | null): Strip => ({
    key: `task:${task.id}`, tone, label, title: task.title, detail, at: task.changedAt, tasks: [task], shared: "",
    since: about(task.id), target: { section: "Tasks", selection: { task: task.id } }
  });
  const unknown = strips.filter(strip => strip.tone === "unknown");
  const waits = strips.filter(strip => strip.tone !== "unknown");
  const told = new Set(strips.flatMap(strip => strip.tasks.map(task => task.id)));
  const quiet: TaskView[] = [];
  for (const task of open) {
    if (told.has(task.id)) continue;
    const owner = agent(task.owner);
    const machine = view.machines.find(item => item.id === owner?.machine);
    if (columnOf(task) === "attention" || task.pending === "inactive_grant") {
      waits.push(forTask(task, "warn", "Held", task.evidence));
    } else if (task.phase === "running" && !(machine?.connected && owner?.state === "working")) {
      // "Working" is only as good as the last contact with the agent.
      unknown.push(forTask(task, "unknown", "Last reported as working",
        `${owner?.name ?? "Its owner"} is not confirmed to be working on it now.`));
    } else quiet.push(task);
  }
  const lost = view.messages.filter(message => message.sender !== "operator" &&
    message.deliveries.some(item => item.state === "unknown"));
  if (lost.length) {
    unknown.push({ key: "messages", tone: "unknown", label: "Delivery not known", at: lost.at(-1)!.at, tasks: [], shared: "", since: [],
      title: count(lost.length, "message") + " between agents", detail: "It is not known whether every recipient has it.",
      target: { section: "Messages", selection: { message: lost.at(-1)!.id } } });
  }
  const silent = view.agents.filter(item => item.state === "unknown");
  if (silent.length) {
    unknown.push({ key: "agents", tone: "unknown", label: "Status unknown", at: null, tasks: [], shared: "", since: [],
      title: silent.map(item => item.name).join(", "), detail: "No current status is reported. Silence is not a failure and not a success.",
      target: { section: "Agents", selection: { agent: silent[0]!.id } } });
  }

  if (!since) return { waits, unknown, changes: null, shownAbove: 0, quiet };
  const above = new Set([...waits, ...unknown].flatMap(strip => strip.target.selection.task ?? []));
  const groups = new Map<string, Change>();
  let shownAbove = 0;
  for (const entry of since) {
    if (entry.taskId !== null && above.has(entry.taskId)) { shownAbove++; continue; }
    const key = entry.taskId === null ? `kind:${entry.category}` : `task:${entry.taskId}`;
    const task = view.tasks.find(item => item.id === entry.taskId) ?? null;
    const group = groups.get(key) ?? { key, task, entries: [], title: entry.taskId === null ? kinds[entry.category]
      : task?.title ?? `Task ${entry.taskId}, not in the current view` };
    group.entries.push(entry);
    groups.set(key, group);
  }
  return { waits, unknown, changes: [...groups.values()], shownAbove, quiet: quiet.filter(task => !groups.has(`task:${task.id}`)) };
}
