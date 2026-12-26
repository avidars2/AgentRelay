// The two stops of a remote page while it has no view: "Freeze all" and "Revoke all". They only take
// something away, so a signed-in page has them before anything can be seen.
// Without a sign-in it has neither. Also the preview's choice of a screen.
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Intent, Outcome } from "../contracts";
import { returnFocus } from "../components/focus";
import { useOverlay } from "../components/overlay";
import { Button } from "../components/ui";
import { noAnswer, type Actions } from "../shared/actions";
import type { LiveSource } from "../shared/live";
import type { RemotePage } from "../shared/remote-page";
import { RevokeAll } from "./remote-revoke";
import { earlyText as words, stopsAfterSignIn, stopsAgain } from "./remote-words";

export function Chooser({ page: { double } }: { page: RemotePage }) {
  return double && <label className="gate-double">Only in the preview, with invented data
    <select value={double.name} onChange={event => double.show(event.target.value)}>
      {double.names.map(item => <option key={item}>{item}</option>)}</select></label>;
}

type Sending = { source: Pick<LiveSource, "submit">; actions: Actions };

export function Stops({ page, out, ...sending }: Sending & { page: RemotePage; out: "sign_in" | "view" | null }) {
  const { freeze, revoke } = useSyncExternalStore(page.watch, page.stops);
  if (out) return <p className="gate-revoke">{out === "view" ? stopsAgain : stopsAfterSignIn}</p>;
  return <div className="gate-actions gate-revoke">
    <p>{freeze || revoke ? words.offer : words.later}</p>
    {revoke && <RevokeAll page={page} />}
    <FreezeEarly {...sending} able={freeze} />
  </div>;
}

// Before the first view. The service takes it with the lowest versions, because a freeze is never stale.
function FreezeEarly({ able, ...sending }: Sending & { able: boolean }) {
  const [open, setOpen] = useState(false), overlay = useOverlay(), opener = useRef<Element>(null), leave = useRef<HTMLDivElement>(null);
  const gate = able ? undefined : { available: false as const, reason: words.noFreeze };
  return <>
    {/* The dialog stays through a break, because it holds the only safe way to retry. */}
    {able && <Button tone="danger" aria-haspopup="dialog" onClick={() => setOpen(true)}>Freeze all</Button>}
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal container={overlay}>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="dialog revoke-dialog" aria-describedby={undefined}
          onOpenAutoFocus={event => {
            opener.current = document.activeElement;
            event.preventDefault();
            leave.current?.querySelector("button")?.focus();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (opener.current?.isConnected) returnFocus(opener.current);
          }}>
          <Dialog.Title className="dialog-title">Freeze all</Dialog.Title>
          <Freezing {...sending} gate={gate} leave={leave} close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}

function Freezing({ source, actions, gate, leave, close }: Sending & {
  gate: { available: false; reason: string } | undefined; leave: React.RefObject<HTMLDivElement | null>; close(): void;
}) {
  const [sending, setSending] = useState(false), [outcome, setOutcome] = useState<Outcome>();
  // One action, so a retry after a lost answer cannot freeze a second time.
  const intent = useRef<Intent>(null), mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function send() {
    if (sending) return;
    // After a refusal it is a new one.
    if (outcome?.status !== "unknown") intent.current = { kind: "freeze", enabled: true, policyVersion: 1, expectedVersion: 0, operationId: crypto.randomUUID() };
    setSending(true);
    const result = await actions.send(source, intent.current!, () => Date.now(), () => {});
    if (!mounted.current) return;
    setSending(false);
    setOutcome(result);
  }
  const done = outcome?.status === "confirmed", lost = outcome?.status === "unknown";
  return <>
    <div className="dialog-body">
      {done ? <p role="status">{words.frozen}</p> : words.freeze.map(text => <p key={text}>{text}</p>)}
      {outcome && !done && <p role="alert" className="callout" data-tone={lost ? "unknown" : "danger"}>
        <strong>{lost ? noAnswer : "Not done."}</strong> {outcome.message}</p>}
    </div>
    <div ref={leave} className="dialog-actions">
      <Button tone="quiet" onClick={close}>{outcome || sending ? "Close" : "Keep as is"}</Button>
      {!done && <Button tone="danger" told="words" onClick={() => void send()}
        gate={sending ? { available: false, reason: "Wait for the answer." } : gate}>{sending ? "Waiting for confirmation" : lost ? "Retry same request" : "Freeze all"}</Button>}
    </div>
  </>;
}
