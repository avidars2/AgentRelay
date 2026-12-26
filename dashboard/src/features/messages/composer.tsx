import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Address, Intent, Outcome } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { isAtMachine } from "../../shared/from-afar";
import { RetryButton } from "../../components/retry";
import { Button, Facts, Field } from "../../components/ui";
import { ago } from "../../shared/format";
import { plainText } from "../../shared/plain-text";
import { secretMessage, secretsIn } from "../../shared/secret";
import { useWorkspace, type Notice } from "../../shared/workspace";
import { GoOnFromAfar } from "../agents";
import { AddressFields, Reach } from "./address";
import { textFieldId, useCompose } from "./compose";
import { sendGate } from "./gate";
import { addressKey, addressLabel, countSent, excerpt, reach } from "./model";
import { secretChoice, SecretWarning } from "./secret-warning";

type MessageIntent = Extract<Intent, { kind: "message" }>;

// Sends that got no answer. Retrying reuses the operation, so it cannot repeat.
// Retry asks nothing first, so no other row may come under the pointer. A row
// keeps its place and height with its answer in it, until the operator acts
// outside the list. Until then the list also keeps its place in the window.
function Unresolved({ lost, onSettled }: {
  lost: (Notice & { intent: MessageIntent })[]; onSettled: (intent: MessageIntent, outcome: Outcome) => void;
}) {
  const { can, nameOf, outcomeOf } = useWorkspace();
  const [rows, setRows] = useState<MessageIntent[]>([]);
  const isLost = (intent: MessageIntent) => lost.find(item => item.id === intent.operationId);
  // The oldest is first, so a new one comes below and moves none.
  const added = lost.filter(item => !rows.some(row => row.operationId === item.id)).map(item => item.intent).reverse();
  if (added.length) setRows([...rows, ...added]);
  const box = useRef<HTMLDivElement>(null), place = useRef<number>(null);
  const tried = useRef(new Set<string>()), inside = useRef<{ control: Element; row: string | undefined }>(null);
  const open = rows.filter(isLost).length;
  const latest = useRef(() => {});
  latest.current = () => {
    place.current = null;
    release();
    if (box.current) box.current.style.margin = "";
    if (open < rows.length) setRows(rows.filter(isLost));
  };

  useLayoutEffect(() => {
    const own = box.current;
    if (!own) return;
    for (const item of own.querySelectorAll<HTMLElement>("[data-keep]")) {
      if (!item.style.height) item.style.height = `${item.getBoundingClientRect().height}px`;
    }
    if (place.current !== null) hold(own, place.current);
    const was = inside.current;
    if (!was || was.control.isConnected) return;
    inside.current = null;
    // To the row, not to a button: another Enter would send that message.
    if (document.activeElement && document.activeElement !== document.body) return;
    [...own.querySelectorAll<HTMLElement>("li")].find(item => item.dataset.row === was.row)?.focus({ preventScroll: true });
  });
  useEffect(() => {
    // By its path: the answer can have removed the pressed button already.
    const acted = (event: Event) => { if (!box.current || !event.composedPath().includes(box.current)) latest.current(); };
    // Scrolled by the operator. After hold() it is the same place.
    const scrolled = () => { if (place.current !== null && box.current) place.current = box.current.getBoundingClientRect().top; };
    const resized = () => {
      box.current?.querySelectorAll<HTMLElement>("[data-keep]").forEach(item => { item.style.height = ""; });
      box.current?.querySelectorAll<HTMLElement>("[data-keep]").forEach(item => {
        item.style.height = `${item.getBoundingClientRect().height}px`;
      });
    };
    // Not at pointerdown: what the operator presses must not move before the click.
    document.addEventListener("click", acted);
    document.addEventListener("keydown", acted);
    document.addEventListener("scroll", scrolled, true);
    addEventListener("resize", resized);
    return () => {
      document.removeEventListener("click", acted);
      document.removeEventListener("keydown", acted);
      document.removeEventListener("scroll", scrolled, true);
      removeEventListener("resize", resized);
      release();
    };
  }, []);

  if (!rows.length) return null;
  return <div ref={box} className="callout" data-tone={open ? "unknown" : undefined}
    onBlur={() => { inside.current = null; }}
    onFocus={({ target }) => { inside.current = { control: target, row: target.closest("li")?.dataset.row }; }}>
    <div data-keep="">{open ? <><strong>No answer. It may have been sent.</strong>
      <p>Check the thread first. Retrying repeats the same request, so nothing is sent twice.</p></>
      : <strong>Nothing here waits for an answer now.</strong>}</div>
    <ul className="msg-lost">{rows.map(intent => {
      const id = intent.operationId, notice = isLost(intent), outcome = outcomeOf(id);
      // The notice announces its own retry.
      const role = !tried.current.has(id) ? undefined : outcome?.status === "denied" ? "alert" : "status";
      return <li key={id} data-keep="" data-row={id} tabIndex={-1}>
        <span>{secretsIn(intent.text).length ? `${secretMessage},` : `“${excerpt(intent.text, 60)}”`} to {addressLabel(intent.to, nameOf)}</span>
        {notice ? <div className="msg-lost-do"><RetryButton notice={notice} intent={intent} gate={can("message")} onStart={() => {
          tried.current.add(id);
          place.current ??= box.current!.getBoundingClientRect().top;
        }} onSettled={outcome => onSettled(intent, outcome)} />{notice.again && <span className="text-muted">{notice.again}</span>}</div>
          // Recorded is not delivered, so it is never shown as a success.
          : <p role={role}>{!outcome ? "Dismissed without an answer."
            : outcome.status === "denied" ? `Not sent. ${outcome.message}`
            : outcome.duplicate ? "Recorded once. The first attempt had arrived, so nothing was sent twice."
            : `Recorded now. ${outcome.summary}`}</p>}
      </li>;
    })}</ul>
  </div>;
}

