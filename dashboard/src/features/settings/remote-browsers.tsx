// The remote browsers that were added, at the machine: the list with rename and remove, "Revoke all"
// and the last events. Letting them back in is in remote-return.tsx.
import { useRef, useState } from "react";
import { Button, Chip, Field } from "../../components/ui";
import type { Capability } from "../../contracts";
import type { ManagedBrowser } from "../../live/contracts/remote";
import { canAddBrowser, type Known } from "../../shared/remote-access";
import { AddDialog, useAdding, type Old } from "./add-browser";
import { RemoteDialog, type Remote } from "./remote-forms";
import { LetBackOne, markOf, markText, methodText, type Hear, type Heard } from "./remote-return";
import { eventText, full, isolated, knowsLink, noAdding, openedAgain, removedText, saidOf, when } from "./remote-words";

const no = (reason: string) => ({ available: false as const, reason });
type Row = Readonly<ManagedBrowser>;

function RenameDialog({ remote, row, gate, hear }: { remote: Remote; row: Row; gate: Capability | undefined; hear: Hear }) {
  const [name, setName] = useState(row.name), wanted = name.trim().replace(/\s+/g, " ");
  return <RemoteDialog trigger="Rename" label={`Rename ${row.name}`} title={`Rename ${isolated(row.name)}`} confirm="Save the name" gate={gate} onOpen={() => setName(row.name)}
    missing={!wanted ? "Type a name first." : wanted === row.name ? "Nothing has changed." : null}
    send={async () => {
      const told = await remote.ask({ do: "rename", browser: row.id, name: wanted });
      hear(told);
      return saidOf("rename", told);
    }}>
    <Field label="Name" hint="Up to 40 characters. You choose by it which browser to remove or to let back in.">
      <input value={name} autoComplete="off" spellCheck={false} onChange={event => setName(event.target.value)} /></Field>
  </RemoteDialog>;
}

function RemoveDialog({ remote, row, gate }: { remote: Remote; row: Row; gate: Capability | undefined }) {
  return <RemoteDialog trigger="Remove" label={`Remove ${row.name}`} title={`Remove ${isolated(row.name)}`} confirm="Remove this browser" tone="danger" gate={gate}
    send={async () => {
      const told = await remote.ask({ do: "remove", browser: row.id });
      return told.kind === "answer" && told.answer.ok ? removedText(told.answer, remote.latest()?.mode === "on") : saidOf("remove", told);
    }}>
    <p>It gets in no more, and what it has open ends at once. To use it again you have to add it again. The other browsers stay.</p>
    <p>If you think that somebody has it, remove it first and then look at what it did in History.</p>
  </RemoteDialog>;
}

// replace: opens the one dialog of the list, which stays when this row goes.
function BrowserRow({ remote, now, row, gate, whole, heard, replace }: {
  remote: Remote; now: Known; row: Row; gate: Capability | undefined; whole: Capability | undefined; heard: Heard; replace: (old: Old, from: Element) => void }) {
  const mark = markOf(row, heard.marks);
  return <li className="settings-browser">
    <p className="settings-inline"><strong><bdi>{row.name}</bdi></strong>
      {row.state === "suspended" && <Chip tone="warn">Suspended</Chip>}</p>
    <p>{methodText(row)}</p>
    <p className="text-muted">Added {when(row.enrolledAt)}. {row.connectedAt === null ? "Never connected." : `Last connected ${when(row.connectedAt)}.`} {
      row.usedAt === null ? "Never used." : `Last used ${when(row.usedAt)}.`}</p>
    {row.state === "suspended" && row.tries >= 5 ? <p>Suspended after five wrong passwords. Only “Let back in” brings it back. If that was not you, somebody else has tried.</p>
      : row.tries > 0 && <p>{row.tries === 1 ? "One wrong password" : `${row.tries} wrong passwords`} since it last proved itself.</p>}
    {mark && <p className="callout" data-tone="danger">{markText[mark]}</p>}
    {row.state === "suspended" && now.mode === "off" && <p>You can let it back in once access is on.</p>}
    <div className="settings-inline">
      {row.state === "suspended" && now.open && <LetBackOne remote={remote} now={now} row={row} gate={whole} heard={heard} />}
      <RenameDialog remote={remote} row={row} gate={mark ? no(markText[mark]) : whole} hear={heard.hear} />
      {canAddBrowser(now) && <Button gate={whole} aria-haspopup="dialog" aria-label={`Replace ${row.name}`}
        onClick={event => replace({ id: row.id, name: row.name }, event.currentTarget)}>Replace</Button>}
      {/* Damaged numbers stop no removal. A damaged entry does, because a write would hide it. */}
      <RemoveDialog remote={remote} row={row} gate={now.damaged === "rows" ? whole : gate} />
    </div>
  </li>;
}

