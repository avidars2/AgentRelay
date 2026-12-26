// Remote access at the machine: set up, on and off, the addresses, the link to the relay and the
// password. It talks only to the route of remote access. What remote browsers see and how long a
// proof counts are ordinary settings, in remote.tsx.
import { useState, type ReactNode } from "react";
import { Button, Chip, Facts } from "../../components/ui";
import type { Capability } from "../../contracts";
import { canAddBrowser, hasNoLink, remoteProblems, shownLink, useRemoteAccess, type Known } from "../../shared/remote-access";
import { useWorkspace } from "../../shared/workspace";
import { AddressDialog, PasswordDialog, RemoteDialog, StartOverDialog, unfinished, type Remote } from "./remote-forms";
import { knowsLink, linkText, notHere, relayText, saidOf, stateText, synchronised, trust, weaker, type Said } from "./remote-words";

const no = (reason: string) => ({ available: false as const, reason });

export function RemoteAccess() {
  const { view, preview } = useWorkspace(), remote = useRemoteAccess();
  if (view.remote) return <p className="text-muted">The addresses, the password and the list of remote browsers are managed at the machine.</p>;
  // A source that reports the settings of remote browsers and has no route is only in tests.
  if (!remote) return view.remoteView || view.remoteMinutes ? null : <p>{notHere}</p>;
  if (remote.status === "absent") return <p>{notHere}</p>;
  return <>
    {preview?.remoteSituations && <label className="field settings-situation"><span>Show this situation</span>
      <select value={preview.remoteSituations.name} onChange={event => preview.remoteSituations!.show(event.target.value)}>
        {preview.remoteSituations.names.map(name => <option key={name}>{name}</option>)}</select>
      <small className="text-muted">Only in the preview. The browsers and addresses are invented.</small></label>}
    {remote.status === "unread" && <div role="alert" className="callout" data-tone="unknown">
      <p>{remote.now ? "The state of remote access could not be read again. This is from before."
        : "The state of remote access could not be read."}</p>
      <Button onClick={() => void remote.read()}>Look again</Button></div>}
    {remote.now ? <Managed remote={remote} now={remote.now} /> : remote.status === "reading" && <p role="status">Reading the state of remote access.</p>}
  </>;
}

function Managed({ remote: store, now }: { remote: Remote; now: Known }) {
  const { connection } = useWorkspace();
  const [said, setSaid] = useState<Said | null>(null), [wasUnfinished, setUnfinished] = useState(false);
  // What was said about the last request ends with the next one, wherever that is pressed.
  const remote: Remote = { ...store, async ask(wanted) {
    setSaid(null);
    const told = await store.ask(wanted);
    if (told.kind === "answer" && told.answer.ok && wanted.do === "set_up") setUnfinished(false);
    return told;
  } };
  const open: Capability | undefined = connection.state !== "online" ? no("Reconnect to the workspace service first.")
    : remote.busy ? no("Wait for the answer to the last change.") : undefined;
  const whole = open ?? (now.damaged ? no("Something stored is damaged. That comes first.") : undefined);
  const stored = whole ?? (now.store ? undefined : no("This computer has no credential store that can be used."));
  const ready = stored ?? (now.addresses ? undefined : no("Set up remote access first."));
  // off, start and delete_old say what they do on the button, and none of them lets anybody new in.
  const press = (wanted: "off" | "start" | "delete_old") => { void remote.ask({ do: wanted }).then(told => setSaid(saidOf(wanted, told))); };
  const here = now.browsers.filter(row => row.state !== "removed");
  const isUnfinished = wasUnfinished && !here.length;
  const isOver = now.mode === "revoked" || now.mode === "locked";
  // The end never waits for the answer to something else.
  const ending = connection.state !== "online" ? open : undefined;

  const access = <div className="settings-control">
    <p><Mark now={now} /> {stateText(now)}</p>
    {isUnfinished && isOver && <p className="callout" data-tone="warn">{unfinished}</p>}
    <div className="settings-inline">
      {!now.addresses && !now.damaged && <AddressDialog remote={remote} now={now} gate={stored} trigger="Set up" />}
      {now.addresses && now.mode === "off" && <RemoteDialog trigger="Turn on" title="Turn on remote access" confirm="Turn on" gate={ready}
        send={async () => saidOf("on", await remote.ask({ do: "on" }))}>
        {now.link === "broken" ? <p>{linkText.broken} You can turn access on now, but no remote browser gets in before that.</p> : <>
          {here.length > 0 && <p>The remote browsers that you added can get in from then on.</p>}
          <p>The service connects to the relay at <code>{now.addresses.relayAddress}</code></p></>}
        <p>{trust[now.addresses.way]}</p></RemoteDialog>}
      {/* Another try makes no link while there can be none. */}
      {now.mode === "on" && !now.open && !now.damaged && !hasNoLink(now) && <Button gate={stored} onClick={() => press("start")}>Try again</Button>}
      {now.mode === "on" && (now.open || !now.damaged) && <Button gate={ending} onClick={() => press("off")}>Turn off</Button>}
      {now.damaged === "rows" && <RemoteDialog trigger="Clear the damaged entry" title="Clear the damaged entry" confirm="Turn off and clear" gate={open}
        send={async () => saidOf("off", await remote.ask({ do: "off" }))}>
        <p>The browser with the damaged entry has to be added again. The others stay. If access was on, it is off afterwards.</p></RemoteDialog>}
      {(now.addresses || now.damaged || isUnfinished) && <StartOverDialog remote={remote} now={now} gate={open} onUnfinished={setUnfinished} />}
    </div>
    {isOver && !now.damaged && <LetBackInPlace />}
  </div>;

  const id = now.workspace ? <><code>{now.workspace}</code><p className="text-muted">For the configuration of the relay. It is no secret.</p></>
    : now.mode === "on" && !now.open ? <p>Not shown, because access is not open.</p>
    : here.length ? <p>Shown while access is on.</p> : <p>The relay does not know this computer yet. The id is shown once access is on.</p>;

  return <>
    {said && <p role="alert" className="callout" data-tone={said.tone}>{said.text}</p>}
    <Problems now={now} again={<Button gate={stored} onClick={() => press("delete_old")}>Try to delete them again</Button>} />
    <Facts rows={[
      ["Access", access],
      ["Relay", <p>{relayText(now)}</p>],
      ["Workspace id", id],
      ["Addresses", <div className="settings-control">
        {now.addresses ? <><p>Page: <code>{now.addresses.page}</code></p><p>Relay: <code>{now.addresses.relayAddress}</code></p>
          <p className="text-muted">{trust[now.addresses.way]}</p>
          <AddressDialog remote={remote} now={now} gate={stored} trigger="Change addresses" /></>
          : <p>No addresses are stored.{now.damaged && " “Start over” asks for new ones."}</p>}</div>],
      ["Password", <div className="settings-control">
        <p>{passwordText(now)}</p><p className="text-muted">{weaker}</p>
        <div className="settings-inline"><PasswordDialog remote={remote} now={now} gate={ready} />
          {now.password.set && <RemoteDialog trigger="Remove the password" title="Remove the password" confirm="Remove it" tone="danger" gate={whole}
            send={async () => saidOf("remove_password", await remote.ask({ do: "remove_password" }))}>
            <p>Remote browsers that use it are suspended. They need a new password, and then you let them back in. Those with a passkey stay.</p></RemoteDialog>}</div></div>],
      ["Remote browsers", <BrowsersPlace now={now} />]
    ]} />
  </>;
}

