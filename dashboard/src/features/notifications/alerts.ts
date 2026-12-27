import type { Agent, Message, Section, TaskView, WorkspaceView } from "../../contracts";
import { identity, identityCase } from "../machines/status";
import { identityOpen } from "../../shared/attention";
import { isOpen, resetText, usageText, usedUp, type Tone } from "../../shared/format";
import { fileCount, givenName, openQuestions, questionTitle, sizeText, whyAsked } from "../../shared/questions";
import { cannotReceive, receivedText, toReceived } from "../../shared/receiving";
import { goThere } from "../../shared/transfer-limit";
import { recipientOf } from "../../shared/recipient";
import { runs } from "../../shared/session-end";
import { keyOf, stateNotes, transferTitle } from "../../shared/transfers";
import type { Selection } from "../../shared/workspace";

// Most pressing first. An alert list is always sorted in this order.
export const alertKinds = [
  "conflict", "uncertain", "failure", "interrupted", "quota", "identity", "approval"
] as const;
export type AlertKind = typeof alertKinds[number];

export type Alert = {
  // Names the underlying cause, not the view it was read from. A later view
  // with the same cause gives the same key, so it is announced only once.
  key: string;
  kind: AlertKind;
  // Something went wrong or may already have had effects. The other kinds
  // wait safely, because the service holds the work until the operator acts.
  urgent: boolean;
  tone: Tone;
  label: string;
  title: string;
  // A name that a chat chose. It is shown apart from the title and never put into a sentence.
  given?: string;
  detail: string | null;
  // When the cause arose, by the view clock. Null when the view does not say.
  at: number | null;
  target: { section: Section; selection: Partial<Selection> };
};

// Finished work. Shown quietly, never counted and never announced.
export type Completion = { key: string; title: string; given?: string; at: number; target: Alert["target"] };

const urgentKinds: AlertKind[] = ["conflict", "uncertain", "failure", "interrupted"];
const many = (count: number, one: string, more: string) => `${count} ${count === 1 ? one : more}`;
const sessionOver = (view: WorkspaceView, agent: Agent) => !agent.session || !runs(agent.session.expires, view.now);

function taskAlert(task: TaskView, held: boolean): Pick<Alert, "key" | "kind" | "tone" | "label" | "detail"> | null {
  const cause = (key: string, kind: AlertKind, tone: Tone, label: string, fallback: string | null) =>
    ({ key: `${key}:${task.id}`, kind, tone, label, detail: task.evidence ?? fallback });
  if (task.phase === "failed") return cause("failure", "failure", "danger", "Failed", null);
  if (!isOpen(task)) return null;
  if (task.hold === "conflict") {
    return cause("conflict", "conflict", "danger", "Conflicting instructions", "Work waits for your decision.");
  }
  if (task.hold === "partial") {
    return cause("uncertain", "uncertain", "unknown", "Partly done", "Settle the outcome before any retry.");
  }
  if (task.phase === "uncertain") {
    return cause("uncertain", "uncertain", "unknown", "Outcome unknown", "It may have had effects. Check before any retry.");
  }
  // The owner cannot take on the new instruction before the earlier attempt is settled.
  if (task.phase === "correction" && task.activeRevision !== null) {
    return cause("uncertain", "uncertain", "unknown", "Earlier attempt not settled",
      `Revision ${task.activeRevision} may have had effects. Settle its outcome so that revision ${task.revision} can start.`);
  }
  if (task.phase === "cancelling") {
    return cause("stopping", "interrupted", "warn", "Stop not confirmed", "Settle the outcome to finish stopping it.");
  }
  // A hold on work of an agent without quota belongs to the quota alert.
  if (task.hold === "blocked" && !held) return cause("blocked", "interrupted", "warn", "Blocked", null);
  if (task.pending === "profile_required") {
    return cause("profile", "approval", "warn", "Profile needed", `No ${task.work} profile is set up, so this cannot start.`);
  }
  return null;
}

// Only what the operator sent. Messages between agents are theirs to repeat,
// and the message count shows them. The text itself is never part of an alert.
function deliveryAlert(view: WorkspaceView, message: Message): Omit<Alert, "urgent"> | null {
  if (message.sender !== "operator") return null;
  const lost = message.deliveries.filter(item => item.state === "failed" || item.state === "unknown");
  if (!lost.length) return null;
  const unknown = lost.some(item => item.state === "unknown");
  const names = lost.map(item => {
    const who = recipientOf(view, message.to, item);
    return message.to.kind === "role" && who !== "agent" ? `the ${who === "next" ? "next primary " : ""}${message.to.role}${
      who === "role" ? " role" : ""}` : view.agents.find(agent => agent.id === item.agent)?.name ?? item.agent;
  });
  return { key: `delivery:${message.id}`, kind: unknown ? "uncertain" : "failure", tone: unknown ? "unknown" : "danger",
    label: unknown ? "Delivery not known" : "Delivery failed",
    title: `Your ${message.kind === "coordination" ? "message" : message.kind} to ${names.join(", ")}`,
    detail: [...new Set(lost.flatMap(item => item.reason ?? [])),
      unknown ? "Check what arrived before you send it again." : "It did not arrive."].join(" "),
    at: null, target: { section: "Messages", selection: { message: message.id } } };
}

