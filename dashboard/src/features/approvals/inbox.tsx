import { useEffect, useId } from "react";
import { approvalRows } from "../../components/approval-facts";
import { Button, Chip, Empty, Facts, TaskChip } from "../../components/ui";
import { ago } from "../../shared/format";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { useDecision, yesText, type DecisionResult } from "./decision";
import { count, kindText, otherDecisions, sameRequest, shownApproval, waitingApprovals, type Followed } from "./model";

const followKey = "approvals.followed";
const resultKey = "approvals.result";

// The decision inbox. Selecting a request shows it in ApprovalDetail. With
// link it also opens the Approvals section, for use outside that section.
export function ApprovalQueue({ link = false }: { link?: boolean }) {
  const { view, selection, select, go, nameOf } = useWorkspace();
  const [followed] = useDraft<Followed | null>(followKey, null);
  const waiting = waitingApprovals(view);
  const shown = shownApproval(view, selection.approval, followed);
  if (!waiting.length) return <Empty>Nothing waits for your decision.</Empty>;
  return <ul className="ap-queue" aria-label="Requests that wait for your decision">
    {waiting.map(item => <li key={`${item.taskId} ${item.kind}`}>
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
  </ul>;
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
  const { view, selection, select, notices, go } = useWorkspace();
  const [followed, setFollowed] = useDraft<Followed | null>(followKey, null);
  const [result, setResult] = useDraft<DecisionResult | null>(resultKey, null);
  const { gates, open, dialog } = useDecision(setResult);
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
  const next = waitingApprovals(view)[0];
  const gate = approval && gates(approval);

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
      {next ? <div className="ap-actions"><Button onClick={() => select({ approval: next.id })}>
          Show the next of {count(view.approvals.length, "request")}</Button></div>
        : <p className="text-muted">Nothing else waits for your decision.</p>}
    </div>}
    {approval && gate && <article className="ap-panel ap-request" aria-labelledby={heading}>
      <div className="ap-request-head"><Chip>{kindText[approval.kind]}</Chip>
        <h3 id={heading} className="ap-heading">{approval.action}</h3></div>
      {followed?.id === approval.id && followed.changed && <p className="callout" data-tone="warn">
        This request changed while it was open here. These are its current details.</p>}
      <Facts rows={[...approvalRows(view, approval), ["Asked", ago(view, approval.requestedAt)]]} />
      <p className="text-muted">The tier is the narrowest of the sender, the recipient and any limit
        between their roles. A stricter one that applied to this task before still counts.{view.frozen && approval.kind !== "human_check"
          && " Everything is frozen. You can reject this now, or approve it after you resume."}</p>
      <div className="ap-actions">
        <Button tone="primary" gate={gate.approve} aria-haspopup="dialog" onClick={() => open(approval, true)}>
          {yesText(approval.kind)}</Button>
        <Button tone="danger" gate={gate.reject} aria-haspopup="dialog" onClick={() => open(approval, false)}>Reject</Button>
        <Button tone="quiet" onClick={() => go("Tasks", { task: approval.taskId })}>Open the task</Button>
      </div>
    </article>}
    {dialog}
  </div>;
}
