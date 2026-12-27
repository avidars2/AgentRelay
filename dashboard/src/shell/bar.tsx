import { FlaskConical, RotateCcw } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useId, useReducer, useRef, useState } from "react";
import { scenarios, variations, type Agent, type Connection, type Scenario } from "../contracts";
import { CompactButton } from "../compact/button";
import { useCover } from "../components/use-cover";
import { useOverlay } from "../components/overlay";
import { FreezeControl } from "../features/approvals";
import { clock } from "../shared/format";
import { isUpdating } from "../shared/from-afar";
import { isLive, type LiveSource } from "../shared/live";
import { pageOf } from "../shared/remote-page";
import type { PreviewSource } from "../shared/preview";
import { findDesign, globalControls } from "../shared/registry";
import { useWorkspace } from "../shared/workspace";
import { CoverStrip } from "./cover-time";
import { Boundary } from "./boundary";
import { reloadPage } from "./reload";
import { RemoteLine } from "./remote-line";
import { RevokeDialog } from "./remote-revoke";

const connectionText = {
  connecting: "Connecting", online: "Connected", reconnecting: "Reconnecting",
  offline: "Service offline", signed_out: "Signed out", error: "Connection problem"
};
// What an answering service would not give. It is not offline then.
const refusedText = { tabs: "Too many open tabs", view: "No current view" };
const label = (connection: Connection) => (connection.state === "reconnecting" || connection.state === "offline") &&
  connection.cause ? refusedText[connection.cause] : connectionText[connection.state];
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
  const { view, source, preview, variation, setVariation, scenario } = workspace;
  const live = isLive(source) ? source : null;
  return <header className="shell-bar">
    {/* The way back to "Needs you" stands at the right, and the name flows around it. So it takes no row of its own from the page. */}
    <div className="bar-first">
      <Boundary fallback={controlFailed}><CompactButton /></Boundary>
      {preview
        ? <p className="synthetic"><FlaskConical aria-hidden="true" size={14} />
            <span>Preview with synthetic data{view.remote ? ", as in a remote browser" : ""}.<span className="bar-detail"> Nothing here reaches a real agent.</span></span></p>
        : <Where />}
    </div>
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
      <ConnectionState />
      {/* One boundary each, so a broken control never hides Freeze all. */}
      {globalControls.map((Control, index) => <Boundary key={index} fallback={controlFailed}>
        <Control /></Boundary>)}
      {live && <Session source={live} />}
    </div>
    <Stale />
    <RemoteLine />
    <CoverStrip />
  </header>;
}

// Which workspace this is and how the page reaches it.
export function Where() {
  const { view, source } = useWorkspace();
  return <p className="synthetic" data-live data-long={/\S{15}/.test(view.name) || undefined}>{view.name} · {isLive(source) && source.remote ? "live through your relay" : "live on this computer"}</p>;
}

const controlFailed = (retry: () => void) => <span role="alert" className="control-failed">A control here failed to draw.
  <button type="button" className="bar-button" onClick={retry}>Draw it again</button></span>;

function ConnectionState() {
  const { source, connection } = useWorkspace();
  // A stopped service may come back, and reloading would drop unanswered actions.
  const again = isLive(source) && connection.state !== "error" ? source : null;
  return <>
    {/* The reason is text, because a tooltip needs a pointer. */}
    <span role="status" className="connection" data-state={connection.state}
      title={"reason" in connection ? connection.reason : undefined}>
      {label(connection)}
      {"reason" in connection && <span className="connection-reason">: {connection.reason}</span>}</span>
    {(stuck.includes(connection.state) || ("cause" in connection && connection.cause && !("connected" in connection))) &&
      <button type="button" className="bar-button" onClick={again ? () => again.reconnect() : reloadPage}>
        {again ? "Try now" : "Reload"}</button>}
  </>;
}

