import type { ReactNode } from "react";
import type { Approval, WorkspaceView } from "../contracts";
import { askedBefore } from "../shared/asks";
import { roleText, tierText } from "../shared/format";
import { TierBadge, Unknown } from "./ui";

// Everything the operator must see before a decision, and again before the same one is sent once more.
export function approvalRows(view: WorkspaceView, approval: Approval): [string, ReactNode][] {
  const requester = view.agents.find(agent => agent.id === approval.requester);
  const task = view.tasks.find(item => item.id === approval.taskId);
  const before = task && askedBefore(view, task);
  return [
    ["Requested by", requester ? `${requester.name}, ${roleText(requester)}`
      : approval.requester === null ? <Unknown /> : approval.requester],
    ["Target", approval.target],
    ["Scope", approval.scope.length ? approval.scope.join(", ") : <Unknown />],
    ["Revision", task && task.revision !== approval.revision
      ? `${approval.revision}. The task is now at revision ${task.revision}.` : approval.revision],
    ["Tier", <><TierBadge tier={approval.tier} /> · {tierText[approval.tier]}{before && <><br />{before}</>}</>],
    ["Impact", approval.impact],
    ["Instruction", task ? task.instruction : <Unknown>Not in this view</Unknown>],
    ...approval.kind === "human_check"
      ? [["Reported result", task?.report ?? <Unknown />] as [string, ReactNode]] : []
  ];
}
