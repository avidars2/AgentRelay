// "Let back in", the only way back after a revoke, and only at the machine. What the operator
// chooses by is only what is sealed: the name, the method and the day it was added. An edited
// database can change when a browser was last used, so that is not shown here. The count of wrong passwords
// is not sealed either. It only warns.
import { useRef, useState } from "react";
import type { Capability } from "../../contracts";
import type { ManagedBrowser } from "../../live/contracts/remote";
import { hasNoLink, type Known, type Told } from "../../shared/remote-access";
import { RemoteDialog, type Remote } from "./remote-forms";
import { noAdding, openOverFault, saidOf, synchronised, when, type Said } from "./remote-words";

const no = (reason: string) => ({ available: false as const, reason });
type Row = Readonly<ManagedBrowser>;

// What an answer said of an entry. The list of the service says only that one was changed, and not
// that a key is missing. It lasts until this page of Settings is left.
export type Marks = Readonly<Record<string, "altered" | "no_pin">>;
export function useMarks() {
  const [marks, setMarks] = useState<Marks>({});
  return { marks, hear(told: Told) {
    if (told.kind !== "answer" || told.answer.ok) return;
    const { why, browser } = told.answer;
    if (browser && (why === "altered" || why === "no_pin")) setMarks(old => ({ ...old, [browser]: why }));
  }, hearCheck({ right, missing }: { right: readonly string[]; missing: readonly string[] }) {
    setMarks(old => ({ ...Object.fromEntries(Object.entries(old).filter(([id]) => !right.includes(id))),
      ...Object.fromEntries(missing.map(id => [id, "no_pin" as const])) }));
  } };
}
export type Heard = ReturnType<typeof useMarks>;
export type Hear = Heard["hear"];
export const markOf = (row: Row, marks: Marks) => row.altered ? "altered" : marks[row.id];

// An edited name looks like any other until the service has held the entry against its key. So each
// opening of a dialog asks for that, and nobody is shown before the answer. A set: those that the
// answer named. One that was not in it was suspended later, so it cannot be chosen.
type Checked = "asking" | ReadonlySet<string> | Said;
function useCheck(remote: Remote, hearCheck: Heard["hearCheck"]) {
  const [checked, setChecked] = useState<Checked>("asking"), last = useRef(0);
  return { checked, async check() {
    const mine = ++last.current;
    setChecked("asking");
    const told = await remote.ask({ do: "check" });
    const good = told.kind === "answer" && told.answer.ok ? told.answer : null;
    if (good) hearCheck(good);
    // Opened once more meanwhile.
    if (mine !== last.current) return;
    if (good) { setChecked(new Set([...good.right, ...good.missing])); return; }
    setChecked({ tone: "danger", text: `The entries could not be checked, so none is shown. ${
      told.kind === "answer" ? saidOf("check", told)!.text : "The service gave no answer."} Close this and open it again.` });
  } };
}
const isSet = (checked: Checked): checked is ReadonlySet<string> => checked instanceof Set;
const NotChecked = ({ checked }: { checked: Checked }) => checked === "asking" ? <p role="status">Checking the stored entries.</p>
  : isSet(checked) ? null : <p role="alert" className="callout" data-tone={checked.tone}>{checked.text}</p>;
const notChecked = "It was not checked yet. Close this and open it again.";
export const markText = { altered: "Its entry was changed. Remove it and add it again.",
  no_pin: "Its key is missing from the credential store. Remove it and add it again." } as const;

export const methodText = (row: Row) => row.method === "password" ? "The password." : row.synchronised ? `A passkey: ${synchronised}` : "A passkey.";

const Sealed = ({ row }: { row: Row }) => <small>{methodText(row)} Added {when(row.enrolledAt)}.</small>;
const Warning = () => <>
  <p>Do not let a browser back in if you think that somebody controlled the server of the page. Remove it and add it again.</p>
  <p className="text-muted">Each one has to prove itself again before it can do anything.</p></>;
// Why it cannot be chosen, or null.
const flawOf = (now: Known, row: Row, mark: Marks[string] | undefined) => mark ? markText[mark]
  : row.method === "password" && !now.password.set ? "It uses the password, and none is set. Set one first." : null;
// The page always names the end that it showed. Damaged numbers have none, and then nothing is sent.
const noEnd: Said = { tone: "danger", text: "Something stored is damaged, so nothing was sent." };
// A tick is for what stood beside it. With another name or date it is none.
const signOf = (row: Row) => JSON.stringify([row.id, row.name, row.method, row.enrolledAt]);

