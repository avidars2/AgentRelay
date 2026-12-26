// The received folder of this computer (AR7): whether it can be used, what waits in it, the space that
// stays free, and another folder in two steps. The service looks at the disk and decides.
import { useState, type FormEvent, type ReactNode } from "react";
import type { Outcome, ReceivedLook, ReceivedView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Empty, Facts, Field, GivenName, Path, Unknown } from "../../components/ui";
import { ago } from "../../shared/format";
import { fileCount, sizeText } from "../../shared/questions";
import { receivedLimits, receivedRefusals } from "../../shared/received";
import { cloudText, mayBeMac, nearText, receivedText, receivedTone } from "../../shared/receiving";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { KeepFocus } from "../history/keep-focus";
import { freshLook } from "./model";

const GB = 1_000_000_000;
const transfers = (count: number) => `${count.toLocaleString("en-GB")} ${count === 1 ? "transfer" : "transfers"}`;

// The view does not say when it was. While the folder works it is taken as current.
const lastLook = <span className="text-muted fi-line">From the last look at it. When that was is not reported.</span>;
function Holds({ holds }: Pick<ReceivedView, "holds">) {
  const { view } = useWorkspace();
  if (!holds) return <Unknown />;
  return !holds.transfers && holds.whole ? "Nothing that AgentRelay put there"
    : <>{!holds.whole && "At least "}{transfers(holds.transfers)}, {sizeText(holds.bytes)}{holds.transfers > 0 && `, the oldest from ${ago(view, holds.oldest)}`}</>;
}

// Two presses do one thing. The answer comes as a notice.
function useOnce() {
  const [busy, setBusy] = useState(false);
  return [busy, async (send: () => Promise<Outcome>) => {
    if (busy) return;
    setBusy(true);
    await send();
    setBusy(false);
  }] as const;
}

type Part = ReceivedView["unnamed"][number];
function Unnamed({ part, remove }: { part: Part; remove: () => void }) {
  const { view, submit, can, nameOf } = useWorkspace();
  const [busy, once] = useOnce();
  return <li className="fi-entry">
    <div><GivenName name={part.name} /></div>
    <p className="text-muted">{fileCount(part.files)}, {sizeText(part.bytes)}, from <bdi>{nameOf(part.machine)}</bdi>, {ago(view, part.at)}</p>
    <div className="fi-actions">
      <Button gate={can("received_name")} aria-label={`Try again: ${part.name}`}
        onClick={() => void once(() => submit({ kind: "received_name", partId: part.id, policyVersion: view.policyVersion }))}>{busy ? "Trying" : "Try again"}</Button>
      <Button tone="danger" gate={can("received_delete")} aria-haspopup="dialog" aria-label={`Delete these files: ${part.name}`} onClick={remove}>Delete these files</Button>
    </div>
  </li>;
}

function Reserve({ received }: { received: ReceivedView }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const { can } = useWorkspace();
  const least = receivedLimits.leastReserve / GB, bytes = /^\d{1,6}$/.test(text.trim()) ? Number(text) * GB : 0;
  return <>
    <Button gate={can("received_reserve")} aria-haspopup="dialog" onClick={() => { setText(String(Math.round(received.reserve / GB))); setOpen(true); }}>Change the reserve</Button>
    <ActionDialog kind="received_reserve" open={open} onOpenChange={setOpen} title="Change the reserve" confirm="Save the reserve"
      impact={seen => <><Facts rows={[["Now", sizeText(seen.received?.reserve ?? received.reserve)]]} />
        <p>This much stays free on the drive of the received folder. A transfer that does not fit beside it does not arrive.</p></>}
      body={seen => bytes >= receivedLimits.leastReserve && bytes !== seen.received?.reserve ? { kind: "received_reserve", bytes, policyVersion: seen.policyVersion } : null}>
      <Field label="Space that stays free, in GB" hint={`A whole number, at least ${least}.`}>
        <input type="text" inputMode="numeric" value={text} onChange={event => setText(event.target.value)} /></Field>
    </ActionDialog>
  </>;
}

