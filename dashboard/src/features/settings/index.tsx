// Settings section (#32). Building blocks for the four designs:
//   <WorkspaceFacts/>       name, mode, host, policy and view versions, freeze.
//   <SessionDefaults/>      the four session lengths and the default.
//   <RemoteAccess/>         set up, on, off, addresses and password of remote access.
//   <RemoteControls/>       view, proof time and places of remote browsers, if there are any.
//   <Onboarding/>           copyable steps for adding a machine or an agent.
//   <NotificationSlot/>     preferences of the notifications feature, if built.
//   onboarding(view, can), guideText(guide, preview)  the same steps as data.
import "./settings.css";
import { useState } from "react";
import { defaultSession, sessionPresets } from "../../contracts";
import { Button, Chip, Empty, Facts, Unknown } from "../../components/ui";
import type { FeatureModule } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { useMachineChoice } from "../machines/focus";
import { presetLabel } from "../machines/status";
import { guideText, onboarding, type Guide } from "./onboarding";
import { hasRemoteControls, RemoteControls } from "./remote";
import { RemoteAccess } from "./remote-access";
import { NotificationPreferences } from "./slot";

export { guideText, onboarding } from "./onboarding";

export function WorkspaceFacts() {
  const { view } = useWorkspace();
  const { open } = useMachineChoice();
  const hosts = view.machines.filter(machine => machine.host);
  return <Facts rows={[
    ["Workspace", view.name],
    ["Mode", view.mode === "preview"
      ? <><Chip>Preview</Chip> Synthetic data only. Nothing here reaches a real agent or machine.</>
      : <><Chip tone="active">Live</Chip> Actions reach the agents of this workspace.</>],
    ["Hosted on", hosts.length ? hosts.map(host => <span key={host.id} className="settings-inline">
        {host.name}{host.platform ? `, ${host.platform}` : ""}
        <Button onClick={() => open(host.id)}
          aria-label={`Show ${host.name} in Machines`}>Show in Machines</Button></span>)
      : <Unknown>Host not reported</Unknown>],
    ["Dispatch", view.frozen
      ? <><Chip tone="warn">Frozen</Chip> No new work starts. Running work can still report. Only you resume it.</>
      : <><Chip>Not frozen</Chip> New work can start within each working session.</>],
    ["Access rules", `Version ${view.policyVersion}. It rises when working sessions, tiers, role communication limits or the freeze change.`],
    ["View", `Version ${view.version}. It rises with every visible change and restarts with the service.`]
  ]} />;
}

export function SessionDefaults() {
  const { view } = useWorkspace();
  return <>
    <ul className="preset-line">{sessionPresets.map(ms =>
      <li key={ms} data-default={ms === defaultSession || undefined}>
        {presetLabel(ms)}{ms === defaultSession && " (default)"}</li>)}</ul>
    <p className="text-muted">A working session lasts {presetLabel(defaultSession)} unless you choose another
      length when you grant or extend it. It ends by its time. For a chat on this
      computer or on one marked as your own on both sides you can also choose No end{view.remote && ", only at the machine"}. Being connected or trusted never renews it, so
      every extension is your explicit step.</p>
  </>;
}

function GuideBlock({ guide }: { guide: Guide }) {
  const { view } = useWorkspace();
  // Said only after the browser confirms. A refusal leaves the text to select.
  const [copied, setCopied] = useState<"yes" | "no">();
  async function copy() {
    try {
      await navigator.clipboard.writeText(guideText(guide, view.mode === "preview"));
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }
  return <article className="guide">
    <h3>{guide.title}</h3>
    <ol>{guide.steps.map(step => <li key={step.text}>{step.text}
      {step.unavailable && <span className="guide-missing">Unavailable now: {step.unavailable}</span>}</li>)}</ol>
    <div className="settings-inline">
      <Button onClick={() => void copy()} aria-label={`Copy the steps: ${guide.title}`}>Copy the steps</Button>
      <span role="status">{copied === "yes" ? "Copied."
        : copied === "no" ? "The browser did not allow copying. Select the steps and copy them yourself." : ""}</span>
    </div>
  </article>;
}

export function Onboarding() {
  const { view, can } = useWorkspace();
  return <>
    <p className="text-muted">Steps you can copy and pass on. They name no workspace or machine and contain
      no secret, key, address or token. The reason for an unavailable step is shown here and is not copied.</p>
    {onboarding(view, can).map(guide => <GuideBlock key={guide.title} guide={guide} />)}
  </>;
}

export function NotificationSlot() {
  return NotificationPreferences ? <NotificationPreferences />
    : <Empty>Notification preferences are not part of this build yet.</Empty>;
}

export function Settings() {
  const { view } = useWorkspace();
  return <div className="settings">
    <h1>Settings</h1>
    <section className="settings-panel" aria-labelledby="settings-workspace">
      <h2 id="settings-workspace">Workspace</h2><WorkspaceFacts /></section>
    <section className="settings-panel" aria-labelledby="settings-sessions">
      <h2 id="settings-sessions">Working session length</h2><SessionDefaults /></section>
    <section className="settings-panel" aria-labelledby="settings-remote">
      <h2 id="settings-remote">Remote access</h2><RemoteAccess />{hasRemoteControls(view) && <RemoteControls />}</section>
    <section className="settings-panel" aria-labelledby="settings-onboarding">
      <h2 id="settings-onboarding">Add a machine or an agent</h2><Onboarding /></section>
    {NotificationPreferences
      // The notifications feature brings its own labelled region and heading.
      ? <div className="settings-panel"><NotificationPreferences /></div>
      : <section className="settings-panel" aria-labelledby="settings-notifications">
        <h2 id="settings-notifications">Notifications</h2><NotificationSlot /></section>}
  </div>;
}

export const sections: FeatureModule["sections"] = { Settings };
