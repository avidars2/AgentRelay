import type { Machine, WorkspaceView } from "../../contracts";
import { filesApart } from "../../shared/elsewhere";
import { ownStatus } from "../../shared/own";
import { runs } from "../../shared/session-end";
import { useWorkspace } from "../../shared/workspace";
import { Fingerprints } from "./device";
import { GatedAction } from "./gated";
import { EndedWork } from "./sessions";

const names = (items: { name: string }[]) => items.map(item => item.name).join(", ");
const find = (view: WorkspaceView, machine: Machine) => view.machines.find(item => item.id === machine.id);
const working = (view: WorkspaceView) => (agent: WorkspaceView["agents"][number]) => agent.session && runs(agent.session.expires, view.now);

function Mark({ machine, offered }: { machine: Machine; offered: boolean }) {
  const { name } = machine;
  return <GatedAction kind="device" offered={offered} label="Mark as my own computer" tone="danger"
    triggerLabel={`Mark ${name} as my own computer`} title={`Mark ${name} as your own computer`} confirm="Mark as my own"
    gate={!machine.fingerprint ? { available: false, reason: `No trusted fingerprint of ${name} is reported.` }
      : machine.identityWarning ? { available: false, reason: "Decide about the other key that was shown first." } : undefined}
    acknowledge={`I alone control ${name}, and this is the fingerprint on its screen.`}
    impact={seen => {
      const now = find(seen, machine);
      if (!now?.fingerprint || now.trust !== "paired") return <p>{name} is not trusted now. Pair it first.</p>;
      if (now.own?.here) return <p>{name} is already marked here. There is nothing to change.</p>;
      const chats = seen.agents.filter(agent => agent.kind === "client" && !agent.keptHere).filter(working(seen));
      const kept = seen.agents.filter(agent => agent.keptHere && agent.session);
      const restarts = seen.own?.restarts;
      return <>
        <div className="callout" data-tone="warn">
          <p><strong>Whoever takes over {name} can then do this here:</strong> add agents with up to tier B, write to agents here as
            if they were you, and use up turns of your subscription up to the limits here. With their agents they can also take the tasks that
            you give those, and report results that are not true.</p>
          <p>They can also end approvals that you gave here, up to 100 times a minute, because each
            change of their agents ends approvals for work that has not started. An action that you have open here can then be
            refused as out of date. Freeze, pause, revoke and removing the mark always work.</p>
          <p>They cannot change settings or approve work here. But an agent here may act on a message that seems to come from
            you. Mark only a computer that you alone control.</p>
        </div>
        <Fingerprints machine={now} />
        <p>{now.own?.there ? `${name} has the same mark for this computer already, so this counts at once.`
          : `Nothing changes until ${name} has the same mark for this computer. Set it on the dashboard there too.`} Once both have it:</p>
        <ul>
          <li>Each chat with a working session on one computer is a supporting agent on the other, with tier B at most. Its own
            computer decides its role and its end, or that it has none. For tier C you confirm on each computer.</li>
          <li>An orchestrator on one computer directs the chats on the other in messages, up to the tiers and the role communication limit
            there. Without such a limit there, a chat is told to ask you before any work.</li>
          <li>{chats.length ? `${names(chats)} ${chats.length === 1 ? "becomes an agent" : "become agents"} on ${name}.`
            : "No chat here has a working session that would go there now."}
            {kept.length > 0 && ` ${names(kept)} ${kept.length === 1 ? "stays" : "stay"} on this computer, as you chose.`}</li>
          <li>You can write from this page to the chats of {name}, and from there to the chats here. A chat sees from which computer
            you wrote.</li>
          <li>A role communication limit on either computer is enough for a message between the two. Where both have one, the stricter counts.</li>
          {restarts !== undefined && <li>Your messages from {name} let chats go on here that the loop limit stopped, and wake chats past the limits on wake-ups, {restarts === null ? "every time"
            : restarts === 1 ? "once an hour at most" : `${restarts} times an hour at most together`}. You can change that in Agents.</li>}
          <li>You can hand a task to a builder of {name} and make it the primary builder here. The task stays on this computer: you approve and check
            it here. A freeze or a pause on either computer also stops what such a builder reports.</li>
          <li>{filesApart(name)}</li>
          <li>Approvals, settings and trust in other computers stay on each computer. So do its limits.</li>
        </ul>
      </>;
    }}
    body={seen => {
      const now = find(seen, machine);
      return now?.fingerprint && now.trust === "paired" && !now.own?.here
        ? { kind: "device", machineId: now.id, action: "own", fingerprint: now.fingerprint } : null;
    }} />;
}

function Unmark({ machine, offered }: { machine: Machine; offered: boolean }) {
  const { name } = machine;
  // The service takes this also while pairing is off.
  return <GatedAction kind="device" always offered={offered} label="Remove the mark" triggerLabel={`Remove the mark of ${name} as my own computer`}
    title={`${name} is not my own computer any more`} confirm="Remove the mark"
    impact={seen => {
      const now = find(seen, machine);
      if (!now?.own?.here) return <p>{name} is not marked here any more. There is nothing to change.</p>;
      const chats = seen.agents.filter(agent => agent.machine === machine.id && agent.session &&
        // One whose kind is not known goes with the mark only when nothing else would end it.
        (agent.kind === "remote" || (agent.kind === undefined && agent.session.expires === null)));
      const endless = chats.filter(agent => agent.session!.expires === null).length;
      return <ul>
        <li>{chats.length ? `${chats.length === 1 ? "The working session of 1 chat" : `The working sessions of ${chats.length} chats`} from there ${chats.length === 1 ? "ends" : "end"} now: ${names(chats)}.${endless
          ? ` ${endless === chats.length ? (endless === 1 ? "It has" : "They have") : `${endless} of them ${endless === 1 ? "has" : "have"}`} no end.` : ""} Messages that wait for them or from them fail.`
          : "None of its chats has a working session here."}</li>
        {chats.length > 0 && <EndedWork seen={seen} agents={chats} />}
        <li>{now.connected ? `${name} ends its side as soon as it hears of this.`
          : `${name} is not connected. It ends its side when it is connected again. Until then nothing passes between the two.`}</li>
        <li>The pairing stays. The rules for any paired computer hold again, so you start a working session for a chat of {name} yourself.</li>
        <li>To mark it again you must do that on both computers.</li>
      </ul>;
    }}
    body={seen => find(seen, machine)?.own?.here ? { kind: "device", machineId: machine.id, action: "disown", fingerprint: null } : null} />;
}

// Whose computer a paired machine is, on both sides, and the mark of this side.
export function OwnComputer({ machine }: { machine: Machine }) {
  const { view } = useWorkspace();
  if (machine.host || !machine.own || (machine.trust !== "paired" && !machine.own.here)) return null;
  const status = ownStatus(machine);
  const kept = view.agents.filter(agent => agent.keptHere && agent.session);
  return <section className="machine-own" aria-label={`Whose computer ${machine.name} is`}>
    <h3>Is this your own computer?</h3>
    {/* Any other state is in the facts above. */}
    {!status && <p className="text-muted">Not marked. {machine.name} is treated like the computer of somebody else: a chat needs a working
      session on both computers, and only its own operator writes to it.</p>}
    {machine.own.here && kept.length > 0 && <p className="text-muted">Kept on this computer only: {names(kept)}.</p>}
    <div className="session-actions">
      <Mark machine={machine} offered={!machine.own.here} />
      <Unmark machine={machine} offered={machine.own.here} />
    </div>
  </section>;
}
