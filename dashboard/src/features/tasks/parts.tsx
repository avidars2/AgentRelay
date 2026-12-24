import { Button, Empty, Progress } from "../../components/ui";
import type { TaskView } from "../../contracts";
import { useWorkspace } from "../../shared/workspace";
import { activeFilters, pendingText, waitingOn } from "./model";

export const detailId = "task-detail";
export const searchId = "task-search";

// Selecting a task moves the keyboard to its detail, when one is shown.
export function useOpenTask() {
  const { select } = useWorkspace();
  return (id: string) => {
    select({ task: id });
    setTimeout(() => document.getElementById(detailId)?.focus());
  };
}
const taskButton = (id: string) => [...document.querySelectorAll<HTMLElement>("[data-task]")]
  .find(item => item.dataset.task === id);
// Closing returns to the card or row, or to the section when it is filtered out.
export function useCloseTask() {
  const { select } = useWorkspace();
  return (id: string) => {
    select({ task: null });
    setTimeout(() => (taskButton(id) ?? document.getElementById("content"))?.focus());
  };
}

export type Home = "detail" | "list";
// A confirmed action can remove the control that opened its dialog. The
// dialog then hands focus to the start of the section, one tick after it
// closes. Bring it back to the task instead. Never moves focus otherwise.
export function returnToTask(id: string, home: Home) {
  setTimeout(() => setTimeout(() => {
    const at = document.activeElement;
    if (at !== document.body && at?.id !== "content") return;
    (home === "detail" ? document.getElementById(detailId) : taskButton(id))?.focus();
  }));
}

export function TaskOpenButton({ task }: { task: TaskView }) {
  const { selection } = useWorkspace();
  const open = useOpenTask();
  return <button type="button" className="task-open" data-task={task.id}
    aria-current={selection.task === task.id ? "true" : undefined}
    onClick={() => open(task.id)}>{task.title}</button>;
}

// A reported value always shows. Without one, an active attempt may still be
// running, so only a task without an attempt is said not to run.
export const TaskProgress = ({ task }: { task: TaskView }) =>
  task.progress !== null || task.phase === "running" || task.activeRevision !== null
    ? <Progress value={task.progress} label={`Progress of ${task.title}`} />
    : <span className="text-muted">Not running</span>;

const unstarted = ["created", "delivered", "accepted", "correction"];
// What stands in the way besides the status itself.
export function TaskFlags({ task }: { task: TaskView }) {
  const { view } = useWorkspace();
  const waiting = unstarted.includes(task.phase) && task.activeRevision === null ? waitingOn(view, task).length : 0;
  const flags = [
    ...task.overdue ? ["Overdue"] : [],
    ...task.pending ? [pendingText[task.pending]] : [],
    ...waiting ? [`Waits for ${waiting} ${waiting === 1 ? "prerequisite" : "prerequisites"}`] : []
  ];
  if (!flags.length) return null;
  return <ul className="task-flags">{flags.map(flag => <li key={flag}>{flag}</li>)}</ul>;
}

export function NoTasks() {
  const { view, filters, clearFilters } = useWorkspace();
  if (!view.tasks.length) return <Empty>No tasks in this workspace yet.</Empty>;
  return <div className="task-none"><Empty>No task matches these filters.</Empty>
    {activeFilters(filters).length > 0 && <Button onClick={() => {
      clearFilters();
      // This button leaves with the empty state. Keep the keyboard at the filters.
      (document.getElementById(searchId) ?? document.getElementById("content"))?.focus();
    }}>Clear filters</Button>}</div>;
}
