// What the map and the list both show, derived from one workspace view.
// Neither of them reads the view on its own, so they cannot disagree.
import type { Agent, Machine, TaskView, WorkspaceView } from "../../contracts";
import { byRank, count, hierarchy, roleName, type Branch } from "../../features/agents/model";
import { connection, identity, trust } from "../../features/machines/status";
import { isOpen, type Tone } from "../../shared/format";

// Worst first. A task counts once, under the first that fits it.
export const markers = [
  "conflict", "blocked", "failed", "unknown", "approval", "running", "checking", "waiting", "unassigned"
] as const;
export type Marker = typeof markers[number];
export const markerText: Record<Marker, { label: string; tone: Tone }> = {
  conflict: { label: "Conflict", tone: "danger" }, blocked: { label: "Blocked", tone: "danger" },
  failed: { label: "Failed", tone: "danger" }, unknown: { label: "Outcome unknown", tone: "unknown" },
  approval: { label: "Needs approval", tone: "warn" }, running: { label: "Running", tone: "active" },
  checking: { label: "Needs checking", tone: "warn" }, waiting: { label: "Waiting", tone: "neutral" },
  unassigned: { label: "Not assigned", tone: "neutral" }
};

// Null for closed work that asks nothing. A failed task stays marked.
export function markerOf(task: TaskView): Marker | null {
  if (task.phase === "failed") return "failed";
  if (!isOpen(task)) return null;
  if (task.hold === "conflict" || task.hold === "blocked") return task.hold;
  // An attempt that may have had effects, however it was interrupted.
  if (task.hold === "partial" || task.phase === "uncertain" || task.phase === "cancelling" ||
    (task.phase === "correction" && task.activeRevision !== null)) return "unknown";
  if (task.pending === "assignment_approval" || task.pending === "work_approval" ||
    task.pending === "human_check") return "approval";
  if (task.phase === "running") return "running";
  if (task.phase === "verification") return "checking";
  return task.owner === null ? "unassigned" : "waiting";
}
const rank = (task: TaskView) => markers.indexOf(markerOf(task)!);
const marked = (tasks: TaskView[]) => tasks.filter(task => markerOf(task) !== null)
  .sort((a, b) => rank(a) - rank(b) || (a.priority ?? 4) - (b.priority ?? 4) || (a.id < b.id ? -1 : 1));

export type Tally = { marker: Marker; count: number }[];
export const tally = (tasks: TaskView[]): Tally => markers.flatMap(marker => {
  const found = tasks.filter(task => markerOf(task) === marker).length;
  return found ? [{ marker, count: found }] : [];
});
export const tallyText = (items: Tally) =>
  items.map(({ marker, count: n }) => `${n} ${markerText[marker].label.toLowerCase()}`).join(", ");

// Whether the receiving agent can be reached. Silence is unknown, never fine.
export type Reach = "ok" | "down" | "unknown";
export type Link = {
  id: string; from: Agent; to: Agent;
  // The reporting line. Without it, work flows past the usual lead.
  directs: boolean;
  tasks: TaskView[];
  reach: Reach;
};
export type Mark = {
  agent: Agent; lead: Agent | null;
  // 0 at the top of the hierarchy.
  depth: number;
  tasks: TaskView[];
};
export type Region = {
  // Null collects the agents whose machine is not reported.
  machine: Machine | null; id: string; name: string; marks: Mark[]; clients: number;
};
export type Chart = { regions: Region[]; idle: Region[]; links: Link[]; loose: TaskView[] };

export const nowhere = "not-reported";

export function reachOf(view: WorkspaceView, agent: Agent): Reach {
  if (agent.state === "offline" || agent.state === "unresponsive" || agent.state === "expired") return "down";
  const machine = view.machines.find(item => item.id === agent.machine);
  return agent.state === "unknown" || !machine || machine.connected === null ? "unknown"
    : machine.connected ? "ok" : "down";
}

