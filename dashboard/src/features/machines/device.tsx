import type { Machine, WorkspaceView } from "../../contracts";
import { identityOpen } from "../../shared/attention";
import { ago, clock, isOpen } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { GatedAction, Reasons } from "./gated";
import { EndedWork } from "./sessions";
import { agentsOn } from "./status";

const names = (items: { name: string }[]) => items.map(item => item.name).join(", ");

// Short public fingerprints, shown large enough to compare with another screen.
export function Fingerprints({ machine }: { machine: Machine }) {
  return <dl className="fingerprints">
    {machine.fingerprint && <div><dt>Stored when you trusted it</dt><dd><code>{machine.fingerprint}</code></dd></div>}
    {machine.presentedFingerprint && <div><dt>{machine.identityWarning ? "Other key that was shown" : "Presented now"}</dt>
      <dd><code>{machine.presentedFingerprint}</code></dd></div>}
  </dl>;
}

// How often and when the other key was shown.
export function Shown({ machine: { identityWarning } }: { machine: Machine }) {
  const { view } = useWorkspace();
  if (!identityWarning) return null;
  const { attempts, firstAt, lastAt } = identityWarning;
  const when = (at: number) => `${ago(view, at)} (${clock(at)})`;
  return <p>Shown {attempts === 1 ? `once, ${when(firstAt)}`
    : `${attempts} times. First ${when(firstAt)}, last ${when(lastAt)}`}.</p>;
}

const gone = (machine: Machine) => <p>{machine.name} is not in this workspace any more.</p>;
const find = (view: WorkspaceView, machine: Machine) => view.machines.find(item => item.id === machine.id);

// Both decisions name the warning exactly as it was on screen, so the service
// refuses one that was made on an older display.
const answer = (machine: Machine) => machine.identityWarning && machine.presentedFingerprint
  ? { warning: { fingerprint: machine.presentedFingerprint, firstAt: machine.identityWarning.firstAt } } : {};

// Says that the warning in this dialog is not the current one any more.
function Moved({ seen, machine }: { seen: WorkspaceView; machine: Machine }) {
  const { view } = useWorkspace();
  const [then, now] = [find(seen, machine), find(view, machine)];
  if (!then || (now?.identityWarning?.firstAt === then.identityWarning?.firstAt &&
    now?.presentedFingerprint === then.presentedFingerprint && now?.fingerprint === then.fingerprint)) return null;
  return <p className="callout" data-tone="warn" role="status">
    <strong>The warning about {machine.name} changed while this was open.</strong>{" "}
    {!now ? "The machine is gone." : identityOpen(now) ? "Another key or a newer warning is there now."
      : "It was already settled."} The service refuses a decision on what is shown here. Close this and look at
    the machine again.
  </p>;
}
const Settled = ({ machine }: { machine: Machine }) =>
  <p>There is no open warning about {machine.name} any more. Nothing is left to decide. Close this.</p>;

