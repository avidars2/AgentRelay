import { FlaskConical, RotateCcw } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useId, useReducer } from "react";
import { scenarios, variations, type Connection, type Scenario } from "../contracts";
import { useOverlay } from "../components/overlay";
import type { PreviewSource } from "../shared/preview";
import { findDesign, globalControls } from "../shared/registry";
import { useWorkspace } from "../shared/workspace";
import { Boundary } from "./boundary";
import { reloadPage } from "./reload";

const connectionText = {
  connecting: "Connecting", online: "Connected", reconnecting: "Reconnecting",
  offline: "Service offline", signed_out: "Signed out", error: "Connection problem"
};
// These do not end by waiting, so the operator gets a way out.
const stuck: Connection["state"][] = ["offline", "signed_out", "error"];

type Failure = NonNullable<PreviewSource["failure"]>;
const failures: Record<Failure, { item: string; armed: string }> = {
  lost_reply: { item: "Lose the reply to my next action",
    armed: "Armed: the reply to your next action will be lost." },
  version_conflict: { item: "Change the target before my next action",
    armed: "Armed: the target will change before your next action." }
};

export function ShellBar() {
  const workspace = useWorkspace();
  const { view, preview, variation, setVariation, scenario, connection } = workspace;
  return <header className="shell-bar">
    {preview
      ? <p className="synthetic"><FlaskConical aria-hidden="true" size={14} />
          <span>Preview with synthetic data.<span className="bar-detail"> Nothing here reaches a real agent.</span></span></p>
      : <p className="synthetic" data-live>{view.name} · live on this computer</p>}
    <fieldset className="designs">
      <legend className="sr-only">Design</legend>
      {variations.map(item => <label key={item} title={findDesign(item)?.summary}>
        <input type="radio" name="design" className="sr-only" value={item}
          checked={item === variation} onChange={() => setVariation(item)} />
        <b>{item}</b><span>{findDesign(item)?.name ?? "Pending"}</span>
      </label>)}
    </fieldset>
    {preview && scenario && <>
      <label className="scenario"><span className="bar-detail">Scenario</span>
        <select value={scenario}
          onChange={event => workspace.loadScenario(event.target.value as Scenario)}>
          {scenarios.map(name => <option key={name}>{name}</option>)}
        </select></label>
      <button type="button" className="bar-button" onClick={workspace.reset}>
        <RotateCcw aria-hidden="true" size={14} /> Reset</button>
      <Simulate />
    </>}
    <div className="bar-end">
      {/* The reason is text, because a tooltip needs a pointer. */}
      <span role="status" className="connection" data-state={connection.state}
        title={"reason" in connection ? connection.reason : undefined}>
        {connectionText[connection.state]}
        {"reason" in connection && <span className="connection-reason">: {connection.reason}</span>}</span>
      {stuck.includes(connection.state) &&
        <button type="button" className="bar-button" onClick={reloadPage}>Reload</button>}
      {/* One boundary each, so a broken control never hides Freeze all. */}
      {globalControls.map((Control, index) => <Boundary key={index} fallback={retry =>
        <span role="alert" className="control-failed">A control here failed to draw.
          <button type="button" className="bar-button" onClick={retry}>Draw it again</button></span>}>
        <Control /></Boundary>)}
    </div>
  </header>;
}

function Simulate() {
  const { preview, view, connection } = useWorkspace();
  const overlay = useOverlay();
  const note = useId();
  // The source holds what is armed. Choosing here changes no workspace state.
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  if (!preview) return null;
  const armed = preview.failure ?? null;
  const failure = (kind: Failure) => <DropdownMenu.Item className="menu-item" onSelect={() => {
    preview.failNext(armed === kind ? null : kind);
    redraw();
  }}>{failures[kind].item}{armed === kind && <small>Armed. Choose it again to cancel.</small>}</DropdownMenu.Item>;
  return <>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="bar-button" aria-describedby={armed ? note : undefined}>
        Simulate</DropdownMenu.Trigger>
      <DropdownMenu.Portal container={overlay}>
        <DropdownMenu.Content className="menu" align="start" sideOffset={4}>
          {/* The host runs the workspace, so it cannot leave it. */}
          {view.machines.filter(machine => machine.trust === "paired" && !machine.host).map(machine =>
            <DropdownMenu.Item key={machine.id} className="menu-item"
              onSelect={() => preview.setMachineConnected(machine.id, !machine.connected)}>
              {machine.connected ? "Disconnect" : "Reconnect"} {machine.name}</DropdownMenu.Item>)}
          <DropdownMenu.Separator className="menu-line" />
          {failure("lost_reply")}
          {failure("version_conflict")}
          <DropdownMenu.Item className="menu-item"
            onSelect={() => preview.setService(connection.state !== "online")}>
            {connection.state === "online" ? "Take the workspace service offline"
              : "Bring the workspace service back"}</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
    {/* A full bar shows the short form. The menu says which one is armed. */}
    {armed && <>
      <span aria-hidden="true" className="armed armed-short" />
      <span id={note} className="armed bar-detail">{failures[armed].armed}</span>
    </>}
  </>;
}
