import type { Agent, Hold, Phase, TaskView, Tier, WorkspaceView } from "../contracts";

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
export const left = (view: WorkspaceView, at: number) =>
  at <= view.now ? "expired" : span(at - view.now) + " left";
export const clock = (at: number) =>
  new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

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
  expired: ["Session expired", "warn"], unknown: ["Status unknown", "unknown"]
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
  C: "Ask only before deploy or destructive work"
};
export const usageText = (agent: Agent) => !agent.usage ? "Usage not reported"
  : agent.usage.limit === null ? `${agent.usage.used} ${agent.usage.unit} used, limit not reported`
  : `${agent.usage.used} of ${agent.usage.limit} ${agent.usage.unit}`;

// How the service marks a text that it shortened to fit one view, see
// src/dashboard/state/fit.ts. Such a text must never be sent as an instruction.
const cutMark = /… \[\d+ more characters are not shown\]/;
export const isCut = (text: string) => cutMark.test(text);
// Any leftover of that mark in a text somebody edited. It is still cut then.
const cutRest = /… ?\[|\[\d+ more\b|characters are not shown|not shown\]/;
export const hasCutMark = (text: string) => cutRest.test(text);
