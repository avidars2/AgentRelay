import { TaskChip, Unknown } from "../../components/ui";
import { ago } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { TaskMenu, useTaskActions } from "./actions";
import { useTaskList } from "./filters";
import { NoTasks, TaskFlags, TaskOpenButton, TaskProgress, useOpenTask } from "./parts";

const headings = ["Task", "Status", "Owner", "Progress", "Priority", "Repository", "Milestone", "Changed"];

// The same tasks and filters as the board, most urgent first.
export function TaskTable() {
  const tasks = useTaskList();
  const { view, selection, ownerOf } = useWorkspace();
  const { start, dialog } = useTaskActions("list");
  const open = useOpenTask();
  if (!tasks.length) return <NoTasks />;
  return <div className="task-table-wrap">
    <table className="task-table">
      <caption className="sr-only">Tasks, highest priority and latest change first</caption>
      <thead><tr>{headings.map(name => <th key={name} scope="col">{name}</th>)}
        <th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{tasks.map(task => <tr key={task.id} data-selected={selection.task === task.id || undefined}
        // The title button is the keyboard path. A click anywhere else in the row does the same.
        onClick={event => { if (!(event.target as Element).closest("button, [role=menu]")) open(task.id); }}>
        <th scope="row"><TaskOpenButton task={task} /><TaskFlags task={task} /></th>
        <td><TaskChip task={task} /></td>
        <td>{task.owner === null ? <span className="text-muted">No owner yet</span> : ownerOf(task.owner)}</td>
        <td><TaskProgress task={task} /></td>
        <td>{task.priority ?? <Unknown>Not set</Unknown>}</td>
        <td>{task.repository ?? <Unknown>Not set</Unknown>}</td>
        <td>{task.milestone ?? <Unknown>Not set</Unknown>}</td>
        <td>{ago(view, task.changedAt)}</td>
        <td><TaskMenu task={task} start={start} /></td>
      </tr>)}</tbody>
    </table>
    {dialog}
  </div>;
}
