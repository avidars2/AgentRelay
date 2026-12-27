import type { ReactNode } from "react";
import type { Address, Delivery, HistoryEntry } from "../../contracts";
import { Chip, Facts, TaskChip, Unknown } from "../../components/ui";
import { ago, moment, type Tone } from "../../shared/format";
import { recipientLabel } from "../messages/model";
import { useWorkspace } from "../../shared/workspace";

const categories: Record<HistoryEntry["category"], string> = {
  task: "Task", authority: "Access", message: "Message", device: "Machine"
};
// Names for the actions both sources record. An action that is missing here
// is shown as the service wrote it.
const actions: Record<string, string> = {
  create: "Created", deliver: "Offered", accept: "Accepted", start: "Started", progress: "Progress",
  report: "Result reported", acknowledge: "Change taken on", approve: "Approved", reject: "Rejected",
  verify: "Checked", correct: "Instruction changed", block: "Blocked", conflict: "Conflict found",
  resolve: "Hold resolved", cancel: "Cancellation", interrupt: "Interrupted", transferOrigin: "Direction passed on",
  handoff: "Handoff", keep: "Question kept", reconcile: "Outcome settled", fail: "Closed as failed", supersede: "Closed as replaced",
  touch: "Changed elsewhere", freeze: "Frozen", resume: "Resumed", grant: "Working session granted", role: "Role changed",
  replace: "Agent replaced", tier: "Tier changed", route: "Role communication limit changed", pause: "Paused", unpause: "Unpaused",
  session: "Working session extended", revoke: "Access removed", remove: "Removed from the list", wake: "Waking changed", wake_all: "Waking changed for all", wake_total: "Total of wake-ups changed",
  role_prompt: "Role prompt changed", role_reminder: "Reminder changed",
  inbox_hold: "Looks at a limit changed", forget_folder: "Folder of a chat removed",
  "wake asked": "Wake-up asked for", "wake read": "Wake-up read", "wake unread": "Wake-up not read", "wake refused": "Wake-up refused",
  own: "Marked as your own computer", disown: "Mark removed", own_computer: "Your other computer",
  own_restarts: "Limit for your other computers changed",
  chain: "Chain limit changed", write_limit: "Message limit of agents changed", chain_resume: "Chains started again", unattended: "Work without you", text_wait: "Waiting time changed",
  folder_look: "Folder looked at", folder_add: "Approved folder added", folder_users: "Approved folder changed", folder_secrets: "Secret check of a folder changed",
  folder_remove: "Approved folder removed", transfer_allow: "Transfer allowed", transfer_refuse: "Transfer refused", transfer_cancel: "Transfer cancelled", record_clear: "Record of transfers cleared",
  receive_from: "Receiving from a computer changed", received_look: "Folder looked at", received_choose: "Received folder changed", received_check: "Received folder tested",
  received_reserve: "Free space to keep changed", received_name: "Received transfer named", received_delete: "Received transfer deleted",
  folder_check: "Approved folder looked at", transfer_limit: "Limit of transfers changed", trust: "Trusted", accept_change: "Identity decided",
  identity_warning: "Another key shown",
  forget: "Forgotten", not_forgotten: "Not forgotten", connect: "Connected", disconnect: "Went offline", instruction: "Instruction",
  message: "Message", coordination: "Coordination", correction: "Correction",
  transfer: "Message moved"
};
const handoffs = ["handoff", "replace", "transferOrigin"];
// Delivered means received. Only accepted means the recipient took it on.
const deliveryText: Record<Delivery["state"], [string, Tone]> = {
  queued: ["Waiting to be sent", "neutral"], delivered: ["Delivered", "neutral"],
  acknowledged: ["Acknowledged", "active"], accepted: ["Accepted", "ok"], failed: ["Failed", "danger"],
  unsupported: ["Cannot receive", "warn"], unknown: ["Not known", "unknown"]
};

// The key is data from the service, so only own names count.
const named = (names: Record<string, string>, key: string) => Object.hasOwn(names, key) ? names[key]! : key;
// "Task · Handoff". The kinds of a message already say that it is one.
export function kindText(entry: HistoryEntry) {
  // One action for the whole life of a warning. The operator is who ends it.
  const action = entry.action === "identity_warning" && entry.actor === "operator" ? "Identity warning ended"
    : named(actions, entry.action);
  return entry.category === "message" && Object.hasOwn(actions, entry.action) ? action
    : `${named(categories, entry.category)} · ${action}`;
}
// A time from the service that is no date must not take the page down.
const isTime = (at: number) => !Number.isNaN(new Date(at).getTime());

