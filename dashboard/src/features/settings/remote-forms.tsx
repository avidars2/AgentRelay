// The dialogs of remote access. What they send is no action of the workspace, so they have a frame of their own.
import { Dialog } from "radix-ui";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { returnFocus } from "../../components/focus";
import { useOverlay } from "../../components/overlay";
import { Button, Field } from "../../components/ui";
import type { Capability } from "../../contracts";
import type { RemoteAddresses } from "../../live/contracts/remote";
import type { Known, useRemoteAccess } from "../../shared/remote-access";
import { useWorkspace } from "../../shared/workspace";
import { saidOf, trust, weaker, type Said } from "./remote-words";

export type Remote = NonNullable<ReturnType<typeof useRemoteAccess>>;
type Offered = RemoteAddresses & { way: "alone" | "apart" };
const no = (reason: string) => ({ available: false as const, reason });

type Frame = {
  trigger: string; title: string; confirm: string;
  // The button's own name where several have the same text.
  label?: string; gate?: Capability | undefined; tone?: "primary" | "danger";
  // Why it cannot be sent yet.
  missing?: string | null;
  // Null or "ok": done, and the dialog closes.
  send(): Promise<Said | null>;
  onOpen?: () => void; children: ReactNode;
};
export function RemoteDialog(props: Frame) {
  const [open, setOpen] = useState(false);
  const overlay = useOverlay(), opener = useRef<Element>(null);
  return <>
    <Button gate={props.gate} tone={props.tone === "danger" ? "danger" : "plain"} aria-haspopup="dialog" aria-label={props.label}
      onClick={() => { props.onOpen?.(); setOpen(true); }}>{props.trigger}</Button>
    <Dialog.Root open={open} onOpenChange={setOpen}><Dialog.Portal container={overlay}>
      <Dialog.Overlay className="overlay" />
      <Dialog.Content className="dialog" aria-describedby={undefined} onOpenAutoFocus={() => { opener.current = document.activeElement; }}
        onCloseAutoFocus={event => { event.preventDefault(); returnFocus(opener.current); }}>
        <Dialog.Title className="dialog-title">{props.title}</Dialog.Title>
        <Form {...props} close={() => setOpen(false)} />
      </Dialog.Content>
    </Dialog.Portal></Dialog.Root>
  </>;
}
function Form({ title, confirm, gate, tone = "primary", missing, send, children, close }: Frame & { close(): void }) {
  const { tell } = useWorkspace();
  const [sending, setSending] = useState(false), [said, setSaid] = useState<Said | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function run() {
    if (sending || missing || (gate && !gate.available)) return;
    setSending(true);
    setSaid(null);
    const next = await send();
    // Closed while it waited. What went wrong still has to be told.
    if (!mounted.current) { if (next) tell(title, next.text); return; }
    setSending(false);
    if (next && next.tone !== "ok") { setSaid(next); return; }
    if (next) tell(title, next.text);
    close();
  }
  return <form onSubmit={event => { event.preventDefault(); void run(); }}>
    <div className="dialog-body">{children}
      {said && <p role="alert" className="callout" data-tone={said.tone}>{said.text}</p>}</div>
    <div className="dialog-actions">
      <Button tone="quiet" onClick={close}>{said?.tone === "unknown" ? "Close" : "Keep as is"}</Button>
      <Button type="submit" tone={tone} gate={sending ? undefined : gate && !gate.available ? gate : missing ? no(missing) : undefined}>
        {sending ? "Waiting for the answer" : confirm}</Button>
    </div>
  </form>;
}

// Everybody who would go. A name is only ever text, and one that is written from right to left stays inside its own line.
export function Going({ now }: { now: Known }) {
  const here = now.browsers.filter(row => row.state !== "removed");
  if (!here.length) return <p>No remote browser is added, so none is removed.</p>;
  return <><p>{here.length === 1 ? "This remote browser is" : `These ${here.length} remote browsers are`} removed and {here.length === 1 ? "has" : "have"} to
    be added again:</p><ul>{here.map(row => <li key={row.id}><bdi>{row.name}</bdi></li>)}</ul></>;
}

