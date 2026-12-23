import type { Machine, WorkspaceView } from "../../contracts";
import { identityOpen } from "../../shared/attention";
import { ago, clock, isOpen } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { GatedAction, Reasons } from "./gated";
import { EndedWork } from "./sessions";
import { agentsOn, identityCase, type IdentityCase } from "./status";

const names = (items: { name: string }[]) => items.map(item => item.name).join(", ");

// Short public fingerprints, shown large enough to compare with another screen.
export function Fingerprints({ machine }: { machine: Machine }) {
  return <dl className="fingerprints">
    {machine.fingerprint && <div><dt>Stored when you trusted it</dt><dd><code>{machine.fingerprint}</code></dd></div>}
    {machine.presentedFingerprint && <div><dt>{identityCase(machine) === "new" ? "Other key that was shown" : "Presented now"}</dt>
      <dd><code>{machine.presentedFingerprint}</code></dd></div>}
  </dl>;
}

// How often and when the other key was shown.
export function Shown({ machine: { identityWarning } }: { machine: Machine }) {
  const { view } = useWorkspace();
  if (!identityWarning) return null;
  // The other key, also when it is not the one in the view.
  const { attempts, firstAt, lastAt } = identityWarning;
  const when = (at: number) => `${ago(view, at)} (${clock(at)})`;
  return <p>Other key shown {attempts === 1 ? `once, ${when(firstAt)}`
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
    {!now ? "The machine is gone." : identityOpen(now) ? now.identityWarning ? "Another key or a newer warning is there now."
      : "It shows another state now."
      : "It was already settled."} The service refuses a decision on what is shown here. Close this and look at
    the machine again.
  </p>;
}
const unnamedReason = "The machine shows its trusted key again, and this view does not have the other one. " +
  "Remove trust, forget the machine and pair it again.";
const Settled = ({ machine }: { machine: Machine }) =>
  <p>There is no open warning about {machine.name} any more. This decision fits no longer. Close this.</p>;

// Which states of a machine each approval answers. The provider refuses any other.
const approvals = {
  trust: { action: "trust", fits: (machine: Machine) => machine.trust === "unpaired" },
  again: { action: "accept_change", fits: (machine: Machine) => identityCase(machine) === "again" },
  new: { action: "accept_change", fits: (machine: Machine) => ["new", "different"].includes(identityCase(machine)) }
} as const;

// All of these need the operator to compare the presented fingerprint. The
// intent carries exactly the one that was shown.
function Approve({ machine, as, offered }: { machine: Machine; as: keyof typeof approvals; offered: boolean }) {
  const { action, fits } = approvals[as];
  const { name } = machine;
  const change = as === "new";
  return <GatedAction kind="device" triggerTone={change ? "plain" : "primary"} offered={offered}
    label={change ? `Review the new identity of ${name}` : as === "again" ? `Approve ${name} again` : `Trust ${name}`}
    gate={identityCase(machine) === "unnamed" ? { available: false, reason: unnamedReason } : machine.presentedFingerprint ? undefined
      : { available: false, reason: as === "again" ? `${name} has not shown a key yet. You can compare it once it does.`
        : `${name} does not show a fingerprint now.` }}
    title={change ? `Accept the new identity of ${name}` : as === "again" ? `Approve ${name} again` : `Trust ${name}`}
    leave={as === "trust" ? undefined : "Decide later"} tone={change ? "danger" : "primary"}
    confirm={change ? "Accept new identity" : as === "again" ? "Approve again" : "Trust this machine"}
    acknowledge={change ? `I compared the new fingerprint with the screen of ${name}, and I know why it changed.`
      : `I compared this fingerprint with the screen of ${name}. They match.`}
    impact={seen => {
      const now = find(seen, machine);
      if (!now) return gone(machine);
      if (!fits(now)) return <Settled machine={now} />;
      const running = change && now.connected ? seen.tasks.filter(task => isOpen(task) && task.phase === "running" &&
        agentsOn(seen, now.id).some(agent => agent.id === task.owner)).length : 0;
      return <>
        <Moved seen={seen} machine={machine} />
        {change && <p className="callout" data-tone="warn"><strong>The identity changed.</strong> This can
          mean a reinstall, or another device using this name. If you cannot explain it, {now.identityWarning
            ? "keep the current identity instead." : "remove trust instead."}</p>}
        <Fingerprints machine={now} />
        <Shown machine={now} />
        <ul>
          <li>{change ? `The stored identity of ${now.name} is replaced by the new one. It may connect again.`
            : as === "again" ? `The approval of ${now.name} is stored again for the same key. It may connect again.`
            : `${now.name} becomes a paired machine and may connect.`}</li>
          {change && <>
            <li>The key you trusted until now is refused from then on. To go back to it, you must remove
              trust, forget the machine and pair it again.</li>
            <li>If AgentRelay was started again after the new key was shown, the machine must show it once more
              first. Until then the service refuses this and nothing changes.</li>
          </>}
          {change && now.connected && <li>The open connection was made with the old key, so it ends now.
            {running > 0 && ` ${running === 1 ? "1 running task loses" : `${running} running tasks lose`
              } contact. Check what it did before you repeat the work.`}</li>}
          <li>Trust never grants or renews a working session. Each agent on it still needs its own.</li>
        </ul>
      </>;
    }}
    body={seen => {
      const now = find(seen, machine);
      return now?.presentedFingerprint && fits(now) ? { kind: "device", machineId: now.id, action,
        fingerprint: now.presentedFingerprint, ...answer(now) } : null;
    }} />;
}

// The safe answer to a warning. It approves nothing, so it needs no comparison.
function KeepIdentity({ machine, offered }: { machine: Machine; offered: boolean }) {
  return <GatedAction kind="device" triggerTone="primary" offered={offered}
    label="Keep current identity" title={`Keep the current identity of ${machine.name}`} confirm="Keep current identity" leave="Decide later"
    gate={identityCase(machine) === "unnamed" ? { available: false, reason: unnamedReason } : machine.fingerprint ? undefined
      : { available: false, reason: `No trusted fingerprint of ${machine.name} is reported, so there is none to keep.` }}
    impact={seen => {
      const now = find(seen, machine);
      if (!now) return gone(machine);
      if (identityCase(now) !== "new") return <Settled machine={now} />;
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
      return now?.fingerprint && identityCase(now) === "new" ? { kind: "device", machineId: now.id, action: "accept_change",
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
  const is = (...cases: IdentityCase[]) => cases.includes(identityCase(machine));
  return <div className="device-actions">
    <Reasons kinds={["device"]} />
    <div className="session-actions">
      {machine.trust === "unpaired" && <Approve machine={machine} as="trust" offered />}
      {trusted && <KeepIdentity machine={machine} offered={is("new", "unnamed")} />}
      {trusted && <Approve machine={machine} as="new" offered={is("new", "unnamed", "different")} />}
      {trusted && <Approve machine={machine} as="again" offered={is("again")} />}
      {trusted && <RemoveTrust machine={machine} />}
      <Forget machine={machine} />
    </div>
    <p className="text-muted">{trusted ? "Remove trust before you forget this machine."
      : machine.trust === "revoked" ? "To use it again, forget it and pair it again."
      : "Trust never grants or renews a working session."}</p>
  </div>;
}
