import { useEffect, useId, useState, type ReactNode } from "react";
import type { Approval, Outcome, WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Chip, Empty, Facts, TaskChip, TierBadge, Unknown } from "../../components/ui";
import { ago, tierText } from "../../shared/format";
import { askedBefore } from "../../shared/asks";
import { waitingCount } from "../../shared/questions";
import { useDraft, useWorkspace } from "../../shared/workspace";
import {
  count, kindText, otherDecisions, rejectedForNow, roleText, sameRequest, selectionOf, shownApproval, shownQuestionId, waitingItems, type Followed
} from "./model";
import { Outdated } from "./parts";
import { Allowed, QuestionDetail, QuestionRow } from "./questions";

const followKey = "approvals.followed";
const resultKey = "approvals.result";
// The last answer of the service. A lost answer is not kept here, because
// the notice that can retry it says when it is settled.
type Deciding = Pick<Approval, "taskId" | "kind" | "action"> & { approved: boolean };
type Result = Deciding & { label: string; outcome: Exclude<Outcome, { status: "unknown" }> };

// Everything the operator must see before a decision.
function rows(view: WorkspaceView, approval: Approval, inDialog: boolean): [string, ReactNode][] {
  const requester = view.agents.find(agent => agent.id === approval.requester);
  const task = view.tasks.find(item => item.id === approval.taskId);
  const before = task && askedBefore(view, task);
  return [
    ...inDialog ? [["Action", approval.action] as [string, ReactNode]] : [],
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
      ? [["Reported result", task?.report ?? <Unknown />] as [string, ReactNode]] : [],
    ...inDialog ? [] : [["Asked", ago(view, approval.requestedAt)] as [string, ReactNode]]
  ];
}

// The decision inbox. Selecting a request shows it in ApprovalDetail. With
// link it also opens the Approvals section, for use outside that section.
export function ApprovalQueue({ link = false }: { link?: boolean }) {
  const { view, selection, select, go, nameOf } = useWorkspace();
  const [followed] = useDraft<Followed | null>(followKey, null);
  const waiting = waitingItems(view), chosen = shownQuestionId(view, selection);
  const shown = chosen === null ? shownApproval(view, selection.approval, followed) : null;
  const allowed = <Allowed link={link} />;
  if (!waiting.length) return <><Empty>Nothing waits for your decision.</Empty>{allowed}</>;
  return <><ul className="ap-queue" aria-label="Requests that wait for your decision">
    {waiting.map(({ approval: item, question }) => question ? <li key={question.id}>
      <QuestionRow question={question} current={!link && chosen === question.id}
        onOpen={() => link ? go("Approvals", { question: question.id }) : select({ question: question.id })} />
    </li> : <li key={`${item.taskId} ${item.kind}`}>
      <button type="button" className="ap-row"
        aria-current={!link && shown !== "gone" && shown?.id === item.id ? "true" : undefined}
        onClick={() => link ? go("Approvals", { approval: item.id }) : select({ approval: item.id })}>
        <span className="ap-row-top"><Chip>{kindText[item.kind]}</Chip>
          <span className="text-muted">{ago(view, item.requestedAt)}</span></span>
        <strong>{item.action}</strong>
        <span className="text-muted">{item.requester === null ? "Requester not reported" : nameOf(item.requester)}
          {" · "}{item.target} · Tier {item.tier}</span>
      </button>
    </li>)}
  </ul>{allowed}</>;
}

// What is chosen in the inbox, a task or a transfer.
export function DecisionDetail() {
  const { view, selection } = useWorkspace();
  const question = shownQuestionId(view, selection);
  return question === null ? <ApprovalDetail /> : <QuestionDetail id={question} />;
}

// Holds and unknown outcomes also wait for the operator, but in Tasks.
export function OtherDecisions() {
  const { view, go } = useWorkspace();
  const tasks = otherDecisions(view);
  if (!tasks.length) return null;
  return <div className="ap-work">
    <h3 className="ap-label">Also waiting for you in Tasks ({tasks.length})</h3>
    <ul>{tasks.map(task => <li key={task.id}>
      <button type="button" className="ap-link" onClick={() => go("Tasks", { task: task.id })}>{task.title}</button>
      <TaskChip task={task} />
    </li>)}</ul>
  </div>;
}