type Text = { page: string; relayAddress: string; way: "alone" | "apart" | null };
const textOf = (from: Known["addresses"]): Text => ({
  page: from?.page ?? "", relayAddress: from?.relayAddress ?? "", way: from && from.way !== "attached" ? from.way : null });
const hostOf = (text: string) => { try { return new URL(text).host; } catch { return null; } };
// A browser copies the address of a page with a "/" at the end, and the service takes none.
const offered = ({ page, relayAddress, way }: Text): Offered | null => way &&
  { page: page.trim().replace(/\/$/, ""), relayAddress: relayAddress.trim(), way };
// local: only in a practice try, see localAddresses in the contract.
const atLocalhost = (address: string, scheme: string) => address.startsWith(scheme) && URL.canParse(address) && new URL(address).hostname === "localhost";
function flawOf(text: Text, local: boolean): string | null {
  const given = offered(text);
  if (!given) return "Choose how the relay is run.";
  const shape = (address: string, scheme: string) => address.startsWith(scheme) && hostOf(address) !== null;
  return !shape(given.page, "https://") && !(local && atLocalhost(given.page, "http://")) ? "The address of the page starts with https:// and a name."
    : !shape(given.relayAddress, "wss://") && !(local && atLocalhost(given.relayAddress, "ws://")) ? "The address of the relay starts with wss:// and a name." : null;
}
function AddressFields({ text, setText }: { text: Text; setText(next: Text): void }) {
  const name = useId(), hosts = [text.page, text.relayAddress].map(address => hostOf(address.trim()));
  return <>
    <Field label="Address of the page" hint="Where you open the page, for example https://agents.example.com">
      <input value={text.page} autoComplete="off" spellCheck={false} onChange={event => setText({ ...text, page: event.target.value })} /></Field>
    <Field label="Address of the relay" hint="For example wss://agents.example.com">
      <input value={text.relayAddress} autoComplete="off" spellCheck={false} onChange={event => setText({ ...text, relayAddress: event.target.value })} /></Field>
    <fieldset className="settings-choices"><legend>How the relay is run</legend>
      {(["alone", "apart"] as const).map(way => <label key={way} className="check">
        <input type="radio" name={name} checked={text.way === way} onChange={() => setText({ ...text, way })} />
        <span>{way === "alone" ? "Alone" : "Apart"}<small>{trust[way]}</small></span></label>)}</fieldset>
    {text.way === "alone" && hosts[0] && hosts[1] && hosts[0] !== hosts[1] && <p role="status" className="callout" data-tone="warn">
      These are two servers. “Alone” means that one server is both. Check the addresses, or choose “Apart”.</p>}
  </>;
}

export function AddressDialog({ remote, now, gate, trigger }: { remote: Remote; now: Known; gate: Capability | undefined; trigger: string }) {
  const [text, setText] = useState(() => textOf(now.addresses));
  const given = offered(text), old = now.addresses;
  const same = given && old && given.page === old.page && given.relayAddress === old.relayAddress && given.way === old.way;
  return <RemoteDialog trigger={trigger} gate={gate} title={old ? "Change the addresses" : "Set up remote access"} confirm={old ? "Change and remove" : "Set up"}
    tone={old ? "danger" : "primary"} missing={flawOf(text, now.localAddresses === true) ?? (same ? "Nothing has changed." : null)} onOpen={() => setText(textOf(now.addresses))}
    send={async () => {
      let wanted: "set_up" | "change_addresses" = old ? "change_addresses" : "set_up";
      let told = await remote.ask({ do: wanted, addresses: given! });
      // Without keys there is nothing to change. That is so after a "Start over" that was not finished.
      if (old && told.kind === "answer" && !told.answer.ok && told.answer.why === "not_set_up") {
        told = await remote.ask({ do: wanted = "set_up", addresses: given! });
      }
      return saidOf(wanted, told, undefined, now.localAddresses === true);
    }}>
    {old && <><Going now={now} /><p>Access ends. Afterwards only “Let back in” opens it again.</p></>}
    <AddressFields text={text} setText={setText} />
  </RemoteDialog>;
}