// It says the same as the sentence beside it.
function Mark({ now }: { now: Known }) {
  if (now.mode !== "on" || (!now.open && !hasNoLink(now))) return <Chip tone={now.mode === "off" ? "neutral" : "warn"}>Closed</Chip>;
  if (now.link === "connected") return <Chip tone="active">On</Chip>;
  if (!knowsLink(now)) return <Chip tone="neutral">Connection unknown</Chip>;
  return <Chip tone={shownLink(now) === "connecting" ? "neutral" : "warn"}>No connection</Chip>;
}

const passwordText = ({ password, open }: Known) => !password.set ? "None is set. A browser with a passkey needs none."
  : !open ? "One is set. Whether it works can be seen only while access is on."
  : password.works ? "One is set." : "One is set, but its key in the credential store is missing or damaged. Set a new one.";

function Problems({ now, again }: { now: Known; again: ReactNode }) {
  return <>
    {remoteProblems(now).filter(item => !item.key.startsWith("link")).map(item => <p key={item.key} className="callout" data-tone="warn">{item.text}
      {item.key === "damaged:numbers" && " Only “Start over” helps."}
      {item.key === "damaged:rows" && " Clear the damaged entry, or start over."}</p>)}
    {now.undeleted.length > 0 && <div>{again}</div>}
    {now.deleting.length > 0 && <p className="text-muted">The credential store is deleting old keys.</p>}
    {!now.store && <p className="callout" data-tone="warn">This computer has no credential store that can be used. Without one, remote access cannot be set up or turned on.</p>}
  </>;
}

// Named places for the steps after this one: the list, “Revoke all” and “Add a browser”, and the return.
function BrowsersPlace({ now }: { now: Known }) {
  const here = now.browsers.filter(row => row.state !== "removed"), keys = here.filter(row => row.method === "passkey");
  return <div className="settings-control">
    <p>{here.length ? `${here.length} of up to ${now.mostBrowsers} added, ${keys.length} with a passkey and ${here.length - keys.length} with the password.` : "None is added."}</p>
    {keys.some(row => row.synchronised) && <p className="text-muted">A passkey: {synchronised}</p>}
    <p className="text-muted">The list and “Add a browser” are not part of this version yet.</p>
    {now.link !== "none" && knowsLink(now) && !canAddBrowser(now) && <p>No browser can be added while there is no connection.</p>}
  </div>;
}
const LetBackInPlace = () => <p>Only “Let back in” opens it again, for the browsers that you choose. It is not part of this version yet.</p>;
