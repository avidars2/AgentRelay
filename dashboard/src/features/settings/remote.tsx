// What a remote browser gets to see, how long one proof counts there, and how many of its
// messages may wait. They count for all remote browsers of this workspace together.
import { useId, useState, type ReactNode } from "react";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Facts, Field } from "../../components/ui";
import type { WorkspaceView } from "../../contracts";
import { chooseLeaving, coverOf, endsOnLeaving } from "../../shared/cover";
import { highest } from "../../shared/from-afar";
import { useWorkspace } from "../../shared/workspace";
import { Outdated } from "../agents/parts";
import { Reasons } from "../machines/gated";

const minutesOf = (count: number) => `${count} ${count === 1 ? "minute" : "minutes"}`;
const messagesOf = (count: number) => `${count} ${count === 1 ? "message" : "messages"}`;
const numberIn = (text: string, least: number, most: number) =>
  /^\d{1,6}$/.test(text) && Number(text) >= least && Number(text) <= most ? Number(text) : null;

// Without these there is no remote access here, and then nothing about it is shown.
export const hasRemoteControls = (view: WorkspaceView) => !!(view.remoteView || view.remoteMinutes);

const Damaged = ({ children }: { children: ReactNode }) => <p className="callout" data-tone="warn">
  The stored choice could not be read, so the strictest one counts: {children} Choose again and save.</p>;

const full = "They get what the page at the machine shows, with full folder paths and the search in the history. " +
  "What that page hides in a message stays hidden there too.";
const strict = "They get no full folder paths and no search, and likely secrets are hidden in every text. What has a hidden part can " +
  "be approved, confirmed or settled only at the machine.";

function ViewChoice() {
  const { view, can } = useWorkspace();
  const [open, setOpen] = useState(false);
  // What he chose, and what held when he chose it. Once something else holds, he has to choose again.
  const [chosen, setChosen] = useState({ stricter: true, over: true });
  const name = useId();
  const now = view.remoteView;
  if (!now) return null;
  const stricter = chosen.over === now.stricter ? chosen.stricter : null;
  return <div className="settings-control">
    <p>{now.stricter ? strict : full}</p>
    {now.damaged && <Damaged>the stricter view is on.</Damaged>}
    <Button gate={can("remote_view")} aria-haspopup="dialog"
      onClick={() => { setChosen({ stricter: now.stricter, over: now.stricter }); setOpen(true); }}>Change what they see</Button>
    <ActionDialog kind="remote_view" title="What remote browsers see" confirm="Save" open={open} onOpenChange={setOpen}
      impact={(seen, acted) => <>
        <p>Now they have {now.stricter ? "the stricter view" : "the same view as at the machine"}.</p>
        {stricter === null && !acted && <p className="callout" data-tone="warn" role="status">This changed while it was open here.
          Choose again.</p>}
        <fieldset className="settings-choices"><legend className="sr-only">What remote browsers see</legend>
          {[false, true].map(value => <label key={`${value}`} className="check">
            <input type="radio" name={name} checked={stricter === value} onChange={() => setChosen({ stricter: value, over: now.stricter })} />
            <span>{value ? "Stricter view" : "Same as at the machine"}<small>{value ? strict : full}</small></span></label>)}
        </fieldset>
        <p>The choice counts from now on. Open pages of remote browsers connect again. A page that is not connected may still
          show what it got before.</p>
        <Outdated seen={seen} policy={stricter === false} />
      </>}
      body={seen => stricter !== null && (stricter !== now.stricter || now.damaged) ? { kind: "remote_view", stricter, policyVersion: seen.policyVersion } : null} />
  </div>;
}

// Always beside the number, because the price of a longer time is easy to forget.
const price = (minutes: number) => minutes === 0
  ? "Somebody with your unlocked phone needs a new touch for every action that costs a proof."
  : `After one touch, somebody with your unlocked phone has up to ${minutesOf(minutes)} for every covered action. Approving a push or a merge is one of them.`;
const neverCovered = "Some actions ask for a proof of their own every time: approving a deploy, destructive work, spending or an upload, confirming " +
  "its result, setting a later end of a working session or none, raising an agent to tier B, letting agents go on that a limit has stopped, and sending a message that looks like a secret. " +
  "Ending a freeze and resuming a paused agent are covered.";
const changedPage = "A page that somebody changed on the server of the relay would have the same time.";

