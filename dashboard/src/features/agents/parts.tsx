import { sessionPresets, type Agent, type Role, type SessionLength, type TaskView, type WorkspaceView } from "../../contracts";
import { Field, TaskChip } from "../../components/ui";
import { sessionLeft, span, tierText } from "../../shared/format";
import { lengthOf, lengthValue } from "../../shared/no-end";
import { useWorkspace } from "../../shared/workspace";
import { count, endsSoon, waitingFor } from "./model";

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

// The tier goes with the agent into its new position, so it is on screen.
export const TierLine = ({ agent }: { agent: Agent }) =>
  <li>{agent.name} works at tier {agent.tier}: {tierText[agent.tier].toLowerCase()}.</li>;

// A new primary also becomes the recipient of what waits for its role.
export function MessageLine({ seen, role, next, name, maybe = false }: {
  seen: WorkspaceView; role: Role; next: string | null; name: string;
  // Set when it is not certain that the agent becomes primary.
  maybe?: boolean;
}) {
  const waiting = waitingFor(seen, role, next);
  return waiting ? <li>{count(waiting, "waiting message")} for the {role} role
    {waiting === 1 ? " moves" : " move"} to {name}{maybe && " if it becomes primary"}.</li> : null;
}

// A new session finds the primary in place only while that session runs. Its
// end is not a version change, so the service would not refuse the older preview.
export function Expiring({ seen, primary, instead }: { seen: WorkspaceView; primary: Agent | null; instead: string }) {
  if (!primary || !endsSoon(seen, primary)) return null;
  return <p className="callout" data-tone="warn">The working session of {primary.name} has{" "}
    {sessionLeft(seen, primary.session!.expires)}. If it ends before you confirm, {instead} becomes
    primary {primary.role} instead.</p>;
}

// bar: why this chat cannot have a working session without an end. Then it is not offered.
export const LengthField = ({ length, bar, change }: { length: SessionLength; bar: string | null; change: (length: SessionLength) => void }) =>
  <Field label="Working session length">
    <select value={lengthValue(length)} onChange={event => change(lengthOf(event.target.value))}>
      {sessionPresets.map(item => <option key={item} value={lengthValue(item)}>{span(item)}</option>)}
      {(bar === null || length === null) && <option value={lengthValue(null)}>No end</option>}
    </select></Field>;

export const Gone = ({ what = "agent" }: { what?: "agent" | "client" }) =>
  <p className="callout" data-tone="warn">This {what} is no longer in the workspace. Close this and look again.</p>;

// Beside a field, instead of what a number would do that the service refuses.
export const TooHigh = ({ most }: { most: number }) => <p className="agent-why" role="status">That is too high. Choose {most} at most.</p>;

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

// Only the page at the machine is told, because a tier is raised only there. Whatever is no plain
// answer is not known, and that is said.
export function TierOrigin({ agent }: { agent: Agent }) {
  const { view } = useWorkspace();
  if (view.remote || !agent.session || agent.tierFromAfar === false) return null;
  return <span className="tier-origin">{agent.tierFromAfar === true
    ? "Last set from a remote browser. If that was not you, look at the tasks of this agent" + (agent.tier === "C" ? "." : " before you raise it.")
    : "It is not known whether this tier was last set from a remote browser."}</span>;
}