export function LetBackIn({ remote, now, gate, heard: { marks, hear, hearCheck } }: { remote: Remote; now: Known; gate: Capability | undefined; heard: Heard }) {
  // "nobody" is a choice too, so that no key opens access by itself. An empty list: nothing is chosen.
  const [ticked, setTicked] = useState<readonly string[] | "nobody">([]);
  // The end that this dialog shows. After another one nothing is chosen any more.
  const [shown, setShown] = useState({ epoch: now.epoch, again: false });
  if (shown.epoch !== now.epoch) {
    setShown({ epoch: now.epoch, again: true });
    setTicked([]);
  }
  const rows = now.browsers.filter(row => row.state === "suspended"), isBroken = now.link === "broken";
  const { checked, check } = useCheck(remote, hearCheck);
  const flaws = new Map(rows.map(row => [row.id, flawOf(now, row, markOf(row, marks)) ?? (isSet(checked) && checked.has(row.id) ? null : notChecked)]));
  const chosen = rows.filter(row => ticked !== "nobody" && ticked.includes(signOf(row)) && flaws.get(row.id) === null);
  return <RemoteDialog trigger="Let back in" title="Let browsers back in" confirm={ticked === "nobody" ? "Turn on without a browser" : "Let back in"} gate={gate}
    missing={ticked === "nobody" || chosen.length ? null : rows.length ? "Choose who gets back in, or nobody." : "Tick the line first."}
    onOpen={() => { setTicked([]); setShown({ epoch: now.epoch, again: false }); if (rows.length) void check(); }}
    send={async () => {
      if (shown.epoch === null) return noEnd;
      const told = await remote.ask({ do: "let_back_in", epoch: shown.epoch, browsers: chosen.map(row => row.id) });
      hear(told);
      return saidOf("let_back_in", told, now);
    }}>
    {isBroken && rows.length > 0 && <p>{openOverFault}</p>}
    <p>First remove what you do not know. Then choose who gets back in. The others stay suspended.</p>
    {shown.again && <p role="status" className="callout" data-tone="warn">Access was ended once more since you opened this. Nothing is chosen any more.</p>}
    {rows.length > 0 && <NotChecked checked={checked} />}
    {rows.length ? isSet(checked) && <fieldset className="settings-choices"><legend>Suspended browsers</legend>{rows.map(row => {
      const flaw = flaws.get(row.id)!, sign = signOf(row), isOn = chosen.includes(row);
      return <label key={row.id} className="check">
        <input type="checkbox" checked={isOn} disabled={flaw !== null} title={flaw ?? undefined}
          onChange={() => setTicked(old => old === "nobody" ? [sign] : isOn ? old.filter(item => item !== sign) : [...old, sign])} />
        <span><bdi>{row.name}</bdi><Sealed row={row} />
          {row.tries >= 5 && <small>It was suspended after five wrong passwords, before access ended.</small>}{flaw && <small>{flaw}</small>}</span></label>;
    })}</fieldset> : <><p>No browser is suspended, so there is nobody to let back in. That is so after other addresses, because every browser was removed.
      {isBroken ? openOverFault : "You can turn access on now and add them again once there is a connection."}</p>
      <p>It is also so after a “Start over” that was not finished. Then this does nothing and says so, and you start over again.</p></>}
    <div className="settings-choices"><label className="check"><input type="checkbox" checked={ticked === "nobody"} onChange={() => setTicked(ticked === "nobody" ? [] : "nobody")} />
      <span>Nobody yet<small>Access opens, and nobody gets in. {rows.length > 0 && "All of these stay suspended. "}{hasNoLink(now) ? noAdding
        : `You can add a browser once there is a connection${rows.length ? ", or let one back in later" : ""}.`}</small></span></label></div>
    {rows.length > 0 && <Warning />}
  </RemoteDialog>;
}

// One that stayed suspended, while access is on.
export function LetBackOne({ remote, now, row, gate, heard: { marks, hear, hearCheck } }: {
  remote: Remote; now: Known; row: Row; gate: Capability | undefined; heard: Heard }) {
  const { checked, check } = useCheck(remote, hearCheck), isChecked = isSet(checked) && checked.has(row.id);
  const flaw = flawOf(now, row, markOf(row, marks)), [epoch, setEpoch] = useState(now.epoch);
  return <RemoteDialog trigger="Let back in" label={`Let ${row.name} back in`} title="Let this browser back in" confirm="Let back in" gate={flaw ? no(flaw) : gate}
    missing={isChecked ? null : notChecked} onOpen={() => { setEpoch(now.epoch); void check(); }}
    send={async () => {
      if (epoch === null) return noEnd;
      const told = await remote.ask({ do: "let_back_one", epoch, browser: row.id });
      hear(told);
      const said = saidOf("let_back_one", told, now);
      // It goes on naming the end that it was opened for.
      return said && told.kind === "answer" && !told.answer.ok && told.answer.why === "changed" ? { ...said, text: `${said.text} Close this and open it again.` } : said;
    }}>
    <NotChecked checked={checked} />
    {isSet(checked) && <><p><strong><bdi>{row.name}</bdi></strong></p><p><Sealed row={row} /></p>
      {(flaw || !isChecked) && <p className="callout" data-tone="danger">{flaw ?? notChecked}</p>}</>}
    <Warning />
  </RemoteDialog>;
}