// The bar above the view "Needs you". It never scrolls away, so it holds only the state of the connection and the
// two stops. The lines about old data and the time of a proof stand in the view.
export function CompactBar() {
  const { source, preview } = useWorkspace();
  return <header className="shell-bar compact-bar">
    <ConnectionState />
    <Boundary fallback={controlFailed}><FreezeControl /></Boundary>
    {isLive(source) && <Session source={source} />}
    {/* Last, so that with large letters it does not push the buttons down. */}
    {preview && <p className="synthetic"><FlaskConical aria-hidden="true" size={14} /><span>Preview with synthetic data, as in a remote browser.</span></p>}
    {preview && <Simulate />}
  </header>;
}

// Says that everything below is from before, for as long as that is so.
export function Stale() {
  const { view, connection, currentAt, signedIn, compact } = useWorkspace();
  if (connection.state === "online") return null;
  if (isUpdating(view, connection) && !signedIn) return <p className="stale"><strong>Updating.</strong> What you see is
    from {currentAt === null ? "before" : clock(currentAt)}. Actions wait until the machine has confirmed that you are signed in.</p>;
  if (isUpdating(view, connection)) return <p className="stale"><strong>Updating.</strong> What you see is
    from {currentAt === null ? "before" : clock(currentAt)}. You can already {compact
      // This view has no button for each of them.
      ? "freeze all work and reject a request here, pause an agent in Agents and revoke a working session in Machines."
      : "freeze all work, pause an agent, reject a request and revoke a working session."} Everything else waits for the view of now.</p>;
  return <p className="stale"><strong>Old data.</strong> The workspace below is as it was
    {currentAt === null ? " before the connection was lost" : ` at ${clock(currentAt)}`}. It may have
    changed. Actions wait until the connection is back.</p>;
}

