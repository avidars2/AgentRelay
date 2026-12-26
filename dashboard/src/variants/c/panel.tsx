import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Section } from "../../contracts";
import { Button, Chip, Empty, Facts, GivenName, Progress, TaskChip, TierBadge } from "../../components/ui";
import { AgentChats, AgentDetail } from "../../features/agents";
import { roleName } from "../../features/agents/model";
import { ApprovalDetail, FrozenWork, QuestionDetail } from "../../features/approvals";
import { MachineDetail, useMachineChoice } from "../../features/machines";
import { deriveAlerts, deriveCompletions, type Alert, type AlertKind, type Completion } from "../../features/notifications/alerts";
import { TaskDetail } from "../../features/tasks";
import { TaskMenu, useTaskActions } from "../../features/tasks/actions";
import { pendingText } from "../../features/tasks/model";
import { ago, tierText } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { keyOf, panelId, type Focus, type Place } from "./focus";
import { MarkIcon } from "./marks";
import { markerOf, verb, type Chart, type Link, type Marker } from "./model";

const headings: Record<AlertKind, string> = {
  conflict: "Conflicting instructions", uncertain: "Outcome unknown", failure: "Failed",
  interrupted: "Stopped or out of reach", quota: "Quota used up", identity: "Machine identity", approval: "Your approval"
};

function placeOf({ target: { section, selection } }: Alert): Place | null {
  return section === "Approvals" && selection.approval ? { kind: "approval", id: selection.approval }
    : section === "Approvals" && selection.question ? { kind: "question", id: selection.question }
    : section === "Tasks" && selection.task ? { kind: "task", id: selection.task }
    : section === "Agents" && selection.agent ? { kind: "agent", id: selection.agent }
    : section === "Machines" && selection.machine ? { kind: "machine", id: selection.machine } : null;
}

// Nothing is selected: every decision first, worst kind on top, then what a freeze holds
// back and what runs.
function Decisions({ alerts, focus }: { alerts: Alert[]; focus: Focus }) {
  const { view, go, nameOf, ownerOf } = useWorkspace();
  const kinds = [...new Set(alerts.map(alert => alert.kind))];
  const running = view.tasks.filter(task => markerOf(task) === "running");
  const done = deriveCompletions(view).slice(0, 4);
  // An arrived transfer has no place on the map.
  const taskOf = ({ target }: Completion) => target.selection.task ?? undefined;
  return <>
    {!alerts.length && <p className="c-calm">Nothing waits for your decision.</p>}
    {kinds.map(kind => <section key={kind} className="c-group" aria-label={headings[kind]}>
      <h3>{headings[kind]}</h3>
      <ul>{alerts.filter(alert => alert.kind === kind).map(alert => {
        const place = placeOf(alert);
        // The map marks a needed approval as a warning. Say it the same way here.
        const tone = kind === "approval" ? "warn" : alert.tone;
        return <li key={alert.key}><button type="button" className="c-item" data-tone={tone}
          data-place={place ? keyOf(place) : undefined} data-task={place?.kind === "task" ? place.id : undefined}
          onClick={() => place ? focus.open(place) : go(alert.target.section, alert.target.selection)}>
          <strong>{alert.title}</strong>
          {alert.given && <GivenName name={alert.given} />}
          <span className="c-item-top"><Chip tone={tone}>{alert.label}</Chip>
            {alert.at !== null && <span className="text-muted">{ago(view, alert.at)}</span>}</span>
          {alert.detail && <span className="c-item-detail">{alert.detail}</span>}
        </button></li>;
      })}</ul>
    </section>)}
    <FrozenWork />
    <section className="c-group" aria-label="Running now">
      <h3>Running now</h3>
      {running.length ? <ul>{running.map(task => <li key={task.id}>
        <button type="button" className="c-item" data-tone="active" data-place={`task:${task.id}`} data-task={task.id}
          onClick={() => focus.open({ kind: "task", id: task.id })}>
          <strong>{task.title}</strong>
          <span className="c-item-top"><span className="text-muted">{ownerOf(task.owner)}</span>
            <Progress value={task.progress} label={`Progress of ${task.title}`} /></span>
        </button></li>)}</ul> : <p className="text-muted">No agent reports running work.</p>}
    </section>
    <AgentChats />
    {!alerts.length && !running.length && done.length > 0 && <section className="c-group" aria-label="Finished">
      <h3>Finished</h3>
      <ul>{done.map(item => <li key={item.key}><button type="button" className="c-item" data-tone="ok"
        data-place={taskOf(item) && `task:${taskOf(item)}`} data-task={taskOf(item)}
        onClick={() => taskOf(item) ? focus.open({ kind: "task", id: taskOf(item)! }) : go(item.target.section, item.target.selection)}>
        <strong>{item.title}</strong>{item.given && <GivenName name={item.given} />}<span className="c-item-top"><Chip tone="ok">{taskOf(item) ? "Done" : "Arrived"}</Chip>
          <span className="text-muted">{ago(view, item.at)}</span></span></button></li>)}</ul>
    </section>}
  </>;
}