// First pairing and a changed identity both need the operator to compare the
// presented fingerprint. The intent carries exactly the one that was shown.
function Approve({ machine, action, offered }: { machine: Machine; action: "trust" | "accept_change"; offered: boolean }) {
  const change = action === "accept_change";
  return <GatedAction kind="device" triggerTone={change ? "plain" : "primary"} offered={offered}
    label={change ? `Review the new identity of ${machine.name}` : `Trust ${machine.name}`}
    gate={machine.presentedFingerprint ? undefined
      : { available: false, reason: `${machine.name} does not show a fingerprint now.` }}
    title={change ? `Accept the new identity of ${machine.name}` : `Trust ${machine.name}`}
    leave={change ? "Decide later" : undefined}
    confirm={change ? "Accept new identity" : "Trust this machine"} tone={change ? "danger" : "primary"}
    acknowledge={change
      ? `I compared the new fingerprint with the screen of ${machine.name}, and I know why it changed.`
      : `I compared this fingerprint with the screen of ${machine.name}. They match.`}
    impact={seen => {
      const now = find(seen, machine);
      if (!now) return gone(machine);
      if (change && !identityOpen(now)) return <Settled machine={now} />;
      const running = change && now.connected ? seen.tasks.filter(task => isOpen(task) && task.phase === "running" &&
        agentsOn(seen, now.id).some(agent => agent.id === task.owner)) : [];
      return <>
        <Moved seen={seen} machine={machine} />
        {change && <p className="callout" data-tone="warn"><strong>The identity changed.</strong> This can
          mean a reinstall, or another device using this name. If you cannot explain it, keep the current
          identity instead.</p>}
        <Fingerprints machine={now} />
        <Shown machine={now} />
        <ul>
          <li>{change ? `The stored identity of ${now.name} is replaced by the new one. It may connect again.`
            : `${now.name} becomes a paired machine and may connect.`}</li>
          {change && <li>The key you trusted until now is refused from then on. To go back to it, you must remove
            trust, forget the machine and pair it again.</li>}
          {change && now.connected && <li>The open connection was made with the old key, so it ends now.
            {running.length > 0 && ` ${running.length === 1 ? "1 running task loses" : `${running.length} running tasks lose`
              } contact. The outcome is unknown until you check it.`}</li>}
          <li>Trust never grants or renews a working session. Each agent on it still needs its own.</li>
        </ul>
      </>;
    }}
    body={seen => {
      const now = find(seen, machine);
      return now?.presentedFingerprint && (!change || identityOpen(now)) ? { kind: "device", machineId: now.id, action,
        fingerprint: now.presentedFingerprint, ...(change ? answer(now) : {}) } : null;
    }} />;
}

// The safe answer to a warning. It approves nothing, so it needs no comparison.
function KeepIdentity({ machine, offered }: { machine: Machine; offered: boolean }) {
  return <GatedAction kind="device" triggerTone="primary" offered={offered}
    label="Keep current identity" title={`Keep the current identity of ${machine.name}`} confirm="Keep current identity" leave="Decide later"
    gate={machine.fingerprint ? undefined
      : { available: false, reason: `No trusted fingerprint of ${machine.name} is reported, so there is none to keep.` }}
    impact={seen => {
      const now = find(seen, machine);
      if (!now) return gone(machine);
      if (!identityOpen(now)) return <Settled machine={now} />;
      return <>
        <Moved seen={seen} machine={machine} />
        <Fingerprints machine={now} />
        <Shown machine={now} />
        <ul>
          <li>{now.name} keeps the key that you trusted. {now.connected ? "Its connection and its sessions go on."
            : "It may connect with that key again."}</li>
          <li>The other key stays refused. The warning ends, and it returns if another key is shown again.</li>
          <li>If {now.name} was set up again and has a new key, it cannot connect until you accept that key.</li>
        </ul>
      </>;
    }}
    body={seen => {
      const now = find(seen, machine);
      return now?.fingerprint && identityOpen(now) ? { kind: "device", machineId: now.id, action: "accept_change",
        fingerprint: now.fingerprint, ...answer(now) } : null;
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
        {find(seen, machine)?.identityWarning && <li>Both keys are refused from then on, the trusted one and the
          other one that was shown. The warning ends.</li>}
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
        {machine.trust === "revoked" && <li>The block on its key ends. The same key can ask again under any name
          and could then be approved again.</li>}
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
      {machine.trust === "unpaired" && <Approve machine={machine} action="trust" offered />}
      {trusted && <KeepIdentity machine={machine} offered={identityOpen(machine)} />}
      {trusted && <Approve machine={machine} action="accept_change" offered={identityOpen(machine)} />}
      {trusted && <RemoveTrust machine={machine} />}
      <Forget machine={machine} />
    </div>
    <p className="text-muted">{trusted ? "Remove trust before you forget this machine."
      : machine.trust === "revoked" ? "To use it again, forget it and pair it again."
      : "Trust never grants or renews a working session."}</p>
  </div>;
}
