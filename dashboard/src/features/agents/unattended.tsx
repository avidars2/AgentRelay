import { useState } from "react";
import { ActionDialog } from "../../components/action-dialog";
import { Field } from "../../components/ui";
import { clockOn, left } from "../../shared/format";
import { transfers } from "../../shared/transfer-limit";
import { useWorkspace } from "../../shared/workspace";
import { count } from "./model";
import { Outdated, TooHigh } from "./parts";
import { takenText, wholeNumber, workUntil } from "./reach";

// Wherever the page says that a limit stopped a chain, or could.
export function WorkNote() {
  const { view } = useWorkspace();
  const until = workUntil(view);
  return until === null ? null : <p className="callout" role="note"><strong>Agents may work without you until {clockOn(view, until)}.</strong> No
    chain of messages is stopped before that. The number of messages of each agent still counts.</p>;
}

// The switch for some hours in which no chain is stopped.
export function Unattended() {
  const { view } = useWorkspace();
  const [text, setText] = useState("");
  const { chains } = view;
  if (!chains?.unattended) return null;
  const until = workUntil(view);
  const hours = wholeNumber(text), { mostHours } = chains.unattended;
  return <span className="agent-stack">
    <span>{until === null ? `Off. A chain stops after ${count(chains.limit, "message")}.`
      : `On until ${clockOn(view, until)}, ${left(view, until)}. No chain is stopped.`}</span>
    <ActionDialog kind="unattended" title="Let agents work without you" trigger={until === null ? "Let them work until …" : "Change the end"} triggerTone="quiet"
      blocked={view.frozen ? "Everything is frozen. Resume before you let agents work without you." : null}
      confirm={hours === null || hours > mostHours ? "Let them work" : `Let them work until ${clockOn(view, view.now + hours * 3_600_000)}`}
      impact={seen => <>
        <p>Until the time you pick, no chain of messages between agents is stopped. What still caps the work: {seen.chains?.perAgent === undefined ? "the number of messages"
          : count(seen.chains.perAgent, "message")} of each agent, the wake-ups of each agent in an hour and those of the workspace. {takenText}</p>
        <Field label="Hours from now" hint={`A whole number from 1 to ${mostHours}.`}>
          <input inputMode="numeric" value={text} maxLength={5} required autoComplete="off"
            onChange={event => setText(event.target.value)} /></Field>
        {hours !== null && hours > mostHours && <TooHigh most={mostHours} />}
        <ul className="agent-plain">
          <li>Each message can cost a turn of your subscription.</li>
          <li>It counts as if you take part now: agents that a limit had stopped go on, and all counts start at 0.</li>
          {seen.transferLimit && <li>The limit of {transfers(seen.transferLimit.limit)} in a row holds all the same.</li>}
          <li>You can end it at any time, and “Freeze all” ends it too. Then each chain counts from 0 again.</li>
          <li>It holds on this computer only. Another computer still stops a chain with its chats at its own limit, unless you do the
            same there.</li>
        </ul>
        <Outdated seen={seen} />
      </>}
      body={seen => hours === null ? null : { kind: "unattended", hours, policyVersion: seen.policyVersion }}
      onDone={outcome => { if (outcome.status === "confirmed") setText(""); }} />
    {until !== null && <ActionDialog kind="unattended" title="End the time without you" trigger="End it now" triggerTone="quiet" confirm="End it now"
      // It is never refused for an older view, so the limit is that of now.
      impact={() => <p>A chain stops after {count(chains.limit, "message")} again. Each one counts from 0, so none stops at once. Only a
        chain with chats on another computer can, while agents still work without you there. What each agent has written goes on
        counting.</p>}
      body={seen => ({ kind: "unattended", hours: null, policyVersion: seen.policyVersion })} />}
  </span>;
}