export function StartOverDialog({ remote, now, gate, onUnfinished }: {
  remote: Remote; now: Known; gate: Capability | undefined; onUnfinished(is: boolean): void }) {
  // The stored addresses are none that would be taken today. Only the service can say so.
  const [refused, setRefused] = useState(false);
  const [text, setText] = useState(() => textOf(now.addresses));
  const asks = !now.addresses || (refused && !now.open);
  return <RemoteDialog trigger="Start over" title="Start over with remote access" confirm="Remove all and start over" tone="danger" gate={gate}
    missing={asks ? flawOf(text, now.localAddresses === true) : null} onOpen={() => { setRefused(false); setText(textOf(now.addresses)); }}
    send={async () => {
      const told = await remote.ask({ do: "start_over", ...asks && { addresses: offered(text)! } });
      const failed = told.kind === "answer" && !told.answer.ok ? told.answer.why : null, after = remote.latest();
      if (told.kind === "answer" && told.answer.ok) { onUnfinished(false); return null; }
      if ((failed === "relay" || failed === "address") && !asks) {
        setRefused(true);
        return { tone: "warn", text: after?.open
          ? "Nothing was done, because the stored addresses cannot be used any more. Use “Change addresses” first."
          : "Nothing was done, because the stored addresses cannot be used any more. Enter new ones here." };
      }
      if (failed && after && !after.damaged && !after.open && ["store_locked", "no_store", "changed", "database"].includes(failed) &&
        after.browsers.every(row => row.state === "removed")) {
        onUnfinished(true);
        return { tone: "danger", text: `${saidOf("start_over", told, undefined, now.localAddresses === true)!.text} ${unfinished}` };
      }
      return saidOf("start_over", told, undefined, now.localAddresses === true);
    }}>
    <Going now={now} />
    <p>The keys of this computer are made anew, and access is off afterwards.{now.damaged === "numbers" && " The password is removed too."}</p>
    {asks && <AddressFields text={text} setText={setText} />}
  </RemoteDialog>;
}
export const unfinished = "Every remote browser is removed, and access stays closed. Start over again.";

// The two texts are read once, when they are sent, and the fields are empty from then on. No state ever has them.
export function PasswordDialog({ remote, now, gate }: { remote: Remote; now: Known; gate: Capability | undefined }) {
  const first = useRef<HTMLInputElement>(null), second = useRef<HTMLInputElement>(null);
  return <RemoteDialog trigger={now.password.set ? "Change the password" : "Set a password"} confirm="Save" gate={gate}
    title={now.password.set ? "Change the password" : "Set a password"} send={async () => {
      const fields = [first.current!, second.current!], [password, again] = fields.map(field => field.value) as [string, string];
      for (const field of fields) field.value = "";
      first.current?.focus();
      if (password !== again) return { tone: "warn", text: "The two are not the same. Nothing was sent. Type both again." };
      return saidOf("set_password", await remote.ask({ do: "set_password", password }));
    }}>
    <p>{weaker}</p>
    <p>For browsers without a passkey. It has at least 12 characters.</p>
    {now.password.set && <p>{now.open ? "Every remote browser that uses the old one has to prove itself again."
      : "Every remote browser that uses the old one is suspended until you let it back in."}</p>}
    <Field label="Password"><input ref={first} type="password" autoComplete="new-password" /></Field>
    <Field label="The same again"><input ref={second} type="password" autoComplete="new-password" /></Field>
  </RemoteDialog>;
}
