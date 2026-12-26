import { createContext, useContext, useMemo, useState, type ComponentType, type ReactNode } from "react";
import type { Agent, Role } from "../../contracts";
import type { MenuItem } from "../../components/menu";
import { primaryBar } from "../../shared/elsewhere";
import { useWorkspace } from "../../shared/workspace";
import { WakeFlow } from "./chats";
import { GrantFlow } from "./grant-flow";
import { findAgent, firstBlock, position, replacements, sessionGate, takeoverGate } from "./model";
import { ReturnFlow } from "./return-flow";
import { ReplaceFlow, RoleFlow } from "./role-flow";
import { HandoffFlow, PauseFlow } from "./work-flow";

// What the operator asked for. A drop and a menu item start the same action,
// so both open the same dialog with the same preview.
export type AgentAction =
  | { kind: "role"; agentId: string; role: Role; primary: boolean }
  | { kind: "replace"; agentId: string; replacementId: string | null }
  | { kind: "pause"; agentId: string; paused: boolean }
  // One side is given, the other is chosen in the dialog.
  | { kind: "handoff"; taskId: string | null; targetId: string | null }
  | { kind: "grant"; clientId: string }
  // A new session for this client, with what that agent had.
  | { kind: "return"; clientId: string; agentId: string }
  | { kind: "wake"; agentId: string };
export type Flow = { open: boolean; onOpenChange: (open: boolean) => void };
export type FlowOf<K extends AgentAction["kind"]> = { action: Extract<AgentAction, { kind: K }> } & Flow;

type Host = {
  start(action: AgentAction): void;
  // The agent being dragged, so targets can show whether they take it.
  dragging: string | null;
  setDragging(id: string | null): void;
  // Shown in the detail view while nothing is selected.
  fallback: string | null;
};
const Context = createContext<Host | null>(null);

export function useAgentActions() {
  const host = useContext(Context);
  if (!host) throw Error("AgentActions required");
  return host;
}

// The selected agent, or the one the host shows while nothing valid is selected.
export function useShownAgent() {
  const { view, selection } = useWorkspace();
  const { fallback } = useAgentActions();
  return findAgent(view, selection.agent)?.id ?? fallback;
}

function ActionFlow({ action, ...flow }: { action: AgentAction } & Flow) {
  switch (action.kind) {
    case "role": return <RoleFlow action={action} {...flow} />;
    case "replace": return <ReplaceFlow action={action} {...flow} />;
    case "pause": return <PauseFlow action={action} {...flow} />;
    case "handoff": return <HandoffFlow action={action} {...flow} />;
    case "grant": return <GrantFlow action={action} {...flow} />;
    case "return": return <ReturnFlow action={action} {...flow} />;
    case "wake": return <WakeFlow action={action} {...flow} />;
  }
}

// Holds the one open dialog and the drag in progress for the parts inside it.
// The dialog stays mounted while it closes, so focus returns to its opener.
export function AgentActions({ fallback = null, children }: { fallback?: string | null; children: ReactNode }) {
  const [current, setCurrent] = useState<{ action: AgentAction; turn: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const host = useMemo<Host>(() => ({
    dragging, setDragging, fallback,
    start(action) {
      setCurrent(old => ({ action, turn: (old?.turn ?? 0) + 1 }));
      setOpen(true);
    }
  }), [dragging, fallback]);
  return <Context value={host}>
    {children}
    {current && <ActionFlow key={current.turn} action={current.action} open={open} onOpenChange={setOpen} />}
  </Context>;
}

// A part works alone in a design and shares one host when placed inside AgentActions.
export function standalone<P extends object>(Part: ComponentType<P>) {
  return function Standalone(props: P) {
    return useContext(Context) ? <Part {...props} /> : <AgentActions><Part {...props} /></AgentActions>;
  };
}

// The keyboard route to everything that dragging does, plus pause and handoff.
export function useAgentMenu(agent: Agent): (MenuItem | "separator")[] {
  const { view, can } = useWorkspace();
  const { start } = useAgentActions();
  const active = sessionGate(view, agent);
  const paused = !!agent.session?.paused;
  const bar = primaryBar(view, agent, agent.role);
  return [
    { label: `Make ${position(agent.role, !agent.primary)}`,
      gate: firstBlock(can("role"), active, agent.primary || !bar ? { available: true }
        : { available: false, reason: bar }),
      onSelect: () => start({ kind: "role", agentId: agent.id, role: agent.role, primary: !agent.primary }) },
    { label: "Change role or position", gate: firstBlock(can("role"), active),
      onSelect: () => start({ kind: "role", agentId: agent.id, role: agent.role, primary: agent.primary }) },
    { label: `Replace ${agent.name}`,
      gate: firstBlock(can("replace"), replacements(view, agent).length ? { available: true }
        : { available: false, reason: `No agent with an active working session can take over from ${agent.name}.` }),
      onSelect: () => start({ kind: "replace", agentId: agent.id, replacementId: null }) },
    "separator",
    { label: `${paused ? "Resume" : "Pause"} ${agent.name}`,
      gate: firstBlock(can("pause", false, { kind: "pause", agentId: agent.id, paused: !paused, policyVersion: view.policyVersion }), agent.session ? { available: true }
        : { available: false, reason: `${agent.name} has no working session.` }),
      onSelect: () => start({ kind: "pause", agentId: agent.id, paused: !paused }) },
    { label: `Hand a task to ${agent.name}`,
      gate: firstBlock(can("handoff"), takeoverGate(view, agent)),
      onSelect: () => start({ kind: "handoff", taskId: null, targetId: agent.id }) }
  ];
}
