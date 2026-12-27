import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { IntentBody, IntentKind, Outcome, WorkspaceView } from "../contracts";
import type { After } from "../shared/follow-up";
import { isAtMachine, isOnlyDown, isOvertaken, proofName, proofText, saysChanged, type May } from "../shared/from-afar";
import { clock } from "../shared/format";
import { useWorkspace, type Notice, type Ready } from "../shared/workspace";
import { returnFocus } from "./focus";
import { useOverlay } from "./overlay";
import { Button, Field } from "./ui";
import { useCover } from "./use-cover";
import { useProof } from "./use-proof";

export type ActionValues = { note: string; confirmed: boolean; also: boolean };
type Workspace = ReturnType<typeof useWorkspace>;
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
  // What the action is about, for a title that does not name it. Comes before the impact and stays in sight with
  // the title when the whole dialog scrolls. Say it only here and not in the impact too.
  about?: (seen: WorkspaceView) => ReactNode;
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
  onDone?: ((outcome: Outcome) => void) | undefined;
  after?: After;
  // The service takes this one also while it reports its kind as unavailable.
  always?: boolean;
  // One of the actions that this dialog can send, for the button that opens it. Without it the
  // body is asked, which knows no action before the fields are filled in.
  like?: IntentBody;
  // The body is one that has its identity already, and this notice waits for its answer.
  again?: Notice;
  // Directly before it is sent.
  onStart?: (() => void) | undefined;
} & (
  | { trigger: ReactNode; triggerTone?: "plain" | "primary" | "danger" | "quiet"; triggerLabel?: string;
      triggerClass?: string; triggerTold?: "group" | "row" | "words" | undefined; open?: never; onOpenChange?: never }
  // Controlled, for drag and menus.
  | { open: boolean; onOpenChange: (open: boolean) => void; trigger?: never; triggerTone?: never;
      triggerLabel?: never; triggerClass?: never; triggerTold?: never }
);

const gateOf = (can: Workspace["can"], { kind, always, blocked }: Pick<Props, "kind" | "always" | "blocked">, body: IntentBody | null) => {
  const able = can(kind, always, body);
  return able.available && blocked ? { available: false as const, reason: blocked } : able;
};

// For the button that opens a dialog. From afar an action that this can only be at the machine is off
// before anything is opened.
export function openingGate({ view, can, may }: Workspace, props: Pick<Props, "kind" | "always" | "blocked" | "like" | "body">) {
  const like = view.remote ? props.like ?? props.body(view, { note: "", confirmed: false, also: false }) : null;
  const first = can(props.kind, props.always, like).available ? like : null;
  const rule = first && may(first, { always: props.always });
  return isAtMachine(rule ?? undefined) ? rule! : gateOf(can, props, like);
}

// Every consequential action passes here: preview, confirm, honest result.
export function ActionDialog(props: Props) {
  const workspace = useWorkspace();
  const [own, setOwn] = useState(false);
  const open = props.open ?? own;
  const setOpen = props.onOpenChange ?? setOwn;
  const overlay = useOverlay();
  const opener = useRef<Element>(null);
  return <>
    {props.trigger !== undefined && <Button tone={props.triggerTone} gate={openingGate(workspace, props)} told={props.triggerTold}
      className={props.triggerClass} aria-label={props.triggerLabel} aria-haspopup="dialog"
      onClick={() => setOpen(true)}>{props.trigger}</Button>}
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal container={overlay}>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="dialog" aria-describedby={undefined}
          onOpenAutoFocus={() => { opener.current = document.activeElement; }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            returnFocus(opener.current);
          }}>
          <Form {...props} close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}

