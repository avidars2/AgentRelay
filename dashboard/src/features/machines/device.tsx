import { useId, useState } from "react";
import type { DifferingSetting, Machine, WorkspaceView } from "../../contracts";
import { identityOpen } from "../../shared/attention";
import { ago, clock } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { AtMachine } from "../../components/at-machine";
import { GatedAction, Reasons } from "./gated";
import { EndedWork } from "./sessions";
import { agentsOn, closedOff, identityCase, trustStop, type IdentityCase } from "./status";

const names = (items: { name: string }[]) => items.map(item => item.name).join(", ");

// Short public fingerprints, shown large enough to compare with another screen.
export function Fingerprints({ machine }: { machine: Machine }) {
  return <dl className="fingerprints">
    {machine.fingerprint && <div><dt>Stored when you trusted it</dt><dd><code>{machine.fingerprint}</code></dd></div>}
    {machine.identityWarning && <div><dt>Other key that was shown</dt><dd><code>{machine.identityWarning.fingerprint}</code></dd></div>}
    {machine.presentedFingerprint && machine.presentedFingerprint !== machine.identityWarning?.fingerprint &&
      <div><dt>Presented now</dt><dd><code>{machine.presentedFingerprint}</code></dd></div>}
  </dl>;
}

// How often and when the other key was shown.
export function Shown({ machine: { identityWarning } }: { machine: Machine }) {
  const { view } = useWorkspace();
  if (!identityWarning) return null;
  const { attempts, firstAt, lastAt } = identityWarning;
  const when = (at: number) => `${ago(view, at)} (${clock(at)})`;
  return <p>Other key shown {attempts === 1 ? `once, ${when(firstAt)}`
    : `${attempts} times. First ${when(firstAt)}, last ${when(lastAt)}`}.</p>;
}

const gone = (machine: Machine) => <p>{machine.name} is not in this workspace any more.</p>;
const find = (view: WorkspaceView, machine: Machine) => view.machines.find(item => item.id === machine.id);

// Both decisions name the warning exactly as it was on screen, so the service
// refuses one that was made on an older display.
const answer = ({ identityWarning }: Machine) => identityWarning
  ? { warning: { fingerprint: identityWarning.fingerprint, firstAt: identityWarning.firstAt } } : {};

// Says that the warning in this dialog is not the current one any more. What
// the machine shows now counts only for an approval of it.
function Moved({ seen, machine, approves = false }: { seen: WorkspaceView; machine: Machine; approves?: boolean }) {
  const { view } = useWorkspace();
  const [then, now] = [find(seen, machine), find(view, machine)];
  if (!then || (now?.identityWarning?.firstAt === then.identityWarning?.firstAt &&
    now?.identityWarning?.fingerprint === then.identityWarning?.fingerprint &&
    (!approves || now?.presentedFingerprint === then.presentedFingerprint) && now?.fingerprint === then.fingerprint)) return null;
  return <p className="callout" data-tone="warn" role="status">
    <strong>The warning about {machine.name} changed while this was open.</strong>{" "}
    {!now ? "The machine is gone." : identityOpen(now) ? now.identityWarning ? "Another key or a newer warning is there now."
      : "It shows another state now."
      : "It was already settled."} The service refuses a decision on what is shown here. Close this and look at
    the machine again.
  </p>;
}
const Settled = ({ machine }: { machine: Machine }) =>
  <p>There is no open warning about {machine.name} any more. This decision fits no longer. Close this.</p>;

// Which states of a machine each approval answers. The provider refuses any other.
const approvals = {
  trust: { action: "trust", fits: (machine: Machine) => machine.trust === "unpaired" },
  again: { action: "accept_change", fits: (machine: Machine) => identityCase(machine) === "again" },
  new: { action: "accept_change", fits: (machine: Machine) => ["new", "different"].includes(identityCase(machine)) }
} as const;