// Opens the task when the current view still has it. History can be older
// than the view, so a task that is no longer listed stays plain text.
export function TaskReference({ entry }: { entry: HistoryEntry }) {
  const { view, go } = useWorkspace();
  if (entry.taskId === null) return null;
  const id = entry.taskId;
  const task = view.tasks.find(item => item.id === id);
  const revision = entry.revision === null ? "" : ` · revision ${entry.revision}`;
  if (!task) return <span className="text-muted">Task {id}{revision}, not in the current view</span>;
  return <button type="button" className="history-task" onClick={() => go("Tasks", { task: id })}>
    {task.title}{revision}
    {entry.revision !== null && entry.revision !== task.revision &&
      <span className="text-muted"> (now revision {task.revision})</span>}
  </button>;
}

// to is known only while the message is still in the view.
export function Deliveries({ deliveries, to }: { deliveries: Delivery[]; to?: Address | undefined }) {
  const { view, nameOf } = useWorkspace();
  if (!deliveries.length) return <p className="text-muted">No recipients recorded.</p>;
  return <ul className="history-deliveries" aria-label="Delivery to each recipient">
    {deliveries.map(item => {
      const [label, tone] = Object.hasOwn(deliveryText, item.state) ? deliveryText[item.state] : [item.state, "unknown" as const];
      return <li key={item.agent}><span>{to ? recipientLabel(view, to, item, nameOf) : nameOf(item.agent)}</span>{" "}<Chip tone={tone}>{label}</Chip>{" "}
        {item.reason && <span className="text-muted">{item.reason}</span>}</li>;
    })}
  </ul>;
}

// What was passed on and why, with where the work stands now.
function Handoff({ entry }: { entry: HistoryEntry }) {
  const { view, nameOf, ownerOf } = useWorkspace();
  const task = view.tasks.find(item => item.id === entry.taskId);
  const rows: [string, ReactNode][] = [
    ["Reason given", entry.evidence ?? <Unknown>No reason recorded</Unknown>]
  ];
  if (entry.revision !== null) rows.push(["Revision passed on", entry.revision]);
  if (task) {
    rows.push(["Owner now", task.owner === null ? "Nobody" : ownerOf(task.owner)], ["State now", <TaskChip task={task} />]);
  }
  return <div className="history-handoff"><strong>Handoff summary</strong><Facts rows={rows} /></div>;
}

export function Entry({ entry }: { entry: HistoryEntry }) {
  const { view, nameOf } = useWorkspace();
  const handoff = handoffs.includes(entry.action);
  return <li className="history-entry" data-important={entry.important || undefined}>
    <p className="history-meta">
      {isTime(entry.at) ? <time dateTime={new Date(entry.at).toISOString()}>{moment(entry.at)}</time>
        : <Unknown>Time not known</Unknown>}{" "}
      <strong>{nameOf(entry.actor)}</strong>{" "}
      {entry.writtenOn !== undefined && <span>on {nameOf(entry.writtenOn)}{" "}</span>}
      <span>{kindText(entry)}</span>{" "}
      {entry.important && <Chip tone="warn">Important</Chip>}
    </p>
    {/* A transfer is the service's own sentence about a message, not its text. */}
    {entry.category === "message" && entry.action !== "transfer"
      ? <blockquote className="history-text">{entry.summary}</blockquote>
      : <p className="history-text">{entry.summary}</p>}
    {handoff ? <Handoff entry={entry} />
      : entry.evidence && <p className="history-evidence"><span>Evidence</span> {entry.evidence}</p>}
    <TaskReference entry={entry} />
    {entry.deliveries && <Deliveries deliveries={entry.deliveries}
      to={view.messages.find(message => message.id === entry.id)?.to} />}
  </li>;
}

// One line for a compact feed. The full entry is in History.
export function CompactEntry({ entry }: { entry: HistoryEntry }) {
  const { view, go, nameOf } = useWorkspace();
  const id = entry.taskId;
  const listed = id !== null && view.tasks.some(item => item.id === id);
  const text = <><strong>{nameOf(entry.actor)}</strong> <span className="history-line">{entry.summary}</span></>;
  return <li className="history-compact" data-important={entry.important || undefined}>
    {isTime(entry.at) ? <time dateTime={new Date(entry.at).toISOString()} title={moment(entry.at)}
      className="text-muted">{ago(view, entry.at)}</time> : <Unknown>Time not known</Unknown>}{" "}
    {entry.important && <span className="sr-only">Important. </span>}
    {listed ? <button type="button" className="history-task" onClick={() => go("Tasks", { task: id })}>{text}</button>
      : <span>{text}</span>}
  </li>;
}