export function Browsers({ remote, now, gate, whole, heard }: {
  remote: Remote; now: Known; gate: Capability | undefined; whole: Capability | undefined; heard: Heard }) {
  const here = now.browsers.filter(row => row.state !== "removed"), keys = here.filter(row => row.method === "passkey").length;
  const removed = now.browsers.filter(row => row.state === "removed").sort((a, b) => (b.removedAt ?? 0) - (a.removedAt ?? 0));
  const adding = useAdding(remote), place = useRef<HTMLDivElement>(null);
  return <div className="settings-control">
    <p>{here.length ? `${here.length} of up to ${now.mostBrowsers} added, ${keys} with a passkey and ${here.length - keys} with the password.` : "None is added."}</p>
    {canAddBrowser(now) && <div ref={place} className="settings-inline"><Button aria-haspopup="dialog" onClick={event => adding.begin(null, event.currentTarget)}
      gate={whole ?? (here.length < now.mostBrowsers ? undefined : no(full))}>Add a browser</Button></div>}
    <AddDialog adding={adding} now={now} busy={remote.busy !== null} next={() => place.current?.querySelector("button") ?? null} />
    {now.link !== "none" && knowsLink(now) && !canAddBrowser(now) && <p>{noAdding}</p>}
    {here.length > 0 && <>
      <ul className="settings-browsers" aria-label="Remote browsers">{here.map(row =>
        <BrowserRow key={row.id} remote={remote} now={now} row={row} gate={gate} whole={whole} heard={heard} replace={adding.begin} />)}</ul>
      <p className="text-muted">Whether an entry was changed, or its key is missing, shows only when you rename the browser or let it back in, or when access starts.</p></>}
    {removed.length > 0 && <details><summary>Removed browsers ({removed.length})</summary>
      <ul>{removed.map(row => <li key={row.id}><bdi>{row.name}</bdi>{row.removedAt !== null && `, removed ${when(row.removedAt)}`}</li>)}</ul></details>}
  </div>;
}

// Never waits for the answer to something else, and does not ask about the freeze.
export function RevokeAll({ remote, now, gate }: { remote: Remote; now: Known; gate: Capability | undefined }) {
  const inside = now.browsers.filter(row => row.state === "active");
  return <RemoteDialog trigger="Revoke all" title="Revoke all remote access" confirm="Revoke all" tone="danger" gate={gate}
    send={async () => saidOf("revoke", await remote.ask({ do: "revoke" }))}>
    <p>Remote access ends at once for every browser. Afterwards only “Let back in” opens it again, here at the machine.</p>
    {inside.length > 0 && <><p>Suspended until you let them back in:</p>
      <ul>{inside.map(row => <li key={row.id}><bdi>{row.name}</bdi></li>)}</ul></>}
    <p>The chats go on working. “Freeze all” at the top of the page stops them.</p>
  </RemoteDialog>;
}

const few = 5;
export function Events({ now }: { now: Known }) {
  const [all, setAll] = useState(false);
  if (!now.events) return <p>The last events cannot be read.</p>;
  if (!now.events.length) return <p>Nothing has happened yet.</p>;
  const names = new Map(now.browsers.map(row => [row.id, row.name])), latest = now.events.toReversed();
  return <div className="settings-control">
    <ol className="settings-events" aria-label="Last events of remote access">{(all ? latest : latest.slice(0, few)).map((item, index) => <li key={latest.length - index}>
      <span className="text-muted">{when(item.at)}</span> {item.event === "returned" && item.browser === null ? openedAgain : Object.hasOwn(eventText, item.event) ? eventText[item.event] : "Something that this page does not know."}
      {item.browser !== null && <> <bdi>{names.get(item.browser) ?? "A browser that is no longer in the list"}</bdi></>}</li>)}</ol>
    {latest.length > few && <Button onClick={() => setAll(!all)}>{all ? "Show fewer events" : `Show all ${latest.length} events`}</Button>}
  </div>;
}