// Everything comes from this one view. Nothing is remembered between views.
// One that left the list, in the words of nameOf() on the page.
const leftName = (view: WorkspaceView, id: string) => { const past = view.past?.find(item => item.id === id); return past && `${past.name} (no longer listed)`; };
const nameIn = (view: WorkspaceView) => (id: string) => [...view.agents, ...view.machines].find(item => item.id === id)?.name ?? leftName(view, id) ?? id;
export function deriveAlerts(view: WorkspaceView): Alert[] {
  const alerts: Alert[] = [];
  const add = (alert: Omit<Alert, "urgent">) => alerts.push({ ...alert, urgent: urgentKinds.includes(alert.kind) });
  const open = view.tasks.filter(isOpen);
  const exhausted = new Set(view.agents.filter(usedUp).map(agent => agent.id));

  for (const task of view.tasks) {
    const found = taskAlert(task, task.owner !== null && exhausted.has(task.owner));
    if (found) {
      add({ ...found, title: task.title, at: task.changedAt,
        target: { section: "Tasks", selection: { task: task.id } } });
    }
  }
  for (const message of view.messages) {
    const found = deliveryAlert(view, message);
    if (found) add(found);
  }
  // Agents whose machine already has the alert for their work.
  const unreachable = new Set<string>();
  for (const machine of view.machines) {
    const target: Alert["target"] = { section: "Machines", selection: { machine: machine.id } };
    const warning = machine.identityWarning;
    if (identityOpen(machine)) {
      // One cause for as long as the warning is open, whatever the connection does.
      const now = identityCase(machine);
      const changed = machine.trust === "changed" && (now === "new" || now === "different");
      add({ key: `identity:${machine.id}`, kind: "identity", tone: changed ? "danger" : "warn",
        label: identity(machine)!.label, title: machine.name, at: warning?.firstAt ?? null, target,
        detail: now === "again" ? "Its stored approval could not be confirmed. Compare its fingerprint and approve it again."
          : changed ? "It presents another fingerprint than the one you trusted. Compare both before you accept it."
          : now === "returned" ? "It was refused. The trusted key is back, but its approval could not be confirmed. End the warning, then approve it again."
          : "It was refused, and the approved connection goes on. Compare both fingerprints and decide." });
    }
    // An open warning does not end the approval, so its work waits here too.
    if ((machine.trust !== "paired" && !warning) || machine.connected) continue;
    const owners = view.agents.filter(agent => agent.machine === machine.id &&
      open.some(task => task.owner === agent.id));
    const waiting = open.filter(task => owners.some(agent => agent.id === task.owner)).length;
    if (!waiting) continue;
    for (const agent of owners) unreachable.add(agent.id);
    add({ key: `offline:${machine.id}`, kind: "interrupted", target, title: machine.name, at: machine.lastContact,
      tone: machine.connected === null ? "unknown" : "warn",
      label: machine.connected === null ? "Connection not known" : "Offline",
      detail: `${many(waiting, "open task stays", "open tasks stay")} with ${
        owners.map(agent => agent.name).join(", ")}. Nothing was moved.` });
  }
  for (const agent of view.agents) {
    const target: Alert["target"] = { section: "Agents", selection: { agent: agent.id } };
    const owned = open.filter(task => task.owner === agent.id);
    const directed = open.filter(task => task.origin === agent.id && task.owner !== agent.id);
    const directs = directed.length ? [`It directs ${many(directed.length, "open task", "open tasks")}.`] : [];
    if (sessionOver(view, agent) && (owned.length || directed.length)) {
      add({ key: `session:${agent.id}`, kind: "interrupted", tone: "warn", target, title: agent.name,
        label: agent.session ? "Working session ended" : "No working session", at: agent.session?.expires ?? null,
        detail: [
          ...owned.length ? [`${many(owned.length, "open task waits", "open tasks wait")}. The work stays assigned.`] : [],
          ...directs, ...directed.length ? ["New work there waits."] : []
        ].join(" ") });
    } else if (agent.state === "unresponsive" && !unreachable.has(agent.id) && (owned.length || directed.length)) {
      add({ key: `unresponsive:${agent.id}`, kind: "interrupted", tone: "danger", target, title: agent.name,
        label: "Not responding", at: null, detail: [
          ...owned.length ? [`${many(owned.length, "open task stays", "open tasks stay")} with it. Nothing was moved.`] : [],
          ...directs
        ].join(" ") });
    }
    if (usedUp(agent)) {
      const held = owned.filter(task => task.hold === "blocked").length;
      add({ key: `quota:${agent.id}`, kind: "quota", tone: "warn", label: "Quota used up", title: agent.name,
        at: null, target, detail: [
          `${usageText(agent)}.`,
          `${resetText(view, agent.usage?.resetsAt ?? null)}.`,
          ...held ? [`${many(held, "task is", "tasks are")} on hold.`] : []
        ].join(" ") });
    }
  }
  for (const approval of view.approvals) {
    // The approval id changes with every task version. The request does not.
    add({ key: `approval:${approval.taskId}:${approval.kind}:${approval.revision}`, kind: "approval", tone: "active",
      label: approval.kind === "human_check" ? "Your check needed" : "Approval needed",
      title: approval.action, detail: approval.impact, at: approval.requestedAt,
      target: { section: "Approvals", selection: { approval: approval.id, task: approval.taskId } } });
  }
  for (const question of openQuestions(view)) {
    add({ key: `question:${question.id}`, kind: "approval", tone: "active", label: "Transfer asks you",
      title: questionTitle(question, nameIn(view)),
      ...givenName(question) !== null && { given: givenName(question)! },
      detail: [...question.kind === "files" ? [] : [`${fileCount(question.files)}.`], `${sizeText(question.bytes)} in all.`, ...whyAsked(question)].join(" "),
      at: question.askedAt, target: { section: "Approvals", selection: { question: question.id } } });
  }
  // Of the transfers that are over only a failed one tells him, by his own choice.
  for (const transfer of view.transfers ?? []) if (transfer.state === "failed") {
    add({ key: `transfer:${keyOf(transfer)}`, kind: "failure", tone: "danger", label: "Transfer failed", title: transferTitle(view, transfer, nameIn(view)), given: transfer.name,
      detail: stateNotes(view, transfer, nameIn(view), true).join(" "), at: transfer.movedAt, target: { section: "Files", selection: { transfer: keyOf(transfer) } } });
  }
  // As long as no computer may send files here, nothing is missed. The view does not say since when.
  if (view.received && cannotReceive(view.received) && view.receives?.some(item => item.on)) {
    add({ key: `received:${view.received.state}`, kind: "interrupted", tone: "danger", label: "Received folder", title: "No files can arrive on this computer",
      detail: receivedText(view, view.received), at: null, target: { section: "Files", selection: toReceived } });
  }
  // It needs the operator as a failed one does, and no other folder can be chosen before.
  for (const { id, machine, name, at } of view.received?.unnamed ?? []) {
    add({ key: `unnamed:${id}`, kind: "failure", tone: "danger", label: "No final name", title: `A transfer from ${view.machines.find(item => item.id === machine)?.name ?? "another computer"}`, given: name,
      detail: "All of it is here, but it could not get its final name. Under Files you try again or delete these files.", at, target: { section: "Files", selection: toReceived } });
  }
  // One for each computer whose limit stopped something, however often it did.
  const limits = new Map<string | null, number>();
  for (const { where, machine, at } of view.transferLimit?.stopped ?? []) {
    const id = where === "here" ? null : machine;
    if (!limits.has(id)) limits.set(id, at);
  }
  for (const [id, at] of limits) {
    add({ key: `transfers:${id ?? "here"}`, kind: "interrupted", tone: "warn", label: "Limit of transfers",
      title: `Transfers stopped by the limit ${id === null ? "of this computer" : `on ${view.machines.find(item => item.id === id)?.name ?? "another computer"}`}`,
      detail: id === null ? "The chats can ask again when you write to an agent or let them go on under Agents." : goThere, at, target: { section: "Agents", selection: {} } });
  }
  return alerts.sort((a, b) => alertKinds.indexOf(a.kind) - alertKinds.indexOf(b.kind) ||
    (b.at ?? 0) - (a.at ?? 0) || (a.key < b.key ? -1 : 1));
}

export function deriveCompletions(view: WorkspaceView): Completion[] {
  const tasks = view.tasks.filter(task => task.phase === "completed").map((task): Completion => ({ key: `done:${task.id}`, title: task.title, at: task.changedAt,
    target: { section: "Tasks", selection: { task: task.id } } }));
  const transfers = (view.transfers ?? []).filter(transfer => transfer.state === "arrived").map((transfer): Completion => ({ key: `arrived:${keyOf(transfer)}`,
    title: transferTitle(view, transfer, nameIn(view)), given: transfer.name, at: transfer.movedAt, target: { section: "Files", selection: { transfer: keyOf(transfer) } } }));
  return [...tasks, ...transfers].sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
}
