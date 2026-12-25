import { useState } from "react";
import { ActionDialog } from "../../components/action-dialog";
import { Field } from "../../components/ui";
import type { WorkspaceView } from "../../contracts";
import { waitLimit } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { count } from "./model";
import { Outdated, TooHigh } from "./parts";
import { wholeNumber } from "./reach";

// The service names no more waiting texts than this.
const mostNamed = 500;

// How many waiting texts are too old for this limit at the time of this view.
export const tooOldFor = ({ textWait, now }: WorkspaceView, hours: number) =>
  textWait?.waitingSince.filter(at => now - at > hours * 3_600_000).length ?? 0;

// How long a text may wait before it fails, for the whole workspace.
export function TextWait() {
  const { view } = useWorkspace();
  const [text, setText] = useState("");
  const { textWait } = view;
  if (!textWait) return null;
  const hours = wholeNumber(text);
  // From the view that the dialog was opened with, like its text and what it sends.
  const failing = (seen: WorkspaceView) => hours === null || hours > seen.textWait!.mostHours ? 0 : tooOldFor(seen, hours);
  return <span className="agent-stack">
    <span>A message that still waits fails {waitLimit(view)} after it was written</span>
    <ActionDialog kind="text_wait" title="Change how long messages may wait" trigger="Change the waiting time" triggerTone="quiet"
      confirm={seen => failing(seen) ? "Save, and let older messages fail" : "Save the time"} tone={seen => failing(seen) ? "danger" : "primary"}
      impact={seen => {
        const { hours: now, mostHours } = seen.textWait!;
        const old = failing(seen), high = hours !== null && hours > mostHours;
        return <>
          <p>With a longer time, a chat that was away still gets its message, but it may then read an instruction after things
            have changed. Now it is {count(now, "hour")}.</p>
          <Field label="Hours that a message may wait" hint={`A whole number from 1 to ${mostHours}.`}>
            <input inputMode="numeric" value={text} maxLength={5} required autoComplete="off"
              onChange={event => setText(event.target.value)} /></Field>
          {high && <TooHigh most={mostHours} />}
          {old > 0 && <p className="callout" data-tone="warn" role="status"><strong>{old >= mostNamed ? `${old} or more waiting messages` : count(old, "waiting message")} {old === 1 ? "fails" : "fail"} when
            you save this.</strong> {old === 1 ? "It has" : "They have"} waited longer than {count(hours!, "hour")}. A message to
            several agents counts once for each, and so does a copy for the orchestrator.</p>}
          {hours !== null && hours < now && old === 0 && <p>No waiting message is that old, so none fails now.</p>}
          <ul className="agent-plain">
            <li>It counts for all messages that wait on this computer, now and later, also for yours. A message that has failed
              does not come back.</li>
            <li>A message for a chat on another computer waits here only until that computer has it. After that the time set
              there counts.</li>
            {hours !== null && hours > now && !high && <li>Unread messages keep their places longer. While too many wait, the service
              refuses new ones until they are read.</li>}
          </ul>
          <Outdated seen={seen} />
        </>;
      }}
      body={seen => hours === null ? null
        : { kind: "text_wait", hours, failing: failing(seen), policyVersion: seen.policyVersion }}
      onDone={outcome => { if (outcome.status === "confirmed") setText(""); }} />
  </span>;
}
