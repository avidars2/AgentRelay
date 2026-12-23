import type { TaskView, WorkspaceView } from "../../contracts";
import { TaskChip } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";

const shownTasks = 6;

// Affected work in a preview. Named, so the operator sees exactly what stays or moves.
export function WorkList({ title, tasks }: { title: string; tasks: TaskView[] }) {
  if (!tasks.length) return null;
  return <div className="agent-affected">
    <p>{title}</p>
    <ul>
      {tasks.slice(0, shownTasks).map(task => <li key={task.id}>{task.title} <TaskChip task={task} /></li>)}
      {tasks.length > shownTasks && <li>and {tasks.length - shownTasks} more</li>}
    </ul>
  </div>;
}

export const Gone = ({ what = "agent" }: { what?: "agent" | "client" }) =>
  <p className="callout" data-tone="warn">This {what} is no longer in the workspace. Close this and look again.</p>;

// A preview shows what was seen when it opened. Say so as soon as that is old,
// because the service refuses an action on an older version.
export function Outdated({ seen, policy = true, tasks = [] }: {
  seen: WorkspaceView;
  // False for an action that names no policy version.
  policy?: boolean;
  // Tasks whose exact version the action names.
  tasks?: string[];
}) {
  const { view } = useWorkspace();
  const version = (from: WorkspaceView, id: string) => from.tasks.find(task => task.id === id)?.version;
  const rules = policy && seen.policyVersion !== view.policyVersion;
  const work = tasks.some(id => version(seen, id) !== version(view, id));
  if (!rules && !work) return null;
  return <p className="callout" data-tone="warn" role="status">
    <strong>{rules ? "The access rules" : "A listed task"} changed after you opened this.</strong> The
    service refuses an action on the older state. Close this and open it again to decide on what is current.
  </p>;
}
