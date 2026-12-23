// What the briefing derives from one view and the recorded activity after the
// mark. No React here. Nothing is guessed: an absent fact stays absent.
import type { HistoryEntry, Section, TaskView, WorkspaceView } from "../../contracts";
import { kindText } from "../../features/history/entry";
import type { Alert } from "../../features/notifications/alerts";
import { pendingText } from "../../features/tasks/model";
import { ago, clock, isOpen } from "../../shared/format";
import { words } from "./words";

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
  // The newest entry when the first mark was chosen. Later actions are news.
  opened: string | null;
  // The newest entry before the mark. Things can happen at the same clock
  // time, and only the order of the record tells those apart.
  seen: string | null;
  // The items on the page when the mark was put at now. See stamp().
  known: string[] | null;
  // The mark before "Caught up", so that one click can be taken back.
  before: Pick<Mark, "at" | "seen"> | null;
};
// The smallest tape that shows the mark with some room before it.
export const spanFor = (age: number) => (spans.find(item => age <= item.ms * .8) ?? longest).ms;

// Time goes on while the mark stays, so the chosen span can become too short.
export const tapeSpan = (mark: Mark, now: number) =>
  spans.find(item => item.ms >= Math.max(mark.span, now - mark.at)) ?? longest;

export function firstMark(entries: HistoryEntry[], now: number): Mark {
  const mine = entries.find(entry => isMine(entry) && entry.at <= now && now - entry.at <= longest.ms);
  const at = mine?.at ?? now - fallback;
  return { at, span: spanFor(now - at), reason: mine ? "action" : "none", opened: entries[0]?.id ?? null, seen: mine?.id ?? null,
    known: null, before: null };
}
export const isMine = (entry: HistoryEntry) => entry.actor === "operator";

// An action from before the page was opened can still arrive with a later page.
export function chooseAgain(mark: Mark, entries: HistoryEntry[], now: number): Mark | null {
  const start = mark.opened === null ? -1 : entries.findIndex(entry => entry.id === mark.opened);
  if (mark.reason !== "none" || start < 0) return null;
  const found = firstMark(entries.slice(start), now);
  return found.reason === "action" ? found : null;
}

// Newest first, in the order of the record. An entry that arrived late can have
// an earlier time than the mark, and is then not after it. An entry without a
// readable time is after the mark only when it follows the entry at the mark.
export function after(mark: Mark, entries: HistoryEntry[]) {
  const seen = mark.seen === null ? -1 : entries.findIndex(entry => entry.id === mark.seen);
  return seen < 0 ? entries.filter(entry => isTime(entry.at) && entry.at > mark.at)
    : entries.slice(0, seen).filter(entry => isTime(entry.at) ? entry.at >= mark.at : entries[seen]!.at === mark.at);
}
// Whether the loaded entries reach back to the mark.
export const reaches = (mark: Mark, entries: HistoryEntry[]) =>
  entries.some(entry => entry.id === mark.seen || entry.at < mark.at);

// A time from the service that is no date must not take the page down.
export const isTime = (at: number) => !Number.isNaN(new Date(at).getTime());
const date = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
// A bare clock time is only clear for the current day.
export const when = (now: number, at: number) => !isTime(at) ? words.timeNotKnown
  : date(at) === date(now) ? clock(at) : `${date(at)}, ${clock(at)}`;
// "5 min ago" is only true while the view is current. Otherwise the time is given.
export const age = (view: WorkspaceView, at: number, current: boolean) =>
  current && isTime(at) && at <= view.now ? ago(view, at) : when(view.now, at);
