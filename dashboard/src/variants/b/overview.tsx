import { ArrowRight, type LucideIcon, MessageSquare, Monitor, UserRound } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import type { Section, TaskView } from "../../contracts";
import { Button, Chip, Empty, GivenName, Progress } from "../../components/ui";
import { AgentChats } from "../../features/agents";
import { useAlerts, type Alert } from "../../features/notifications";
import { ago, clock } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import {
  activeText, capital, count, describeNeed, groupWork, headline, machinesText, restText, results, summary, team, unsettledText, waitingText,
  type Work
} from "./model";

// The first need stands alone. These many follow it as rows. Any others are
// links in one short list, so each is still one step away.
const needsBeside = 4;
const waitingShown = 3;
const resultsShown = 3;

// Decoration. The name stands in the text beside it. Null is nobody yet.
function Avatar({ name, dim }: { name: string | null; dim?: boolean }) {
  return <span className="b-avatar" data-dim={dim || name === null || undefined} aria-hidden="true">
    {name === null ? <UserRound size={16} /> : name.charAt(0)}</span>;
}
const icons: Partial<Record<Section, LucideIcon>> = { Machines: Monitor, Messages: MessageSquare };
function Face({ alert, person }: { alert: Alert; person: string | null }) {
  const { nameOf } = useWorkspace();
  if (person) return <Avatar name={nameOf(person)} />;
  const Icon = icons[alert.target.section];
  return Icon ? <span className="b-avatar" data-dim aria-hidden="true"><Icon size={16} /></span> : <Avatar name={null} />;
}

