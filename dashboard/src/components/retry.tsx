import { useState, type ReactNode } from "react";
import type { Address, Capability, Intent, Outcome } from "../contracts";
import { describeIntent } from "../shared/describe";
import { clockOn, span } from "../shared/format";
import { isAtMachine, waitsFromAfar } from "../shared/from-afar";
import { plainLine, plainText } from "../shared/plain-text";
import { useWorkspace, type Notice } from "../shared/workspace";
import { ActionDialog } from "./action-dialog";
import { approvalRows } from "./approval-facts";
import { Button, Facts, Unknown } from "./ui";

// Sends an action without an answer again, as the same action. One that needs a proof needs a new
// one, so it asks in a dialog that shows all of it. So does one that only the machine can send by
// now, and the dialog says why.
export function RetryButton({ notice, intent, gate, onStart, onSettled }: {
  notice: Notice; intent: Intent; gate: Capability | undefined; onStart?: () => void; onSettled?: (outcome: Outcome) => void;
}) {
  const { view, may, retry } = useWorkspace();
  const [open, setOpen] = useState(false);
  const rule = may(intent, { always: true }), asks = isAtMachine(rule) || (rule.available && rule.proof !== undefined);
  return <>
    <Button gate={gate} aria-haspopup={asks ? "dialog" : undefined} onClick={() => {
      if (asks) return setOpen(true);
      onStart?.();
      void retry(notice).then(onSettled);
    }}>Retry same request</Button>
    {/* The list around the button follows the focus. What happens in the dialog is not in the list. */}
    {open && <div className="contents" onFocus={event => event.stopPropagation()} onBlur={event => event.stopPropagation()}>
      <ActionDialog kind={intent.kind} always again={notice} title="Retry the same request" confirm="Retry same request" leave="Close" open onOpenChange={setOpen}
        body={() => intent} onStart={onStart} onDone={onSettled} about={() => <Facts rows={[["Action", describeIntent(view, intent)]]} />}
        impact={() => <Whole intent={intent} />} />
    </div>}
  </>;
}

const found = { no_effect: "Nothing happened", effect_observed: "The work was done", partial: "It is partly done", stopped: "It stopped and must not continue" };
type Row = [string, ReactNode];
// Everything in it that the operator wrote or chose, and what the first dialog showed of the request
// or the task that it is about.
function Whole({ intent }: { intent: Intent }) {
  const words = intent.kind === "message" ? intent.text : intent.kind === "correct" ? intent.instruction
    : "evidence" in intent ? intent.evidence : "note" in intent ? intent.note : "";
  const { view } = useWorkspace(), now = waitsFromAfar(view);
  const rows = useRows(intent);
  return <>
    {rows.length > 0 && <Facts rows={rows} />}
    {words && <p className="msg-text msg-preview">{plainText(words)}</p>}
    {intent.kind === "chain_resume" && intent.waiting !== undefined && !!now && intent.waiting !== now &&
      <p>This request no longer fits what waits now. Close it and press “Let them go on” beside the message box. That asks for a new proof with the number above.</p>}
    <p>Check the current state first. This repeats the same request, so it cannot run twice.</p>
  </>;
}

function useRows(intent: Intent): Row[] {
  const { view, nameOf, ownerOf } = useWorkspace();
  if (intent.kind === "message") {
    const answered = view.messages.find(message => message.id === intent.replyTo);
    return [
      ["From", "You (operator), as a human instruction"],
      ["Who gets it", intent.secretConfirmedFor?.map(nameOf).join(", ") ?? addressed(intent.to, nameOf)],
      ["About", intent.taskId === null ? "No task" : view.tasks.find(item => item.id === intent.taskId)?.title ?? "A task that is not in this view"],
      ...intent.replyTo === null ? [] : [["Answers", answered ? `${answered.sender === "operator" ? "Your message" : nameOf(answered.sender)}: “${plainLine(answered.text, 90)}”`
        : "A message that is not in this view"] as Row],
      ["Acknowledgment", intent.ackRequested ? "Requested from every recipient" : "Not requested"]
    ];
  }
  // The request names the number of then. The one of now tells whether it still fits.
  if (intent.kind === "chain_resume" && intent.waiting !== undefined) {
    const now = waitsFromAfar(view);
    return [["Waiting now", now === null ? <Unknown /> : `${now} ${now === 1 ? "message" : "messages"} of yours`]];
  }
  if (intent.kind === "session") {
    const end = view.agents.find(agent => agent.id === intent.agentId)?.session?.expires;
    return [
      ["Ends now", end === undefined ? <Unknown /> : end === null ? "No end" : clockOn(view, end)], ["From now on", intent.durationMs === null ? "No end" : span(intent.durationMs)],
      ...intent.confirmed ? [["Tier C", "You confirmed that it may work at tier C again."] as Row] : []
    ];
  }
  const task = "taskId" in intent ? view.tasks.find(item => item.id === intent.taskId) : undefined;
  if (intent.kind === "decide") {
    const approval = view.approvals.find(item => item.id === intent.approvalId);
    if (approval) return [["Request", approval.action], ...approvalRows(view, approval)];
  }
  if (!task) return [];
  return [
    ["Revision", task.revision],
    ["Owner", task.owner === null ? "Nobody yet" : ownerOf(task.owner)],
    ["Instruction", task.instruction],
    ...task.alternative !== null && (intent.kind === "resolve" || intent.kind === "correct") ? [["Competing instruction", task.alternative] as Row] : [],
    ...intent.kind === "resolve" && task.hold !== "conflict" ? [["Why it is on hold", task.evidence ?? "No reason was recorded."] as Row] : [],
    ...intent.kind === "verify" ? [["Reported result", task.report ?? "No result was reported."] as Row] : [],
    ...intent.kind === "reconcile" ? [["What you found", found[intent.outcome]] as Row] : []
  ];
}
const addressed = (to: Address, nameOf: (id: string) => string) => to.kind === "agent" ? nameOf(to.id)
  : to.kind === "role" ? `Whoever is the primary ${to.role}` : to.ids.map(nameOf).join(", ");