// The working sessions and waiting clients that a decision about trust ends.
function Ended({ seen, machine }: { seen: WorkspaceView; machine: Machine }) {
  const sessions = agentsOn(seen, machine.id).filter(agent => agent.session);
  const clients = seen.clients.filter(client => client.machine === machine.id).length;
  return <>
    {sessions.length > 0 && <>
      <li>Every working session on it ends now: {names(sessions)}. They can no longer report.</li>
      <EndedWork seen={seen} agents={sessions} />
    </>}
    {clients > 0 && <li>{clients === 1 ? "1 waiting client on it is" : `${clients} waiting clients on it are`} dropped.</li>}
  </>;
}

const setting = (tier: string, paused: boolean) => `${tier}, ${paused ? "paused" : "not paused"}`;
const settingKept = ({ before }: DifferingSetting) => [...before.tierA ? ["tier A"] : [], ...before.paused ? ["paused"] : []].join(", ");
// What the chat gets at most when it comes back. Tier C never does.
const settingThen = ({ before, now }: DifferingSetting, current: boolean) =>
  setting(now.tier === "A" || (before.tierA && !current) ? "tier A" : "tier B at most", now.paused || (before.paused && !current));

// Chats for which something stricter is kept from before than what held when the approval
// was lost. The page sends the version of this list. The service reads the chats from its store.
// moved: he had ticked the box for another list.
function CurrentSettings({ name, chats, current, moved, change }: {
  name: string; chats: DifferingSetting[]; current: boolean; moved: boolean; change: (current: boolean) => void;
}) {
  const hint = useId();
  if (!chats.length) return <p className="callout" role="status">No chat of {name} has settings that differ any more, so there is nothing to choose.</p>;
  return <section className="callout" aria-label="Settings that differ">
    <p>For {chats.length === 1 ? "this chat" : "these chats"} of {name} a stricter setting is kept from before than the one that held when
      the approval was lost:</p>
    <ul>
      {chats.map((chat, at) => <li key={at}><strong>{chat.name ?? "A chat without a name"}</strong>. Kept from
        before: {settingKept(chat)}. Current: {setting(`tier ${chat.now.tier}`, chat.now.paused)}. With the box
        clear it comes back with {settingThen(chat, false)}. With the box ticked: {settingThen(chat, true)}.</li>)}
    </ul>
    <label className="check"><input type="checkbox" checked={current} aria-describedby={hint} onChange={event => change(event.target.checked)} />
      Use the current settings</label>
    {moved && <p role="status">This list changed while the dialog was open, so the box is clear again.</p>}
    <p id={hint}>{current ? `The stricter ${chats.length === 1 ? "setting" : "settings"} from before ${chats.length === 1 ? "is" : "are"} dropped with this approval.`
      : "The stricter of the two holds for each chat."} This counts once {name} is marked as your own computer on both sides again and
      the chat gets a working session from there. Tier C never comes back by itself. For a chat
      that is not listed the stricter setting holds as well. If its working session had ended by then, that may not be the last one you set.</p>
  </section>;
}

