import { Dialog } from "radix-ui";
import { useState, type ReactNode } from "react";
import type { IntentBody, IntentKind, Outcome, WorkspaceView } from "../contracts";
import { useWorkspace } from "../shared/workspace";
import { Button, Field } from "./ui";

export type ActionValues = { note: string; confirmed: boolean };
type Props = {
  kind: IntentKind;
  title: string;
  // Text on the confirming button. Name the effect, for example "Freeze all".
  confirm: string;
  tone?: "primary" | "danger";
  // What will and will not change. Built from the view seen when opening.
  impact: (seen: WorkspaceView) => ReactNode;
  // Uses the versions in seen, so a later change is refused, not overwritten.
  body: (seen: WorkspaceView, values: ActionValues) => IntentBody | null;
  // Evidence or a reason, recorded with the action.
  note?: { label: string; required: boolean; hint?: string };
  // Explicit second acknowledgment, for example for tier C.
  acknowledge?: string;
  // Extra inputs owned by the caller.
  children?: ReactNode;
  onDone?: (outcome: Outcome) => void;
} & (
  | { trigger: ReactNode; triggerTone?: "plain" | "primary" | "danger" | "quiet"; triggerLabel?: string;
      triggerClass?: string; open?: never; onOpenChange?: never }
  // Controlled, for drag and menus.
  | { open: boolean; onOpenChange: (open: boolean) => void; trigger?: never; triggerTone?: never;
      triggerLabel?: never; triggerClass?: never }
);

// Every consequential action passes here: preview, confirm, honest result.
export function ActionDialog(props: Props) {
  const { can } = useWorkspace();
  const [own, setOwn] = useState(false);
  const open = props.open ?? own;
  const setOpen = props.onOpenChange ?? setOwn;
  return <>
    {props.trigger !== undefined && <Button tone={props.triggerTone} gate={can(props.kind)}
      className={props.triggerClass} aria-label={props.triggerLabel} aria-haspopup="dialog"
      onClick={() => setOpen(true)}>{props.trigger}</Button>}
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal container={document.getElementById("overlays")}>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="dialog" aria-describedby={undefined}>
          <Dialog.Title className="dialog-title">{props.title}</Dialog.Title>
          <Form {...props} close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}

function Form(props: Props & { close: () => void }) {
  const { view, submit, can } = useWorkspace();
  const [seen, setSeen] = useState(view);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const gate = can(props.kind);
  const body = props.body(seen, { note: note.trim(), confirmed });
  const ready = body && (!props.note?.required || note.trim()) && (!props.acknowledge || confirmed);
  async function run() {
    if (!body || !ready || sending) return;
    setSending(true);
    const result = await submit(body);
    setSending(false);
    props.onDone?.(result);
    if (result.status === "confirmed") props.close();
    else setOutcome(result);
  }
  // A lost answer must be checked and retried from the notice, which keeps
  // the operation identity. Sending again from here would be a new action.
  const locked = outcome?.status === "unknown";
  return <form onSubmit={event => { event.preventDefault(); void run(); }}>
    <div className="dialog-body">
      {props.impact(seen)}
      {props.children}
      {props.note && <Field label={props.note.label} hint={props.note.hint}>
        <textarea rows={2} maxLength={240} value={note} required={props.note.required}
          onChange={event => setNote(event.target.value)} /></Field>}
      {props.acknowledge && <label className="check"><input type="checkbox" checked={confirmed}
        onChange={event => setConfirmed(event.target.checked)} />{props.acknowledge}</label>}
      {outcome && outcome.status !== "confirmed" && <div role="alert" className="callout"
        data-tone={locked ? "unknown" : "danger"}>
        <strong>{locked ? "No answer. It may have happened." : "Not done."}</strong> {outcome.message}
        {locked && " Close this, check the current state, then retry from the notice."}
        {outcome.status === "denied" && outcome.code === "stale" && <Button tone="quiet"
          onClick={() => { setSeen(view); setOutcome(undefined); setConfirmed(false); }}>
          Review the latest state</Button>}
      </div>}
    </div>
    <div className="dialog-actions">
      <Button tone="quiet" onClick={props.close}>{locked ? "Close" : "Keep as is"}</Button>
      {!locked && <Button type="submit" tone={props.tone ?? "primary"}
        gate={!gate.available ? gate : ready ? undefined
          : { available: false, reason: "Complete the required fields first." }}>
        {sending ? "Waiting for confirmation" : props.confirm}</Button>}
    </div>
  </form>;
}
