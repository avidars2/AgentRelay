import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../components/ui";
import { AgentActions, AgentDetail } from "../../features/agents";
import { TaskDetail } from "../../features/tasks";
import { useWorkspace } from "../../shared/workspace";
import { ChainOfCommand } from "./chain";
import { inspectorId, leaveInspector, useInspect } from "./inspect";
import { LiveOperations } from "./live";
import { NeedsYou } from "./needs";

export function Overview() {
  return <div className="cc-overview">
    <h1 className="sr-only">Overview</h1>
    <NeedsYou />
    <div className="cc-center"><ChainOfCommand /><LiveOperations /></div>
    <Inspector />
  </div>;
}

export function PanelHead({ title, children }: { title: string; children?: ReactNode }) {
  return <header className="cc-head"><h2>{title}</h2>{children}</header>;
}

function Inspector() {
  const { go } = useWorkspace();
  const { kind, agent, task } = useInspect();
  const id = kind === "task" ? task : agent;
  return <section id={inspectorId} tabIndex={-1} className="cc-panel cc-inspector" aria-label="Inspector"
    onKeyDown={event => {
      // Dialogs are React children of this panel. Their Escape is their own.
      if (event.key === "Escape" && event.currentTarget.contains(event.target as Node)) leaveInspector(kind, id);
    }}>
    <PanelHead title="Inspector">
      <Button tone="quiet" onClick={() => kind === "task" ? go("Tasks", { task }) : go("Agents", { agent })}>
        Open in {kind === "task" ? "Tasks" : "Agents"} <ArrowUpRight aria-hidden="true" size={14} /></Button>
    </PanelHead>
    <div className="cc-scroll">{kind === "task" ? <TaskDetail />
      : <AgentActions fallback={agent}><AgentDetail /></AgentActions>}</div>
  </section>;
}
