import type { Agent, Approval, Role, Tier, Work, WorkspaceView } from "../../contracts";
import { isOpen } from "../../shared/format";

export const tiers: Tier[] = ["A", "B", "C"];
export const tierNames: Record<Tier, string> = { A: "Supervised", B: "Delegated", C: "Trusted" };
// Every role starts here until the operator changes it.
export const defaultTier: Tier = "B";

// The first tier that does this work without asking. Null: every tier asks.
// Only explains the tiers. The service decides, and the tests compare both.
const freeFrom: Record<Work, Tier | null> = {
  research: "B", documentation: "B", edit: "B", security: "B", build: "B", commit: "B", assign: "B",
  push: "C", merge: "C", upload: "C", spend: "C", deploy: null, destructive: null
};
export function asks(tier: Tier, work: Work) {
  const from = freeFrom[work];
  return from === null || tier < from;
}
// Rows of the permission defaults in docs/design-interview.md. noProfile: a task of this kind starts
// at no tier, and a chat is told to ask before it, so no tier shows it as allowed.
export const matrix: { label: string; work: Work[]; noProfile?: true }[] = [
  { label: "Research, documentation, edits and security reviews", work: ["research", "documentation", "edit", "security"] },
  { label: "Builds and packages", work: ["build"] },
  { label: "Local commits", work: ["commit"] },
  { label: "Assigning tasks to builders", work: ["assign"] },
  { label: "Push and merge", work: ["push", "merge"] },
  { label: "Upload to an approved destination", work: ["upload"], noProfile: true },
  { label: "Spending within an approved budget", work: ["spend"], noProfile: true },
  { label: "Deploy", work: ["deploy"] },
  { label: "Destructive work", work: ["destructive"] }
];

export const kindText: Record<Approval["kind"], string> = {
  assignment: "Assignment", work: "Start of work", human_check: "Result check"
};
export const roleText = (agent: Pick<Agent, "role" | "primary">) =>
  `${agent.primary ? "primary" : "supporting"} ${agent.role}`;
export const capital = (role: Role) => role[0]!.toUpperCase() + role.slice(1);
export const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? "" : "s"}`;

// Longest waiting first.
export const waitingApprovals = (view: WorkspaceView) =>
  [...view.approvals].sort((a, b) => a.requestedAt - b.requestedAt);

// A request gets a new id when its task changes. Task and kind stay.
export type Followed = Pick<Approval, "id" | "taskId" | "kind"> & { changed: boolean };
export const sameRequest = (view: WorkspaceView, of: Pick<Approval, "taskId" | "kind">) =>
  view.approvals.find(item => item.taskId === of.taskId && item.kind === of.kind);

// Nothing selected shows the longest waiting request, which ApprovalDetail
// then selects. A selected request that left the list is "gone", so a
// decision never lands on a different request.
export function shownApproval(view: WorkspaceView, selected: string | null, followed: Followed | null) {
  if (selected === null) return waitingApprovals(view)[0] ?? null;
  return view.approvals.find(item => item.id === selected)
    ?? (followed?.id === selected ? sameRequest(view, followed) : undefined) ?? "gone";
}

// An attempt that may have effects is in flight, and a freeze lets it go on
// and report. All other open work needs a new dispatch, which a freeze holds back.
export function splitWork(view: WorkspaceView) {
  const open = view.tasks.filter(isOpen);
  return {
    inFlight: open.filter(task => task.activeRevision !== null),
    held: open.filter(task => task.activeRevision === null)
  };
}

// Holds and unknown outcomes are decided in Tasks.
export const otherDecisions = (view: WorkspaceView) =>
  view.tasks.filter(task => isOpen(task) && (task.hold || task.phase === "uncertain"));
