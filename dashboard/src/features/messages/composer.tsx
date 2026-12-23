import { useEffect, useRef, useState } from "react";
import type { Intent, Outcome } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Facts, Field } from "../../components/ui";
import { ago } from "../../shared/format";
import { useWorkspace, type Notice } from "../../shared/workspace";
import { AddressFields, Reach } from "./address";
import { textFieldId, useCompose } from "./compose";
import { sendGate } from "./gate";
import { addressKey, addressLabel, countSent, excerpt } from "./model";

type MessageIntent = Extract<Intent, { kind: "message" }>;

// Sends that got no answer. Retrying reuses the operation, so it cannot repeat.
function Unresolved({ lost, onSettled }: {
  lost: (Notice & { intent: MessageIntent })[]; onSettled: (intent: MessageIntent, outcome: Outcome) => void;
}) {
  const { retry, can, nameOf } = useWorkspace();
  if (!lost.length) return null;
  return <div className="callout" data-tone="unknown">
    <strong>No answer. It may have been sent.</strong>
    <p>Check the thread first. Retrying repeats the same request, so nothing is sent twice.</p>
    <ul className="msg-lost">{lost.map(notice => <li key={notice.id}>
      <span>“{excerpt(notice.intent.text, 60)}” to {addressLabel(notice.intent.to, nameOf)}</span>
      <Button gate={can("message")}
        onClick={async () => onSettled(notice.intent, await retry(notice))}>Retry same request</Button>
    </li>)}</ul>
  </div>;
}

