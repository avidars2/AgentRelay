import { Plus } from "lucide-react";
import { Button } from "../../components/ui";
import { isOpen } from "../../shared/format";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { TaskBoard } from "./board";
import { TaskDetail } from "./detail";
import { TaskFilterBar, TaskLayoutSwitch } from "./filters";
import { columnOf } from "./model";
import { NewTaskForm, newTaskId } from "./new-task";
import { TaskTable } from "./table";

const openNewTaskId = "task-new-open";

// The shared Tasks section: one list in two layouts. The selected task and
// the new task form stand beside it, so neither hides the other.
export function Tasks() {
  const { view, filters, selection, can } = useWorkspace();
  // Kept with the drafts, so an unfinished task is still open after a visit elsewhere.
  const [creating, setCreating] = useDraft("tasks.creating", false);
  const open = view.tasks.filter(isOpen);
  const attention = open.filter(task => columnOf(task) === "attention").length;
  const side = creating || selection.task !== null;
  return <div className="tasks">
    <header className="tasks-head">
      <div><h1>Tasks</h1>
        <p className="text-muted">{open.length} open, {attention} {attention === 1 ? "needs" : "need"} attention,
          {" "}{view.tasks.length - open.length} closed</p></div>
      <TaskLayoutSwitch />
      <Button tone="primary" id={openNewTaskId} gate={can("create")} aria-expanded={creating} onClick={() => {
        setCreating(!creating);
        // Only on this click. Coming back to the section must not move the keyboard.
        if (!creating) setTimeout(() => document.querySelector<HTMLElement>(`#${newTaskId} input`)?.focus());
      }}><Plus aria-hidden="true" size={16} /> New task</Button>
    </header>
    <TaskFilterBar />
    <div className="tasks-body" data-side={side || undefined}>
      <div className="tasks-main">{filters.layout === "board" ? <TaskBoard /> : <TaskTable />}</div>
      {side && <aside className="tasks-side">
        <TaskDetail />
        {creating && <NewTaskForm onClose={() => {
          setCreating(false);
          document.getElementById(openNewTaskId)?.focus();
        }} />}
      </aside>}
    </div>
  </div>;
}