function Found({ look }: { look: ReceivedLook }) {
  return <>
    <Facts rows={[["Folder", <><Path>{look.path}</Path>{look.path !== look.given && <span className="text-muted fi-line">The path that you typed leads here.</span>}</>],
      ["On the disk", !look.there ? "Not there yet. AgentRelay makes this folder, and none above it." : look.filled ? "There, and something is in it" : "There, and empty"]]} />
    {look.near.map(code => <p key={code} className="callout" data-tone="danger">{nearText[code]}</p>)}
    {look.cloud && <p className="callout" data-tone="warn">{cloudText}</p>}
  </>;
}

function Move({ received }: { received: ReceivedView }) {
  const { view, submit, can } = useWorkspace();
  const [path, setPath] = useDraft("files.received", "");
  const [refused, setRefused] = useState<{ path: string; text: string; before: string | undefined } | null>(null);
  // Both are a yes to what the dialog shows, so each opening starts without them.
  const [ticks, setTicks] = useState({ filled: false, running: false });
  const [asking, setAsking] = useState(false);
  const [busy, once] = useOnce();
  const typed = path.trim(), able = can("received_look"), choose = can("received_choose"), found = freshLook(received.look, typed, view.now);
  // As for an approved folder: a refused look is the newer answer.
  const no = refused?.path === typed && (!found || found.id === refused.before) ? refused : null, look = no ? null : found;
  const same = !!look && look.path === received.path;
  function find(event: FormEvent) {
    event.preventDefault();
    if (!typed || !able.available) return;
    void once(async () => {
      setRefused(null);
      const before = received.look?.id, outcome = await submit({ kind: "received_look", path: typed });
      if (outcome.status === "denied") setRefused({ path: typed, text: outcome.message, before });
      return outcome;
    });
  }
  const title = received.path === null ? "Choose the folder yourself" : "Use another folder";
  return <section className="fi-add" aria-label={title}>
    <h3 className="fi-small">{title}</h3>
    <form onSubmit={find}>
      <Field label="Full path of the received folder" hint={`A folder beside your project works, and one in it does not. Looking changes nothing.${mayBeMac(view) ? " On a Mac the system may ask whether AgentRelay may use the folder." : ""}`}>
        <input type="text" value={path} maxLength={4_096} spellCheck={false} autoComplete="off" autoCapitalize="off" onChange={event => setPath(event.target.value)} /></Field>
      <Button type="submit" gate={!able.available ? able : typed ? undefined : { available: false, reason: "Type the full path of a folder first." }}>
        {busy ? "Looking" : "Look at this folder"}</Button>
    </form>
    <div role="status">{no && <p className="callout" data-tone="danger">{no.text}</p>}
      {look && <p>{same ? "This is the received folder already." : look.near.length ? "This folder cannot be the received folder." : "Nothing has changed yet. Check what AgentRelay found."}</p>}</div>
    {look && <div className="fi-found">
      <Found look={look} />
      {!same && !look.near.length && <Button tone="primary" aria-haspopup="dialog" onClick={() => { setTicks({ filled: false, running: false }); setAsking(true); }}
        gate={choose.available && received.unnamed.length ? { available: false, reason: "A transfer has no final name yet. Try it again or delete its files first." } : choose}>Use this folder</Button>}
    </div>}
    <ActionDialog kind="received_choose" open={asking} onOpenChange={setAsking} title="Use this folder for what arrives" confirm="Use this folder"
      impact={seen => {
        const shown = freshLook(seen.received?.look, typed, seen.now);
        return !shown ? <p className="callout" data-tone="warn">This look at the folder is too old. Look at the folder again.</p> : <>
          <Found look={shown} />
          {seen.received?.path && <Facts rows={[["Until now", <Path>{seen.received.path}</Path>]]} />}
          <p>{seen.receives?.some(item => item.on) ? "Files from your other computers arrive here from now on." : "No computer may send files here yet. Once you switch that on under Machines, they arrive in this folder."}{seen.received?.path && " Files in the old folder stay there."}</p>
          <p>A project without Git and without a chat that AgentRelay knows is not noticed.</p>
          {shown.filled && <label className="check"><input type="checkbox" checked={ticks.filled} onChange={event => setTicks({ ...ticks, filled: event.target.checked })} />
            Something is in this folder. Use it all the same</label>}
          {seen.received?.path && <label className="check"><input type="checkbox" checked={ticks.running} onChange={event => setTicks({ ...ticks, running: event.target.checked })} />
            If transfers are arriving, end them. Their unfinished parts are deleted. Without this, the folder does not change while one arrives</label>}</>;
      }}
      body={seen => {
        const shown = freshLook(seen.received?.look, typed, seen.now);
        return shown && !shown.near.length && (!shown.filled || ticks.filled)
          ? { kind: "received_choose", lookId: shown.id, path: shown.path, filled: shown.filled, endRunning: ticks.running, policyVersion: seen.policyVersion } : null;
      }}
      onDone={outcome => { if (outcome.status === "confirmed") setPath(undefined); }} />
  </section>;
}

