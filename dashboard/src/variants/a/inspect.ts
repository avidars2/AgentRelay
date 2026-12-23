import { hierarchy } from "../../features/agents/model";
import { useDraft, useWorkspace } from "../../shared/workspace";

export const inspectorId = "command-inspector";
type Kind = "agent" | "task";

// The shared selection says which agent and which task. This only remembers
// which of the two the inspector shows, so a design switch loses nothing.
export function useInspect() {
  const { view, selection, select } = useWorkspace();
  const [last, setLast] = useDraft<Kind | null>("command.inspecting", null);
  const kind: Kind = selection.task !== null && last !== "agent" ? "task" : "agent";
  const agent = view.agents.some(item => item.id === selection.agent) ? selection.agent
    : hierarchy(view)[0]?.agent.id ?? null;
  const show = (next: Kind, id: string) => {
    select({ [next]: id });
    setLast(next);
  };
  return {
    kind, agent, task: selection.task, show,
    // Moves the keyboard to the details and actions of the row.
    enter(next: Kind, id: string) {
      show(next, id);
      setTimeout(() => document.getElementById(inspectorId)?.focus());
    }
  };
}

// Back to the row the inspector was entered from.
export function leaveInspector(kind: Kind, id: string | null) {
  const row = [...document.querySelectorAll<HTMLElement>(`[data-kind=${kind}][data-row]`)]
    .find(item => item.dataset.row === id);
  (row ?? document.getElementById("content"))?.focus();
}