export function chart(view: WorkspaceView): Chart {
  const agents = new Map(view.agents.map(agent => [agent.id, agent]));
  const order: Mark[] = [];
  const walk = (branches: Branch[], lead: Agent | null, depth: number) => {
    for (const { agent, reports } of [...branches].sort((a, b) => byRank(a.agent, b.agent))) {
      order.push({ agent, lead, depth, tasks: marked(view.tasks.filter(task => task.owner === agent.id ||
        (task.owner === null && task.origin === agent.id))) });
      walk(reports, agent, depth + 1);
    }
  };
  walk(hierarchy(view), null, 0);

  const links = new Map<string, Link>();
  const link = (from: Agent, to: Agent) => {
    const id = `${from.id}>${to.id}`;
    const known = links.get(id);
    if (known) return known;
    const made: Link = { id, from, to, directs: false, tasks: [], reach: reachOf(view, to) };
    links.set(id, made);
    return made;
  };
  for (const { agent, lead } of order) if (lead) link(lead, agent).directs = true;
  // An offered task flows to the primary builder, who may accept it.
  const taker = view.agents.find(agent => agent.role === "builder" && agent.primary);
  for (const task of marked(view.tasks)) {
    const from = agents.get(task.origin ?? "");
    const to = agents.get(task.owner ?? "") ?? (task.owner === null && task.phase === "delivered" ? taker : undefined);
    if (from && to && from !== to) link(from, to).tasks.push(task);
  }

  const region = (id: string, machine: Machine | null): Region => ({
    id, machine, name: machine?.name ?? "Machine not reported",
    marks: order.filter(({ agent }) => (machine ? agent.machine === machine.id
      : !view.machines.some(item => item.id === agent.machine))),
    clients: view.clients.filter(client => machine ? client.machine === machine.id
      : !view.machines.some(item => item.id === client.machine)).length
  });
  const lost = region(nowhere, null);
  const all = [...view.machines.map(machine => region(machine.id, machine)),
    ...lost.marks.length || lost.clients ? [lost] : []];
  const top = ({ marks }: Region) => Math.min(...marks.map(mark => mark.depth));
  return {
    regions: all.filter(item => item.marks.length).sort((a, b) => top(a) - top(b) ||
      Number(!!b.machine?.host) - Number(!!a.machine?.host) || (a.name + a.id < b.name + b.id ? -1 : 1)),
    idle: all.filter(item => !item.marks.length),
    links: [...links.values()].sort((a, b) => a.id < b.id ? -1 : 1),
    // Neither end is in this view, so no agent can show the task.
    loose: marked(view.tasks).filter(task => !agents.has(task.owner ?? task.origin ?? ""))
  };
}

// Connected programs that have no working session, so no role and no work yet.
export const clientText = ({ clients }: Region) => clients ? `${count(clients, "client")} waiting` : null;
export const regionFacts = ({ machine }: Region): { text: string; tone: Tone }[] => machine ? [
    { text: machine.platform ?? "Platform not reported", tone: machine.platform ? "neutral" : "unknown" },
    ...machine.trust === "paired" ? [] : [trust(machine)].map(({ label, tone }) => ({ text: label, tone })),
    // A warning next to a trust that still holds, or that has another problem too.
    ...[identity(machine)].flatMap(found => found && found.label !== trust(machine).label ? [{ text: found.label, tone: found.tone }] : []),
    // Only a paired machine is expected to connect.
    ...machine.trust === "paired" ? [connection(machine)].map(({ label, tone }) => ({ text: label, tone })) : []
  ] : [{ text: "Connection unknown", tone: "unknown" }];
// The map has no room for more than two facts. The platform is the first to go.
export const shownFacts = (region: Region) => regionFacts(region).filter((_, index, all) => all.length <= 2 || index > 0);
export const roleLine = (agent: Agent) => `${roleName(agent)}, tier ${agent.tier}`;

// The verb of a link. Work can reach an agent from someone other than its lead.
export const verb = (link: Link) => link.directs ? "directs" : "sends work to";
