import { GripVertical, MoreHorizontal } from "lucide-react";
import { useEffect, useState, type DragEvent, type HTMLAttributes } from "react";
import type { Agent } from "../../contracts";
import { Menu } from "../../components/menu";
import { AgentChip, Chip } from "../../components/ui";
import { elsewhere, taskBar } from "../../shared/elsewhere";
import { usageText } from "../../shared/format";
import { isAtMachine } from "../../shared/from-afar";
import { onOwn } from "../../shared/own";
import { useWorkspace } from "../../shared/workspace";
import { useAgentActions, useAgentMenu, useShownAgent } from "./actions";
import { Elsewhere, hereOnly, WayChip } from "./chats";
import { lastHourText, showsWakes, waitingCount } from "./reach";
import { count, findAgent, ownedWork, replacements, roleName, sessionGate, touched } from "./model";

// Marks a place that takes the dragged agent. The drop only opens the preview.
export function useDrop(accepts: boolean, onDrop: () => void): HTMLAttributes<HTMLElement> & { "data-drop"?: string } {
  const [over, setOver] = useState(false);
  const { dragging, setDragging } = useAgentActions();
  // A drag that was cancelled over this place leaves no mark for the next one.
  useEffect(() => { if (!dragging) setOver(false); }, [dragging]);
  if (!accepts) return {};
  return {
    "data-drop": over ? "over" : "ready",
    onDragOver(event: DragEvent) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop(event: DragEvent) {
      event.preventDefault();
      setOver(false);
      setDragging(null);
      onDrop();
    }
  };
}

// Agents and clients named by an action that got no answer.
export function useUnconfirmed() {
  const { view, notices } = useWorkspace();
  return new Set(notices.flatMap(notice => notice.intent ? touched(view, notice.intent) : []));
}

export function AgentCard({ agent, detail = false, note }: {
  agent: Agent;
  // Adds machine, provider, usage and work for the list.
  detail?: boolean;
  // Where the agent stands in the hierarchy.
  note?: string;
}) {
  const { view, select, nameOf, can } = useWorkspace();
  const { start, dragging, setDragging } = useAgentActions();
  const shown = useShownAgent();
  const dragged = findAgent(view, dragging);
  const drop = useDrop(!!dragged && dragged.id !== agent.id && dragged.role === agent.role &&
    ((taskBar(view, dragged) === null && elsewhere(view, dragged) === null) || replacements(view, agent).includes(dragged)),
    () => start({ kind: "replace", agentId: agent.id, replacementId: dragged!.id }));
  // Both things that a drag can start are only at the machine.
  const movable = sessionGate(view, agent).available && !isAtMachine(can("role"));
  const unconfirmed = useUnconfirmed().has(agent.id);
  const menu = useAgentMenu(agent);
  const place = elsewhere(view, agent);
  const waiting = waitingCount(view, agent);
  const woken = showsWakes(view, agent);
  return <div className="agent-card" {...drop} draggable={movable}
    data-dragging={dragging === agent.id || undefined}
    onDragStart={event => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", agent.name);
      setDragging(agent.id);
    }}
    onDragEnd={() => setDragging(null)}>
    <span className="agent-grip" aria-hidden="true"
      title={movable ? "Drag onto a position, or onto the agent it replaces" : undefined}>
      {movable && <GripVertical size={14} />}</span>
    <button type="button" className="agent-pick" onClick={() => select({ agent: agent.id })}
      aria-current={shown === agent.id ? "true" : undefined}>
      <span className="agent-name">{agent.name}</span>
      <span className="agent-role">{roleName(agent)}</span>
      {note && <span className="sr-only">, {note}</span>}
    </button>
    <AgentChip agent={agent} />
    {unconfirmed && <Chip tone="unknown">Unconfirmed change</Chip>}
    <Menu label={`Actions for ${agent.name}`} trigger={<MoreHorizontal aria-hidden="true" size={16} />}
      items={menu} />
    {(agent.reach || woken) && <p className="agent-meta agent-row">{agent.reach && <WayChip agent={agent} />}
      {woken && <span>{lastHourText(agent.wakes!)}</span>}
      {agent.reach && waiting > 0 && `${count(waiting, "message")} waiting`}</p>}
    {place !== null && <div className="agent-meta agent-row"><Elsewhere place={place} mine={onOwn(view, agent)} />
      {agent.home?.paused && <Chip tone="warn">Paused there</Chip>}
      {agent.unlisted && <Chip tone="warn">Not listed there any more</Chip>}
      {waiting > 0 && <span>{count(waiting, "message")} waiting. {hereOnly(place)}</span>}</div>}
    {!!agent.worksAt?.length && <p className="agent-meta agent-row"><Chip>Works for your other computer</Chip>
      <span>{agent.worksAt.map(item => nameOf(item.machine)).join(", ")}</span></p>}
    {agent.keptHere && <p className="agent-meta agent-row"><Chip>Kept on this computer</Chip></p>}
    {detail && <p className="agent-meta">
      {agent.machine === null ? "Machine not reported" : nameOf(agent.machine)}
      {" · "}{agent.provider ?? "Provider not reported"}{" · "}{agent.model ?? "Model not reported"}
      {" · "}{usageText(agent)}{" · "}{count(ownedWork(view, agent.id).length, "open task")}
    </p>}
  </div>;
}