// The newest time in the view itself. The view arrived no earlier than this.
export const newestTime = (view: WorkspaceView) => {
  const times = [...view.tasks.map(task => task.changedAt), ...view.messages.map(message => message.at),
    ...view.approvals.map(approval => approval.requestedAt), ...view.machines.map(machine => machine.lastContact ?? NaN)]
    .filter(at => isTime(at) && at <= view.now);
  return times.length ? Math.max(...times) : view.now;
};
// The clock of a view that can be from another day.
export const viewTime = (at: number) => isTime(at) ? `${date(at)}, ${clock(at)}` : words.timeNotKnown;
// The newest thing that the view itself shows about a task.
export const newestOf = (view: WorkspaceView, task: TaskView) => Math.max(...[task.changedAt,
  ...view.messages.filter(message => message.taskId === task.id).map(message => message.at)].filter(isTime));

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
  // What `at` is: a time of the item, or only a time that belongs to it.
  time: "own" | "change" | "sent" | "contact";
  // The item did not arise later than `at`, so it can be before the mark.
  dated: boolean;
  // Null when the view does not say on which side of the mark it belongs.
  // "new" was not on the page when the mark was put at now.
  side: "since" | "before" | "new" | null;
  // News for the operator. Null as for `side`.
  fresh: boolean | null;
  // Open tasks that only this strip speaks for.
  tasks: TaskView[];
  // What those tasks have in common, and how many more have their own strip.
  shared: "work" | "hold";
  elsewhere: number;
  // Recorded about it after the mark, newest first.
  since: HistoryEntry[];
  target: { section: Section; selection: Alert["target"]["selection"] };
};
// `entries` is empty when the view shows a change that is not loaded.
export type Change = { key: string; task: TaskView | null; title: string; entries: HistoryEntry[]; at: number };
// Why the loaded activity can miss a change after the mark. Null when it cannot.
export type Gap = "missing" | "old" | "loading" | "short" | "unreadable" | null;
// A time that cannot be compared is on no known side of the mark.
export const unreadable = (view: WorkspaceView, entries: HistoryEntry[]) => entries.some(entry => !isTime(entry.at)) ||
  view.messages.some(message => !isTime(message.at)) || view.tasks.some(task => !isTime(task.changedAt));
export const gapText: Record<Exclude<Gap, "missing" | null>, string> = {
  old: words.gapOld, loading: words.gapLoading, short: words.gapShort, unreadable: words.gapUnreadable
};
export type Reading = { mark: Mark | null; since: HistoryEntry[] | null; gap: Gap };
export type Briefing = {
  waits: Strip[];
  unknown: Strip[];
  // Null when the recorded activity is not available.
  changes: Change[] | null;
  // Entries after the mark that are shown with a strip in waits or unknown.
  shownAbove: number;
  // The other open tasks. `unchanged` when the loaded activity proves that
  // nothing was recorded about them after the mark.
  rest: TaskView[];
  unchanged: boolean;
};

const kinds: Record<HistoryEntry["category"], string> = {
  task: words.kindTask, authority: words.kindAuthority, message: words.kindMessage, device: words.kindDevice
};
// Changes when the item does, also within one tick of the clock.
export const stamp = ({ key, target, tasks }: Strip) =>
  target.selection.task ? `${key} ${tasks.map(task => task.version).join()}` : key;

type Draft = Omit<Strip, "time" | "dated" | "side" | "fresh" | "tasks" | "elsewhere" | "since">;

// What the time of an item is, by the start of its key. The
// view does not say when a delivery was lost, a contact broke, or a session or
// policy began to hold a task that did not change itself.
const times: Record<string, { time: Strip["time"]; dated: boolean }> = {
  conflict: { time: "change", dated: true }, uncertain: { time: "change", dated: true }, failure: { time: "change", dated: true },
  stopping: { time: "change", dated: true }, blocked: { time: "change", dated: true },
  profile: { time: "change", dated: false }, task: { time: "change", dated: false },
  // Work can need approval again after a change of policy, with an older time.
  approval: { time: "own", dated: false },
  delivery: { time: "sent", dated: false }, message: { time: "sent", dated: false }, offline: { time: "contact", dated: false }
};
const timeOf = (key: string) => times[key.slice(0, key.indexOf(":"))] ?? { time: "own" as const, dated: true };

