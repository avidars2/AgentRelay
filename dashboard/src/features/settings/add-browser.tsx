// "Add a browser" at the machine: the one-time link, then the browser that used it, then its fingerprint.
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { returnFocus } from "../../components/focus";
import { useOverlay } from "../../components/overlay";
import { Button, Field } from "../../components/ui";
import type { Capability } from "../../contracts";
import { canAddBrowser, type Known } from "../../shared/remote-access";
import { useWorkspace } from "../../shared/workspace";
import { QrCode } from "./add-browser-code";
import "./add-browser.css";
import { createAdding, type Adding, type AddingStore } from "./add-browser-state";
import { lostText, oldGone, oldIsGone, permitUnknown, removedOld, type AddSaid } from "./add-browser-words";
import type { Remote } from "./remote-forms";
import { synchronised, weaker } from "./remote-words";

const no = (reason: string) => ({ available: false as const, reason });
export type Old = Readonly<{ id: string; name: string }>;
type Open = Readonly<{ store: AddingStore;
  // The browser that goes when the new one is added. A copy, because its row can go first.
  replaces: Old | null }>;

// For the part that holds the list. Unmounted, it ends the link.
export function useAdding(remote: Remote) {
  const { tell } = useWorkspace();
  const [open, setOpen] = useState<Open | null>(null), store = open?.store;
  // The pressed button itself: a click does not move the focus to it in every browser.
  const opener = useRef<Element>(null);
  useEffect(() => store ? () => store.close() : undefined, [store]);
  return {
    open, opener,
    begin(replaces: Old | null, from: Element | null) {
      opener.current = from;
      store?.close();
      setOpen({ replaces, store: createAdding(remote, replaces?.id ?? null, text => tell(titleOf(replaces), text)) });
    },
    close() { store?.close(); setOpen(null); }
  };
}
const titleOf = (replaces: Old | null) => replaces ? "Replace a browser" : "Add a browser";

// It stays while it is open, also when the connection or access ends meanwhile. next: where the
// keyboard goes on when the button that opened it is gone.
export function AddDialog({ adding: { open, opener, begin, close }, now, busy, next }: {
  adding: ReturnType<typeof useAdding>; now: Known; busy: boolean; next(): Element | null }) {
  const overlay = useOverlay();
  return <Dialog.Root open={open !== null} onOpenChange={is => { if (!is) close(); }}><Dialog.Portal container={overlay}>
    <Dialog.Overlay className="overlay" />
    <Dialog.Content className="dialog" aria-describedby={undefined} onCloseAutoFocus={event => { event.preventDefault(); returnFocus(opener.current?.isConnected ? opener.current : next()); }}>
      <Dialog.Title className="dialog-title">{titleOf(open?.replaces ?? null)}</Dialog.Title>
      {open && <Steps key={open.store.number} adding={open.store} now={now} replaces={open.replaces} again={() => begin(open.replaces, opener.current)} busy={busy} close={close} />}
    </Dialog.Content>
  </Dialog.Portal></Dialog.Root>;
}

const timeText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const statusText = (state: Adding) => state.at === "making" ? "Asking for a link."
  : state.at !== "open" ? "" : { link: "Waiting for a browser to use the link.", browser: "A browser is using the link. Go on in that browser.",
    confirm: "A browser is waiting for you to compare and add it.", adding: "The browser is being added." }[state.shown.step];

