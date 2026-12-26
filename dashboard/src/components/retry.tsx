import { useState } from "react";
import type { Capability, Intent, Outcome } from "../contracts";
import { describeIntent } from "../shared/describe";
import { span } from "../shared/format";
import { plainText } from "../shared/plain-text";
import { useWorkspace, type Notice } from "../shared/workspace";
import { ActionDialog } from "./action-dialog";
import { Button, Facts } from "./ui";

// Sends an action without an answer again, as the same action. One that needs a proof needs a new
// one, so it asks in a dialog that shows all of it.
export function RetryButton({ notice, intent, gate, onStart, onSettled }: {
  notice: Notice; intent: Intent; gate: Capability | undefined; onStart?: () => void; onSettled?: (outcome: Outcome) => void;
}) {
  const { may, retry } = useWorkspace();
  const [open, setOpen] = useState(false);
  const rule = may(intent, { always: true }), asks = rule.available && rule.proof !== undefined;
  return <>
    <Button gate={gate} aria-haspopup={asks ? "dialog" : undefined} onClick={() => {
      if (asks) return setOpen(true);
      onStart?.();
      void retry(notice).then(onSettled);
    }}>Retry same request</Button>
    {/* The list around the button follows the focus. What happens in the dialog is not in the list. */}
    {open && <div className="contents" onFocus={event => event.stopPropagation()} onBlur={event => event.stopPropagation()}>
      <ActionDialog kind={intent.kind} always again={notice} title="Retry the same request" confirm="Retry same request" leave="Close" open onOpenChange={setOpen}
        body={() => intent} onStart={onStart} onDone={onSettled} impact={() => <Whole intent={intent} />} />
    </div>}
  </>;
}

const found = { no_effect: "Nothing happened", effect_observed: "The work was done", partial: "It is partly done", stopped: "It stopped and must not continue" };
// Everything in it that the operator wrote or chose.
function Whole({ intent }: { intent: Intent }) {
  const { view, nameOf } = useWorkspace();
  const task = "taskId" in intent && intent.taskId !== null ? view.tasks.find(item => item.id === intent.taskId) : undefined;
  const readers = intent.kind === "message" ? intent.secretConfirmedFor ?? (intent.to.kind === "agent" ? [intent.to.id] : intent.to.kind === "group" ? intent.to.ids : []) : [];
  const words = intent.kind === "message" ? intent.text : intent.kind === "correct" ? intent.instruction
    : "evidence" in intent ? intent.evidence : "note" in intent ? intent.note : "";
  return <>
    <Facts rows={[
      ["Action", describeIntent(view, intent)],
      ...readers.length ? [["Who gets it", readers.map(nameOf).join(", ")] as [string, string]] : [],
      ...intent.kind === "reconcile" ? [["What you found", found[intent.outcome]] as [string, string]] : [],
      ...intent.kind === "session" ? [["From now on", span(intent.durationMs)] as [string, string]] : [],
      ...task && intent.kind !== "message" && intent.kind !== "correct" ? [["Instruction", task.instruction] as [string, string]] : []
    ]} />
    {words && <p className="msg-text msg-preview">{plainText(words)}</p>}
    <p>Check the current state first. This repeats the same request, so it cannot run twice.</p>
  </>;
}
