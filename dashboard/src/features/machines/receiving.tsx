import type { Machine, WorkspaceView } from "../../contracts";
import { Button, Chip, Facts, Path } from "../../components/ui";
import { ago } from "../../shared/format";
import { barText, cannotReceive, cloudText, mayBeMac, nearText, receivedText, receivingPath, toReceived } from "../../shared/receiving";
import { useWorkspace } from "../../shared/workspace";
import { GatedAction } from "./gated";

const find = (view: WorkspaceView, machine: Machine) => view.receives?.find(item => item.machine === machine.id);
// The mark or the trust goes, and receiving goes with it.
export const EndsReceiving = ({ seen, machine }: { seen: WorkspaceView; machine: Machine }) => find(seen, machine)?.on
  ? <li>This computer takes no files from {machine.name} any more. Running transfers from it end, and finished files stay. It does not start again by itself.</li> : null;
const changed = <p className="callout" data-tone="warn">This changed after you opened it. Close this and look at it again.</p>;

// Whether this computer takes files from that one (AR7). Off until the operator switches it on.
export function ReceiveFiles({ machine }: { machine: Machine }) {
  const { view, go } = useWorkspace(), { name } = machine, now = find(view, machine);
  if (!now) return null;
  const { on, bar, changedAt } = now, stopped = on && view.received && cannotReceive(view.received);
  return <section className="machine-own" aria-label={`Files from ${name}`}>
    <h3>Files from this computer</h3>
    <p><Chip tone={on ? "ok" : "neutral"}>{on ? "On" : "Off"}</Chip> <span className="text-muted">{on ? `Files that chats on ${name} send arrive in the received folder.`
      : bar ? barText[bar](name) : `This computer takes no files from ${name}.`}{on && changedAt !== null && ` Switched on ${ago(view, changedAt)}.`}</span></p>
    {stopped && <div className="callout" data-tone="danger"><p>Nothing can arrive now. {receivedText(view, view.received!)}</p>
      <Button onClick={() => go("Files", toReceived)}>See the received folder</Button></div>}
    <div className="session-actions">
      <GatedAction kind="receive_from" offered={!on} label="Receive files from this computer" triggerLabel={`Receive files from this computer: ${name}`} title={`Receive files from ${name}`} confirm="Switch receiving on"
        gate={bar ? { available: false, reason: barText[bar](name) } : receivingPath(view) === null ? { available: false, reason: "No folder is chosen yet. Choose the received folder under Files first." } : undefined}
        impact={seen => {
          const path = receivingPath(seen), received = seen.received;
          return !path || !received || !find(seen, machine) ? changed : <>
            <Facts rows={[["Files arrive in", <><Path>{path}</Path>{received.path === null && <span className="text-muted fi-line">AgentRelay makes this folder, and none above it.</span>}</>]]} />
            {received.near.map(code => <p key={code} className="callout" data-tone="warn">{nearText[code]}</p>)}
            {received.cloud && <p className="callout" data-tone="warn">{cloudText}</p>}
            <p>Chats on {name} can then send files to chats here. This computer does not ask you about each transfer.</p>
            <p>AgentRelay tests the folder first. If the test fails, receiving stays off.{mayBeMac(seen) && " macOS may ask whether AgentRelay may use this folder. Answer it on this screen."}</p>
          </>;
        }}
        body={seen => { const path = receivingPath(seen); return path && find(seen, machine)?.on === false ? { kind: "receive_from", machineId: machine.id, enabled: true, path, policyVersion: seen.policyVersion } : null; }} />
      <GatedAction kind="receive_from" offered={on} label="Stop receiving files" triggerLabel={`Stop receiving files from ${name}`} title={`Receive no files from ${name}`} confirm="Switch receiving off" tone="danger"
        impact={seen => find(seen, machine)?.on ? <p>Running transfers from {name} end, and their unfinished parts are deleted. Finished files stay.</p>
          : <p>{name} sends no files here now. There is nothing to change.</p>}
        body={seen => find(seen, machine)?.on ? { kind: "receive_from", machineId: machine.id, enabled: false, path: null, policyVersion: seen.policyVersion } : null} />
    </div>
  </section>;
}