// The answer can also change what is above the list, for example the thread.
function hold(list: HTMLElement, place: number) {
  const page = document.getElementById("content");
  if (!page) return;
  // The browser would correct the same change a second time.
  page.style.overflowAnchor = "none";
  const off = () => list.getBoundingClientRect().top - place;
  if (Math.abs(off()) < .5) return;
  page.scrollTop += off();
  // A page that cannot scroll that far gets the room for it.
  if (off() >= .5) {
    list.style.marginBottom = `${page.clientHeight}px`;
    page.scrollTop += off();
  } else if (off() <= -.5) list.style.marginTop = `${(parseFloat(list.style.marginTop) || 0) - off()}px`;
}
const release = () => { document.getElementById("content")?.style.removeProperty("overflow-anchor"); };

const fromAfarNote = "From a remote browser a message does not start a stopped chain again, and it wakes a chat only within the limits on wake-ups. An agent that " +
  "has written as often as it may cannot answer before you write at the machine or let the agents go on.";

// The operator writes as the human. The service marks it as an instruction.
export function Composer() {
  const { view, can, may, notices, nameOf } = useWorkspace();
  const { draft, target, address, shown, write, aim, sent } = useCompose();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ text: string; refused: boolean }>();
  const text = draft.text.trim();
  const secret = secretsIn(text).length > 0;
  // What the operator confirmed although it looks like it holds a secret.
  const [sureOf, setSureOf] = useState<string>();
  const sure = !!address && sureOf === secretChoice(view, address, text);
  // Whom the open dialog showed last. Another agent there needs a new tick, also
  // when the first one comes back.
  const reached = address ? JSON.stringify(reach(view, address).agents.map(agent => agent.id)) : "";
  const [showed, setShowed] = useState(reached);
  const [changed, setChanged] = useState(false);
  if (open && showed !== reached) {
    setShowed(reached);
    setChanged(true);
    setSureOf(undefined);
  }
  const key = address && addressKey(address);
  const lost = notices.flatMap(notice => notice.intent?.kind === "message" ? [{ ...notice, intent: notice.intent }] : []);
  const waiting = lost.some(({ intent }) => intent.text === text && addressKey(intent.to) === key);
  const message = (to: Address) => ({ kind: "message", to, text, taskId: draft.taskId, replyTo: draft.replyTo, ackRequested: draft.ackRequested,
    ...secret && { secretConfirmedFor: reach(view, to).agents.map(agent => agent.id) } }) as const;
  // Whom it would reach can make it an action of the machine, already before it is opened.
  const able = address ? may(message(address)) : can("message");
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
    {view.remote && !isAtMachine(able) && <p className="msg-from">{fromAfarNote}</p>}
    <div className="msg-send">
      <Button tone="primary" gate={gate} told="group" aria-haspopup="dialog" onClick={() => {
        had.current = address ? countSent(view, text, address) : 0;
        setResult(undefined);
        setSureOf(undefined);
        setShowed(reached);
        setChanged(false);
        setOpen(true);
      }}>Review and send</Button>
      {/* The button carries the same words for assistive technology. */}
      {gate && !gate.available && !serious && <span className="text-muted" aria-hidden="true">{gate.reason}</span>}
    </div>
    <GoOnFromAfar />
    {address && key && <ActionDialog kind="message" title="Send this instruction" confirm={`Send to ${label}`}
      open={open} onOpenChange={setOpen}
      body={() => inDialog || (secret && !sure) ? null : message(address)}
      onDone={outcome => {
        done(text, outcome);
        // Refused, for example because another agent would read it now.
        if (outcome.status === "denied") setSureOf(undefined);
        if (outcome.status === "unknown") latest.current.write({ attempt: { text, key, had: had.current } });
      }}
      impact={seen => {
        const before = seen.messages.findLast(message => message.sender === "operator" && message.writtenOn === undefined &&
          message.text === text && addressKey(message.to) === key);
        return <>
          <Facts rows={[
            ["From", "You (operator), as a human instruction"],
            ["To", label],
            ["About", draft.taskId === null ? "No task"
              : seen.tasks.find(item => item.id === draft.taskId)?.title ?? "A task that is not in this view"],
            ["Acknowledgment", draft.ackRequested ? "Requested from every recipient" : "Not requested"]
          ]} />
          <p className="msg-text msg-preview">{plainText(text)}</p>
          {/* The tick is for whoever gets it now, so the list must name the same. */}
          <Reach view={secret ? view : seen} to={address} />
          {secret && !inDialog && <SecretWarning view={view} to={address} text={text} sure={sure} changed={changed}
            change={next => setSureOf(next ? secretChoice(view, address, text) : undefined)} />}
          {inDialog && !inDialog.available && <p className="callout" data-tone="danger">{inDialog.reason}</p>}
          {before && <p className="callout" data-tone="warn">You already sent this exact message to {label},
            {" "}{ago(seen, before.at)}. Sending records it a second time.</p>}
          <p className="text-muted">Sending records the instruction. Each recipient then reports its own
            result. Delivery is not acceptance.</p>
        </>;
      }} />}
    <Unresolved lost={lost} onSettled={(intent, outcome) => {
      done(intent.text, outcome);
      // The answer is in its row.
      setResult(undefined);
    }} />
    {result && <p role={result.refused ? "alert" : "status"} className="callout"
      data-tone={result.refused ? "danger" : undefined}>{result.text}</p>}
  </section>;
}