function Group({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  const id = useId();
  return <section className="b-group" aria-labelledby={id}>
    <div className="b-group-head"><h2 id={id}>{title}</h2>{note}</div>
    {children}
  </section>;
}

function Needs({ alerts }: { alerts: Alert[] }) {
  const { view, go } = useWorkspace();
  const [all, setAll] = useState(false);
  const [first, ...rest] = alerts;
  if (!first) return null;
  const lead = describeNeed(view, first);
  const shown = all ? rest : rest.slice(0, needsBeside);
  const folded = rest.slice(shown.length);
  const open = ({ target }: Alert) => go(target.section, target.selection);
  return <Group title="Needs you">
    <ol className="b-needs" aria-label="Needs you, most urgent first">
      <li className="b-lead" data-tone={first.tone}>
        <Face alert={first} person={lead.person} />
        <div className="b-lead-text">
          <span className="b-line"><Chip tone={first.tone}>{first.label}</Chip>
            {first.at !== null && <span className="b-quiet">{ago(view, first.at)}</span>}</span>
          <h3>{lead.title}</h3>
          {first.given && <GivenName name={first.given} />}
          {lead.text && <p>{lead.text}</p>}
        </div>
        <Button tone="primary" aria-label={`${lead.open}: ${lead.title}`} onClick={() => open(first)}>
          {lead.open}<ArrowRight aria-hidden="true" size={16} /></Button>
      </li>
      {shown.map(alert => {
        const need = describeNeed(view, alert);
        return <li key={alert.key}>
          <button type="button" className="b-row" onClick={() => open(alert)}>
            <Face alert={alert} person={need.person} />{" "}
            <span className="b-row-text"><strong>{need.title}</strong>{" "}
              {alert.given && <GivenName name={alert.given} />}
              {need.text && <span className="b-quiet b-clip">{need.text}</span>}</span>{" "}
            <Chip tone={alert.tone}>{alert.label}</Chip>
          </button>
        </li>;
      })}
    </ol>
    {folded.length > 0 && <div className="b-folded">
      <h3>{capital(count(folded.length, "more needs", "more need"))} you</h3>
      <ul>{folded.map(alert => <li key={alert.key}>
        <button type="button" className="b-link" onClick={() => open(alert)}>{describeNeed(view, alert).title}
          {alert.given && <GivenName name={alert.given} />}<span className="sr-only">, {alert.label}</span></button>{" "}
        <span className="b-quiet" aria-hidden="true">{alert.label}</span></li>)}</ul>
    </div>}
    {rest.length > needsBeside && <Button tone="quiet" className="b-more" aria-expanded={all}
      onClick={() => setAll(!all)}>{all ? "Show fewer in full" : `Show all ${alerts.length} in full`}</Button>}
  </Group>;
}

function InProgress({ work }: { work: Work }) {
  const { view, go, nameOf } = useWorkspace();
  const { active, unsettled } = work;
  if (!active.length && !unsettled.length && !work.waiting.length) return null;
  return <Group title="In progress">
    {active.length > 0 ? <ul className="b-list">{active.map(task => {
      const { text, doubt } = activeText(view, task);
      return <li key={task.id}><button type="button" className="b-row" onClick={() => go("Tasks", { task: task.id })}>
        <Avatar name={task.owner && nameOf(task.owner)} />{" "}
        <span className="b-row-text"><strong>{task.title}</strong>{" "}<span className="b-quiet">{text}</span></span>{" "}
        <span className="b-row-end">{doubt && <Chip tone="unknown">{doubt}</Chip>}{" "}
          {task.phase === "running" ? <Progress value={task.progress} label={`Progress of ${task.title}`} />
            : <Chip>Being checked</Chip>}</span>
      </button></li>;
    })}</ul> : <Empty>No task is confirmed to be running.</Empty>}
    {unsettled.length > 0 && <p className="b-aside">{capital(unsettledText(unsettled.length))}, so
      {unsettled.length === 1 ? " it is" : " they are"} not counted here. See Needs you above.</p>}
  </Group>;
}

function Waiting({ tasks }: { tasks: TaskView[] }) {
  const { view, go } = useWorkspace();
  if (!tasks.length) return null;
  const rest = tasks.slice(waitingShown);
  return <Group title="Waiting">
    <ul className="b-list">{tasks.slice(0, waitingShown).map(task => <li key={task.id}>
      <button type="button" className="b-row b-row-plain" onClick={() => go("Tasks", { task: task.id })}>
        <span className="b-row-text"><strong>{task.title}</strong>{" "}
          <span className="b-quiet b-clip">{waitingText(view, task)}</span></span>{" "}
        {task.overdue && <Chip tone="warn">Overdue</Chip>}
      </button></li>)}</ul>
    {rest.length > 0 && <p className="b-aside">{capital(count(rest.length, "more", "more"))}: {restText(view, rest)}.{" "}
      <button type="button" className="b-link" onClick={() => go("Tasks")}>See all tasks</button></p>}
  </Group>;
}

function Results({ limit }: { limit: number }) {
  const { view, go, nameOf, ownerOf } = useWorkspace();
  const { done, also } = results(view);
  if (!done.length && !also) return null;
  const more = done.length - limit;
  const rest = [...more > 0 ? [`${count(more, "more", "more")} done`] : [], ...also ? [also] : []].join(", ");
  return <Group title="Recent results">
    {done.length > 0 && <ul className="b-list">{done.slice(0, limit).map(task => <li key={task.id}>
      <button type="button" className="b-row b-row-plain" onClick={() => go("Tasks", { task: task.id })}>
        <span className="b-row-text"><strong>{task.title}</strong>{" "}
          <span className="b-quiet b-clip">{task.report ?? "No report was recorded."}</span></span>{" "}
        <span className="b-row-end"><Chip tone="ok">Done</Chip>{" "}<span className="b-quiet">
          {task.owner ? `${ownerOf(task.owner)}, ` : ""}{ago(view, task.changedAt)}</span></span>
      </button></li>)}</ul>}
    {rest && <p className="b-aside">{capital(rest)}.{" "}
      <button type="button" className="b-link" onClick={() => go("Tasks")}>See all tasks</button></p>}
    {view.omitted.tasks > 0 && <p className="b-aside">{view.omitted.tasks} older closed tasks are not in this view.{" "}
      <button type="button" className="b-link" onClick={() => go("History")}>Open history</button></p>}
  </Group>;
}

function Team() {
  const { view, go } = useWorkspace();
  const { shown, available } = team(view);
  const open = (id: string) => go("Agents", { agent: id });
  return <Group title="People">
    {!view.agents.length && <Empty>No agent has a working session yet.</Empty>}
    {shown.length > 0 && <ul className="b-people">{shown.map(({ agent, text, tone }) => <li key={agent.id}>
      <button type="button" className="b-person" onClick={() => open(agent.id)}>
        <Avatar name={agent.name} dim={tone !== "active"} />{" "}
        <span><span className="b-line"><strong>{agent.name}</strong>{" "}
          <span className="b-quiet">{agent.primary ? "primary " : ""}{agent.role}</span></span>{" "}
          <span className="b-person-state" data-tone={tone}>{text}</span></span>
      </button></li>)}</ul>}
    {available.length > 0 && <div className="b-available"><h3>Available</h3>
      <ul>{available.map(agent => <li key={agent.id}><button type="button" className="b-name" onClick={() => open(agent.id)}>
        {agent.name}<span className="sr-only">, {agent.primary ? "primary " : ""}{agent.role}</span></button></li>)}</ul></div>}
    <p className="b-aside">{machinesText(view)}{" "}
      <button type="button" className="b-link" onClick={() => go("Machines")}>See machines</button></p>
  </Group>;
}

export function Today() {
  const { view, connection, currentAt, go } = useWorkspace();
  const { alerts } = useAlerts();
  const work = groupWork(view, alerts);
  const online = connection.state === "online";
  const idle = !work.active.length && !work.waiting.length;
  return <div className="b-today">
    <header className="b-intro">
      <h1>{headline(view, alerts, online)}</h1>
      <p>{summary(view, work)}</p>
      {!online && <p className="callout" data-tone="unknown"><strong>This page may be out of date.</strong>{" "}
        It shows the workspace as it was {currentAt === null ? "before the connection was lost" : `at ${clock(currentAt)}`}. Nothing can be confirmed until the service answers.</p>}
      {view.frozen && <p className="callout" data-tone="warn"><strong>Work is frozen.</strong>{" "}
        Nothing new starts. Work in flight may still finish and report.{" "}
        <button type="button" className="b-link" onClick={() => go("Approvals")}>See what is held back</button></p>}
    </header>
    <div className="b-columns">
      <div className="b-work">
        <Needs alerts={alerts} />
        <InProgress work={work} />
        <Waiting tasks={work.waiting} />
        <Results limit={idle ? resultsShown * 2 : resultsShown} />
      </div>
      <aside className="b-side" aria-label="People and machines"><Team /><AgentChats /></aside>
    </div>
  </div>;
}
