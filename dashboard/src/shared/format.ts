import type { Agent, Hold, Phase, TaskView, Tier, WorkspaceView } from "../contracts";
import type { End } from "./session-end";

export const roleText = (agent: Pick<Agent, "role" | "primary">) =>
  `${agent.primary ? "primary" : "supporting"} ${agent.role}`;

export type Tone = "neutral" | "active" | "ok" | "warn" | "danger" | "unknown";

export function span(ms: number) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 10 && minutes % 60) return `${hours} h ${minutes % 60} min`;
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} days`;
}
export const ago = (view: WorkspaceView, at: number | null) =>
  at === null ? "never seen" : view.now - at < 60_000 ? "just now" : span(view.now - at) + " ago";
// Whole days alone would hide up to a day of the time that a session still has.
export function left(view: WorkspaceView, at: number) {
  if (at <= view.now) return "expired";
  const hours = Math.floor(Math.round((at - view.now) / 60_000) / 60);
  return (hours >= 48 && hours % 24 ? `${Math.floor(hours / 24)} d ${hours % 24} h` : span(at - view.now)) + " left";
}
// The same for a working session, which may have no end.
export const sessionLeft = (view: WorkspaceView, end: End) => end === null ? "No end" : left(view, end);
// How long a text may wait here. Two hours where the service does not say it,
// because no other time was possible before it did.
export const waitLimit = ({ textWait }: WorkspaceView) => {
  const hours = textWait?.hours ?? 2;
  return hours === 1 ? "one hour" : hours === 2 ? "two hours" : `${hours} hours`;
};
export const clock = (at: number) =>
  new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
// Up to the full minute, for a time at which something is allowed again. The
// service writes it like this too, so a page and its reasons name one time.
export const clockFrom = (at: number) => clock(Math.ceil(at / 60_000) * 60_000);
// Local time of day, with the date once that is not today.
export function clockOn(view: WorkspaceView, at: number) {
  const day = (time: number) => new Date(time).toDateString();
  return clock(at) + (day(at) === day(view.now) ? ""
    : ` on ${new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`);
}
// Date and time, so it stays true in a view that is old.
export const moment = (at: number) => new Date(at).toLocaleString("en-GB",
  { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
// Never a countdown: a stale view would go on showing it as current.
export const resetText = (view: WorkspaceView, at: number | null) => at === null ? "Reset time not reported"
  : at <= view.now ? "The reset time has passed" : `Resets ${moment(at)}`;

const phaseText: Record<Phase, [string, Tone]> = {
  created: ["Not sent", "neutral"], delivered: ["Offered", "neutral"],
  accepted: ["Accepted", "neutral"], running: ["Working", "active"],
  verification: ["Needs checking", "warn"], correction: ["Changed, awaiting owner", "warn"],
  cancelling: ["Stopping", "warn"], uncertain: ["Outcome unknown", "unknown"],
  cancelled: ["Cancelled", "neutral"], completed: ["Done", "ok"],
  failed: ["Failed", "danger"], superseded: ["Replaced", "neutral"]
};
const holdText: Record<Hold, [string, Tone]> = {
  conflict: ["Conflicting instructions", "danger"], blocked: ["Blocked", "danger"],
  partial: ["Partly done", "unknown"]
};
// A hold outranks the phase while the task is open, because no work can start
// under it. A closed task keeps its last hold, which asks nothing any more.
export function taskStatus(task: Pick<TaskView, "phase" | "hold">) {
  const [label, tone] = task.hold && isOpen(task) ? holdText[task.hold] : phaseText[task.phase];
  return { label, tone };
}
const agentText: Record<Agent["state"], [string, Tone]> = {
  waiting: ["Available", "neutral"], working: ["Working", "active"], offline: ["Offline", "danger"],
  "busy externally": ["Busy elsewhere", "neutral"], unresponsive: ["Not responding", "danger"],
  "usage limited": ["Out of quota", "warn"], paused: ["Paused", "warn"],
  expired: ["Working session expired", "warn"], unknown: ["Status unknown", "unknown"]
};
export function agentStatus(agent: Pick<Agent, "state">) {
  const [label, tone] = agentText[agent.state];
  return { label, tone };
}
export const isOpen = (task: Pick<TaskView, "phase">) =>
  !["completed", "cancelled", "failed", "superseded"].includes(task.phase);
export const tierText: Record<Tier, string> = {
  A: "Ask before any work",
  B: "Ask before push, merge, upload, spend, deploy or destructive work",
  C: "Ask only before upload, spend, deploy or destructive work"
};
export const usageText = (agent: Agent) => !agent.usage ? "Usage not reported"
  : agent.usage.limit === null ? `${agent.usage.used} ${agent.usage.unit} used, limit not reported`
  : `${agent.usage.used} of ${agent.usage.limit} ${agent.usage.unit}`;
export const usedUp = ({ usage }: Pick<Agent, "usage">) => !!usage && usage.limit !== null && usage.used >= usage.limit;

// How the service marks a text that it shortened to fit one view, see
// src/dashboard/state/fit.ts. Such a text must never be sent as an instruction.
const cutMark = /… \[\d+ more characters are not shown\]/;
export const isCut = (text: string) => cutMark.test(text);
// Any leftover of that mark in a text somebody edited. It is still cut then.
const cutRest = /… ?\[|\[\d+ more\b|characters are not shown|not shown\]/;
export const hasCutMark = (text: string) => cutRest.test(text);
