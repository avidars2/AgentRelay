import { Dialog } from "radix-ui";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { IntentBody, IntentKind, Outcome, WorkspaceView } from "../contracts";
import type { After } from "../shared/follow-up";
import { useWorkspace } from "../shared/workspace";
import { returnFocus } from "./focus";
import { useOverlay } from "./overlay";
import { Button, Field } from "./ui";

export type ActionValues = { note: string; confirmed: boolean; also: boolean };
type Can = ReturnType<typeof useWorkspace>["can"];
type Props = {
  kind: IntentKind;
  title: string;
  // Text on the confirming button. Name the effect, for example "Freeze all".
  // A function when it depends on the view seen when opening, as the impact does.
  confirm: string | ((seen: WorkspaceView) => string);
  tone?: "primary" | "danger" | ((seen: WorkspaceView) => "primary" | "danger");
  // Why this cannot be done now, although the service reports its kind as available.
  blocked?: string | null;
  // Text on the button that leaves without acting. For when "Keep as is" could be read as the action.
  leave?: string;
  // What will and will not change. Built from the view seen when opening. acted: this
  // dialog has sent its action, so a change since then may be its own.
  impact: (seen: WorkspaceView, acted: boolean) => ReactNode;
  // Uses the versions in seen, so a later change is refused, not overwritten.
  body: (seen: WorkspaceView, values: ActionValues) => IntentBody | null;
  // Evidence or a reason, recorded with the action.
  // initial: what the field holds when the dialog opens. The operator can change or clear it.
  note?: { label: string; required: boolean; hint?: string; initial?: string };
  // Explicit second acknowledgment, for example for tier C.
  acknowledge?: string | ((seen: WorkspaceView) => string | undefined);
  // One more, for something that the first does not say. A tick holds for exactly this
  // text and is gone when the text changes or goes away.
  acknowledgeAlso?: (seen: WorkspaceView) => string | undefined;
  // Extra inputs owned by the caller.
  children?: ReactNode;
  onDone?: (outcome: Outcome) => void;
  after?: After;
  // The service takes this one also while it reports its kind as unavailable.
  always?: boolean;
} & (
  | { trigger: ReactNode; triggerTone?: "plain" | "primary" | "danger" | "quiet"; triggerLabel?: string;
      triggerClass?: string; open?: never; onOpenChange?: never }
  // Controlled, for drag and menus.
  | { open: boolean; onOpenChange: (open: boolean) => void; trigger?: never; triggerTone?: never;
      triggerLabel?: never; triggerClass?: never }
);

const gateOf = (can: Can, { kind, always, blocked }: Props) => {
  const able = can(kind, always);
  return able.available && blocked ? { available: false as const, reason: blocked } : able;
};

// Where the keyboard starts. Never on a box or a choice, and not on the part that scrolls: a key
// that is still held from opening the dialog must meet nothing that sends.
function start(event: Event) {
  const content = event.currentTarget as HTMLElement;
  const first = content.querySelector<HTMLElement>("input:not([disabled]), select, textarea, button, a[href], summary");
  const box = first?.matches("input[type=checkbox], input[type=radio]");
  if (!box && !content.querySelector(".dialog-body[tabindex]")) return;
  event.preventDefault();
  (box ? content.querySelector<HTMLElement>(".dialog-actions button") : first)?.focus();
}
// Enter in a box would send the form, and a held Enter sends one press after another.
function holdEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== "Enter" || !(event.target instanceof HTMLElement) || event.target.matches("textarea")) return;
  if (event.repeat || event.target.matches("input[type=checkbox], input[type=radio]")) event.preventDefault();
}

// Every consequential action passes here: preview, confirm, honest result.
export function ActionDialog(props: Props) {
  const { can } = useWorkspace();
  const [own, setOwn] = useState(false);
  const open = props.open ?? own;
  const setOpen = props.onOpenChange ?? setOwn;
  const overlay = useOverlay();
  const opener = useRef<Element>(null);
  return <>
    {props.trigger !== undefined && <Button tone={props.triggerTone} gate={gateOf(can, props)}
      className={props.triggerClass} aria-label={props.triggerLabel} aria-haspopup="dialog"
      onClick={() => setOpen(true)}>{props.trigger}</Button>}
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal container={overlay}>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="dialog" aria-describedby={undefined}
          onOpenAutoFocus={event => {
            opener.current = document.activeElement;
            start(event);
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            returnFocus(opener.current);
          }}>
          <Dialog.Title className="dialog-title">{props.title}</Dialog.Title>
          <Form {...props} close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}

