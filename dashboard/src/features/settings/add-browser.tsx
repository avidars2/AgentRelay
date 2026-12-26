// "Add a browser" at the machine: the one-time link, then the browser that used it, then its fingerprint.
import { Dialog } from "radix-ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { returnFocus } from "../../components/focus";
import { useOverlay } from "../../components/overlay";
import { Button, Field } from "../../components/ui";
import type { Capability } from "../../contracts";
import type { Known } from "../../shared/remote-access";
import { useWorkspace } from "../../shared/workspace";
import { QrCode } from "./add-browser-code";
import "./add-browser.css";
import { createAdding, type Adding, type AddingStore } from "./add-browser-state";
import { permitText, permitUnknown } from "./add-browser-words";
import type { Remote } from "./remote-forms";
import { linkText, synchronised, weaker } from "./remote-words";

const no = (reason: string) => ({ available: false as const, reason });
type Old = { id: string; name: string };
type Props = { remote: Remote; now: Known; gate: Capability | undefined;
  // The browser that goes when the new one is added.
  replaces?: Old };

// It stays mounted while the dialog is open, also when access ends meanwhile. Unmounted, it ends the link.
export function AddBrowser({ remote, now, gate, replaces }: Props) {
  const { tell } = useWorkspace();
  const [adding, setAdding] = useState<AddingStore | null>(null);
  const overlay = useOverlay(), opener = useRef<Element>(null);
  useEffect(() => adding ? () => adding.close() : undefined, [adding]);
  const title = replaces ? "Replace a browser" : "Add a browser";
  const isOn = now.mode === "on" && now.open && now.addresses !== null;
  const here = now.browsers.filter(row => row.state !== "removed" && row.id !== replaces?.id).length;
  const begin = () => {
    adding?.close();
    setAdding(createAdding(remote, replaces?.id ?? null, text => tell(title, text)));
  };
  const close = () => { adding?.close(); setAdding(null); };
  return <>
    {isOn && <Button gate={gate ?? (here < now.mostBrowsers ? undefined : no(`Up to ${now.mostBrowsers} browsers can be added. Remove one first.`))}
      aria-haspopup="dialog" onClick={begin}>{replaces ? "Replace" : title}</Button>}
    <Dialog.Root open={adding !== null} onOpenChange={next => { if (!next) close(); }}><Dialog.Portal container={overlay}>
      <Dialog.Overlay className="overlay" />
      <Dialog.Content className="dialog" aria-describedby={undefined} onOpenAutoFocus={() => { opener.current = document.activeElement; }}
        onCloseAutoFocus={event => { event.preventDefault(); returnFocus(opener.current); }}>
        <Dialog.Title className="dialog-title">{title}</Dialog.Title>
        {adding && <Steps key={adding.number} adding={adding} now={now} replaces={replaces} again={isOn ? begin : null} busy={remote.busy !== null} close={close} />}
      </Dialog.Content>
    </Dialog.Portal></Dialog.Root>
  </>;
}

const timeText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const statusText = (state: Adding) => state.at === "making" ? "Asking for a link."
  : state.at !== "open" ? "" : { link: "Waiting for a browser to use the link.", browser: "A browser is using the link. Go on in that browser.",
    confirm: "A browser is waiting for you to compare and add it.", adding: "The browser is being added." }[state.shown.step];

function Steps({ adding, now, replaces, again, busy, close }: {
  adding: AddingStore; now: Known; replaces: Old | undefined; again: (() => void) | null; busy: boolean; close(): void }) {
  const { connection, preview } = useWorkspace(), state = useSyncExternalStore(adding.subscribe, adding.state);
  const [typed, setTyped] = useState(""), [name, setName] = useState<string | null>(null);
  const open = state.at === "open" ? state : null, waits = open?.shown.step === "confirm" ? open.shown : null;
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
      {replaces && state.at !== "added" && <p>It takes the place of <bdi>{replaces.name}</bdi>, which stays until the new one is added.</p>}
      <p role="status" className={statusText(state) ? "" : "sr-only"}>{statusText(state)}</p>
      {open && !open.heard && <p role="alert" className="callout" data-tone="unknown">The service does not answer. What you see here is from before. The page asks again every second.</p>}
      {open?.said && <p role="alert" className="callout" data-tone={open.said.tone}>{open.said.text}</p>}
      {open?.shown.step === "link" && <LinkStep link={open.link} now={now} />}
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
      {state.at === "over" && <p role="alert" className="callout" data-tone={state.said.tone}>{state.said.text}</p>}
      {state.at === "added" && <>
        <p role="alert" className="callout" data-tone="ok">{state.name ? <><bdi>{state.name}</bdi> is added.</> : "The browser is added."}{replaces && <> <bdi>{replaces.name}</bdi> is removed.</>}</p>
        {state.permit && <p className="callout" data-tone="warn">{permitText[state.permit]}</p>}
        {state.lost && replaces && <p className="callout" data-tone="unknown">{permitUnknown}</p>}</>}
    </div>
    <div className="dialog-actions">
      <Button tone="quiet" onClick={close}>{open || state.at === "making" ? "Cancel" : "Close"}</Button>
      {waits && <Button type="submit" tone="primary" gate={gate}>{open!.sending ? "Waiting for the answer" : "Add"}</Button>}
      {state.at === "over" && again && <Button tone="primary" gate={offline ?? (busy ? no("Wait for the answer to the last change.") : undefined)} onClick={again}>Make a new link</Button>}
    </div>
  </form>;
}

function LinkStep({ link, now }: { link: string | null; now: Known }) {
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
    {now.link !== "connected" && <p className="callout" data-tone="warn">{linkText[now.link]} The link works only while the relay is connected.</p>}
    <p>Scan the code with the phone, or open the link in the browser that you want to add. It works once, and it is gone when you close this.</p>
    <QrCode text={link} />
    <code className="add-browser-link">{link}</code>
    <div className="settings-inline"><Button onClick={() => void copy(link)}>Copy the link</Button>
      <span role="status" className="text-muted">{copied === "yes" ? "Copied. Whoever gets it before you use it can take its place."
        : copied === "no" ? "The browser did not allow copying. Select the text and copy it yourself." : "A copy stays in the clipboard, where other programs can read it."}</span></div>
  </>;
}
