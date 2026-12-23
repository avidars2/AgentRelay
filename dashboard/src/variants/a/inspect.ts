import { hierarchy } from "../../features/agents/model";
import { useDraft, useWorkspace } from "../../shared/workspace";

export const inspectorId = "command-inspector";
type Kind = "agent" | "task";

// The shared selection says which agent and which task. This only remembers
// which of the two was shown last, and the selection at that moment. A part
// that was selected elsewhere since then is newer, so it is shown instead.
type Shown = { kind: Kind; agent: string | null; task: string | null };
const nothing: Shown = { kind: "task", agent: null, task: null };
export function useInspect() {
  const { view, selection, select } = useWorkspace();
  const [last, setLast] = useDraft("command.inspecting", nothing);
  const wanted = selection.task !== last.task ? "task" : selection.agent !== last.agent ? "agent" : last.kind;
  const kind: Kind = selection.task === null ? "agent" : wanted;
  const agent = view.agents.some(item => item.id === selection.agent) ? selection.agent
    : hierarchy(view)[0]?.agent.id ?? null;
  const show = (next: Kind, id: string) => {
    select({ [next]: id });
    setLast({ kind: next, agent: selection.agent, task: selection.task, [next]: id });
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