function Minutes() {
  const { view } = useWorkspace();
  const now = view.remoteMinutes;
  if (!now) return null;
  return <div className="settings-control">
    <p>{now.minutes === 0 ? "One proof counts for one action."
      : `One proof counts for most actions in the same browser for up to ${minutesOf(now.minutes)}. A reload of the page ends the time.`}</p>
    <p className="text-muted">{price(now.minutes)}</p>
    {now.damaged && <Damaged>one proof counts for one action.</Damaged>}
    <NumberChange kind="remote_minutes" now={now.minutes} least={0} most={now.most} damaged={!!now.damaged}
      open="Change how long a proof counts" title="How long one proof counts" label="Minutes"
      hint={`From 0 to ${now.most}. With 0, each proof counts for one action.`}
      about={asked => <>{asked !== null && <p>{price(asked)}</p>}<p>{neverCovered}</p><p>{changedPage}</p></>} />
  </div>;
}

// Only on the page of a remote browser, because the choice is kept in that browser.
function Leaving() {
  const [on, setOn] = useState(endsOnLeaving), [kept, setKept] = useState(true);
  return <div className="settings-control">
    <label className="check"><input type="checkbox" checked={on} onChange={event => {
      setKept(chooseLeaving(event.target.checked));
      setOn(endsOnLeaving());
    }} /><span>End the time when I leave this page
      <small>For example for another app, another tab, or when the screen goes dark. It counts for this browser.</small></span></label>
    {!kept && <p className="callout" data-tone="warn" role="alert">This browser did not store the choice. The box shows what counts now.</p>}
  </div>;
}

function Places() {
  const { view } = useWorkspace();
  const now = view.remotePlaces;
  if (!now) return null;
  const once = (places: number) => `One “Let them go on” from a remote browser can let through up to ${messagesOf(places)} for each chat.`;
  return <div className="settings-control">
    <p>Up to {messagesOf(now.places)} from all remote browsers together may wait for one chat. {once(now.places)}</p>
    {now.damaged && <Damaged>1 message may wait for one chat.</Damaged>}
    <NumberChange kind="remote_places" now={now.places} least={1} most={now.most} damaged={!!now.damaged}
      open="Change how many messages may wait" title="Messages from remote browsers that may wait" label="Messages for one chat"
      hint={`From 1 to ${now.most}.`}
      about={asked => <>{asked !== null && <p>{once(asked)}</p>}
        <p>Messages that you write at the machine have places of their own. What waits already stays, also with a lower number. One “Let them go on” lets all of it through.</p></>} />
  </div>;
}

function NumberChange({ kind, now, least, most, damaged, open: opener, title, label, hint, about }: {
  kind: "remote_minutes" | "remote_places"; now: number; least: number; most: number; damaged: boolean;
  open: string; title: string; label: string; hint: string; about: (asked: number | null) => ReactNode;
}) {
  const { can } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const asked = numberIn(text, least, most);
  return <>
    <Button gate={can(kind)} aria-haspopup="dialog" onClick={() => { setText(String(now)); setOpen(true); }}>{opener}</Button>
    <ActionDialog kind={kind} title={title} confirm="Save" open={open} onOpenChange={setOpen}
      impact={seen => <>
        <Field label={label} hint={highest(seen, now, hint)}><input inputMode="numeric" value={text} maxLength={3} required autoComplete="off"
          onChange={event => setText(event.target.value.trim())} /></Field>
        <p>Now it is {now}.</p>
        {about(asked)}
        {/* The service refuses only more as out of date. */}
        <Outdated seen={seen} policy={asked !== null && asked > now} />
      </>}
      body={({ policyVersion }) => asked === null || (asked === now && !damaged) ? null
        : kind === "remote_minutes" ? { kind, minutes: asked, policyVersion } : { kind, limit: asked, policyVersion }} />
  </>;
}

export function RemoteControls() {
  const { view, source } = useWorkspace();
  return <>
    <Reasons kinds={["remote_view", "remote_minutes", "remote_places"]} />
    <Facts rows={[
      ...view.remoteView ? [["What remote browsers see", <ViewChoice />] as [string, ReactNode]] : [],
      ...view.remoteMinutes ? [["Time of one proof", <Minutes />] as [string, ReactNode]] : [],
      ...view.remote && view.remoteMinutes?.minutes && coverOf(source) ? [["When you leave", <Leaving />] as [string, ReactNode]] : [],
      ...view.remotePlaces ? [["Waiting messages", <Places />] as [string, ReactNode]] : []
    ]} />
  </>;
}