// Ending the session is no workspace action. The menu makes it two steps.
function Session({ source }: { source: LiveSource }) {
  const overlay = useOverlay();
  const [state, setState] = useState<"idle" | "waiting" | "failed">("idle");
  const page = pageOf(source);
  const [revoking, setRevoking] = useState(false), chosen = useRef(false);
  async function leave() {
    // A remote page puts the view away at once and says on a screen of its own what comes of it.
    if (page) return void page.signOut();
    setState("waiting");
    // Confirmed, the page is replaced by the signed-out one.
    setState(await source.signOut() ? "idle" : "failed");
  }
  return <>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="bar-button">{source.remote ? "This browser" : "Session"}</DropdownMenu.Trigger>
      <DropdownMenu.Portal container={overlay}>
        {/* The dialog opens once the menu has given the focus back, so that it can return it there. */}
        <DropdownMenu.Content className="menu" align="end" sideOffset={4} onCloseAutoFocus={() => {
          if (chosen.current) setTimeout(() => setRevoking(true));
          chosen.current = false;
        }}>
          <DropdownMenu.Item className="menu-item" onSelect={() => void leave()}>Sign out
            <small>Signs out every tab of this browser. To return you need {source.remote ? "your passkey or password" : "a new link from the terminal"}.
              This does not freeze the work.</small></DropdownMenu.Item>
          {page && <DropdownMenu.Item className="menu-item" data-danger onSelect={() => { chosen.current = true; }}>Revoke all
            <small>Ends remote access for every browser. It asks first.</small></DropdownMenu.Item>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
    {page && <RevokeDialog page={page} open={revoking} onOpenChange={setRevoking} />}
    <span role="status" className="sign-out">{state === "waiting" ? "Signing out"
      : state === "failed" ? "Not signed out. The service did not confirm it." : ""}</span>
  </>;
}

const remotes = [
  [null, "Show the page at the machine", "Everything can be done there."],
  ["full", "Show the page of a remote browser", "Without a relay. Every touch is taken as given."],
  ["stricter", "Show it with the stricter view", "No full folder paths, no search, likely secrets hidden."]
] as const;

function Simulate() {
  const { preview, view, connection } = useWorkspace(), { time } = useCover();
  const overlay = useOverlay();
  const note = useId();
  // The source holds what is armed. Choosing here changes no workspace state.
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  if (!preview) return null;
  const armed = preview.failure ?? null;
  const machines = view.machines.filter(machine => !machine.host &&
    (machine.trust === "paired" || machine.identityWarning !== null));
  // Chats that joined and work.
  const chats = view.agents.filter(agent => agent.claims && agent.reach);
  // Without a route nothing is sent, so there is nothing to choose.
  const mayWrite = (from: Agent, to: Agent) => from.tier !== "A" &&
    view.routes.some(rule => rule.from === from.role && rule.to === to.role && rule.tier !== "A");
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
          {machines.map(machine => <DropdownMenu.Item key={machine.id} className="menu-item"
            onSelect={() => preview.setMachineConnected(machine.id, !machine.connected)}>
            {machine.connected ? "Disconnect" : "Reconnect"} {machine.name}</DropdownMenu.Item>)}
          {preview.presentOtherKey && machines.map(machine => <DropdownMenu.Item key={machine.id} className="menu-item"
            onSelect={() => preview.presentOtherKey?.(machine.id)}>Show another key for {machine.name}</DropdownMenu.Item>)}
          {chats.length > 0 && <DropdownMenu.Separator className="menu-line" />}
          {chats.filter(from => !from.wakeShared).flatMap(from => chats.filter(to => to !== from && !to.wakeShared && mayWrite(from, to)).map(to => <DropdownMenu.Item key={from.id + to.id}
            className="menu-item" onSelect={() => preview.textBetween?.(from.id, to.id)}>
            Send a message from {from.name} to {to.name}</DropdownMenu.Item>))}
          {chats.filter(chat => chat.reach?.reason === null).map(chat => <DropdownMenu.Item key={chat.id} className="menu-item"
            onSelect={() => preview.spendWakes?.(chat.id)}>Use up the wake-ups of {chat.name}
            <small>The next message for it waits.</small></DropdownMenu.Item>)}
          {chats.length > 0 && view.waking?.total.roomAt === null && <DropdownMenu.Item className="menu-item"
            onSelect={() => preview.spendTotal?.()}>Use up the wake-ups of the workspace
            <small>By agents that are gone since.</small></DropdownMenu.Item>}
          {chats.filter(chat => chat.textsWaiting).map(chat => <DropdownMenu.Item key={chat.id} className="menu-item"
            onSelect={() => preview.readWaiting?.(chat.id)}>Ask {chat.name} to look</DropdownMenu.Item>)}
          {chats.filter(chat => !chat.wakeShared).map(chat => chat.role === "orchestrator" && chat.primary
            ? <DropdownMenu.Item key={chat.id} className="menu-item" onSelect={() => preview.fillCopies?.(chat.id)}>
              Fill the unread copies of {chat.name}</DropdownMenu.Item>
            : <DropdownMenu.Item key={chat.id} className="menu-item" onSelect={() => preview.writeToOperator?.(chat.id)}>
              Let {chat.name} write to you too often</DropdownMenu.Item>)}
          {chats.filter(chat => chat.kind === "client").map(chat => <DropdownMenu.Item key={chat.id} className="menu-item"
            onSelect={() => preview.comeBack?.(chat.id)}>Let {chat.name} come back as a new chat
            <small>The old conversation closes. Six minutes later another one joins with its name.</small></DropdownMenu.Item>)}
          <DropdownMenu.Separator className="menu-line" />
          {preview.setRemote && remotes.filter(([show]) => show !== (preview.remote ?? null)).map(([show, text, detail]) =>
            <DropdownMenu.Item key={text} className="menu-item" onSelect={() => preview.setRemote?.(show)}>{text}<small>{detail}</small></DropdownMenu.Item>)}
          {time && <DropdownMenu.Item className="menu-item" onSelect={() => preview.endProofTime?.()}>Let the time of the last proof run out</DropdownMenu.Item>}
          {time && <DropdownMenu.Item className="menu-item" onSelect={() => preview.loadAgain?.()}>Load the page of the remote browser again
            <small>A reload ends the time.</small></DropdownMenu.Item>}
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
