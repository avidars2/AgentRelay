import type { ReactNode } from "react";
import type { Agent, TaskView } from "../../contracts";
import { AgentChip, Button, Chip, Empty, Facts, Progress, TaskChip, TierBadge, Unknown } from "../../components/ui";
import { aboutTasks, elsewhere, taskBar, unlistedText } from "../../shared/elsewhere";
import { ago, agentStatus, clockOn, resetText, sessionLeft, tierText, usageText } from "../../shared/format";
import { onOwn } from "../../shared/own";
import { runs } from "../../shared/session-end";
import { useWorkspace } from "../../shared/workspace";
import { RemoveChat } from "../machines/remove";
import { reportsHereAlone, RevokeSession } from "../machines/sessions";
import { whyListed } from "../machines/status";
import { standalone, useAgentActions, useAgentMenu, useShownAgent } from "./actions";
import { useUnconfirmed } from "./card";
import { ClaimFacts, Elsewhere, ReachFacts, WaitingTexts, WakeFacts } from "./chats";
import { HomeSession } from "./own";
import { waitingCount } from "./reach";
import { promptOf } from "./role-prompts";
import { count, directedWork, findAgent, finishedWork, ownedWork, roleName } from "./model";

const finishedShown = 3;
const stateNotes: Record<Agent["state"], string> = {
  waiting: "It can take new work.",
  working: "It has running work.",
  "busy externally": "It reports work outside this workspace.",
  unresponsive: "It was observed not answering. Running work may have an unknown outcome.",
  offline: "Its machine is not connected. Running work may have an unknown outcome.",
  "usage limited": "Its reported usage reached the limit, so it takes no new work.",
  paused: "You paused it. It takes no new work but can still report.",
  expired: "It has no active working session. Its tasks stay assigned.",
  unknown: "It is not known whether its machine is connected."
};
// The same for a chat of this computer when the operator has another one.
const pausedHere = "You paused it. It takes no new work. It can still report on tasks of this computer, but not on tasks of another computer of yours before you resume it.";
// The same for a chat on another computer.
const awayNotes: Partial<typeof stateNotes> = {
  waiting: "It is connected on its own computer.",
  offline: "The chat or its computer is not connected now. If it got a new working session there, it comes back as a new client. " +
    "Then revoke this working session in Machines.",
  paused: "You paused it here. Messages to it and from it wait.",
  expired: "It has no active working session here."
};
// The same where its own computer keeps the session.
const homeNotes: Partial<typeof stateNotes> = {
  offline: "The chat or its computer is not connected now. Its working session here stays until it ends there. " +
    "One without an end also ends here when that computer was not heard for 7 days, and comes back with it. " +
    "Running work may have an unknown outcome.",
  paused: "You paused it here. Messages to it and from it wait, and it cannot report on its tasks before you resume it."
};
const checks: Record<TaskView["check"], string> = {
  self: "The owner checks its own result",
  review: "The directing agent or you check the result",
  build: "The directing agent checks the build",
  independent: "An independent reviewer checks the result",
  human: "Only you can check the result"
};

function Usage({ agent }: { agent: Agent }) {
  const { view } = useWorkspace();
  const { usage } = agent;
  if (!usage) return <Unknown>Usage not reported</Unknown>;
  return <span className="agent-stack">
    <span>{usageText(agent)}</span>
    {usage.limit !== null && usage.limit > 0 && <Progress label={`Reported usage of ${agent.name}`}
      value={Math.min(100, Math.round(usage.used / usage.limit * 100))} />}
    {usage.resetsAt === null ? <Unknown>Reset time not reported</Unknown>
      : <span className="text-muted">{resetText(view, usage.resetsAt)}</span>}
  </span>;
}

// What this chat has to do on another computer of the operator, as that one says.
const worksText = (place: string, { tasks, running, primary, paused }: NonNullable<Agent["worksAt"]>[number]) =>
  `${tasks ? `It owns ${count(tasks, "open task")} of ${place}, ${running || "none"} of them running.` : `It owns no open task of ${place}.`}` +
  (primary ? " It is the primary builder there." : "") + (paused ? " It is paused there." : "");

type Row = [string, ReactNode];
// Owned work can be handed over. Directed work names its owner instead.
type Kind = "owned" | "directed" | "finished";

