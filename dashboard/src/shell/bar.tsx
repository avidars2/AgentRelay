import { FlaskConical, RotateCcw } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { scenarios, variations, type Scenario } from "../contracts";
import { useOverlay } from "../components/overlay";
import { findDesign, globalControls } from "../shared/registry";
import { useWorkspace } from "../shared/workspace";

const connectionText = {
  connecting: "Connecting", online: "Connected", reconnecting: "Reconnecting",
  offline: "Service offline", signed_out: "Signed out", error: "Connection problem"
};

export function ShellBar() {
  const workspace = useWorkspace();
  const { view, preview, variation, setVariation, scenario, connection } = workspace;
  return <header className="shell-bar">
    {preview
      ? <p className="synthetic"><FlaskConical aria-hidden="true" size={14} />
          Preview with synthetic data. Nothing here reaches a real agent.</p>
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
      <label className="scenario"><span>Scenario</span>
        <select value={scenario}
          onChange={event => workspace.loadScenario(event.target.value as Scenario)}>
          {scenarios.map(name => <option key={name}>{name}</option>)}
        </select></label>
      <button type="button" className="bar-button" onClick={workspace.reset}>
        <RotateCcw aria-hidden="true" size={14} /> Reset</button>
      <Simulate />
    </>}
    <div className="bar-end">
      <span role="status" className="connection" data-state={connection.state}
        title={"reason" in connection ? connection.reason : undefined}>
        {connectionText[connection.state]}</span>
      {globalControls.map((Control, index) => <Control key={index} />)}
    </div>
  </header>;
}

function Simulate() {
  const { preview, view, connection } = useWorkspace();
  const overlay = useOverlay();
  if (!preview) return null;
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger className="bar-button">Simulate</DropdownMenu.Trigger>
    <DropdownMenu.Portal container={overlay}>
      <DropdownMenu.Content className="menu" align="start" sideOffset={4}>
        {view.machines.filter(machine => machine.trust === "paired").map(machine =>
          <DropdownMenu.Item key={machine.id} className="menu-item"
            onSelect={() => preview.setMachineConnected(machine.id, !machine.connected)}>
            {machine.connected ? "Disconnect" : "Reconnect"} {machine.name}</DropdownMenu.Item>)}
        <DropdownMenu.Separator className="menu-line" />
        <DropdownMenu.Item className="menu-item" onSelect={() => preview.failNext("lost_reply")}>
          Lose the reply to my next action</DropdownMenu.Item>
        <DropdownMenu.Item className="menu-item" onSelect={() => preview.failNext("version_conflict")}>
          Change the target before my next action</DropdownMenu.Item>
        <DropdownMenu.Item className="menu-item"
          onSelect={() => preview.setService(connection.state !== "online")}>
          {connection.state === "online" ? "Take the workspace service offline"
            : "Bring the workspace service back"}</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
