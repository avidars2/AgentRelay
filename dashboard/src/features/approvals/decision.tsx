import { useState, type ReactNode } from "react";
import type { Approval, Capability, Outcome, WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { approvalRows } from "../../components/approval-facts";
import { Facts } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";
import { rejectedForNow, sameRequest } from "./model";
import { Outdated } from "./parts";

type Deciding = Pick<Approval, "taskId" | "kind" | "action"> & { approved: boolean };
// The last answer of the service. A lost answer is not kept here, because
// the notice that can retry it says when it is settled.
export type DecisionResult = Deciding & { label: string; outcome: Exclude<Outcome, { status: "unknown" }> };

const isCheck = (kind: Approval["kind"]) => kind === "human_check";
// Text on the button that says yes.
export const yesText = (kind: Approval["kind"]) => isCheck(kind) ? "Confirm result" : "Approve";

const decision = (seen: WorkspaceView, approval: Approval, approved: boolean, note: string) => ({ kind: "decide", approvalId: approval.id, approved, ...note && { note },
  taskId: approval.taskId, taskVersion: approval.taskVersion, policyVersion: seen.policyVersion }) as const;

// The one way to decide about a request, for every page that lists some. The caller places its own
// buttons with these gates and puts the dialog where it stays while the list changes: a request that
// leaves the list must not take the open dialog with it.
export function useDecision(onResult?: (result: DecisionResult | undefined) => void): {
  gates(approval: Approval): { approve: Capability; reject: Capability };
  open(approval: Approval, approved: boolean): void;
  // An element and no component of its own. One that is made anew with each view would start the dialog
  // again, and it would then be about the newest request and not the one that was read.
  dialog: ReactNode;
} {
  const { view, can, may } = useWorkspace();
  // Set when the dialog opens. The dialog stays about that request, also
  // when the request leaves the list while the answer is on its way.
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const label = !deciding ? "" : deciding.approved ? yesText(deciding.kind) : "Reject";
  // seen is the view from when the dialog opened, never the newest one.
  const pinned = (seen: WorkspaceView) => deciding ? sameRequest(seen, deciding) : undefined;
  return {
    gates(approval) {
      const able = can("decide");
      return {
        // Approving an assignment or a start is new dispatch. Confirming a result is a report.
        approve: able.available && view.frozen && !isCheck(approval.kind)
          ? { available: false, reason: "Everything is frozen. Resume before you approve new work." }
          : may(decision(view, approval, true, "")),
        reject: can("decide", false, decision(view, approval, false, ""))
      };
    },
    open: ({ taskId, kind, action }, approved) => setDeciding({ taskId, kind, action, approved }),
    dialog: <ActionDialog kind="decide" open={deciding !== null} onOpenChange={open => { if (!open) setDeciding(null); }}
      title={!deciding?.approved ? "Reject this request"
        : isCheck(deciding.kind) ? "Confirm this result" : "Approve this request"}
      confirm={label} tone={deciding?.approved ? "primary" : "danger"}
      note={!deciding?.approved
        ? { label: "Reason for the rejection", required: true, initial: rejectedForNow, hint: "Recorded with your decision. The chat reads it on the task." }
        : isCheck(deciding.kind) ? { label: "What you checked", required: true, hint: "Recorded with your decision." }
        : { label: "What you checked", required: false, hint: "Optional. Recorded with your decision." }}
      about={seen => {
        const current = pinned(seen);
        return current && <Facts rows={[["Action", current.action]]} />;
      }}
      impact={seen => {
        const current = pinned(seen);
        if (!current) return <p className="callout" data-tone="warn">
          This request is no longer waiting. There is nothing to decide.</p>;
        return <>
          <Facts rows={approvalRows(seen, current)} />
          <p>{deciding?.approved ? `Your decision covers revision ${current.revision} as shown here.`
            : "Rejecting puts the task on hold until the hold is resolved. It does not undo anything that already happened."}
            {" "}If the task or the access rules change first, the service refuses the decision.</p>
          <Outdated seen={seen} taskId={current.taskId} />
        </>;
      }}
      body={(seen, { note }) => {
        const current = pinned(seen);
        return current && deciding ? decision(seen, current, deciding.approved, note) : null;
      }}
      onDone={outcome => onResult?.(outcome.status === "unknown" || !deciding ? undefined
        : { ...deciding, label: `${label}: ${deciding.action}`, outcome })} />
  };
}