function Work({ task, kind }: { task: TaskView; kind: Kind }) {
  const { go, can, ownerOf } = useWorkspace();
  const { start } = useAgentActions();
  return <li className="agent-task">
    <div className="agent-row">
      <strong>{task.title}</strong><TaskChip task={task} />
      {task.overdue && <Chip tone="warn">Overdue</Chip>}
      {kind === "directed" && <span className="text-muted">
        {task.owner ? `Owned by ${ownerOf(task.owner)}` : "No owner yet"}</span>}
    </div>
    {task.phase === "running" && <Progress value={task.progress} label={`Progress of ${task.title}`} />}
    <p className="agent-evidence">{checks[task.check]}.{" "}
      {task.report ? <>Reported result: “{task.report}”</> : "No result reported yet."}
      {task.evidence && <> Last note: “{task.evidence}”</>}</p>
    <div className="agent-row">
      <Button tone="quiet" aria-label={`Verification evidence for ${task.title}`}
        onClick={() => go("Tasks", { task: task.id })}>Verification evidence</Button>
      {kind === "owned" && <Button tone="quiet" gate={can("handoff")} aria-haspopup="dialog"
        aria-label={`Hand over ${task.title}`}
        onClick={() => start({ kind: "handoff", taskId: task.id, targetId: null })}>Hand over</Button>}
    </div>
  </li>;
}

function WorkGroup({ title, tasks, kind, none }: {
  title: string; tasks: TaskView[]; kind: Kind; none?: string;
}) {
  if (!tasks.length && !none) return null;
  return <div className="agent-group">
    <h3>{title}</h3>
    {tasks.length ? <ul className="agent-list">{tasks.map(task =>
      <Work key={task.id} task={task} kind={kind} />)}</ul> : <Empty>{none}</Empty>}
  </div>;
}