// On which side of the mark an item is, as far as the view and the record tell.
function sideOf(strip: Strip, { at: marked, known }: Mark, gap: Gap): Strip["side"] {
  const { key, at, time, dated, since, target: { selection } } = strip;
  const here = !known || known.some(item => item === key || item.startsWith(`${key} `));
  if (at === null || !isTime(at)) return here ? null : "new";
  if (at > marked) return "since";
  // At the same clock time only the order of the record decides.
  if (at === marked && since.some(entry => time === "change" ? entry.category === "task"
    : time === "sent" && entry.id === selection.message)) return "since";
  if (!here) return "new";
  const settled = at < marked || !!known?.includes(stamp(strip)) || (gap === null && !since.length);
  return dated && settled ? "before" : null;
}

export function brief(view: WorkspaceView, alerts: Alert[], { mark, since, gap }: Reading): Briefing {
  const open = view.tasks.filter(isOpen);
  const agent = (id: string | null) => view.agents.find(item => item.id === id);
  const taskOf = (id: string | null | undefined) => open.find(task => task.id === id);

  const drafts = alerts.map((alert): Draft => ({
    key: alert.key, label: alert.label, title: alert.title, detail: alert.detail, target: alert.target,
    at: alert.at ?? view.messages.find(item => item.id === alert.target.selection.message)?.at ?? null,
    // A stop that nobody confirmed is an outcome that nobody knows.
    tone: taskOf(alert.target.selection.task)?.phase === "cancelling" ? "unknown" : alert.tone,
    shared: alert.kind === "quota" ? "hold" : "work"
  }));
  const holdsWork = (id: string) => view.machines.find(machine => machine.id === id)?.trust === "changed" &&
    !alerts.some(alert => alert.key === `offline:${id}`);
  // The open tasks behind an item about an agent or a machine.
  const behind = ({ key, target: { selection } }: Draft) =>
    // The work of an approved machine belongs to it only while it is offline.
    key.startsWith("identity:") && !holdsWork(selection.machine!) ? []
    : selection.machine ? open.filter(task => agent(task.owner)?.machine === selection.machine)
    : !selection.agent || key.startsWith("silent:") ? []
    : key.startsWith("quota:") ? open.filter(task => task.owner === selection.agent && task.hold === "blocked")
    : open.filter(task => task.owner === selection.agent ||
      (task.origin === selection.agent && task.pending === "inactive_grant"));

  // A task has its own strip, or belongs to the first item that speaks for it.
  const own = new Set(drafts.flatMap(draft => draft.target.selection.task ?? []));
  const told = new Set(drafts.flatMap(draft => behind(draft).map(task => task.id)));
  const forTask = (task: TaskView, tone: Strip["tone"], label: string, detail: string | null) => {
    own.add(task.id);
    drafts.push({ key: `task:${task.id}`, tone, label, title: task.title, detail, at: task.changedAt, shared: "work",
      target: { section: "Tasks", selection: { task: task.id } } });
  };
  for (const task of open) {
    if (own.has(task.id)) continue;
    const owner = agent(task.owner);
    const machine = view.machines.find(item => item.id === owner?.machine);
    if (task.phase === "running" && !task.hold && !(machine?.connected && owner?.state === "working")) {
      // "Working" is only as good as the last contact with the agent.
      forTask(task, "unknown", words.lastWorking, words.lastWorkingWhy(owner?.name ?? null));
    } else if (!told.has(task.id) && task.pending) {
      // Every hold and unsettled attempt has an alert. The evidence of a task
      // can be about something older, so it is not the reason here.
      forTask(task, "warn", pendingText[task.pending], null);
    }
  }
  for (const message of view.messages) {
    const lost = message.deliveries.filter(item => item.state === "unknown").map(item => agent(item.agent)?.name ?? item.agent);
    if (message.sender === "operator" || !lost.length) continue;
    drafts.push({ key: `message:${message.id}`, tone: "unknown", label: words.delivery, at: message.at, shared: "work",
      title: words.deliveryFromTo(agent(message.sender)?.name ?? message.sender, lost.join(", ")),
      detail: words.deliveryWhy(lost),
      target: { section: "Messages", selection: { message: message.id } } });
  }
  for (const silent of view.agents.filter(item => item.state === "unknown")) {
    drafts.push({ key: `silent:${silent.id}`, tone: "unknown", label: words.silent, at: null, shared: "work",
      title: silent.name, detail: words.silentWhy,
      target: { section: "Agents", selection: { agent: silent.id } } });
  }

  // What the view shows about the work of an agent or a machine that is away.
  const assigned = ({ key, target: { selection } }: Draft) => {
    if (!/^(offline|unresponsive|session):/.test(key)) return null;
    const agents = view.agents.filter(item => selection.machine ? item.machine === selection.machine : item.id === selection.agent);
    const owners = agents.filter(item => open.some(task => task.owner === item.id));
    const owned = open.filter(task => owners.some(item => item.id === task.owner)).length;
    const directed = selection.machine ? 0 : open.filter(task => task.origin === selection.agent && task.owner !== selection.agent).length;
    return [owned && words.assigned(owned, owners.map(item => item.name).join(", ")), directed && words.directs(directed)].filter(Boolean).join(" ");
  };

  const taken = new Set(own);
  // An open warning tells when it began, not when the approval was lost as well.
  const approved = (id: string | null | undefined) => view.machines.find(machine => machine.id === id)?.trust === "paired";
  const strips = drafts.map((draft): Strip => {
    const { task } = draft.target.selection;
    const all = task ? open.filter(item => item.id === task) : behind(draft);
    const tasks = task ? all : all.filter(item => !taken.has(item.id));
    for (const item of tasks) taken.add(item.id);
    return { ...draft, detail: assigned(draft) ?? draft.detail, tasks, ...timeOf(draft.key), elsewhere: all.length - tasks.length, since: [],
      side: null, fresh: null, ...draft.key.startsWith("identity:") && { dated: approved(draft.target.selection.machine) } };
  });

  // Each entry is listed once: with the items of its task, or as a change. A
  // message item shows its own entry as well. An entry names a machine or an
  // agent in words only, so it is never matched to one.
  const groups = new Map<string, Change>();
  let shownAbove = 0;
  for (const entry of since ?? []) {
    // A message and its entry have the same id.
    const told = strips.filter(strip => entry.category === "message" && strip.target.selection.message === entry.id);
    const direct = strips.filter(strip => strip.target.selection.task === entry.taskId && entry.taskId !== null);
    const above = direct.length ? direct : strips.filter(strip => strip.tasks.some(task => task.id === entry.taskId));
    for (const strip of new Set([...told, ...above])) strip.since.push(entry);
    if (above.length || (told.length && entry.taskId === null)) { shownAbove++; continue; }
    const key = entry.taskId === null ? `kind:${entry.category}` : `task:${entry.taskId}`;
    const task = view.tasks.find(item => item.id === entry.taskId) ?? null;
    const group = groups.get(key) ?? { key, task, entries: [], at: entry.at, title: entry.taskId === null ? kinds[entry.category]
      : task?.title ?? words.goneTask(entry.taskId) };
    group.entries.push(entry);
    groups.set(key, group);
  }

  for (const strip of strips) {
    strip.side = mark && sideOf(strip, mark, gap);
    strip.fresh = strip.side && strip.side !== "before";
  }

  const rest: TaskView[] = [];
  for (const task of open) {
    if (taken.has(task.id) || groups.has(`task:${task.id}`)) continue;
    // The view can show something newer that no loaded entry tells about.
    const newest = newestOf(view, task);
    if (mark && since && newest > mark.at) groups.set(`task:${task.id}`, { key: `task:${task.id}`, task, title: task.title, entries: [], at: newest });
    else rest.push(task);
  }
  return {
    waits: strips.filter(strip => strip.tone !== "unknown"), unknown: strips.filter(strip => strip.tone === "unknown"),
    changes: since && [...groups.values()], shownAbove, rest,
    unchanged: mark !== null && since !== null && gap === null && view.omitted.tasks + view.omitted.messages === 0
  };
}