function Steps({ adding, now, replaces, again, busy, close }: {
  adding: AddingStore; now: Known; replaces: Old | null; again(): void; busy: boolean; close(): void }) {
  const { connection, preview } = useWorkspace(), state = useSyncExternalStore(adding.subscribe, adding.state);
  const [typed, setTyped] = useState(""), [name, setName] = useState<string | null>(null);
  const can = canAddBrowser(now), isLost = !can && (state.at === "making" || state.at === "open");
  // Without a connection nothing of it can be used. It stands here again when the connection is back.
  const open = state.at === "open" && can ? state : null, waits = open?.shown.step === "confirm" ? open.shown : null;
  // An answer that never came counts too: the page says so until the next try.
  const isPressed = state.at === "open" && (state.sending || state.shown.step === "adding" || state.said?.tone === "unknown");
  const isGone = (said: AddSaid) => said.old === true && replaces !== null && oldIsGone(now, replaces.id);
  const textOf = (said: AddSaid) => isGone(said) ? oldGone : said.text;
  const permit = state.at === "added" && state.permit ? removedOld(state.permit) : null;
  const offline = connection.state === "online" ? undefined : no("Reconnect to the workspace service first.");
  const given = name ?? waits?.name ?? "", letters = waits ? waits.toType * (waits.groups[0]?.length ?? 4) : 0;
  const isTyped = /^[a-f0-9]*$/i.test(typed.replace(/[\s-]/g, "")) && typed.replace(/[\s-]/g, "").length === letters;
  const gate = !waits || open!.sending ? undefined : offline ?? (!open!.heard ? no("The service does not answer at the moment.")
    : busy ? no("Wait for the answer to the last change.") : !waits.connected ? no("The browser is not connected at the moment.")
    : !isTyped ? no(`Type the last ${waits.toType} groups, ${letters} characters from 0 to 9 and a to f.`) : !given.trim() ? no("Give the browser a name.") : undefined);
  async function add() {
    if (!waits || open!.sending || gate) return;
    // Read from the browser anew for each try.
    setTyped("");
    await adding.add(typed, given);
  }
  return <form onSubmit={event => { event.preventDefault(); void add(); }}>
    <div className="dialog-body">
      {replaces && (state.at === "making" || state.at === "open") && <p>It takes the place of <bdi>{replaces.name}</bdi>, which stays until the new one is added.</p>}
      <p role="status" className={statusText(state) && can ? "" : "sr-only"}>{can && statusText(state)}</p>
      {isLost && <p role="alert" className="callout" data-tone="warn">{lostText(now, isPressed)}</p>}
      {open && !open.heard && <p role="alert" className="callout" data-tone="unknown">The service does not answer. What you see here is from before. The page asks again every second.</p>}
      {open?.said && <p role="alert" className="callout" data-tone={open.said.tone}>{textOf(open.said)}</p>}
      {open?.shown.step === "link" && <LinkStep link={open.link} />}
      {waits && <>
        <p>{waits.name ? <>It calls itself <bdi>{waits.name}</bdi>. </> : ""}It uses {waits.method === "passkey" ? "a passkey." : "the password."}</p>
        {(waits.method === "password" || waits.synchronised) && <p className="text-muted">{waits.method === "password" ? weaker : `The passkey: ${synchronised}`}</p>}
        {!waits.connected && <p className="callout" data-tone="warn">The browser is not connected at the moment. Open its page again.</p>}
        <div><p>The browser has to show these groups first:</p>
          <p className="add-browser-groups">{waits.groups.join(" ")}</p>
          <p>If it shows others, cancel. Then somebody else’s browser may have used the link.</p></div>
        <Field label={`The last ${waits.toType} groups that the browser shows`} hint={`${letters} characters. ${waits.left === 1 ? "One try is left." : `${waits.left} tries are left.`}`}>
          <input className="add-browser-typed" value={typed} readOnly={open!.sending} autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false}
            onChange={event => setTyped(event.target.value)} /></Field>
        <Field label="Name" hint="At most 40 characters. A name proves nothing.">
          <input dir="auto" value={given} readOnly={open!.sending} autoComplete="off" spellCheck={false} onChange={event => setName(event.target.value)} /></Field>
        {preview?.remoteSituations?.phone && <p className="text-muted">Only in the preview: the invented phone shows {preview.remoteSituations.phone}.</p>}
      </>}
      {open && open.seconds !== null && <p>Time left: <span role="timer" className="tabular-nums">{timeText(open.seconds)}</span></p>}
      {state.at === "over" && <p role="alert" className="callout" data-tone={state.said.tone}>{textOf(state.said)}</p>}
      {state.at === "added" && <>
        <p role="alert" className="callout" data-tone="ok">{state.name ? <><bdi>{state.name}</bdi> is added.</> : "The browser is added."}{replaces && <> <bdi>{replaces.name}</bdi> is removed.</>}</p>
        {permit && <p className="callout" data-tone={permit.tone}>{permit.text}</p>}
        {state.lost && replaces && <p className="callout" data-tone="unknown">{permitUnknown}</p>}</>}
    </div>
    <div className="dialog-actions">
      <Button tone="quiet" onClick={close}>{open || state.at === "making" && can ? "Cancel" : "Close"}</Button>
      {waits && <Button type="submit" tone="primary" gate={gate}>{open!.sending ? "Waiting for the answer" : "Add"}</Button>}
      {state.at === "over" && can && !isGone(state.said) && <Button tone="primary" gate={offline ?? (busy ? no("Wait for the answer to the last change.") : undefined)} onClick={again}>Make a new link</Button>}
    </div>
  </form>;
}

function LinkStep({ link }: { link: string | null }) {
  // Said only after the browser confirms. A refusal leaves the text to select.
  const [copied, setCopied] = useState<"yes" | "no">();
  if (!link) return <p>The time of this link is over.</p>;
  async function copy(text: string) {
    try {
      // Missing where the browser does not count the page as secure.
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }
  return <>
    <p>Scan the code with the phone, or open the link in the browser that you want to add. It works once, and it is gone when you close this.</p>
    <QrCode text={link} />
    <code className="add-browser-link">{link}</code>
    <div className="settings-inline"><Button onClick={() => void copy(link)}>Copy the link</Button>
      <span role="status" className="text-muted">{copied === "yes" ? "Copied. Whoever gets it before you use it can take its place."
        : copied === "no" ? "The browser did not allow copying. Select the text and copy it yourself." : "A copy stays in the clipboard, where other programs can read it."}</span></div>
  </>;
}
