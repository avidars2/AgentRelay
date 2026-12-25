import { AgentChip, Button, Chip, Empty, Progress, Unknown } from "../../components/ui";
import type { Agent } from "../../contracts";
import { count, roleName } from "../../features/agents/model";
import { elsewhere } from "../../shared/elsewhere";
import { onOwn } from "../../shared/own";
import { agentStatus, resetText, usageText } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { moveCursor, onActivate } from "./cursor";
import { useInspect } from "./inspect";
import { chain, currentWork, sessionLine, type Link } from "./model";
import { PanelHead } from "./panel";

function Quota({ agent }: { agent: Agent }) {
  const { view } = useWorkspace();
  const { usage } = agent;
  if (!usage) return <Unknown>Not reported</Unknown>;
  const { limit, resetsAt, used, unit } = usage;
  return <>
    <span>{limit ? <Progress value={Math.min(100, Math.round(used / limit * 100))} label={`Reported usage of ${agent.name}`} />
      : `${used} ${unit}`}</span>
    <small>{limit === null ? <Unknown>Limit not reported</Unknown>
      : resetsAt === null ? <Unknown>Reset not reported</Unknown>
      : resetText(view, resetsAt)}</small>
  </>;
}

function Row({ link, stop, selected }: { link: Link; stop: boolean; selected: boolean }) {
  const { view, nameOf } = useWorkspace();
  const { enter } = useInspect();
  const { agent, boss, level, rails } = link;
  const work = currentWork(view, agent);
  const machine = agent.machine === null ? null : nameOf(agent.machine);
  const away = elsewhere(view, agent) !== null;
  const mine = onOwn(view, agent);
  const top = agent.role === "orchestrator" && agent.primary;
  const label = [agent.name, roleName(agent), boss ? `directed by ${boss.name}` : top ? "top of the hierarchy" : "reporting line not reported",
    agentStatus(agent).label, sessionLine(view, agent), machine ?? "machine not reported", away ? mine ? "chat on your other computer" : "chat on another computer" : agent.model ?? "model not reported",
    work ? `${work.title}, ${work.note}${work.more ? `, ${work.more} more open` : ""}` : "no open work", usageText(agent)].join(", ");
  return <li role="treeitem" className="cc-row cc-agent" data-row={agent.id} data-kind="agent" aria-label={label}
    aria-level={level} aria-posinset={link.position} aria-setsize={link.siblings} aria-selected={selected}
    tabIndex={stop ? 0 : -1} onClick={() => enter("agent", agent.id)}
    onKeyDown={event => onActivate(event, () => enter("agent", agent.id))}>
    <span className="cc-who">
      {rails.map((runs, index) => <i key={index} className="cc-rail-line" data-runs={runs || undefined}
        data-elbow={index === rails.length - 1 || undefined} />)}
      <span className="cc-cell"><b>{agent.name}</b>
        <small data-primary={agent.primary || undefined}>{roleName(agent)}</small></span>
    </span>
    <span className="cc-cell"><AgentChip agent={agent} /><small>{sessionLine(view, agent)}</small></span>
    <span className="cc-cell"><span>{machine ?? <Unknown>Machine not reported</Unknown>}</span>
      <small>{away ? mine ? "Your other computer" : "Another computer" : agent.model ?? <Unknown>Model not reported</Unknown>}</small></span>
    <span className="cc-cell">{work ? <><span>{work.title}</span>
      <span className="cc-work"><Chip tone={work.tone}>{work.note}</Chip>{work.more > 0 && <small>+{work.more} open</small>}</span></>
      : <span className="text-muted">No open work</span>}</span>
    <span className="cc-cell cc-wide"><Quota agent={agent} /></span>
  </li>;
}

// Who directs whom. One row per session, so every column lines up across levels.
export function ChainOfCommand() {
  const { view, go } = useWorkspace();
  const { kind, agent, show } = useInspect();
  const links = chain(view);
  const clients = view.clients.length;
  return <section className="cc-panel cc-chain" aria-label="Chain of command">
    <PanelHead title="Chain of command">
      <span className="cc-keys">Arrow keys move. Enter inspects. Esc returns.</span>
      {clients > 0 && <Button tone="quiet" onClick={() => go("Agents")}>
        {count(clients, "client")} without a working session</Button>}
    </PanelHead>
    {!links.length ? <Empty>No agent has a working session in this workspace.</Empty> : <div className="cc-scroll">
      <div className="cc-row cc-columns cc-agent" aria-hidden="true">
        <span>Working session and role</span><span>Availability</span><span>Machine and model</span><span>Current work</span>
        <span className="cc-wide">Reported usage</span></div>
      <ul role="tree" aria-label="Agents by who directs them"
        onKeyDown={event => moveCursor(event, id => show("agent", id))}>
        {links.map(link => <Row key={link.agent.id} link={link} stop={link.agent.id === agent}
          selected={kind === "agent" && link.agent.id === agent} />)}
      </ul>
    </div>}
  </section>;
}
