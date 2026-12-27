// One thing on the view "Needs you", with its one or two buttons. Each button opens a dialog that a full page
// has too, with the gate of that page, or it leads to the page.
import type { ReactNode } from "react";
import type { Agent, Capability } from "../contracts";
import { Button, Chip } from "../components/ui";
import { useAgentMenu } from "../features/agents/actions";
import { yesText, type useDecision } from "../features/approvals/decision";
import { ExtendSession, useMachineChoice } from "../features/machines";
import { likely, offers, type TaskAction } from "../features/tasks/model";
import { elsewhere } from "../shared/elsewhere";
import { ago, clockOn } from "../shared/format";
import { extendThere } from "../shared/own";
import { machineOnly } from "../shared/remote-role";
import { useWorkspace } from "../shared/workspace";
import type { Item } from "./model";

// name: what a screen reader says when the word on the button is not enough.
type Act = { label: string; name?: string; tone?: "primary" | "danger" | "quiet"; gate?: Capability | undefined; asks?: true; run(): void };
export type Openers = { decision: Pick<ReturnType<typeof useDecision>, "gates" | "open">; startTask(taskId: string, action: TaskAction): void };

export const useTime = () => {
  const { view, connection, asOf } = useWorkspace();
  // An age would go on counting while nobody hears anything.
  return (at: number) => connection.state === "online" ? ago(view, at) : clockOn({ ...view, now: asOf }, at);
};

// The page of an item, for the button that only leads there.
export function useWay({ alert: { target: { section, selection } } }: Item) {
  const { go } = useWorkspace(), machines = useMachineChoice();
  // Machines keeps its own choice, which a plain selection may not replace.
  return () => section === "Machines" && selection.machine ? machines.open(selection.machine) : go(section, selection);
}

function Card({ item, by, note, acts, children }: { item: Item; by?: string; note?: string | undefined; acts: Act[]; children?: ReactNode }) {
  const { connection } = useWorkspace(), time = useTime();
  const { label, title, detail, tone, at } = item.alert;
  // In words, because a touch screen shows no title of a button. Without a connection the top of the view says it once.
  const why = connection.state !== "online" ? [] : [...new Set(acts.flatMap(({ gate }) => gate && !gate.available ? [gate.reason] : []))];
  return <>
    <p className="compact-top"><Chip tone={tone}>{label}</Chip>{" "}{at !== null && <span className="text-muted">{time(at)}</span>}</p>
    <h2>{title}</h2>
    {by && <p className="text-muted">{by}</p>}
    {detail && <p>{detail}</p>}
    {note && <p className="text-muted">{note}</p>}
    <div className="compact-acts">
      {children}
      {acts.map(({ label, name, tone, gate, asks, run }) => <Button key={label} tone={!children && acts.length === 1 ? undefined : tone} gate={gate} told="group"
        aria-label={name ?? `${label}: ${title}`} aria-haspopup={asks && "dialog"} onClick={run}>{label}</Button>)}
    </div>
    {/* Each button says its own reason to a screen reader. */}
    {why.map(reason => <p key={reason} aria-hidden="true" className="compact-why">{reason}</p>)}
  </>;
}

// "Pause" or "Resume", with the gate and the dialog of the menu of an agent on the full page.
export function usePause(agent: Agent): Act[] {
  const label = agent.session?.paused ? "Resume" : "Pause", name = `${label} ${agent.name}`;
  return useAgentMenu(agent).flatMap(item => item !== "separator" && item.label === name
    ? [{ label, name, gate: item.gate, asks: true as const, run: item.onSelect }] : []);
}
function Unresponsive({ item, agent, open }: { item: Item; agent: Agent; open: Act }) {
  return <Card item={item} acts={[...usePause(agent), open]} />;
}

// held: its dialog may be open, so "Extend" stays also when the item is another one by now.
export function ItemCard({ item, held, decision, startTask }: Openers & { item: Item; held: Agent | null }) {
  const { view, can, may, nameOf } = useWorkspace(), way = useWay(item);
  const { kind, alert: { target: { selection } } } = item;
  const open = (label: string): Act => ({ label, tone: "quiet", run: way });
  const agent = held ?? view.agents.find(item => item.id === selection.agent);
  const task = view.tasks.find(item => item.id === selection.task);
  switch (kind) {
    case "approval": case "result check": {
      const approval = view.approvals.find(item => item.id === selection.approval)!, { approve, reject } = decision.gates(approval);
      return <Card item={item} by={approval.requester === null ? "Requester not reported" : `Requested by ${nameOf(approval.requester)}`} acts={[
        { label: yesText(approval.kind), tone: "primary", gate: approve, asks: true, run: () => decision.open(approval, true) },
        { label: "Reject", tone: "danger", gate: reject, asks: true, run: () => decision.open(approval, false) },
        open("Open")]} />;
    }
    case "hold": case "outcome": {
      const wanted = kind === "hold" ? "resolve" : "reconcile";
      // As the page of the task asks for its buttons.
      const able = (action: TaskAction) => { const body = likely(task!, action); return body ? may(body) : can(action); };
      return <Card item={item} acts={[...offers(view, task!, able).filter(({ action }) => action === wanted).map(({ action, label, gate }) =>
        ({ label, gate, asks: true as const, run: () => startTask(task!.id, action) })), open("Open task")]} />;
    }
    case "session over": case "no session":
      return <Card item={item} note={agent?.home && kind === "session over" ? extendThere(elsewhere(view, agent) ?? "another computer") : undefined} acts={[open("Open agent")]}>
        {agent && (held || kind === "session over") && <ExtendSession agent={agent} />}</Card>;
    case "not responding": return <Unresponsive item={item} agent={agent!} open={open("Open agent")} />;
    case "failed": return <Card item={item} acts={[open("See what failed")]} />;
    case "identity": return <Card item={item} note={machineOnly("device_accept_change")} acts={[open("Open machine")]} />;
    case "machine away": return <Card item={item} acts={[open("Open machine")]} />;
    case "quota": return <Card item={item} acts={[open("Open agent")]} />;
    case "not delivered": return <Card item={item} acts={[open("Open message")]} />;
    case "no profile": return <Card item={item} acts={[open("Open task")]} />;
    case "other": return <Card item={item} acts={[open("Open")]} />;
  }
}
