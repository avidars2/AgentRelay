// Every count, time and name that the page prints, against values worked out
// here from the view and the record alone. Nothing of ./model or ./mark is
// used, so a wrong number or a label on the wrong row cannot agree with itself.
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { scenarios, type Connection, type HistoryEntry, type TaskView, type WorkspaceSource, type WorkspaceView } from "../../contracts";
import { seed } from "../../fixtures";
import { kindText } from "../../features/history/entry";
import { deriveAlerts } from "../../features/notifications/alerts";
import { agentStatus, isOpen } from "../../shared/format";
import type { Workspace } from "../../shared/workspace";
import { App } from "../../shell/app";

// Only to select something without knowing how the shared sections do it.
const page = vi.hoisted(() => ({ go: null as Workspace["go"] | null }));
vi.mock("./mark", async load => {
  const { useWorkspace } = await import("../../shared/workspace");
  const mark = await load<typeof import("./mark")>();
  return { ...mark, useMark: () => { page.go = useWorkspace().go; return mark.useMark(); } };
});

const minute = 60_000, hour = 60 * minute, day = 24 * hour;
afterEach(cleanup);

// Time in words
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
const clock = (at: number) => new Date(at).toTimeString().slice(0, 5);
const dated = (at: number) => `${new Date(at).getDate()} ${months[new Date(at).getMonth()]}, ${clock(at)}`;
const moment = (now: number, at: number) => new Date(at).toDateString() === new Date(now).toDateString() ? clock(at) : dated(at);
function ago(now: number, at: number) {
  if (now - at < minute) return "just now";
  const minutes = Math.round((now - at) / minute);
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 600 && minutes % 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`;
  return minutes < 48 * 60 ? `${Math.floor(minutes / 60)} h ago` : `${Math.floor(minutes / 1440)} days ago`;
}
const some = (total: number, one: string, more: string) => `${total} ${total === 1 ? one : more}`;

type Known = Map<string, string>;
type Truth = {
  view: WorkspaceView;
  // The whole record, and the part that the page was given. Newest first.
  record: HistoryEntry[]; given: Set<string>;
  online: boolean;
  mark: { at: number; seen: string | null; known: Known | null; back: number | null; chosen: "action" | "none" | "moved" };
};
type Item = { key: string; version: string; unknown: boolean; label: string; title: string; detail: string | null;
  at: number | null; says: string; proves: boolean; covers: TaskView[]; own: string | null; message: string | null; hold: boolean };

// What must wait or be not known, one item for each cause in the view.
function items(view: WorkspaceView): Item[] {
  const open = view.tasks.filter(isOpen);
  const name = (id: string | null) => view.agents.find(agent => agent.id === id)?.name ?? id ?? "";
  const place = (id: string | null) => view.agents.find(agent => agent.id === id)?.machine ?? null;
  const versionOf = (id: string | null) => String(view.tasks.find(task => task.id === id)?.version ?? "");
  const plain = { version: "", detail: null, at: null, says: "", proves: false, covers: [], own: null, message: null, hold: false };
  const list: Item[] = deriveAlerts(view).map(alert => {
    const [cause, id] = [alert.key.split(":")[0]!, alert.key.split(":")[1]!];
    const item: Item = { ...plain, key: alert.key, unknown: alert.tone === "unknown" || cause === "stopping", label: alert.label, title: alert.title, detail: alert.detail };
    if (cause === "approval") return { ...item, own: id, version: versionOf(id), at: view.approvals.find(row => row.taskId === id)!.requestedAt };
    if (cause === "question") return { ...item, at: view.transferQuestions!.find(row => row.id === id)!.askedAt, proves: true };
    if (cause === "transfer") return { ...item, at: view.transfers!.find(row => `${row.machine} ${row.id}` === id)!.movedAt, proves: true };
    if (cause === "unnamed") return { ...item, at: view.received!.unnamed.find(row => row.id === id)!.at, proves: true };
    if (cause === "delivery") return { ...item, message: id, at: view.messages.find(row => row.id === id)!.at, says: "Sent " };
    if (cause === "identity") {
      const machine = view.machines.find(row => row.id === id)!;
      const away = !machine.connected && machine.identityWarning && open.some(task => task.owner && place(task.owner) === id);
      return { ...item, at: machine.identityWarning?.firstAt ?? null, proves: machine.trust === "paired",
        covers: machine.trust === "changed" && !away ? open.filter(task => task.owner && place(task.owner) === id) : [] };
    }
    if (cause === "quota") return { ...item, hold: true, covers: open.filter(task => task.owner === id && task.hold === "blocked") };
    if (cause === "offline" || cause === "session" || cause === "unresponsive") {
      const owned = open.filter(task => task.owner && (cause === "offline" ? place(task.owner) : task.owner) === id);
      const owners = view.agents.filter(agent => owned.some(task => task.owner === agent.id)).map(agent => agent.name);
      const directed = cause === "offline" ? [] : open.filter(task => task.origin === id && task.owner !== id);
      return { ...item, covers: open.filter(task => owned.includes(task) || (directed.includes(task) && task.pending === "inactive_grant")),
        detail: [...owned.length ? [`${some(owned.length, "open task is", "open tasks are")} assigned to ${owners.join(", ")}.`] : [],
          ...directed.length ? [`It directs ${some(directed.length, "open task", "open tasks")}.`] : []].join(" "),
        ...cause === "offline" ? { at: view.machines.find(row => row.id === id)!.lastContact, says: "Last contact " }
          : cause === "session" ? { at: view.agents.find(row => row.id === id)!.session?.expires ?? null, proves: true } : {} };
    }
    return { ...item, own: id, version: versionOf(id), at: view.tasks.find(row => row.id === id)!.changedAt, says: "Last change ", proves: cause !== "profile" };
  });
  const spoken = new Set(list.flatMap(item => item.covers.map(task => task.id)));
  const alerted = new Set(list.map(item => item.own));
  const words = { assignment_approval: "Assignment needs your approval", work_approval: "Work needs your approval", human_check: "Result needs your check",
    profile_required: "No profile for this work", inactive_grant: "A working session has ended" };
  for (const task of open.filter(row => !alerted.has(row.id))) {
    const owner = view.agents.find(agent => agent.id === task.owner);
    const sure = owner?.state === "working" && view.machines.some(machine => machine.id === owner.machine && machine.connected);
    const item = { ...plain, key: `task:${task.id}`, own: task.id, version: String(task.version), title: task.title, at: task.changedAt, says: "Last change " };
    if (task.phase === "running" && !task.hold && !sure) {
      list.push({ ...item, unknown: true, label: "Last reported as working", detail: `${owner?.name ?? "Its owner"} is not confirmed to be working on it now.` });
    } else if (task.pending && !spoken.has(task.id)) list.push({ ...item, unknown: false, label: words[task.pending] });
  }
  for (const message of view.messages.filter(row => row.sender !== "operator")) {
    const lost = message.deliveries.filter(row => row.state === "unknown").map(row => name(row.agent));
    if (lost.length) list.push({ ...plain, key: `message:${message.id}`, message: message.id, unknown: true, label: "Delivery not known", at: message.at, says: "Sent ",
      title: `${name(message.sender)} to ${lost.join(", ")}`, detail: `It is not known whether the message reached ${lost.length === 1 ? lost[0] : "them"}.` });
  }
  for (const agent of view.agents.filter(row => row.state === "unknown")) {
    list.push({ ...plain, key: `silent:${agent.id}`, unknown: true, label: "Status unknown", title: agent.name, detail: "No current status is reported." });
  }
  return list;
}

function steps(entries: HistoryEntry[]) {
  const names = entries.map(entry => kindText(entry).split(" · ").at(-1)!).reverse();
  const starts = names.flatMap((name, index) => name === names[index - 1] ? [] : index);
  const parts = starts.map((start, index) => {
    const times = (starts[index + 1] ?? names.length) - start;
    return names[start]! + (times > 1 ? ` ×${times}` : "");
  });
  return parts.length > 5 ? [`${parts.length - 5} earlier`, ...parts.slice(-5)] : parts;
}

// The page as it has to read, part by part.
function expected({ view, record, given, online, mark }: Truth) {
  const { now } = view;
  const loaded = record.filter(entry => given.has(entry.id));
  const seen = record.findIndex(entry => entry.id === mark.seen);
  const isAfter = (entry: HistoryEntry) => seen < 0 ? entry.at > mark.at : record.indexOf(entry) < seen && entry.at >= mark.at;
  const later = loaded.filter(isAfter);
  const whole = online && (loaded.length === record.length || loaded.some(entry => entry.id === mark.seen || entry.at < mark.at));
  const least = whole ? "" : "at least ";
  const time = (at: number) => online && at <= now ? ago(now, at) : moment(now, at);
  const name = (id: string | null) => id === "operator" ? "You" : id === "service" ? "Service"
    : view.agents.find(agent => agent.id === id)?.name ?? view.machines.find(machine => machine.id === id)?.name ?? id ?? "Nobody";
  const open = view.tasks.filter(isOpen);

  const list = items(view);
  const owned = new Set(list.map(item => item.own));
  const taken = new Set<string>();
  const rows = list.map(item => {
    const tasks = item.own ? open.filter(task => task.id === item.own)
      : item.covers.filter(task => !owned.has(task.id) && !taken.has(task.id));
    if (!item.own) for (const task of tasks) taken.add(task.id);
    const elsewhere = item.own ? 0 : item.covers.length - tasks.length;
    const about = later.filter(entry => (item.message && entry.category === "message" && entry.id === item.message) ||
      (entry.taskId !== null && (item.own ? entry.taskId === item.own : !owned.has(entry.taskId) && tasks.some(task => task.id === entry.taskId))));
    const fresh = mark.known !== null && !mark.known.has(item.key);
    const proven = about.some(entry => item.says === "Last change " ? entry.category === "task" : item.says === "Sent " && entry.id === item.message);
    const side = item.at !== null && (item.at > mark.at || (item.at === mark.at && proven)) ? "Since your mark"
      : fresh ? "New here since you set the mark"
      : item.at !== null && item.proves && (item.at < mark.at || mark.known?.get(item.key) === item.version || (whole && !about.length)) ? "Before your mark" : null;
    const others = item.own || !tasks.length ? null : `${item.hold ? "On hold" : "Open work"}: ${[...tasks.map(task => task.title),
      ...elsewhere ? [some(elsewhere, "more task listed separately", "more tasks listed separately")] : []].join(", ")}`;
    const trail = steps(about);
    return { unknown: item.unknown, side, about, row: [item.label, item.title,
      item.at === null ? "Time not reported" : item.says + time(item.at), side,
      ...[item.detail, others].filter(Boolean), trail.length && trail.join() !== item.label ? ["After your mark:", ...trail].join("|") : null] };
  });

  const above = new Set(rows.flatMap(row => row.about).filter(entry => entry.taskId === null || owned.has(entry.taskId) || taken.has(entry.taskId)));
  const free = later.filter(entry => !above.has(entry));
  const kinds = { task: "Other task activity", authority: "Access and permissions", message: "Messages", device: "Machines" };
  const groups = [...new Set(free.map(entry => entry.taskId ?? `kind ${entry.category}`))].map(key => {
    const entries = free.filter(entry => (entry.taskId ?? `kind ${entry.category}`) === key);
    const title = view.tasks.find(task => task.id === key)?.title ?? (entries[0]!.taskId ? `Task ${key}, not in this view` : kinds[entries[0]!.category]);
    return { key, row: [title, time(entries[0]!.at), steps(entries).join("|"), `Show ${some(entries.length, "entry", "entries")} for ${title}`,
      ...entries.map(entry => `${moment(now, entry.at)} ${name(entry.actor)} ${entry.summary.replace(new RegExp(`^${name(entry.actor)} `), "")}${entry.evidence ?? ""}`)] };
  });
  const listed = new Set([...owned, ...taken, ...groups.map(group => group.key)]);
  const newest = (task: TaskView) => Math.max(task.changedAt, ...view.messages.filter(message => message.taskId === task.id).map(message => message.at));
  const others = open.filter(task => !listed.has(task.id));
  const changes = [...groups.map(group => group.row), ...others.filter(task => newest(task) > mark.at).map(task => [task.title, time(newest(task))])];
  const place = (task: TaskView) => ["running", "verification", "other", "created"].indexOf(["running", "verification", "created"].includes(task.phase) ? task.phase : "other");
  const rest = others.filter(task => newest(task) <= mark.at).sort((a, b) => place(a) - place(b) || (a.priority ?? 4) - (b.priority ?? 4));
  const quiet = rest.slice(0, 7).map(task => {
    const waits = task.requires.filter(id => !view.tasks.some(row => row.id === id && row.phase === "completed")).length;
    const owner = view.agents.find(agent => agent.id === task.owner);
    return [task.title, task.owner ? name(task.owner) : "No owner",
      task.phase === "running" ? task.progress === null ? "Progress not reported" : `${task.progress}%`
        : task.phase === "verification" ? "Needs checking" : waits ? `${some(waits, "prerequisite", "prerequisites")} not reported as done`
        : task.phase === "created" ? "Not sent" : "Waiting to start",
      ...owner && !["waiting", "working"].includes(owner.state) ? [`Owner: ${agentStatus(owner).label.toLowerCase()}`] : [], ...task.overdue ? ["Overdue"] : []];
  });

  const waits = rows.filter(row => !row.unknown), unknown = rows.filter(row => row.unknown);
  const newer = changes.length > 0 || rows.some(row => row.side === "Since your mark");
  const appeared = rows.some(row => row.side?.startsWith("New"));
  const { tasks: leftTasks, messages: leftMessages } = view.omitted;
  const complete = whole && !leftTasks && !leftMessages;
  const why = whole ? "" : online ? "The loaded activity does not reach back past your mark, so earlier changes can be missing."
    : "The recorded activity is from an earlier load, so newer changes can be missing.";
  const paired = view.machines.filter(machine => machine.trust === "paired");
  const unsure = paired.filter(machine => machine.connected === null).length;
  const failed = view.messages.filter(message => message.sender !== "operator" && message.deliveries.some(row => row.state === "failed")).length;
  const states = [...new Set(view.agents.map(agent => agentStatus(agent).label))].map(label =>
    `${view.agents.filter(agent => agentStatus(agent).label === label).length} ${label.toLowerCase()}`);
  const mine = loaded.filter(entry => entry.actor === "operator");
  const text = (...parts: (string | false | null)[]) => parts.filter(Boolean).join(" ");
  return {
    page: {
      stale: online ? null : `This is the last view that arrived, from ${dated(now)}. What happened after it is not known.`,
      headline: text(waits.length ? `${some(waits.length, online ? "thing waits" : "thing waited", online ? "things wait" : "things waited")} for you.` : "Nothing is listed as waiting for you.",
        unknown.length > 0 && `${some(unknown.length, online ? "thing is" : "thing was", online ? "things are" : "things were")} not known.`),
      since: text(`Since ${moment(now, mark.at)},`, later.length ? `${least}${some(later.length, "change was", "changes were")} recorded in ${view.name}.`
        : whole ? `nothing was recorded in ${view.name}.` : `no change is loaded for ${view.name}.`,
      !later.length && newer && "The lists below show something newer that has no entry here.",
      !later.length && !newer && appeared && "The lists below show something that was not here when you set the mark.", why),
      left: leftTasks + leftMessages ? `This view leaves out ${some(leftTasks, "older task", "older tasks")} and ${some(leftMessages, "message", "messages")}, so the counts here do not cover them. Look for them in History.` : null,
      set: mark.chosen === "moved" ? "Set by you. Reloading the page forgets it."
        : mark.chosen === "none" ? `No action of yours is ${whole && loaded.length === record.length ? "recorded" : "in the loaded activity"}. The mark started 12 hours back. Move it to when you left.`
        : `Set to this recorded action of yours: ${record.find(entry => entry.id === mark.seen)?.summary} Move it if you left later.`,
      flag: moment(now, mark.at),
      position: `${moment(now, mark.at)}, ${online ? `${ago(now, mark.at)}, ` : ""}${least}${some(later.length, "change", "changes")} recorded since`,
      end: `${moment(now, now)}, time of this view`,
      back: mark.back === null ? null : `Back to ${moment(now, mark.back)}`,
      short: online && !whole ? `Only the newest ${some(loaded.length, "entry", "entries")} are loaded. History can load more.` : null,
      actions: mine.length ? mine.slice(0, 8).map(entry => `${moment(now, entry.at)} · ${entry.summary}`)
        : [whole && loaded.length === record.length ? "None recorded" : "None in the loaded activity"],
      titles: [`Waits for you ${waits.length}`, `Not known ${unknown.length}`, `Changed since your mark ${least}${changes.length}`,
        `${complete ? "Nothing new" : "Other open work"} ${rest.length}`, online ? "The workspace now" : "The workspace in the last view"],
      waits: waits.map(row => row.row), unknown: unknown.map(row => row.row), changes, quiet,
      above: above.size ? `${some(above.size, "more change belongs", "more changes belong")} to items under “Waits for you” or “Not known”.` : null,
      more: rest.length > 7 ? some(rest.length - 7, "more open task", "more open tasks") : null,
      standing: ["Agents", states.join(", ") || "None", "Machines",
        `${paired.filter(machine => machine.connected).length} of ${paired.length} paired connected${unsure ? `, ${unsure} not known` : ""}`,
        ...failed ? ["Messages", `${some(failed, "message", "messages")} from agents with a failed delivery`] : []]
    },
    known: new Map(list.map(item => [item.key, item.version])) as Known,
    line: { since: `Since your mark at ${moment(now, mark.at)}: ${least}${some(later.length, "change", "changes")} recorded`,
      about: (kind: "Tasks" | "Agents", id: string) => {
        const found = later.filter(entry => kind === "Tasks" ? entry.taskId === id : entry.actor === id);
        const task = view.tasks.find(row => kind === "Tasks" && row.id === id);
        const title = `${kind === "Tasks" ? "on" : "by"} “${task?.title ?? name(id)}”`;
        return found.length ? `${least}${found.length} ${title}` : task && newest(task) > mark.at
          ? "The view shows a later change of this task or a later message about it. No entry for it is loaded."
          : `None ${whole ? "recorded" : "loaded"} ${title}`;
      } }
  };
}

// The same parts, as the page prints them.
const clean = (node: Element | null | undefined) => node ? node.textContent!.replace(/\s+/g, " ").trim() : null;
const all = (selector: string, root: Element | Document = document) => [...root.querySelectorAll(selector)];
const one = (selector: string, root: Element | Document = document) => clean(root.querySelector(selector));
const trailOf = (root: Element) => all(".d-trail > span", root).map(clean).join("|");
function printed() {
  const bays = all(".d-bay");
  const strips = (bay: Element) => all(".d-strip", bay).map(row => [one(".chip", row), one("h3", row), one(".d-strip-side > :first-child", row),
    one(".d-side", row), ...all(".d-strip-main > p", row).map(clean), row.querySelector(".d-strip-since") ? `${one(".d-strip-since > span", row)}|${trailOf(row)}` : null]);
  const menu = document.querySelector("[aria-label='Move the mark to one of your actions']")!;
  fireEvent.keyDown(menu, { key: "Enter" });
  // A line that cannot be chosen also says why, in an element of its own.
  const actions = all("[role=menuitem]").map(item => item.firstChild!.textContent);
  fireEvent.keyDown(document.querySelector(".menu")!, { key: "Escape" });
  const notes = all(".d-note").map(clean);
  const buttons = all(".d-brief .btn").map(clean);
  const input = document.querySelector(".d-track input")!;
  return {
    stale: one(".d-brief > .callout"), headline: one("h1"), since: one(".d-lede > p:not(.d-note)"), left: one(".d-lede > .d-note"),
    set: one(".d-tape-head > p"), flag: one(".d-flag"), position: input.getAttribute("aria-valuetext"), end: one(".d-scale > :last-child"),
    back: buttons.find(text => text!.startsWith("Back to")) ?? null, short: one(".d-tape > .d-note"), actions,
    titles: bays.map(bay => one("h2", bay)), waits: strips(bays[0]!), unknown: strips(bays[1]!),
    changes: all(".d-change").map(row => [one(".d-change-top > :first-child", row), one(".d-time", row),
      ...row.querySelector("summary") ? [trailOf(row.querySelector("summary")!), one("summary .sr-only", row), ...all(".d-lines li", row).map(line => `${one("time", line)} ${one("time + span", line)}`)] : []]),
    quiet: all(".d-quiet > li").map(row => [one(".d-link", row), one(":scope > span", row), ...all(":scope > div > *", row).map(clean)]),
    above: notes.find(text => /more changes? belong/.test(text!)) ?? null,
    more: buttons.find(text => /^\d+ more/.test(text!)) ?? null,
    standing: all(".d-facts > *").map(clean)
  };
}

function stage(view: WorkspaceView, record: HistoryEntry[], pageLimit: number) {
  const views = new Set<(view: WorkspaceView) => void>(), lines = new Set<(connection: Connection) => void>();
  const truth = { view, record, given: new Set<string>(), online: true };
  // What the page got last.
  let last = structuredClone(view);
  const source: WorkspaceSource = {
    snapshot: async () => last,
    subscribe: call => { views.add(call); return () => { views.delete(call); }; },
    watchConnection: call => { lines.add(call); call({ state: "online" }); return () => { lines.delete(call); }; },
    submit: async () => ({ status: "denied", code: "unavailable", message: "Not here." }),
    history: async ({ cursor, limit = 20 }) => {
      const start = cursor ? Number(cursor) : 0, end = start + Math.min(limit, pageLimit);
      const entries = truth.record.slice(start, end);
      // A new first page replaces what was loaded before.
      if (!cursor) truth.given.clear();
      for (const entry of entries) truth.given.add(entry.id);
      return { entries: structuredClone(entries), next: end < truth.record.length ? String(end) : null };
    },
    close: () => {}
  };
  return { source, truth,
    push(change: (view: WorkspaceView, add: (entry: Partial<HistoryEntry>) => void) => void) {
      truth.view = structuredClone(truth.view);
      truth.view.version++;
      const added: HistoryEntry[] = [];
      change(truth.view, entry => added.unshift({ id: `late-${truth.view.version}-${added.length}`, at: truth.view.now, actor: "service", category: "task", action: "progress",
        summary: "Reported progress.", taskId: null, revision: null, taskVersion: null, evidence: null, deliveries: null, important: false, ...entry }));
      truth.record = [...added, ...truth.record];
      last = structuredClone(truth.view);
      for (const call of views) call(last);
    },
    // The clock of the browser goes on between frames, with or without a connection.
    tick(ms: number) {
      // Like live/clock.ts, only the time differs from the view that arrived.
      last = { ...last, now: truth.view.now + ms };
      for (const call of views) call(last);
    },
    drop() {
      truth.online = false;
      for (const call of lines) call({ state: "offline", reason: "The service is stopped." });
    } };
}

// More of everything that the page counts.
function crowd(view: WorkspaceView) {
  const [first, second, third] = view.agents;
  view.frozen = true;
  view.omitted = { tasks: 3, messages: 1 };
  first!.state = "unknown";
  second!.state = "paused";
  third!.session!.expires = view.now - 50 * minute;
  view.machines.find(machine => !machine.host && machine.trust === "paired")!.connected = null;
  view.machines[0]!.identityWarning = { fingerprint: "5b07-fe19-d6a2", attempts: 2, firstAt: view.now - 3 * hour, lastAt: view.now - 2 * hour };
  const add = (id: string, more: Partial<TaskView>) => view.tasks.push({ ...structuredClone(view.tasks[0]!), id, title: `Task ${id}`, phase: "accepted", hold: null,
    pending: null, owner: null, origin: null, activeRevision: null, requires: [], evidence: null, overdue: false, progress: null, changedAt: view.now - 40 * day, ...more });
  for (let index = 0; index < 9; index++) add(`calm-${index}`, { priority: 1, overdue: index === 0, requires: index < 3 ? ["gone", "lost"].slice(index % 2) : [], owner: index === 4 ? second!.id : null });
  add("directed", { origin: third!.id, owner: second!.id, pending: "inactive_grant", changedAt: view.now - 90 * minute });
  add("unsure", { phase: "running", owner: first!.id, changedAt: view.now - 90 * minute });
  add("quiet-change", { changedAt: view.now - 20 * minute });
  for (const [index, state] of (["failed", "failed", "unknown", "unknown"] as const).entries()) {
    view.messages.push({ id: `sent-${index}`, sender: index % 2 ? "operator" : second!.id, kind: "message", to: { kind: "group", ids: [first!.id, third!.id] }, text: "Read this.",
      at: view.now - (index + 1) * 25 * minute, taskId: index === 0 ? "calm-5" : null, replyTo: null, ackRequested: false,
      deliveries: [first!, third!].map(agent => ({ agent: agent.id, state, reason: null })) });
  }
}

const settle = () => act(() => new Promise(done => setTimeout(done, 8)));
const cases = [
  { name: "as seeded", limit: 50, change: () => {} },
  { name: "short pages", limit: 2, change: () => {} },
  { name: "crowded", limit: 50, change: crowd }
];
for (const scenario of scenarios) {
  test.each(cases)(`${scenario}, $name: every number, time and name is the one in the view`, async ({ limit, change }) => {
    location.hash = "#/D/overview";
    const { view, history } = seed(scenario);
    change(view);
    const { source, truth, push, tick, drop } = stage(view, history.toReversed(), limit);
    let mark: Truth["mark"] = { at: 0, seen: null, known: null, back: null, chosen: "action" };
    const compare = async (at: string, lines = true) => {
      await settle();
      const want = expected({ ...truth, mark });
      expect(printed(), at).toEqual(want.page);
      // The tape: its length is a choice, and its start and its lines follow.
      const { now } = truth.view, start = now - Number(document.querySelector<HTMLSelectElement>(".d-span select")!.value);
      expect(start, at).toBeLessThanOrEqual(mark.at);
      expect(one(".d-scale > :first-child"), at).toBe(moment(now, start));
      expect(all(".d-tick"), at).toHaveLength(truth.record.filter(entry => truth.given.has(entry.id) && entry.at >= start && entry.at <= now).length);
      if (!lines) return;
      const about = [...truth.view.tasks.map(task => ["Tasks", task.id] as const), ...truth.view.agents.map(agent => ["Agents", agent.id] as const)];
      for (const [section, id] of about) {
        act(() => page.go!(section, section === "Tasks" ? { task: id } : { agent: id }));
        expect(clean(document.querySelector(".d-line > p")), at).toBe(want.line.since);
        expect(one(".d-line summary") ?? clean(all(".d-line > p")[1]), at).toBe(want.line.about(section, id));
      }
      act(() => page.go!("Overview", { task: null, agent: null }));
      await settle();
    };

    render(<App source={source} />);
    await settle();
    await settle();
    const first = truth.record.find(entry => entry.actor === "operator" && truth.given.has(entry.id));
    mark = first ? { ...mark, at: first.at, seen: first.id } : { ...mark, at: view.now - 12 * hour, chosen: "none" };
    await compare("the first mark");
    for (const back of [day * 7, 12 * hour, 4 * hour, 80 * minute, 24 * minute, 5 * minute]) {
      const span = [2 * hour, 6 * hour, 12 * hour, day, 3 * day, 7 * day].find(length => length >= back)!;
      const slider = () => document.querySelector<HTMLInputElement>(".d-track input")!;
      // The tape must reach the old and the new place.
      fireEvent.change(document.querySelector(".d-span select")!, { target: { value: String(30 * day) } });
      fireEvent.change(slider(), { target: { value: slider().max } });
      fireEvent.change(document.querySelector(".d-span select")!, { target: { value: String(span) } });
      const { min, max, step } = slider();
      const value = Math.min(Number(max), Number(min) + Math.round((view.now - back - Number(min)) / Number(step)) * Number(step));
      fireEvent.change(slider(), { target: { value: String(value) } });
      mark = { at: value, seen: null, known: null, back: null, chosen: "moved" };
      await compare(`${back / minute} minutes back`, back === 12 * hour || back === 24 * minute);
    }

    const caughtUp = all(".d-tape .btn").find(button => clean(button) === "Caught up")!;
    const whole = expected({ ...truth, mark });
    if (caughtUp.getAttribute("aria-disabled") !== "true") {
      fireEvent.click(caughtUp);
      mark = { at: truth.view.now, seen: truth.record[0]!.id, known: whole.known, back: mark.at, chosen: "moved" };
      await compare("caught up");
    } else {
      const { min, max } = document.querySelector<HTMLInputElement>(".d-track input")!;
      expect(Number(max)).toBeGreaterThan(Number(min));
      fireEvent.change(document.querySelector(".d-track input")!, { target: { value: max } });
      mark = { at: truth.view.now, seen: truth.record[0]!.id, known: whole.known, back: mark.at, chosen: "moved" };
      await compare("the end of the tape");
    }
    // No entry tells about these, and their times are older than the mark.
    push(view => {
      const agent = view.agents.at(-1)!, machine = view.machines.find(row => row.trust === "paired" && !row.identityWarning)!;
      agent.state = "unknown";
      machine.identityWarning = { fingerprint: "5b07-fe19-d6a2", attempts: 1, firstAt: view.now - 2 * hour, lastAt: view.now - 2 * hour };
    });
    await compare("something appeared");
    // Within the same tick of the clock, and then ten minutes later.
    for (const pass of [0, 10 * minute]) {
      push((view, add) => {
        view.now += pass;
        for (const task of view.tasks.filter(isOpen).slice(0, 2)) {
          Object.assign(task, { version: task.version + 1, changedAt: view.now });
          add({ taskId: task.id, actor: task.owner ?? "operator" });
        }
        add({ category: "authority", action: "pause", actor: "operator", summary: `Paused ${view.agents[0]!.name}.` });
      });
      await compare(`an event ${pass / minute} minutes after`);
    }
    act(() => tick(20 * minute));
    const arrived = truth.view;
    truth.view = { ...arrived, now: arrived.now + 20 * minute };
    await compare("online, 20 minutes without a frame");
    // Offline the page goes back to the time at which its view arrived.
    truth.view = arrived;
    act(drop);
    await compare("offline");
    // Long enough for sessions to end by the clock. The last view stays what it was.
    act(() => tick(3 * hour));
    await compare("offline for three hours");
    expect(document.querySelector(".stale"), "the shared bar gives the same time").toHaveTextContent(clock(truth.view.now));
  }, 60_000);
}