function Form(props: Props & { close: () => void }) {
  const { view, submit, can, tell } = useWorkspace();
  const [seen, setSeen] = useState(view);
  const [note, setNote] = useState(props.note?.initial ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const [also, setAlso] = useState<string>();
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  // The first action is confirmed and the ones after it are being sent.
  const [following, setFollowing] = useState(false);
  // What was not done after the confirmed action.
  const [left, setLeft] = useState<string[]>([]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // Without a tab stop the keyboard could not scroll a long text.
  const scroller = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const measure = () => { const box = scroller.current; if (box) setScrolls(box.scrollHeight > box.clientHeight + 1); };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  });
  // The answer comes after everything else in the body, which can be out of sight.
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => { if (outcome || left.length) answer.current?.scrollIntoView?.({ block: "nearest" }); }, [outcome, left]);
  const gate = gateOf(can, props);
  const { confirm, tone = "primary" } = props;
  const first = typeof props.acknowledge === "function" ? props.acknowledge(seen) : props.acknowledge;
  const second = props.acknowledgeAlso?.(seen);
  useEffect(() => { setAlso(undefined); }, [second]);
  useEffect(() => { setConfirmed(false); }, [first === undefined]);
  const body = props.body(seen, { note: note.trim(), confirmed, also: second !== undefined && also === second });
  const ready = body && (!props.note?.required || note.trim()) && (!first || confirmed) &&
    (second === undefined || also === second);
  // A lost answer must be checked and retried from the notice, which keeps
  // the operation identity. Sending again from here would be a new action.
  const locked = outcome?.status === "unknown" || left.length > 0;
  async function run() {
    if (!body || !ready || sending || locked || !gate.available) return;
    setSending(true);
    const result = await submit(body);
    props.onDone?.(result);
    const follows = result.status === "confirmed" && props.after !== undefined;
    if (follows && mounted.current) setFollowing(true);
    const undone = follows ? await props.after!.run(seen, result.version) : [];
    // Closed while waiting. The notice reports it, and a dialog opened since
    // then must stay.
    if (!mounted.current) {
      // Its notice knows nothing of what should have followed.
      const missed = result.status === "unknown" && props.after ? [props.after.lost] : undone;
      if (missed.length) tell("Not everything was done", missed.join(" "));
      return;
    }
    setSending(false);
    setFollowing(false);
    if (undone.length) setLeft(undone);
    else if (result.status === "confirmed") props.close();
    else setOutcome(result);
  }
  return <form onKeyDown={holdEnter} onSubmit={event => { event.preventDefault(); void run(); }}>
    <div ref={scroller} className="dialog-body" {...scrolls && { tabIndex: 0, role: "group", "aria-label": "What this does" }}>
      {props.impact(seen, sending || locked)}
      {props.children}
      {props.note && <Field label={props.note.label} hint={props.note.hint}>
        <textarea rows={2} maxLength={240} value={note} required={props.note.required}
          onChange={event => setNote(event.target.value)} /></Field>}
      {first && <label className="check"><input type="checkbox" checked={confirmed}
        onChange={event => setConfirmed(event.target.checked)} />{first}</label>}
      {second !== undefined && <label className="check"><input type="checkbox" checked={also === second}
        onChange={event => setAlso(event.target.checked ? second : undefined)} />{second}</label>}
      {outcome && outcome.status !== "confirmed" && <div ref={answer} role="alert" className="callout"
        data-tone={locked ? "unknown" : "danger"}>
        <strong>{locked ? "No answer. It may have happened." : "Not done."}</strong> {outcome.message}
        {locked && " Close this, check the current state, then retry from the notice."}
        {locked && props.after && ` ${props.after.lost}`}
        {outcome.status === "denied" && outcome.code === "stale" && <Button tone="quiet"
          onClick={() => { setSeen(view); setOutcome(undefined); setConfirmed(false); setAlso(undefined); }}>
          Review the latest state</Button>}
      </div>}
      {left.length > 0 && <div ref={answer} role="alert" className="callout" data-tone="warn">
        <strong>Confirmed, but not everything after it was done.</strong>
        <ul>{left.map(text => <li key={text}>{text}</li>)}</ul>
      </div>}
      {following && props.after && <p role="status">{props.after.pending}</p>}
    </div>
    <div className="dialog-actions">
      <Button tone="quiet" onClick={props.close}>{locked || (sending && props.after) ? "Close" : props.leave ?? "Keep as is"}</Button>
      {!locked && <Button type="submit" tone={typeof tone === "function" ? tone(seen) : tone}
        gate={!gate.available ? gate : ready ? undefined
          : { available: false, reason: "Complete the required fields first." }}>
        {sending ? "Waiting for confirmation" : typeof confirm === "function" ? confirm(seen) : confirm}</Button>}
    </div>
  </form>;
}
