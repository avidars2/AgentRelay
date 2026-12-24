import "./notifications.css";
import { useId, useState } from "react";
import { Button, Field } from "../../components/ui";
import {
  askForDesktop, desktopState, showDesktop, useQuietHours, wallClock, type Clock, type DesktopState
} from "./desktop";
import { isTimeOfDay, preferencesAreKept, readPreferences, savePreferences, usePreferences } from "./settings";

const listStays = "Alerts still appear in the dashboard.";
const refusals: Record<Exclude<DesktopState, "granted">, string> = {
  unsupported: `This browser cannot show desktop notifications. ${listStays}`,
  denied: "The browser blocks notifications for this page. Allow them in the site settings of the browser, " +
    `then turn this on again. ${listStays}`,
  default: `The browser did not give permission, so this stays off. ${listStays}`
};

// A time field reports nothing while it is being changed. Only a full time
// of day is saved, and leaving the field shows the saved one again.
function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [typed, setTyped] = useState<string>();
  return <Field label={label}><input type="time" required value={typed ?? value}
    onChange={event => {
      setTyped(event.target.value);
      if (isTimeOfDay(event.target.value)) onChange(event.target.value);
    }} onBlur={() => setTyped(undefined)} /></Field>;
}

// Settings for this browser only. Needs no workspace, so it works wherever
// the Settings section places it.
export function NotificationPreferences({ clock = wallClock }: { clock?: Clock }) {
  const preferences = usePreferences();
  const quiet = useQuietHours(clock);
  const heading = useId();
  // Read on every draw, because the browser settings can change it. Reading never opens a prompt.
  const state = desktopState();
  const [asking, setAsking] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const on = preferences.desktop && state === "granted";
  const change = (next: Partial<typeof preferences.quiet>) =>
    savePreferences({ ...readPreferences(), quiet: { ...readPreferences().quiet, ...next } });

  // The only place that asks the browser, and only from this click.
  async function turnOn() {
    setAsking(true);
    const answer = await askForDesktop();
    setAsking(false);
    if (answer !== "granted") return setRefusal(refusals[answer]);
    if (!showDesktop("Desktop notifications are on for this browser.", false)) {
      return setRefusal(`This browser gave permission but cannot show a notification from this page. ${listStays}`);
    }
    setRefusal(undefined);
    savePreferences({ ...readPreferences(), desktop: true });
  }
  function turnOff() {
    setRefusal(undefined);
    savePreferences({ ...readPreferences(), desktop: false });
  }

  return <section className="prefs" aria-labelledby={heading}>
    <h2 id={heading} className="prefs-title">Notifications</h2>
    <p className="text-muted">These settings stay in this browser. They are no part of the workspace,
      so a reset or another scenario does not change them.</p>
    {!preferencesAreKept() && <p className="callout" data-tone="warn">This browser does not store
      settings for this page. They last until you close it.</p>}

    <div className="prefs-group">
      <h3>Desktop notifications</h3>
      <p>{on ? "On." : preferences.desktop ? "Turned on here, but the browser does not allow it now."
        : "Off. The browser asks for permission only after you turn this on."}</p>
      <p className="text-muted">A notification only says that something needs your attention. It never
        shows a task, a name or message text.</p>
      {state === "unsupported" && <p className="text-muted">{refusals.unsupported}</p>}
      {state === "denied" && !refusal && <p className="text-muted">{refusals.denied}</p>}
      <div><Button onClick={() => void (on ? turnOff() : turnOn())}
        gate={state === "unsupported" ? { available: false, reason: "This browser cannot show desktop notifications." }
          : asking ? { available: false, reason: "Answer the question of the browser first." } : undefined}>
        {asking ? "Waiting for the browser" : on ? "Turn off desktop notifications" : "Turn on desktop notifications"}
      </Button></div>
      {refusal && <p role="alert" className="callout" data-tone="warn">{refusal}</p>}
    </div>

    <fieldset className="prefs-group">
      <legend>Quiet hours</legend>
      <label className="check"><input type="checkbox" checked={preferences.quiet.enabled}
        onChange={event => change({ enabled: event.target.checked })} />Use quiet hours</label>
      <div className="prefs-times">
        <TimeField label="From" value={preferences.quiet.start} onChange={start => change({ start })} />
        <TimeField label="Until" value={preferences.quiet.end} onChange={end => change({ end })} />
      </div>
      <p>{!preferences.quiet.enabled ? "Quiet hours are off."
        : preferences.quiet.start === preferences.quiet.end
          ? "Start and end are the same, so quiet hours never apply."
        : quiet.active ? `Quiet now, until ${quiet.until}.`
        : `Not quiet now. Quiet hours start at ${preferences.quiet.start}.`}</p>
      <p className="text-muted">In quiet hours no desktop notification is sent. Urgent alerts still
        appear in the dashboard. The others wait in its list until quiet hours end.</p>
    </fieldset>
  </section>;
}
