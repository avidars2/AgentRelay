import { Chip, Progress } from "../../components/ui";
import type { TaskView } from "../../contracts";
import { span } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { moveCursor, onActivate } from "./cursor";
import { useInspect } from "./inspect";
import { isUnsettled, live, waitsFor, type Live } from "./model";
import { PanelHead } from "./panel";

const groups: [keyof Live, string][] = [
  ["running", "Running now"], ["waiting", "Waiting"], ["unsent", "Not sent"]
];

function Row({ task, selected, stop }: { task: TaskView; selected: boolean; stop: boolean }) {
  const { view, asOf, ownerOf } = useWorkspace();
  const { enter } = useInspect();
  const running = task.phase === "running" && !task.hold;
  const state = waitsFor(view, task);
  const owner = task.owner === null ? "No owner" : ownerOf(task.owner);
  // Progress does not move this time, so for running work it is how long it runs.
  const since = span(asOf - task.changedAt);
  const label = [task.title, running ? task.progress === null ? "Working, progress not reported" : `Working, ${task.progress}%`
    : state.label, owner, `in this state for ${since}`, ...task.overdue ? ["overdue"] : []].join(", ");
  return <li role="option" className="cc-row cc-task" data-row={task.id} data-task={task.id} data-kind="task"
    aria-label={label} aria-selected={selected} tabIndex={stop ? 0 : -1} onClick={() => enter("task", task.id)}
    onKeyDown={event => onActivate(event, () => enter("task", task.id))}>
    <span className="cc-clip">{task.title}</span>
    <span className="cc-clip">{running ? <Chip tone="active"><Progress value={task.progress} label={`Progress of ${task.title}`} /></Chip>
      : <Chip tone={state.tone}>{state.label}</Chip>}</span>
    <span className="cc-clip" data-none={task.owner === null || undefined}>{owner}</span>
    <span className="cc-time" data-overdue={task.overdue || undefined}>{task.overdue && "Overdue, "}{since}</span>
  </li>;
}

// Work that runs or can still run. An unknown outcome is never listed here.
export function LiveOperations() {
  const { view } = useWorkspace();
  const { kind, task: selected, show } = useInspect();
  const found = live(view);
  const all = groups.flatMap(([id]) => found[id]);
  const stop = all.find(task => task.id === selected) ?? all[0];
  const apart = view.tasks.filter(isUnsettled).length;
  return <section className="cc-panel cc-live" aria-label="Live operations">
    <PanelHead title="Live operations">
      <span className="cc-keys">{found.running.length} running, {found.waiting.length} waiting, {found.unsent.length} not sent</span>
    </PanelHead>
    {view.frozen && <p className="cc-note" data-tone="warn">Everything is frozen. Nothing new starts. Running work can still report.</p>}
    {apart > 0 && <p className="cc-note" data-tone="unknown">
      {apart} {apart === 1 ? "task has" : "tasks have"} an unknown outcome and {apart === 1 ? "is" : "are"} not
      listed here. See Needs you.</p>}
    <div className="cc-scroll">
      <div className="cc-row cc-columns cc-task" aria-hidden="true">
        <span>Task</span><span>Progress or what it waits for</span><span>Owner</span><span>In this state</span></div>
      {!found.running.length && <p className="cc-idle">No task is reported as running.</p>}
      {all.length > 0 && <div role="listbox" aria-label="Tasks by state"
        onKeyDown={event => moveCursor(event, id => show("task", id))}>
        {groups.map(([id, title]) => found[id].length > 0 && <ul key={id} role="group" aria-label={title}>
          <li role="presentation" className="cc-divider" aria-hidden="true">{title}</li>
          {found[id].map(task => <Row key={task.id} task={task} stop={task === stop}
            selected={kind === "task" && task.id === selected} />)}
        </ul>)}
      </div>}
    </div>
  </section>;
}