// The selected request with everything to check, then Approve and Reject.
export function ApprovalDetail() {
  const { view, selection, select, notices, can, go } = useWorkspace();
  const [followed, setFollowed] = useDraft<Followed | null>(followKey, null);
  const [result, setResult] = useDraft<Result | null>(resultKey, null);
  // Set when the dialog opens. The dialog stays about that request, also
  // when the request leaves the list while the answer is on its way.
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const heading = useId();
  const shown = shownApproval(view, selection.approval, followed);
  const approval = shown === "gone" ? null : shown;
  const moved = !!approval && selection.approval !== null && approval.id !== selection.approval;
  useEffect(() => {
    // A decided request that comes back later is a new question. Only a
    // request that stays in the list through a change is followed.
    if (shown === "gone" && followed) setFollowed(undefined);
    if (!approval) return;
    const { id, taskId, kind } = approval;
    // The request shown by default is pinned too. If it is decided elsewhere,
    // the detail says so instead of showing another request in its place.
    if (selection.approval === null) select({ approval: id });
    else if (moved) {
      setFollowed({ id, taskId, kind, changed: true });
      select({ approval: id });
    } else if (followed?.id !== id) setFollowed({ id, taskId, kind, changed: false });
  });

  const lost = notices.flatMap(notice => notice.intent?.kind === "decide" ? [notice.intent] : []);
  // A confirmed decision whose request waits again no longer describes the state.
  const answer = result && !(result.outcome.status === "confirmed" && sameRequest(view, result)) ? result : null;
  const next = waitingItems(view)[0];
  const able = can("decide");
  const check = approval?.kind === "human_check";
  // Approving an assignment or a start is new dispatch. Confirming a result is a report.
  const approveGate = able.available && view.frozen && !check
    ? { available: false as const, reason: "Everything is frozen. Resume before you approve new work." } : able;
  const yes = (kind: Approval["kind"]) => kind === "human_check" ? "Confirm result" : "Approve";
  const label = !deciding ? "" : deciding.approved ? yes(deciding.kind) : "Reject";
  const open = (approved: boolean) => approval &&
    setDeciding({ taskId: approval.taskId, kind: approval.kind, action: approval.action, approved });
  const pinned = (seen: WorkspaceView) => deciding ? sameRequest(seen, deciding) : undefined;

  if (!approval && shown !== "gone" && !answer && !lost.length) return null;
  return <div className="ap-detail">
    {lost.map(intent => <p key={intent.operationId} className="callout" data-tone="unknown">
      <strong>No answer yet.</strong> Your {intent.approved ? "approval" : "rejection"} for
      “{view.tasks.find(task => task.id === intent.taskId)?.title ?? "a task"}” may have happened.
      Check whether the request still waits here, then retry the same request from the notice.</p>)}
    {answer && <div className="callout ap-result" data-tone={answer.outcome.status === "confirmed" ? "ok" : "danger"}>
      <p>{answer.outcome.status === "confirmed"
        ? <><strong>Confirmed by the service.</strong> {answer.outcome.summary}</>
        : <><strong>Refused by the service. Nothing was decided.</strong> {answer.outcome.message}</>}
        <br /><span className="text-muted">Your decision: {answer.label}</span></p>
      <Button tone="quiet" onClick={() => setResult(undefined)}>Dismiss</Button>
    </div>}
    {shown === "gone" && <div className="ap-panel">
      <p>The request that was open here is no longer waiting. It was decided, or its task changed.</p>
      {next ? <div className="ap-actions"><Button onClick={() => select(selectionOf(next))}>
          Show the next of {count(waitingCount(view), "request")}</Button></div>
        : <p className="text-muted">Nothing else waits for your decision.</p>}
    </div>}
    {approval && <article className="ap-panel ap-request" aria-labelledby={heading}>
      <div className="ap-request-head"><Chip>{kindText[approval.kind]}</Chip>
        <h3 id={heading} className="ap-heading">{approval.action}</h3></div>
      {followed?.id === approval.id && followed.changed && <p className="callout" data-tone="warn">
        This request changed while it was open here. These are its current details.</p>}
      <Facts rows={rows(view, approval, false)} />
      <p className="text-muted">The tier is the narrowest of the sender, the recipient and any limit
        between their roles. A stricter one that applied to this task before still counts.{view.frozen && !check
          && " Everything is frozen. You can reject this now, or approve it after you resume."}</p>
      <div className="ap-actions">
        <Button tone="primary" gate={approveGate} aria-haspopup="dialog" onClick={() => open(true)}>
          {yes(approval.kind)}</Button>
        <Button tone="danger" gate={able} aria-haspopup="dialog" onClick={() => open(false)}>Reject</Button>
        <Button tone="quiet" onClick={() => go("Tasks", { task: approval.taskId })}>Open the task</Button>
      </div>
    </article>}
    <ActionDialog kind="decide" open={deciding !== null} onOpenChange={open => { if (!open) setDeciding(null); }}
      title={!deciding?.approved ? "Reject this request"
        : deciding.kind === "human_check" ? "Confirm this result" : "Approve this request"}
      confirm={label} tone={deciding?.approved ? "primary" : "danger"}
      note={!deciding?.approved
        ? { label: "Reason for the rejection", required: true, initial: rejectedForNow, hint: "Recorded with your decision. The chat reads it on the task." }
        : deciding.kind === "human_check" ? { label: "What you checked", required: true, hint: "Recorded with your decision." }
        : { label: "What you checked", required: false, hint: "Optional. Recorded with your decision." }}
      impact={seen => {
        const current = pinned(seen);
        if (!current) return <p className="callout" data-tone="warn">
          This request is no longer waiting. There is nothing to decide.</p>;
        return <>
          <Facts rows={rows(seen, current, true)} />
          <p>{deciding?.approved ? `Your decision covers revision ${current.revision} as shown here.`
            : "Rejecting puts the task on hold until the hold is resolved. It does not undo anything that already happened."}
            {" "}If the task or the access rules change first, the service refuses the decision.</p>
          <Outdated seen={seen} taskId={current.taskId} />
        </>;
      }}
      body={(seen, { note }) => {
        const current = pinned(seen);
        return current && deciding ? { kind: "decide", approvalId: current.id, approved: deciding.approved, ...note && { note },
          taskId: current.taskId, taskVersion: current.taskVersion, policyVersion: seen.policyVersion } : null;
      }}
      onDone={outcome => setResult(outcome.status === "unknown" || !deciding ? undefined
        : { ...deciding, label: `${label}: ${deciding.action}`, outcome })} />
  </div>;
}