export function ReceivedFolder() {
  const { view, submit, can, nameOf } = useWorkspace();
  const { received, receives = [] } = view;
  const [checking, once] = useOnce();
  // The dialog stays about its transfer, also when that one leaves the list.
  const [removing, setRemoving] = useState<string | null>(null);
  const able = can("received_look");
  if (!received) return <Empty>{able.available ? "Receiving files is not connected to this workspace service." : able.reason}</Empty>;
  const { path, proposed, state, free, reserve, testedAt, testing, near, cloud, unnamed, strange } = received;
  const place = path ?? proposed, from = receives.filter(item => item.on);
  return <KeepFocus label="The received folder" className="fi-block">
    <div className="fi-entry">
      {place !== null && <h3><Path>{place}</Path></h3>}
      <div role="status"><p className="callout" data-tone={receivedTone(received)}>{testing ? "The test of the folder is running." : receivedText(view, received)}</p></div>
      {near.map(code => <p key={code} className="callout" data-tone="warn">{nearText[code]}</p>)}
      {cloud && <p className="callout" data-tone="warn">{cloudText}</p>}
      <Facts rows={[["Takes files from", from.length ? <bdi>{from.map(item => nameOf(item.machine)).join(", ")}</bdi> : "No computer. You switch it on here, under Machines, in the entry of the other computer."],
        ...path !== null ? [["In it", <><Holds holds={received.holds} />{received.holds && state !== "ready" && lastLook}</>] as [string, ReactNode], ["Free on its drive", free === null ? <Unknown /> : <>{sizeText(free)}{state !== "ready" && lastLook}</>] as [string, ReactNode],
          ["Last test", testedAt === null ? <Unknown /> : ago(view, testedAt)] as [string, ReactNode]] : [],
        ["Reserve", `${sizeText(reserve)} have to stay free`]]} />
      <div className="fi-actions">
        {path !== null && <Button gate={testing ? { available: false, reason: "A test is running." } : can("received_check")} onClick={() => void once(() => submit({ kind: "received_check" }))}>
          {checking || testing ? "Checking" : "Check again"}</Button>}
        <Reserve received={received} />
      </div>
    </div>
    {unnamed.length > 0 && <><p className="callout" data-tone="warn">{receivedRefusals.unnamed}</p>
      <ul className="fi-list" aria-label="Transfers without a final name">{unnamed.map(part => <Unnamed key={part.id} part={part} remove={() => setRemoving(part.id)} />)}</ul></>}
    {strange.length > 0 && <div className="fi-entry"><p>AgentRelay does not know these in the received folder, or could not remove them. It leaves them there.</p>
      <ul className="fi-closed" aria-label="Unknown names in the received folder">{strange.map(name => <li key={name}><Path>{name}</Path></li>)}</ul>
      {strange.length >= receivedLimits.noticed && <p className="text-muted">There can be more. Only the first {receivedLimits.noticed} are shown.</p>}</div>}
    <Move received={received} />
    <ActionDialog kind="received_delete" open={removing !== null} onOpenChange={open => { if (!open) setRemoving(null); }} title="Delete these received files" confirm="Delete these files" tone="danger"
      impact={seen => {
        const part = seen.received?.unnamed.find(item => item.id === removing);
        return !part ? <p className="callout" data-tone="warn">This transfer is not waiting for a name any more.</p> : <>
          <Facts rows={[["Files", <><GivenName name={part.name} /><span className="fi-line">{fileCount(part.files)}, {sizeText(part.bytes)}</span></>], ["From", <bdi>{nameOf(part.machine)}</bdi>]]} />
          <p>They are deleted from the received folder and do not count as arrived. The originals on the other computer stay.</p></>;
      }}
      body={seen => seen.received?.unnamed.some(item => item.id === removing) ? { kind: "received_delete", partId: removing!, policyVersion: seen.policyVersion } : null} />
  </KeepFocus>;
}