function Detail({ agent }: { agent: Agent }) {
  const { view, go, select, nameOf } = useWorkspace();
  const actions = useAgentMenu(agent);
  const unconfirmed = useUnconfirmed().has(agent.id);
  const place = elsewhere(view, agent);
  const mine = onOwn(view, agent);
  const machine = view.machines.find(item => item.id === agent.machine);
  const boss = findAgent(view, agent.reportsTo);
  const reports = view.agents.filter(other => other.reportsTo === agent.id);
  const finished = finishedWork(view, agent.id);
  const link = (id: string) => <button key={id} type="button" className="agent-link"
    onClick={() => select({ agent: id })}>{nameOf(id)}</button>;
  const rows: Row[] = [
    ...agent.claims || place !== null ? [["Client", <ClaimFacts claims={agent.claims} from={place} />] as Row] : [],
    ["Machine", !machine ? <Unknown>Machine not reported</Unknown> : <span className="agent-stack">
      {place !== null && <Elsewhere place={place} mine={mine} />}
      <span>{place === null && `${machine.name}, `}{machine.platform ?? <Unknown>platform not reported</Unknown>}</span>
      {machine.connected === null ? <Unknown>Connection not known</Unknown>
        : <span>{machine.connected ? "Connected" : "Not connected"}</span>}
      {machine.lastContact === null ? <Unknown>Last contact not reported</Unknown>
        : <span>Last contact {ago(view, machine.lastContact)}</span>}
      <Button tone="quiet" onClick={() => go("Machines", { machine: machine.id, agent: agent.id })}>
        Open in Machines</Button>
    </span>],
    ["Role", <span className="agent-stack">
      <span>{roleName(agent)}</span>
      {boss ? <span>Reports to {link(boss.id)}</span>
        : agent.role === "orchestrator" && agent.primary ? <span>Top of the hierarchy</span>
        : <Unknown>Reporting line not reported</Unknown>}
      {reports.length > 0 && <span className="agent-row">Directs {reports.map(other => link(other.id))}</span>}
      {promptOf(view, agent)}
    </span>],
    ["Provider", agent.provider ?? <Unknown />],
    ["Model", agent.model ?? <Unknown />],
    ["Availability", <span className="agent-stack">
      <span>{agentStatus(agent).label}</span><span className="text-muted">{agent.unlisted ? "It is over on its own computer." : (agent.home && homeNotes[agent.state]) || (place !== null && awayNotes[agent.state]) || (agent.state === "paused" && reportsHereAlone(view, agent) ? pausedHere : stateNotes[agent.state])}{place !== null && !agent.unlisted && agent.state === "waiting" && ` ${aboutTasks(view, agent)}`}</span></span>],
    ["Reported usage", <Usage agent={agent} />],
    ["Permission tier", <span className="agent-stack">
      <span><TierBadge tier={agent.tier} /> {tierText[agent.tier]}</span>
      <Button tone="quiet" onClick={() => go("Approvals", { agent: agent.id })}>Change tier in Approvals</Button>
    </span>],
    ["Working session", <span className="agent-stack">
      {agent.session
        ? <span>{sessionLeft(view, agent.session.expires)}{agent.session.expires !== null &&
            `, ${runs(agent.session.expires, view.now) ? "ends" : "ended"} at ${clockOn(view, agent.session.expires)}`}{agent.session.paused && ", paused"}</span>
        : <span>No working session</span>}
      {agent.home && place !== null && <HomeSession agent={agent} place={place} />}
      <Button tone="quiet" onClick={() => go("Machines", { agent: agent.id })}>
        {agent.home ? "Revoke in Machines" : "Extend or revoke in Machines"}</Button>
    </span>],
    ["Why it is listed", <span className="agent-stack">
      <span>{whyListed(view, agent) ?? <Unknown>Not known from this view</Unknown>}</span>
      <RemoveChat key={agent.id} agent={agent} />
    </span>],
    ["Messages", !agent.messaging.available ? agent.messaging.reason
      : agent.session ? mine ? "Can receive messages. You can write to it from this page, and it sees from which computer you wrote." : "Can receive messages" : "Cannot receive messages without a working session"],
    // Said only where text can reach the agent at all.
    ...agent.messaging.available && agent.session && place === null ? [["How messages reach it", <ReachFacts agent={agent} />] as Row] : [],
    ...place !== null && agent.session && !agent.unlisted ? [["Waking", `Only ${place} can wake it, by the settings there. It is not known here whether it does.`] as Row] : [],
    ...agent.worksAt?.length ? [["Tasks on other computers", <span className="agent-stack">{agent.worksAt.map(item =>
      <span key={item.machine}>{worksText(nameOf(item.machine), item)}</span>)}
      <span className="text-muted">These tasks are only on the page of that computer. Approve, check and move them there.</span></span>] as Row] : [],
    ...agent.keptHere ? [["Other computers", "You keep this chat on this computer only. No other one is told of it, and it cannot write to a chat there. " +
      "Only a new working session can change that."] as Row] : [],
    ...place === null && (agent.wake || agent.wakes) ? [["Waking", <WakeFacts agent={agent} />] as Row] : [],
    ...waitingCount(view, agent) || agent.textsWaiting !== undefined ? [["Messages that wait", <WaitingTexts agent={agent} />] as Row] : []
  ];
  return <section className="agent-panel agent-detail" aria-label={`Details of ${agent.name}`}>
    <div className="agent-row">
      <h2>{agent.name}</h2>
      <AgentChip agent={agent} />
      {unconfirmed && <Chip tone="unknown">Unconfirmed change</Chip>}
    </div>
    <div className="agent-row">
      {/* Keyed by place, so a button that changes its label keeps the focus. */}
      {actions.map((item, index) => item !== "separator" && <Button key={index} gate={item.gate}
        aria-haspopup="dialog" onClick={item.onSelect}>{item.label}</Button>)}
    </div>
    {/* The dialog stays open to show its result when the notice goes. */}
    {place !== null && <div className={agent.unlisted && "callout agent-stack"} data-tone="warn" hidden={!agent.unlisted}>
      {agent.unlisted && <p>{unlistedText(place)} You can revoke its working session here. If the chat got a new working session there, it
        waits under “Connected without a working session” as a new client.</p>}
      <RevokeSession agent={agent} label="Revoke its working session here" offered={!!agent.unlisted} />
    </div>}
    <Facts rows={rows} />
    <WorkGroup title="Current work" tasks={ownedWork(view, agent.id)} kind="owned"
      none={place === null || !taskBar(view, agent) ? `No open task is assigned to ${agent.name}${agent.worksAt?.some(item => item.tasks) ? " on this computer" : ""}.` : aboutTasks(view, agent)} />
    <WorkGroup title="Work it directs" tasks={directedWork(view, agent.id)} kind="directed" />
    <WorkGroup title="Finished work" tasks={finished.slice(0, finishedShown)} kind="finished" />
    {(finished.length > finishedShown || view.omitted.tasks > 0) && <p className="agent-hint">
      {finished.length > finishedShown && `${count(finished.length - finishedShown, "more finished task")} in Tasks. `}
      {view.omitted.tasks > 0 && `${count(view.omitted.tasks, "older task")} left out of this view. Read them in History.`}
    </p>}
  </section>;
}

// Everything reported about the selected agent, and the actions on it.
export const AgentDetail = standalone(function AgentDetail() {
  const { view } = useWorkspace();
  const agent = findAgent(view, useShownAgent());
  return agent ? <Detail agent={agent} />
    : <section className="agent-panel" aria-label="Agent details">
        <Empty>Select an agent to see its machine, working session, work and evidence.</Empty></section>;
});