// All of these need the operator to compare the presented fingerprint. The
// intent carries exactly the one that was shown.
function Approve({ machine, as, offered }: { machine: Machine; as: keyof typeof approvals; offered: boolean }) {
  const { action, fits } = approvals[as];
  const { name } = machine;
  const change = as === "new";
  // The list of now, also while the dialog is open, and the version for which he ticked the
  // box. So the box is clear when the dialog opens and after each change of the list.
  const [chosen, setChosen] = useState<string | null>(null);
  const differing = as === "again" && fits(machine) ? machine.own?.differing : undefined;
  const current = differing !== undefined && chosen === differing.version;
  // The provider approves only the key that the machine shows now.
  const hidden = machine.identityWarning && machine.presentedFingerprint !== machine.identityWarning.fingerprint;
  return <GatedAction kind="device" told="group" triggerTone={change ? "plain" : "primary"} offered={offered} onOpen={() => setChosen(null)}
    label={change ? `Review the new identity of ${name}` : as === "again" ? `Approve ${name} again` : `Trust ${name}`}
    gate={hidden ? { available: false, reason: `${name} does not show the other key now. It can be accepted only while it is shown.` }
      : machine.presentedFingerprint ? undefined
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
      return <>
        <Moved seen={seen} machine={machine} approves />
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
          {change && now.connected && <li>The open connection was made with the old key, so it ends now.</li>}
          {/* A session belongs to the key that was approved when it started. */}
          <Ended seen={seen} machine={now} />
          <li>Trust never grants or renews a working session. Each agent on it still needs its own.</li>
        </ul>
        {(differing || chosen !== null) && <CurrentSettings name={now.name} chats={differing?.chats ?? []} current={current}
          moved={chosen !== null && !current} change={on => setChosen(on && differing ? differing.version : null)} />}
      </>;
    }}
    body={seen => {
      const now = find(seen, machine);
      return now?.presentedFingerprint && fits(now) ? { kind: "device", machineId: now.id, action,
        fingerprint: now.presentedFingerprint, ...answer(now), ...current && { currentSettings: differing.version } } : null;
    }} />;
}

// The safe answer to a warning. It approves nothing, so it needs no comparison.
function KeepIdentity({ machine, offered }: { machine: Machine; offered: boolean }) {
  // It approves nothing, so the service takes it also while pairing is off.
  return <GatedAction kind="device" told="group" always triggerTone="primary" offered={offered}
    label="Keep current identity" title={`Keep the current identity of ${machine.name}`} confirm="Keep current identity" leave="Decide later"
    gate={machine.fingerprint ? undefined
      : { available: false, reason: `No trusted fingerprint of ${machine.name} is reported, so there is none to keep.` }}
    impact={seen => {
      const now = find(seen, machine);
      if (!now) return gone(machine);
      if (!now.identityWarning) return <Settled machine={now} />;
      return <>
        <Moved seen={seen} machine={machine} />
        <Fingerprints machine={now} />
        <Shown machine={now} />
        <ul>
          <li>{now.name} keeps the key that you trusted. {now.connected ? "Its connection and its working sessions go on."
            : identityCase(now) === "returned" ? "Nothing is approved by this. It cannot connect until you compare that key and approve it again."
            : "It may connect with that key again. If its stored approval could not be confirmed, you must approve it again first."}</li>
          <li>The other key stays refused. The warning ends, and it returns if another key is shown again.</li>
          <li>If {now.name} was set up again and has a new key, it cannot connect until you accept that key.</li>
        </ul>
      </>;
    }}
    body={seen => {
      const now = find(seen, machine);
      return now?.fingerprint && now.identityWarning ? { kind: "device", machineId: now.id, action: "accept_change",
        fingerprint: now.fingerprint, ...answer(now) } : null;
    }} />;
}

// Without pairing AgentRelay uses the credential store for nothing else, so the
// question of the system would come as a surprise.
const Secret = ({ name }: { name: string }) => <li>AgentRelay also deletes the stored secret of {name} from the credential
  store of this computer. The system may ask you to unlock it.</li>;

function RemoveTrust({ machine }: { machine: Machine }) {
  // It only takes trust away, so the service takes it also while pairing is off.
  return <GatedAction kind="device" told="group" always triggerTone="danger" tone="danger"
    label={`Remove trust in ${machine.name}`} title={`Remove trust in ${machine.name}`} confirm="Remove trust"
    impact={seen => {
      const closed = closedOff(seen, find(seen, machine) ?? machine);
      return <ul>
        {closed ? <>
          <li>{machine.name} is no longer trusted. This computer has no connection to other machines now, so {machine.name} is
            not told and still lists this one as paired. It is refused when it next tries to connect.</li>
          <Secret name={machine.name} />
        </> : <li>{machine.name} is no longer trusted and is disconnected.</li>}
        <Ended seen={seen} machine={machine} />
        {find(seen, machine)?.own?.here && <li>Your mark for {machine.name} as your own computer ends too.</li>}
        {find(seen, machine)?.identityWarning && <li>Both keys are refused from then on, the trusted one and the
          other one that was shown. The warning ends.</li>}
        <li>It cannot return until you forget it and pair it again.</li>
      </ul>;
    }}
    body={() => ({ kind: "device", machineId: machine.id, action: "revoke", fingerprint: null })} />;
}

