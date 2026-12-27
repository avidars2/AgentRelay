import { useId, useState } from "react";
import {
  defaultSession, sessionPresets, type Agent, type SessionLength, type WorkspaceView
} from "../../contracts";
import { Button, Chip, Empty, Facts, TierBadge, Unknown } from "../../components/ui";
import { aboutTasks, elsewhere, unlistedText } from "../../shared/elsewhere";
import { ago, clockOn, tierText } from "../../shared/format";
import { noEndBar, noEndPledge, noEndText } from "../../shared/no-end";
import { extendThere, onOwn } from "../../shared/own";
import { timerEnd } from "../../shared/session-end";
import { useWorkspace } from "../../shared/workspace";
import { GatedAction, Reasons } from "./gated";
import { RemoveChat } from "./remove";
import { directedTasksOf, openTasksOf, presetLabel, sessionClock, sessionState, whyListed } from "./status";

const count = (items: unknown[], one: string, many = one + "s") =>
  `${items.length} ${items.length === 1 ? one : many}`;

// Time left by the clock of the view, never by the browser clock.
export function SessionClock({ agent }: { agent: Pick<Agent, "session"> }) {
  const { view } = useWorkspace();
  const { label, tone } = sessionClock(view, agent.session);
  return <Chip tone={tone}>{label}</Chip>;
}

// A chat of this computer can also have tasks on another one of the operator. While it is
// paused, its reports do not go there.
export const reportsHereAlone = (view: WorkspaceView, agent: Agent) =>
  elsewhere(view, agent) === null && view.machines.some(item => item.own?.agreed);

// Connection and session are separate, so an ended session on a connected
// machine and a running clock on an absent one both need a sentence.
function sessionNote(view: WorkspaceView, agent: Agent) {
  const machine = view.machines.find(item => item.id === agent.machine);
  switch (sessionState(view, agent.session)) {
    case "none":
      return "It has no access. A connected client can get a new working session in Agents.";
    case "expired":
      return `${machine?.connected ? `${machine.name} is still connected, but no` : "No"} new work starts. ` +
        "Unfinished work is kept. Extend the working session to continue.";
    case "paused":
      if (onOwn(view, agent)) return "It takes no new work, and it cannot report before you resume it.";
      return reportsHereAlone(view, agent)
        ? "It takes no new work. It can still report on tasks of this computer, but not on tasks of another computer of yours before you resume it."
        : "It takes no new work. It can still report.";
    default:
      if (machine && !machine.connected && agent.session?.expires === null) {
        return `${machine.connected === null ? `It is not known whether ${machine.name} is connected` : `${machine.name} is not connected`}. ${agent.home
          ? `The working session has no end. It ends here when ${machine.name} was not heard for 7 days, and comes back when it is heard again and still keeps it.`
          : "The working session has no end and goes on."}`;
      }
      return !machine || machine.connected ? ""
        : machine.connected === null
          ? `It is not known whether ${machine.name} is connected. The working session clock keeps running.`
          : `${machine.name} is not connected. The working session clock keeps running.`;
  }
}

// What ending these sessions does to their work. Shared with removing trust.
export function EndedWork({ seen, agents }: { seen: WorkspaceView; agents: Agent[] }) {
  const open = agents.flatMap(agent => openTasksOf(seen, agent));
  const running = open.filter(task => task.phase === "running");
  const directed = agents.flatMap(agent => directedTasksOf(seen, agent)).filter(task => !open.includes(task));
  return <>
    {agents.filter(agent => agent.primary).map(agent =>
      <li key={agent.id}>{agent.name} stops being the primary {agent.role}.</li>)}
    {running.length > 0 && <li>{count(running, "running task")} {running.length === 1 ? "loses" : "lose"} contact.
      The outcome is unknown until you check it: {running.map(task => `“${task.title}”`).join(", ")}.</li>}
    <li>{open.length ? `${count(open, "open task")} ${open.length === 1 ? "stays" : "stay"} assigned until you move ${
      open.length === 1 ? "it" : "them"}.` : directed.length ? "It owns no open task." : "No open task is affected."}</li>
    {directed.length > 0 && <li>{count(directed, "open task")} {directed.length === 1 ? "stays" : "stay"} directed by {agents.length === 1
      ? "it" : "these agents"} until you move {directed.length === 1 ? "it" : "them"}. New work there waits, and the chat stays on the list as long.</li>}
  </>;
}

