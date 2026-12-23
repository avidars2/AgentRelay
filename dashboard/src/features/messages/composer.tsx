import { useRef, useState } from "react";
import type { Address, Capability, Intent, Outcome, WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Facts, Field } from "../../components/ui";
import { ago } from "../../shared/format";
import { useWorkspace, type Notice } from "../../shared/workspace";
import { AddressFields, Reach } from "./address";
import { textFieldId, useCompose, type Draft } from "./compose";
import { addressKey, addressLabel, excerpt, reach, type Target } from "./model";

type MessageIntent = Extract<Intent, { kind: "message" }>;
const blocked = (reason: string): Capability => ({ available: false, reason });

// The first thing that stops sending. Says whether it needs more than typing.
function sendGate(view: WorkspaceView, able: Capability, draft: Draft, to: Address | null, target: Target,
  lost: MessageIntent[], nameOf: (id: string) => string): { gate?: Capability; shown: boolean } {
  if (!able.available) return { gate: able, shown: true };
  if (!to) {
    return { shown: false, gate: blocked(target.kind === "group" ? "Choose at least two agents. For one agent, send it directly."
      : `Choose ${target.kind === "role" ? "a role" : "an agent"} first.`) };
  }
  const { agents, missing } = reach(view, to);
  if (missing.length) {
    return { shown: true, gate: blocked(
      `${missing.map(nameOf).join(", ")} ${missing.length === 1 ? "is" : "are"} not in this workspace now.`) };
  }
  if (!agents.length) {
    return { shown: true, gate: blocked("No session is primary for this role now. Choose one in Agents first.") };
  }
  const unable = agents.flatMap(agent => agent.messaging.available ? []
    : [`${agent.name} cannot receive messages. ${agent.messaging.reason}`]);
  if (unable.length === agents.length) return { shown: true, gate: blocked(unable.join(" ")) };
  if (draft.replyTo !== null && !view.messages.some(message => message.id === draft.replyTo)) {
    return { shown: true, gate: blocked("The message that you answer is not in this view any more. Remove that link first.") };
  }
  const text = draft.text.trim();
  if (!text) return { shown: false, gate: blocked("Write the message first.") };
  if (lost.some(intent => intent.text === text && addressKey(intent.to) === addressKey(to))) {
    return { shown: true, gate: blocked("This same message got no answer yet. Retry that request so it cannot be sent twice.") };
  }
  return { shown: false };
}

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
  const { draft, target, address, write, aim, sent } = useCompose();
  const [open, setOpen] = useState(false);
  const [settled, setSettled] = useState<Outcome>();
  const lost = notices.flatMap(notice => notice.intent?.kind === "message" ? [{ ...notice, intent: notice.intent }] : []);
  const { gate, shown } = sendGate(view, can("message"), draft, address, target, lost.map(item => item.intent), nameOf);
  const text = draft.text.trim();
  const replied = view.messages.find(message => message.id === draft.replyTo);
  const label = address ? addressLabel(address, nameOf) : "";
  // An answer can arrive after more typing. Clear only what was sent.
  const latest = useRef({ draft, sent });
  latest.current = { draft, sent };
  const done = (wasText: string, outcome: Outcome) => {
    if (outcome.status === "confirmed" && latest.current.draft.text.trim() === wasText) latest.current.sent();
  };

  return <section className="msg-composer" aria-label="Write a message">
    <h2 className="msg-title">Write a message</h2>
    <p className="msg-from">From <strong>You (operator)</strong>. Recipients see it as a human instruction.</p>
    <AddressFields target={target} aim={aim} />
    {address && <Reach view={view} to={address} />}
    {draft.replyTo !== null && <p className="msg-quote">
      {replied ? <>Answers {replied.sender === "operator" ? "your message" : nameOf(replied.sender)}:
        {" "}“{excerpt(replied.text)}”</> : "Answers a message that is not in this view."}
      {" "}<Button tone="quiet" onClick={() => write({ replyTo: null })}>Remove</Button>
    </p>}
    <Field label="Message">
      <textarea id={textFieldId} rows={3} value={draft.text}
        onChange={event => { setSettled(undefined); write({ text: event.target.value }); }} /></Field>
    <Field label="About a task (optional)">
      <select value={draft.taskId ?? ""} onChange={event => write({ taskId: event.target.value || null })}>
        <option value="">No task</option>
        {view.tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
      </select></Field>
    <label className="check"><input type="checkbox" checked={draft.ackRequested}
      onChange={event => write({ ackRequested: event.target.checked })} />Ask for acknowledgment</label>
    {gate && !gate.available && shown && <p className="callout" data-tone="warn">{gate.reason}</p>}
    <div className="msg-send">
      <Button tone="primary" gate={gate} aria-haspopup="dialog"
        onClick={() => { setSettled(undefined); setOpen(true); }}>Review and send</Button>
    </div>
    {address && <ActionDialog kind="message" title="Send this instruction" confirm={`Send to ${label}`}
      open={open} onOpenChange={setOpen}
      body={() => text ? { kind: "message", to: address, text, taskId: draft.taskId,
        replyTo: draft.replyTo, ackRequested: draft.ackRequested } : null}
      onDone={outcome => done(text, outcome)}
      impact={seen => {
        const before = seen.messages.findLast(message => message.sender === "operator" &&
          message.text === text && addressKey(message.to) === addressKey(address));
        return <>
          <Facts rows={[
            ["From", "You (operator), as a human instruction"],
            ["To", label],
            ["About", seen.tasks.find(task => task.id === draft.taskId)?.title ?? "No task"],
            ["Acknowledgment", draft.ackRequested ? "Requested from every recipient" : "Not requested"]
          ]} />
          <p className="msg-text msg-preview">{text}</p>
          <Reach view={seen} to={address} />
          {before && <p className="callout" data-tone="warn">You already sent this exact text to {label},
            {" "}{ago(seen, before.at)}. Sending records it a second time.</p>}
          <p className="text-muted">Sending records the instruction. Each recipient then reports its own
            result. Delivery is not acceptance.</p>
        </>;
      }} />}
    <Unresolved lost={lost} onSettled={(intent, outcome) => { done(intent.text, outcome); setSettled(outcome); }} />
    {settled && settled.status !== "unknown" && <p role="status" className="callout"
      data-tone={settled.status === "denied" ? "danger" : "ok"}>
      {settled.status === "denied" ? `Not sent. ${settled.message}`
        : settled.duplicate ? "Recorded once. The first attempt had arrived, so nothing was sent twice."
        : `Recorded now. ${settled.summary}`}</p>}
  </section>;
}