// Unknown outcomes stand apart from work that is under way.
const parts: { title: string; markers: Marker[] }[] = [
  { title: "Needs a decision", markers: ["conflict", "blocked", "failed", "approval"] },
  { title: "Outcome unknown", markers: ["unknown"] },
  { title: "Under way", markers: ["running", "checking"] },
  { title: "Waiting", markers: ["waiting", "unassigned"] }
];

function LinkDetail({ link, focus }: { link: Link; focus: Focus }) {
  const { view, go, nameOf } = useWorkspace();
  const { start, dialog } = useTaskActions("list");
  const { from, to } = link;
  const rule = view.routes.find(item => item.from === from.role && item.to === to.role);
  const person = (id: string) => <button type="button" className="c-link"
    onClick={() => focus.open({ kind: "agent", id })}>{nameOf(id)}</button>;
  return <div className="c-between">
    <h2>{from.name} <ArrowRight aria-hidden="true" size={18} /><span className="sr-only">to</span> {to.name}</h2>
    <p>{from.name} {verb(link)} {to.name}.{!link.directs && to.reportsTo !== null &&
      ` ${to.name} reports to ${nameOf(to.reportsTo)}.`}</p>
    {link.reach !== "ok" && <p className="callout" data-tone={link.reach === "down" ? "danger" : "unknown"}>
      <strong>{link.reach === "down" ? `${to.name} cannot be reached now.` : `It is not known whether ${to.name} can be reached.`}</strong>
      {" "}Work on this line stays with its owner until you move it.</p>}
    <Facts rows={[
      ["From", <>{person(from.id)}, {roleName(from).toLowerCase()}</>],
      ["To", <>{person(to.id)}, {roleName(to).toLowerCase()}</>],
      ["Role communication limit", rule ? <><TierBadge tier={rule.tier} /> · {tierText[rule.tier]}</> : "No extra limit"]
    ]} />
    <Button onClick={() => go("Approvals", { agent: to.id })}>Change limits in Approvals</Button>
    {!link.tasks.length && <Empty>No open work is on this line.</Empty>}
    {parts.map(part => {
      const tasks = link.tasks.filter(task => part.markers.includes(markerOf(task)!));
      return tasks.length > 0 && <section key={part.title} className="c-group" aria-label={part.title}>
        <h3>{part.title}</h3>
        <ul>{tasks.map(task => <li key={task.id} className="c-work">
          <MarkIcon marker={markerOf(task)!} />
          <div><button type="button" className="c-link" data-task={task.id}
            onClick={() => focus.open({ kind: "task", id: task.id })}>{task.title}</button>
            <p><TaskChip task={task} />{task.pending && <span className="text-muted">{pendingText[task.pending]}</span>}
              {task.phase === "running" && <Progress value={task.progress} label={`Progress of ${task.title}`} />}</p></div>
          <TaskMenu task={task} start={start} />
        </li>)}</ul>
      </section>;
    })}
    {dialog}
  </div>;
}

function Body({ place, data, focus }: { place: Place; data: Chart; focus: Focus }) {
  switch (place.kind) {
    case "agent": return <AgentDetail />;
    case "task": return <TaskDetail />;
    case "approval": return <ApprovalDetail />;
    case "question": return <QuestionDetail id={place.id} />;
    case "machine": return <MachineDetail machineId={place.id} />;
    case "link": {
      const link = data.links.find(item => item.id === place.id);
      return link ? <LinkDetail link={link} focus={focus} />
        : <Empty>These two agents have no line between them any more.</Empty>;
    }
  }
}
const sectionOf: Record<Place["kind"], Section> = {
  agent: "Agents", task: "Tasks", approval: "Approvals", question: "Approvals", machine: "Machines", link: "Agents"
};

export function SidePanel({ data, focus }: { data: Chart; focus: Focus }) {
  const { view, go } = useWorkspace();
  const machines = useMachineChoice();
  const root = useRef<HTMLElement>(null);
  const alerts = deriveAlerts(view);
  const { place } = focus;
  const key = place && keyOf(place);
  useEffect(() => {
    root.current?.scrollTo?.({ top: 0 });
    // A link inside the details is gone once it was followed.
    if (key && document.activeElement === document.body) root.current?.focus();
  }, [key]);
  const urgent = `${alerts.length} ${alerts.length === 1 ? "item needs" : "items need"} you`;
  return <aside ref={root} id={panelId} tabIndex={-1} className="c-panel" aria-label={place ? "Details" : "What needs you"}>
    {place ? <>
      <div className="c-panel-bar">
        <Button onClick={focus.close}><ArrowLeft aria-hidden="true" size={15} />
          Back{alerts.length > 0 && ` · ${alerts.length} need${alerts.length === 1 ? "s" : ""} you`}</Button>
        {/* Machines follows the selected agent unless it is told which one. */}
        <Button tone="quiet" onClick={() => place.kind === "machine" ? machines.open(place.id)
          : go(sectionOf[place.kind], place.kind === "link" ? { agent: place.id.split(">")[1] } : {})}>
          Open in {sectionOf[place.kind]}</Button>
      </div>
      <div className="c-panel-body" data-kind={place.kind}><Body place={place} data={data} focus={focus} /></div>
    </> : <div className="c-panel-body">
      <h2 className="c-panel-title">{alerts.length ? urgent : "All clear"}</h2>
      <Decisions alerts={alerts} focus={focus} />
    </div>}
  </aside>;
}