function ExtendSession({ agent }: { agent: Agent }) {
  const { view } = useWorkspace();
  const [duration, setDuration] = useState<SessionLength>(defaultSession);
  const group = useId();
  // Everything in the dialog is read from the view that it shows.
  const agentIn = (seen: WorkspaceView) => seen.agents.find(item => item.id === agent.id);
  // An ended session gave its authority back. Tier C returns only when the
  // operator says so again, and in no other case is that question asked.
  const returnsTierC = (seen: WorkspaceView) => agentIn(seen)?.tier === "C" && sessionState(seen, agentIn(seen)!.session) === "expired";
  return <GatedAction kind="session" label="Extend" triggerLabel={`Extend the working session of ${agent.name}`}
    gate={!agent.session ? { available: false, reason: `${agent.name} has no working session. Start a new one for it in Agents.` }
      : agent.home ? { available: false, reason: extendThere(elsewhere(view, agent) ?? "another computer") } : undefined}
    onOpen={() => setDuration(defaultSession)}
    title={`Extend the working session of ${agent.name}`} confirm={duration === null ? "Set to no end" : `Set to ${presetLabel(duration)}`}
    acknowledge={seen => returnsTierC(seen) ? `I confirm that ${agent.name} may work at tier C again.` : undefined}
    acknowledgeAlso={seen => agentIn(seen)?.tier === "C" && duration === null ? noEndPledge(agent.name) : undefined}
    impact={seen => {
      const now = agentIn(seen), session = now?.session;
      if (!session) return <p>{agent.name} has no working session any more. There is nothing to extend.</p>;
      const bar = noEndBar(seen, now);
      const state = sessionState(seen, session);
      return <>
        <Facts rows={[["Now", sessionClock(seen, session).label],
          ["After", duration === null ? "No end" : `${presetLabel(duration)} left, counted from now`]]} />
        <ul>
          <li>{duration === null ? noEndText(elsewhere(seen, now)) : "This sets the time left. It does not add to it."}</li>
          {state === "expired" && <li>{agent.name} can take new work again. Its unfinished work was kept.</li>}
          {returnsTierC(seen) && <li>{agent.name} works at tier C again: {tierText.C.toLowerCase()}. That needs your
            explicit confirmation, because the working session had ended.</li>}
          {state === "paused" && <li>It stays paused.</li>}
          <li>Role, tier and tasks stay as they are.</li>
          <li>Only this step extends a working session. Reconnecting or trusting a machine never does.</li>
        </ul>
        {duration !== null && timerEnd(session.expires) - seen.now > duration && <p className="callout" data-tone="warn">
          {session.expires === null ? `It has no end now. After this it ends in ${presetLabel(duration)}.` : "This is shorter than the time left now."}</p>}
        <fieldset className="presets">
          <legend>Working session length</legend>
          {sessionPresets.map(ms => <label key={ms} className="check">
            <input type="radio" name={group} checked={ms === duration} onChange={() => setDuration(ms)} />
            {presetLabel(ms)}{ms === defaultSession && " (default)"}</label>)}
          {(bar === null || duration === null) && <label className="check">
            <input type="radio" name={group} checked={duration === null} onChange={() => setDuration(null)} />No end</label>}
          {seen.noEnd && bar && <p className="text-muted">{bar}</p>}
        </fieldset>
      </>;
    }}
    body={(seen, { confirmed, also }) => agentIn(seen)?.session && (duration !== null || !noEndBar(seen, agentIn(seen)!)) ? { kind: "session", agentId: agent.id, durationMs: duration,
      confirmed: returnsTierC(seen) && confirmed, ...also && { noEndConfirmed: true as const }, policyVersion: seen.policyVersion } : null} />;
}

export function RevokeSession({ agent, label = "Revoke", offered = true }: { agent: Agent; label?: string; offered?: boolean }) {
  return <GatedAction kind="revoke" label={label} offered={offered} triggerLabel={`Revoke the working session of ${agent.name}`}
    triggerTone="danger" tone="danger"
    gate={agent.session ? undefined : { available: false, reason: `${agent.name} has no working session.` }}
    title={`Revoke the working session of ${agent.name}`} confirm="Revoke working session"
    impact={seen => {
      const now = seen.agents.find(item => item.id === agent.id);
      if (!now?.session) return <p>{agent.name} has no working session any more. There is nothing to revoke.</p>;
      const machine = seen.machines.find(item => item.id === now.machine);
      const place = elsewhere(seen, now);
      return <ul>
        {now.unlisted && place !== null && <li>{unlistedText(place)}</li>}
        <li>{now.name} loses access now. It can take no work and can no longer report.</li>
        <EndedWork seen={seen} agents={[now]} />
        {machine && <li>Trust in {machine.name} does not change.{machine.connected && !now.unlisted
          && " It stays connected, and its client is listed again without a working session."}</li>}
        {place !== null && <li>Messages that wait for it or from it fail.{!now.unlisted && " Its working session on its own computer does not change."}</li>}
        {place !== null && !now.unlisted && onOwn(seen, now) && <li><strong>This ends its working session here, not on {place}.</strong> With that working session it does not come back here, as long as this pairing lasts. When you start a new working session for it on {place}, it is an agent here again. To prevent that, tick “Keep this chat on this computer only” in the form there, or remove the mark.</li>}
        <li>{now.unlisted ? "This cannot be undone. A new working session of the chat is a new client, and you start one for it in Agents."
          : "Extending cannot bring it back. A new working session must be started in Agents."}</li>
      </ul>;
    }}
    body={seen => seen.agents.find(item => item.id === agent.id)?.session
      ? { kind: "revoke", agentId: agent.id, policyVersion: seen.policyVersion } : null} />;
}