// The operator writes as the human. The service marks it as an instruction.
export function Composer() {
  const { view, can, notices, nameOf } = useWorkspace();
  const { draft, target, address, shown, write, aim, sent } = useCompose();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ text: string; refused: boolean }>();
  const text = draft.text.trim();
  const key = address && addressKey(address);
  const lost = notices.flatMap(notice => notice.intent?.kind === "message" ? [{ ...notice, intent: notice.intent }] : []);
  const waiting = lost.some(({ intent }) => intent.text === text && addressKey(intent.to) === key);
  const able = can("message");
  const { gate, serious } = sendGate(view, able, draft, address, target, waiting, nameOf);
  // The dialog locks itself after a lost answer and says so. Everything else
  // that turns up while it is open must stop the send there too.
  const inDialog = sendGate(view, able, draft, address, target, false, nameOf).gate;
  const replied = view.messages.find(message => message.id === draft.replyTo);
  const task = view.tasks.find(item => item.id === draft.taskId);
  const label = address ? addressLabel(address, nameOf) : "";
  const apart = shown !== null && key !== addressKey(shown);
  // An answer can arrive after more typing. Clear only what was sent.
  const latest = useRef({ draft, write, sent });
  latest.current = { draft, write, sent };
  const done = (wasText: string, outcome: Outcome) => {
    if (outcome.status === "confirmed" && latest.current.draft.text.trim() === wasText) latest.current.sent();
  };
  // How many such messages the view held when the send was opened.
  const had = useRef(0);
  // A retry or a dismissal in the notice does not pass here. Once that notice
  // is gone and the view holds the message, the draft must not go out again.
  const { attempt } = draft;
  const arrived = !!attempt && !!address && !waiting && attempt.text === text && attempt.key === key &&
    countSent(view, text, address) > attempt.had;
  useEffect(() => {
    if (!arrived) return;
    latest.current.sent();
    setResult({ refused: false,
      text: "A message with this text is now in the thread, so the draft was cleared. Nothing was sent twice." });
  }, [arrived]);

  return <section className="msg-composer" aria-label="Write a message">
    <h2 className="msg-title">Write a message</h2>
    <p className="msg-from">From <strong>You (operator)</strong>. Recipients see it as a human instruction.</p>
    <AddressFields target={target} aim={aim} />
    {address && <Reach view={view} to={address} />}
    {apart && <p className="msg-from">This draft goes to <strong>{label || "nobody yet"}</strong>,
      not to the conversation shown.</p>}
    {draft.replyTo !== null && <p className="msg-quote">
      {replied ? <>Answers {replied.sender === "operator" ? "your message" : nameOf(replied.sender)}:
        {" "}“{excerpt(replied.text)}”</> : "Answers a message that is not in this view."}
      {" "}<Button tone="quiet" onClick={() => write({ replyTo: null })}>Remove</Button>
    </p>}
    <Field label="Message">
      <textarea id={textFieldId} rows={3} value={draft.text}
        onChange={event => { setResult(undefined); write({ text: event.target.value }); }} /></Field>
    <Field label="About a task (optional)">
      <select value={draft.taskId ?? ""} onChange={event => write({ taskId: event.target.value || null })}>
        <option value="">No task</option>
        {view.tasks.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        {draft.taskId !== null && !task && <option value={draft.taskId}>A task that is not in this view</option>}
      </select></Field>
    <label className="check"><input type="checkbox" checked={draft.ackRequested}
      onChange={event => write({ ackRequested: event.target.checked })} />Ask for acknowledgment</label>
    {gate && !gate.available && serious && <p className="callout" data-tone="warn">{gate.reason}</p>}
    <div className="msg-send">
      <Button tone="primary" gate={gate} aria-haspopup="dialog" onClick={() => {
        had.current = address ? countSent(view, text, address) : 0;
        setResult(undefined);
        setOpen(true);
      }}>Review and send</Button>
      {/* The button carries the same words for assistive technology. */}
      {gate && !gate.available && !serious && <span className="text-muted" aria-hidden="true">{gate.reason}</span>}
    </div>
    {address && key && <ActionDialog kind="message" title="Send this instruction" confirm={`Send to ${label}`}
      open={open} onOpenChange={setOpen}
      body={() => inDialog ? null : { kind: "message", to: address, text, taskId: draft.taskId,
        replyTo: draft.replyTo, ackRequested: draft.ackRequested }}
      onDone={outcome => {
        done(text, outcome);
        if (outcome.status === "unknown") latest.current.write({ attempt: { text, key, had: had.current } });
      }}
      impact={seen => {
        const before = seen.messages.findLast(message => message.sender === "operator" &&
          message.text === text && addressKey(message.to) === key);
        return <>
          <Facts rows={[
            ["From", "You (operator), as a human instruction"],
            ["To", label],
            ["About", draft.taskId === null ? "No task"
              : seen.tasks.find(item => item.id === draft.taskId)?.title ?? "A task that is not in this view"],
            ["Acknowledgment", draft.ackRequested ? "Requested from every recipient" : "Not requested"]
          ]} />
          <p className="msg-text msg-preview">{text}</p>
          <Reach view={seen} to={address} />
          {inDialog && !inDialog.available && <p className="callout" data-tone="danger">{inDialog.reason}</p>}
          {before && <p className="callout" data-tone="warn">You already sent this exact text to {label},
            {" "}{ago(seen, before.at)}. Sending records it a second time.</p>}
          <p className="text-muted">Sending records the instruction. Each recipient then reports its own
            result. Delivery is not acceptance.</p>
        </>;
      }} />}
    <Unresolved lost={lost} onSettled={(intent, outcome) => {
      done(intent.text, outcome);
      // Recorded is not delivered, so it is never shown as a success.
      setResult(outcome.status === "unknown" ? undefined
        : outcome.status === "denied" ? { refused: true, text: `Not sent. ${outcome.message}` }
        : { refused: false, text: outcome.duplicate
            ? "Recorded once. The first attempt had arrived, so nothing was sent twice."
            : `Recorded now. ${outcome.summary}` });
    }} />
    {result && <p role={result.refused ? "alert" : "status"} className="callout"
      data-tone={result.refused ? "danger" : undefined}>{result.text}</p>}
  </section>;
}
