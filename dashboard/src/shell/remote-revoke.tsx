// "Revoke all" on the page of a remote browser: the question before it, with the one about the work. It
// stands in the menu of the page and where a signed-in page waits for its view. What comes of it is a screen of its own.
import { Dialog } from "radix-ui";
import { useId, useRef, useState } from "react";
import { returnFocus } from "../components/focus";
import { useOverlay } from "../components/overlay";
import { Button } from "../components/ui";
import type { RemotePage } from "../shared/remote-page";
import { revokeText as words } from "./remote-words";

export function RevokeAll({ page }: { page: RemotePage }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button tone="danger" aria-haspopup="dialog" onClick={() => setOpen(true)}>Revoke all</Button>
    <RevokeDialog page={page} open={open} onOpenChange={setOpen} />
  </>;
}

export function RevokeDialog({ page, open, onOpenChange }: { page: RemotePage; open: boolean; onOpenChange(open: boolean): void; }) {
  const overlay = useOverlay(), opener = useRef<Element>(null), leave = useRef<HTMLDivElement>(null);
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal container={overlay}>
      <Dialog.Overlay className="overlay" />
      <Dialog.Content className="dialog revoke-dialog" aria-describedby={undefined}
        // Never the button that does it, so a second press of the same key ends nothing.
        onOpenAutoFocus={event => {
          opener.current = document.activeElement;
          event.preventDefault();
          leave.current?.querySelector("button")?.focus();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          // The page went with the dialog. Its next screen has the focus already.
          if (opener.current?.isConnected) returnFocus(opener.current);
        }}>
        <Dialog.Title className="dialog-title">{words.title}</Dialog.Title>
        <Question page={page} leave={leave} close={() => onOpenChange(false)} />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function Question({ page, leave, close }: { page: RemotePage; leave: React.RefObject<HTMLDivElement | null>; close(): void }) {
  const [freeze, setFreeze] = useState(false), [refused, setRefused] = useState(false), name = useId();
  const choice = (value: boolean, label: string, hint: string) => <label className="revoke-choice">
    <input type="radio" name={name} checked={freeze === value} onChange={() => setFreeze(value)} />
    <span><b>{label}</b><small>{hint}</small></span></label>;
  // No form, so Enter in a choice sends nothing.
  return <>
    <div className="dialog-body">
      {words.text.map(text => <p key={text}>{text}</p>)}
      <fieldset className="revoke-choices"><legend>{words.ask}</legend>
        {choice(false, words.only, words.onlyHint)}
        {choice(true, words.freeze, words.freezeHint)}</fieldset>
      {refused && <p role="alert" className="callout" data-tone="danger">{words.notNow}</p>}
    </div>
    <div ref={leave} className="dialog-actions">
      <Button tone="quiet" onClick={close}>Keep as is</Button>
      <Button tone="danger" onClick={() => page.revoke.ask(freeze) ? close() : setRefused(true)}>Revoke all</Button>
    </div>
  </>;
}