function SessionRow({ agent }: { agent: Agent }) {
  const { view, selection } = useWorkspace();
  const state = sessionState(view, agent.session);
  const open = openTasksOf(view, agent);
  const directed = directedTasksOf(view, agent);
  const why = state === "active" || state === "paused" ? null : whyListed(view, agent);
  const place = elsewhere(view, agent);
  return <li className="session-row" data-agent={agent.id} tabIndex={-1}
    aria-current={selection.agent === agent.id ? "true" : undefined}>
    <div className="session-who">
      <strong>{agent.name}</strong>
      <span className="text-muted">{agent.primary ? "primary" : "supporting"} {agent.role}</span>
      <TierBadge tier={agent.tier} />
    </div>
    <div className="session-time">
      <SessionClock agent={agent} />
      {agent.session && agent.session.expires !== null && state !== "expired" && <span className="text-muted">ends {clockOn(view, agent.session.expires)}</span>}
    </div>
    <p className="session-note">{agent.keptHere && "You keep this chat on this computer only. "}{place !== null && `This chat joined on ${onOwn(view, agent) ? "your other" : "another"} computer. ${agent.unlisted
      ? `${unlistedText(place)} You can revoke its working session here.` : aboutTasks(view, agent)} `}{agent.home && `${extendThere(place ?? "another computer")} `}{agent.home?.paused && `It is paused on ${place}. `}{sessionNote(view, agent)} {open.length
      ? `It keeps ${count(open, "open task")}.` : directed.length ? "It owns no open task." : "It has no open task."}{why ? ` ${why}` : directed.length > 0 && ` It directs ${count(directed, "open task")}.`}</p>
    <div className="session-actions"><ExtendSession agent={agent} /><RevokeSession agent={agent} />
      {(state === "expired" || state === "none") && <RemoveChat agent={agent} />}</div>
  </li>;
}

export function SessionList({ agents }: { agents: Agent[] }) {
  if (!agents.length) return <Empty>No agent has a working session here.</Empty>;
  return <>
    <Reasons kinds={["session", "revoke", "remove"]} />
    <ul className="session-list">{agents.map(agent => <SessionRow key={agent.id} agent={agent} />)}</ul>
  </>;
}

// Connected programs that may not work yet. Sessions are granted in Agents.
export function ClientList({ machineId }: { machineId?: string }) {
  const { view, go } = useWorkspace();
  const clients = view.clients.filter(client => machineId === undefined || client.machine === machineId);
  if (!clients.length) return <Empty>No client is connected without a working session.</Empty>;
  return <ul className="session-list">{clients.map(client => {
    const machine = view.machines.find(item => item.id === client.machine);
    return <li key={client.id} className="session-row">
      <div className="session-who">
        <strong>{client.id}</strong>
        <span className="text-muted">on {machine?.name ?? <Unknown>a machine that was not reported</Unknown>}</span>
      </div>
      <div className="session-time"><Chip>Connected, no working session</Chip></div>
      <p className="session-note">
        Fingerprint <code>{client.fingerprint}</code>. Connected {client.connectedAt === null
          ? <Unknown>since a time that was not reported</Unknown> : ago(view, client.connectedAt)}.
        {elsewhere(view, client) !== null && ` This chat joined on ${onOwn(view, client) ? "your other" : "another"} computer.`}
        {" "}It has no role, tier or work until you grant a working session.
        {machine && machine.trust !== "paired" && ` Trust ${machine.name} first.`}
      </p>
      <div className="session-actions">
        <Button onClick={() => go("Agents")} aria-label={`Grant a working session in Agents to ${client.id}`}>
          Grant a working session in Agents</Button>
      </div>
    </li>;
  })}</ul>;
}
