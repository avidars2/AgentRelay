import type { Machine, WorkspaceView } from "../../contracts";
import { GatedAction, Reasons } from "./gated";
import { EndedWork } from "./sessions";
import { agentsOn } from "./status";

const names = (items: { name: string }[]) => items.map(item => item.name).join(", ");

// Short public fingerprints, shown large enough to compare with another screen.
export function Fingerprints({ machine }: { machine: Machine }) {
  return <dl className="fingerprints">
    {machine.fingerprint && <div><dt>Stored when you trusted it</dt><dd><code>{machine.fingerprint}</code></dd></div>}
    {machine.presentedFingerprint && <div><dt>Presented now</dt>
      <dd><code>{machine.presentedFingerprint}</code></dd></div>}
  </dl>;
}

const gone = (machine: Machine) => <p>{machine.name} is not in this workspace any more.</p>;

// First pairing and a changed identity both need the operator to compare the
// presented fingerprint. The intent carries exactly the one that was shown.
function Approve({ machine, action }: { machine: Machine; action: "trust" | "accept_change" }) {
  const change = action === "accept_change";
  const find = (seen: WorkspaceView) => seen.machines.find(item => item.id === machine.id);
  return <GatedAction kind="device" triggerTone="primary"
    label={change ? `Review the new identity of ${machine.name}` : `Trust ${machine.name}`}
    gate={machine.presentedFingerprint ? undefined
      : { available: false, reason: `${machine.name} does not show a fingerprint now.` }}
    title={change ? `Accept the new identity of ${machine.name}` : `Trust ${machine.name}`}
    confirm={change ? "Accept new identity" : "Trust this machine"} tone={change ? "danger" : "primary"}
    acknowledge={change
      ? `I compared the new fingerprint with the screen of ${machine.name}, and I know why it changed.`
      : `I compared this fingerprint with the screen of ${machine.name}. They match.`}
    impact={seen => {
      const now = find(seen);
      if (!now) return gone(machine);
      return <>
        {change && <p className="callout" data-tone="warn"><strong>The identity changed.</strong> This can
          mean a reinstall, or another device using this name. If you cannot explain it, remove trust
          instead.</p>}
        <Fingerprints machine={now} />
        <ul>
          <li>{change ? `The stored identity of ${now.name} is replaced by the new one. It may connect again.`
            : `${now.name} becomes a paired machine and may connect.`}</li>
          <li>Trust never grants or renews a working session. Each agent on it still needs its own.</li>
        </ul>
      </>;
    }}
    body={seen => {
      const now = find(seen);
      return now?.presentedFingerprint
        ? { kind: "device", machineId: now.id, action, fingerprint: now.presentedFingerprint } : null;
    }} />;
}

function RemoveTrust({ machine }: { machine: Machine }) {
  return <GatedAction kind="device" triggerTone="danger" tone="danger"
    label={`Remove trust in ${machine.name}`} title={`Remove trust in ${machine.name}`} confirm="Remove trust"
    impact={seen => {
      const sessions = agentsOn(seen, machine.id).filter(agent => agent.session);
      const clients = seen.clients.filter(client => client.machine === machine.id).length;
      return <ul>
        <li>{machine.name} is no longer trusted and is disconnected.</li>
        {sessions.length > 0 && <li>Every working session on it ends now: {names(sessions)}. They can no
          longer report.</li>}
        <EndedWork seen={seen} agents={sessions} />
        {clients > 0 && <li>{clients === 1 ? "1 waiting client on it is" : `${clients} waiting clients on it are`} dropped.</li>}
        <li>It cannot return until you forget it and pair it again.</li>
      </ul>;
    }}
    body={() => ({ kind: "device", machineId: machine.id, action: "revoke", fingerprint: null })} />;
}

function Forget({ machine }: { machine: Machine }) {
  const trusted = machine.trust === "paired" || machine.trust === "changed";
  return <GatedAction kind="device" triggerTone="danger" tone="danger"
    label={`Forget ${machine.name}`} title={`Forget ${machine.name}`} confirm="Forget machine"
    gate={trusted ? { available: false, reason: `Remove trust in ${machine.name} before you forget it.` } : undefined}
    impact={seen => {
      const agents = agentsOn(seen, machine.id);
      return <ul>
        <li>{machine.name} is removed from this workspace. It must be paired again to return.</li>
        {agents.length > 0 && <li>{names(agents)} {agents.length === 1 ? "stays" : "stay"} listed without a
          machine. Their tasks stay assigned until you move them.</li>}
        <li>Pairing it again later restores no working session.</li>
      </ul>;
    }}
    body={() => ({ kind: "device", machineId: machine.id, action: "forget", fingerprint: null })} />;
}

export function DeviceActions({ machine }: { machine: Machine }) {
  if (machine.host) {
    return <p className="text-muted">{machine.name} runs this workspace, so its trust cannot change here.</p>;
  }
  const trusted = machine.trust === "paired" || machine.trust === "changed";
  return <div className="device-actions">
    <Reasons kinds={["device"]} />
    <div className="session-actions">
      {machine.trust === "unpaired" && <Approve machine={machine} action="trust" />}
      {machine.trust === "changed" && <Approve machine={machine} action="accept_change" />}
      {trusted && <RemoveTrust machine={machine} />}
      <Forget machine={machine} />
    </div>
    <p className="text-muted">{trusted ? "Remove trust before you forget this machine."
      : machine.trust === "revoked" ? "To use it again, forget it and pair it again."
      : "Trust never grants or renews a working session."}</p>
  </div>;
}
