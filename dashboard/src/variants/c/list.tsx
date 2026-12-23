import { ArrowRight } from "lucide-react";
import { AgentChip, Chip, Empty, Progress, TaskChip } from "../../components/ui";
import { count } from "../../features/agents/model";
import { pendingText } from "../../features/tasks/model";
import { usageText } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { keyOf, type Focus, type Place } from "./focus";
import { MarkIcon, Marks } from "./marks";
import { clientText, markerOf, regionFacts, roleLine, tally, verb, type Chart, type Link, type Mark } from "./model";

function useEntry(focus: Focus) {
  const shown = focus.place && keyOf(focus.place);
  return (place: Place) => ({ type: "button", "data-place": keyOf(place), onClick: () => focus.open(place),
    "aria-current": shown === keyOf(place) ? "true" : undefined }) as const;
}

// The map as text: machines, the agents on them, then whom each one sends
// work to and what it holds. Every place on the map is a button here too.
export function DelegationList({ data, focus }: { data: Chart; focus: Focus }) {
  const entry = useEntry(focus);
  if (!data.regions.length && !data.idle.length) return <Empty>No machine or agent is in this workspace.</Empty>;
  return <div className="c-list">
    {[...data.regions, ...data.idle].map(region => <section key={region.id} className="c-list-region"
      aria-label={region.name} data-idle={!region.marks.length || undefined}>
      <header>
        <h2>{region.machine ? <button {...entry({ kind: "machine", id: region.id })} className="c-list-open">
          {region.name}</button> : region.name}</h2>
        <p className="c-region-facts">{regionFacts(region).map(fact =>
          <span key={fact.text} data-tone={fact.tone}>{fact.text}</span>)}
          <span>{region.marks.length ? count(region.marks.length, "agent") : "No agent here"}</span>
          {region.clients > 0 && <span>{clientText(region)}</span>}</p>
      </header>
      {region.marks.length > 0 && <ul>{region.marks.map(mark => <AgentEntry key={mark.agent.id} mark={mark}
        links={data.links.filter(link => link.from.id === mark.agent.id)} focus={focus} />)}</ul>}
    </section>)}
  </div>;
}

function AgentEntry({ mark, links, focus }: { mark: Mark; links: Link[]; focus: Focus }) {
  const { nameOf } = useWorkspace();
  const entry = useEntry(focus);
  const { agent, lead, tasks } = mark;
  return <li className="c-list-agent">
    <div className="c-list-who">
      <h3><button {...entry({ kind: "agent", id: agent.id })} className="c-list-open">{agent.name}</button></h3>
      <AgentChip agent={agent} />
      <Marks items={tally(tasks)} />
    </div>
    <p className="c-list-facts"><span>{roleLine(agent)}</span>
      <span>{lead ? `reports to ${lead.name}` : agent.role === "orchestrator" && agent.primary ? "top of the hierarchy"
        : "reporting line not reported"}</span>
      <span>{agent.provider ?? "Provider not reported"}</span><span>{agent.model ?? "Model not reported"}</span>
      <span>{usageText(agent)}</span></p>
    <div className="c-list-columns">
      {links.length > 0 && <div><h4>Sends work to</h4><ul>{links.map(link => <li key={link.id}>
        <button {...entry({ kind: "link", id: link.id })} className="c-list-row">
          <ArrowRight aria-hidden="true" size={14} />
          <span><span className="sr-only">{agent.name} {verb(link)} </span>{link.to.name}</span>
          {link.reach !== "ok" && <Chip tone={link.reach === "down" ? "danger" : "unknown"}>
            {link.reach === "down" ? "Cannot be reached" : "Reach not known"}</Chip>}
          {!link.directs && <span className="text-muted">
            {link.to.reportsTo ? `reports to ${nameOf(link.to.reportsTo)}` : "reporting line not reported"}</span>}
          {link.tasks.length ? <Marks items={tally(link.tasks)} /> : <span className="text-muted">No open work</span>}
        </button></li>)}</ul></div>}
      <div><h4>Work</h4>{tasks.length ? <ul>{tasks.map(task => <li key={task.id}>
        <button {...entry({ kind: "task", id: task.id })} data-task={task.id} className="c-list-row">
          <span className="c-mark"><MarkIcon marker={markerOf(task)!} /></span><span>{task.title}</span>
          <TaskChip task={task} />
          {task.pending && <span className="text-muted">{pendingText[task.pending]}</span>}
          {task.owner === null && <span className="text-muted">No owner yet</span>}
          {task.phase === "running" && <Progress value={task.progress} label={`Progress of ${task.title}`} />}
        </button></li>)}</ul>
        : <p className="text-muted">No open work</p>}</div>
    </div>
  </li>;
}