function Form(props: Props & { close: () => void }) {
  const { view, submit, sendCovered, retry, can, may, tell } = useWorkspace();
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
  // How an action that needs a proof goes out, from the tap on until the answer is there. It stays after a lost one.
  const [proving, setProving] = useState<"touch" | "covered" | null>(null);
  const mounted = useRef(true);
  const fields = useRef<HTMLFieldSetElement>(null);
  // The request whose prompt is open, or whose answer is on its way.
  const touching = useRef<Ready>(null);
  // The password stands only in its field. React knows no more than whether something is typed.
  const secret = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // However the dialog goes, a prompt that it opened goes with it.
      touching.current?.drop();
    };
  }, []);
  const { confirm, tone = "primary" } = props;
  const first = typeof props.acknowledge === "function" ? props.acknowledge(seen) : props.acknowledge;
  const second = props.acknowledgeAlso?.(seen);
  useEffect(() => { setAlso(undefined); }, [second]);
  useEffect(() => { setConfirmed(false); }, [first === undefined]);
  const body = props.body(seen, { note: note.trim(), confirmed, also: second !== undefined && also === second });
  // By the view that is on the screen. A newer one is not what the operator reads here.
  const rule = body && may(body, { always: props.always, seen });
  const able = gateOf(can, props, body), gate: May = able.available && rule ? rule : able;
  const proof = gate.available ? gate.proof : undefined;
  // Also when it is blocked, because what blocks it can be what changed.
  const needs = can(props.kind, props.always, body).available ? rule?.available && rule.proof : undefined;
  const ready = body && (!props.note?.required || note.trim()) && (!first || confirmed) &&
    (second === undefined || also === second);
  // A lost answer must be checked and retried from the notice, which keeps
  // the operation identity. Sending again from here would be a new action.
  const locked = outcome?.status === "unknown" || left.length > 0;
  // Why the touch sent nothing, or was not asked for.
  const [missed, setMissed] = useState<string>();
  // Something else holds now than what stands here. A touch for it would be in vain.
  const overtaken = !!needs && !sending && !locked && (isOvertaken(body!, seen, view) || (outcome?.status === "denied" && saysChanged(outcome.message)));
  // The last proof counts for it, as the service has said. What stands here is what he gets: when that
  // time ends while this is open, the dialog says so and the button waits for a request.
  const cover = useCover(), covered = gate.available && !!gate.covered && cover.active;
  // What the dialog has to say comes after everything else in the body, which can be out of sight.
  const said = useRef<HTMLDivElement>(null);
  const asked = useProof(proof && !covered && ready && !sending && !locked && !overtaken ? body : null, seen);
  useEffect(() => {
    if (outcome || left.length || missed || overtaken || asked.refused !== null) [...said.current?.querySelectorAll(":scope > .callout") ?? []].at(-1)?.scrollIntoView?.({ block: "nearest" });
  }, [outcome, left, missed, overtaken, asked.refused]);
  // A new field is empty.
  const noTouch = sending ? proving === "covered" : covered;
  const byPassword = !!proof && !noTouch && !locked && asked.method === "password";
  useEffect(() => setTyped(false), [byPassword]);
  // Takes it out of the field, which is empty then whatever comes of the attempt.
  function password() {
    const field = secret.current;
    if (!field) return undefined;
    const { value } = field;
    field.value = "";
    setTyped(false);
    return value;
  }
  async function run() {
    if (!body || !ready || sending || locked || !gate.available || overtaken) return;
    if (secret.current && !secret.current.value) return;
    // Before anything else, because the prompt of the device opens only directly in the tap.
    const request = proof && !covered ? asked.take() : null;
    if (proof && !covered && !request) {
      if (asked.ready) setMissed("The time for this proof was over, so a new one was asked for. Please press once more.");
      return;
    }
    props.onStart?.();
    touching.current = request;
    const answer = request ? request.touch(password()) : covered ? sendCovered(body, seen) : props.again ? retry(props.again) : submit(body);
    if (proof) {
      setMissed(undefined);
      setOutcome(undefined);
      setProving(request ? "touch" : "covered");
      // A field that goes off would lose the focus to nowhere.
      if (fields.current?.contains(document.activeElement) || secret.current === document.activeElement) fields.current?.form?.querySelector<HTMLElement>("[type=submit]")?.focus();
    }
    setSending(true);
    const result = await answer;
    touching.current = null;
    if (result.status === "untouched") {
      if (!mounted.current) return;
      setSending(false);
      setProving(null);
      setMissed(result.message);
      return;
    }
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
    if (result.status !== "unknown") setProving(null);
    setFollowing(false);
    if (undone.length) setLeft(undone);
    else if (result.status === "confirmed") props.close();
    else setOutcome(result);
  }
  // The versions in a request that was sent stay as they are.
  const review = !props.again && <Button tone="quiet" onClick={() => {
    setSeen(view);
    setOutcome(undefined);
    setMissed(undefined);
    setConfirmed(false);
    setAlso(undefined);
    asked.again();
  }}>Review the latest state</Button>;
  const about = props.about?.(seen);
  // The head is a part of the box that scrolls, and not of the form, because it can stay in sight only there.
  return <><div className="dialog-head"><Dialog.Title className="dialog-title">{props.title}</Dialog.Title>
    {about && <div className="dialog-about">{about}</div>}</div>
  <form onSubmit={event => { event.preventDefault(); void run(); }}>
    <div ref={said} className="dialog-body">
      {/* What gets proved is what stands here at the tap, so it stays that until the attempt is over, and after a lost answer too. */}
      <fieldset role="presentation" ref={fields} className="contents" disabled={proving !== null}>
        {props.impact(seen, sending || locked)}
        {props.children}
        {props.note && <Field label={props.note.label} hint={props.note.hint}>
          <textarea rows={2} maxLength={240} value={note} required={props.note.required}
            onChange={event => setNote(event.target.value)} /></Field>}
        {first && <label className="check"><input type="checkbox" checked={confirmed}
          onChange={event => setConfirmed(event.target.checked)} />{first}</label>}
        {second !== undefined && <label className="check"><input type="checkbox" checked={also === second}
          onChange={event => setAlso(event.target.checked ? second : undefined)} />{second}</label>}
      </fieldset>
      {isOnlyDown(seen, props.kind) && !isAtMachine(gate) && <p className="text-muted">From a remote browser this can only be turned down.</p>}
      {/* In words, because a touch screen shows no title of a button. */}
      {view.remote && !locked && !gate.available && !overtaken && <p role="status" className="callout" data-tone="warn">{gate.reason}</p>}
      {overtaken && !outcome && <div role="status" className="callout" data-tone="warn">
        {props.again ? <><strong>Something changed since you sent this.</strong> It may be that it was done. Look at the current state. The
          same request cannot be proved any more.</> : <><strong>Something changed while this was open.</strong> Look at
          the latest state before you go on.</>} {review}</div>}
      {missed && !locked && !overtaken && <p role="alert" className="callout" data-tone="warn"><strong>{props.again ? "This attempt did nothing." : "Nothing was done."}</strong> {missed}</p>}
      {asked.refused !== null && !outcome && <div role="alert" className="callout" data-tone="danger">
        <strong>This cannot be proved now.</strong> {asked.refused} {review}</div>}
      {outcome && outcome.status !== "confirmed" && <div role="alert" className="callout"
        data-tone={locked ? "unknown" : "danger"}>
        <strong>{locked ? "No answer. It may have happened." : "Not done."}</strong> {outcome.message}
        {locked && " Close this, check the current state, then retry from the notice."}
        {locked && props.after && ` ${props.after.lost}`}
        {/* From afar the service says only in its sentence that something changed. */}
        {outcome.status === "denied" && (outcome.code === "stale" || (view.remote && outcome.code === "forbidden")) && review}
      </div>}
      {left.length > 0 && <div role="alert" className="callout" data-tone="warn">
        <strong>Confirmed, but not everything after it was done.</strong>
        <ul>{left.map(text => <li key={text}>{text}</li>)}</ul>
      </div>}
      {following && props.after && <p role="status">{props.after.pending}</p>}
    </div>
    {proof && !locked && <div className="dialog-proof">
      <p role="status" className="needs-proof">{noTouch
        ? `No touch is needed. Your last proof counts for this until ${cover.time ? clock(cover.time.until) : "its time is over"}.`
        : proofText(proof, asked.method)}</p>
      {!sending && gate.available && gate.alone && <p className="text-muted">{gate.alone}</p>}
      {!covered && asked.minutes > 0 && <p className="text-muted">After it, most actions need no touch here for up to {asked.minutes} {asked.minutes === 1 ? "minute" : "minutes"}.</p>}
      {byPassword && <Field label="Your password">
        <input ref={secret} type="password" autoComplete="new-password" disabled={sending} onChange={event => setTyped(event.target.value !== "")} /></Field>}
    </div>}
    <div className="dialog-actions">
      <Button tone="quiet" onClick={props.close}>{locked || (sending && props.after) ? "Close" : props.leave ?? "Keep as is"}</Button>
      {!locked && <Button type="submit" told="group" tone={typeof tone === "function" ? tone(seen) : tone}
        gate={!gate.available && !overtaken ? gate : !ready ? { available: false, reason: "Complete the required fields first." }
          : overtaken ? { available: false, reason: props.again ? "Something changed since you sent this." : "Something changed. Review the latest state first." }
          : proof && !covered && !sending && asked.refused !== null ? { available: false, reason: "This cannot be proved now." }
          : proof && !covered && !sending && !asked.ready ? { available: false, reason: "One moment. The request for your proof is on its way." }
          : proof && !covered && !sending && byPassword && !typed ? { available: false, reason: "Type your password first." } : undefined}>
        {sending ? proving === "touch" && !byPassword ? `Waiting for ${proofName(asked.method)}` : "Waiting for confirmation" : typeof confirm === "function" ? confirm(seen) : confirm}</Button>}
    </div>
  </form></>;
}
