import { useId } from "react";
import { TaskChip } from "../../components/ui";
import type { TaskView } from "../../contracts";
import { useWorkspace } from "../../shared/workspace";
import { TaskMenu, useTaskActions } from "./actions";
import { useTaskList } from "./filters";
import { columnOf, columns } from "./model";
import { NoTasks, TaskFlags, TaskOpenButton, TaskProgress } from "./parts";

// Columns follow what the task waits for. Moving a card is always an action
// from its menu, so nothing here depends on dragging.
export function TaskBoard() {
  const tasks = useTaskList();
  const { start, dialog } = useTaskActions("list");
  const id = useId();
  if (!tasks.length) return <NoTasks />;
  return <div className="task-board">
    {columns.map(column => {
      const list = tasks.filter(task => columnOf(task) === column.id);
      // Named lists instead of six landmarks. The role survives the reset list style.
      return <section key={column.id} className="task-column">
        <h2 id={id + column.id} title={column.hint}>{column.name}
          <span className="task-column-count">{list.length}<span className="sr-only"> tasks</span></span></h2>
        {list.length ? <ul role="list" aria-labelledby={id + column.id}>
          {list.map(task => <TaskCard key={task.id} task={task} start={start} />)}</ul>
          : <p className="task-column-empty">None</p>}
      </section>;
    })}
    {dialog}
  </div>;
}

function TaskCard({ task, start }: { task: TaskView; start: Parameters<typeof TaskMenu>[0]["start"] }) {
  const { selection, ownerOf } = useWorkspace();
  return <li className="task-card" data-selected={selection.task === task.id || undefined}>
    <div className="task-card-top"><TaskOpenButton task={task} /><TaskMenu task={task} start={start} /></div>
    <TaskChip task={task} />
    <TaskFlags task={task} />
    {task.phase === "running" && <TaskProgress task={task} />}
    <p className="task-card-meta">
      <span>{task.owner === null ? "No owner yet" : ownerOf(task.owner)}</span>
      {task.priority !== null && <span>Priority {task.priority}</span>}
      {task.repository !== null && <span>{task.repository}</span>}
    </p>
  </li>;
}