function Forget({ machine }: { machine: Machine }) {
  const trusted = machine.trust === "paired" || machine.trust === "changed";
  return <GatedAction kind="device" told="group" always triggerTone="danger" tone="danger"
    label={`Forget ${machine.name}`} title={`Forget ${machine.name}`} confirm="Forget machine"
    gate={trusted ? { available: false, reason: `Remove trust in ${machine.name} before you forget it.` } : undefined}
    impact={seen => {
      const agents = agentsOn(seen, machine.id);
      return <ul>
        <li>{machine.name} is removed from this workspace. It must be paired again to return.</li>
        {machine.own && <li>Pairing again is a new start. If you then mark it as your own computer, its chats come here as agents, also
          those that you revoked here before.</li>}
        {machine.trust === "revoked" && <li>The block on its key ends. The same key can ask again under any name
          and could then be approved again.</li>}
        {machine.trust === "revoked" && <>
          {closedOff(seen, find(seen, machine) ?? machine) && <Secret name={machine.name} />}
          <li>If its stored secret cannot be deleted, {machine.name} stays listed without trust, and you can try again.</li>
        </>}
        {agents.length > 0 && <li>{names(agents)} {agents.length === 1 ? "stays" : "stay"} listed without a
          machine. Their tasks stay assigned until you move them.</li>}
        <li>Pairing it again later restores no working session.</li>
      </ul>;
    }}
    body={() => ({ kind: "device", machineId: machine.id, action: "forget", fingerprint: null })} />;
}

export function DeviceActions({ machine }: { machine: Machine }) {
  const { connection, view, may } = useWorkspace();
  if (machine.host) {
    // Also said here, because no other machine may be listed that could show it.
    const reason = trustStop(view);
    return <>
      <p className="text-muted">{machine.name} runs this workspace, so its trust cannot change here.</p>
      {reason !== null && <p className="callout" data-tone="warn"><strong>You cannot trust other machines
        now.</strong> {reason} You can still remove trust in a machine{view.remote ? "" : " and forget it"}.</p>}
    </>;
  }
  const trusted = machine.trust === "paired" || machine.trust === "changed";
  const is = (...cases: IdentityCase[]) => cases.includes(identityCase(machine));
  return <div className="device-actions">
    <Reasons kinds={["device"]} except={connection.state !== "online" ? undefined
      : view.remote ? trusted ? "You can still remove trust." : undefined
      : !trusted ? "You can still forget this machine."
      : machine.identityWarning ? "You can still keep the current identity, or remove trust and then forget this machine."
      : "You can still remove trust and then forget this machine."} />
    <AtMachine what={trusted ? "Everything except “Remove trust”" : "What is greyed out"}
      gates={[may({ kind: "device", machineId: machine.id, action: "forget", fingerprint: null }, { always: true })]} />
    <div className="session-actions">
      {machine.trust === "unpaired" && <Approve machine={machine} as="trust" offered />}
      {trusted && <KeepIdentity machine={machine} offered={is("new", "returned")} />}
      {trusted && <Approve machine={machine} as="new" offered={is("new", "returned", "different")} />}
      {trusted && <Approve machine={machine} as="again" offered={is("again")} />}
      {trusted && <RemoveTrust machine={machine} />}
      <Forget machine={machine} />
    </div>
    <p className="text-muted">{trusted ? "Remove trust before you forget this machine."
      : machine.trust === "revoked" ? "To use it again, forget it and pair it again."
      : "Trust never grants or renews a working session."}</p>
  </div>;
}
