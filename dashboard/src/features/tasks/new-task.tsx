import { useEffect, useId, useState } from "react";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Facts, Field, TaskChip } from "../../components/ui";
import { workKinds, type Capability, type NewTask, type Work, type WorkspaceView } from "../../contracts";
import { useDraft, useWorkspace } from "../../shared/workspace";
import { detailId } from "./parts";

export const newTaskId = "task-new";
type Draft = {
  title: string; instruction: string; work: Work; repository: string; milestone: string;
  priority: "" | "1" | "2" | "3"; requires: string[]; resources: string;
};
const empty: Draft = {
  title: "", instruction: "", work: "edit", repository: "", milestone: "", priority: "", requires: [], resources: ""
};
// The bounds of the service, so a mistake shows before the request is sent.
const resourceName = /^[a-z0-9][a-z0-9._-]{0,47}$/;
const most = 8;

const director = (view: WorkspaceView) => view.agents.find(agent => agent.role === "orchestrator" &&
  agent.primary && !!agent.session && agent.session.expires > view.now);
// Only tasks under the same directing agent can be required, and only ones that can still be done.
const requirable = (view: WorkspaceView) => {
  const by = director(view)?.id;
  return view.tasks.filter(task => task.origin === by &&
    !["cancelled", "failed", "superseded"].includes(task.phase));
};
const resourcesOf = (draft: Draft) => draft.resources.split(/[\s,]+/).filter(Boolean);

function problem(view: WorkspaceView, draft: Draft): string | null {
  const resources = resourcesOf(draft);
  if (view.frozen) return "Everything is frozen. Resume before you add work.";
  if (!director(view)) return "No primary orchestrator has a working session, so nobody can direct a new task.";
  if (!draft.title.trim()) return "Enter a title.";
  if (!draft.instruction.trim()) return "Enter an instruction.";
  if (resources.length > most) return `Name up to ${most} resources.`;
  if (new Set(resources).size !== resources.length) return "Name each resource once.";
  if (!resources.every(name => resourceName.test(name))) {
    return "Resource names use small letters, numbers, dots, dashes and underscores, up to 48 characters.";
  }
  if (draft.work === "build" && !resources.length) return "Name at least one resource that the build reserves.";
  if (draft.requires.length > most) return `Choose up to ${most} prerequisites.`;
  return null;
}

function request(view: WorkspaceView, draft: Draft): NewTask {
  const allowed = new Set(requirable(view).map(task => task.id));
  return {
    title: draft.title.trim(), instruction: draft.instruction.trim(), work: draft.work,
    repository: draft.repository.trim() || null, milestone: draft.milestone.trim() || null,
    priority: draft.priority ? Number(draft.priority) as 1 | 2 | 3 : null,
    requires: draft.requires.filter(id => allowed.has(id)), resources: resourcesOf(draft)
  };
}

// The draft lives in the workspace, so the text survives a change of
// section or design. onClose runs for Close and after a confirmed creation.
export function NewTaskForm({ onClose }: { onClose?: () => void }) {
  const { view, can, select } = useWorkspace();
  const [draft, setDraft] = useDraft<Draft>("tasks.new", empty);
  const [review, setReview] = useState(false);
  // Ids from before the request, to find the task that the service created.
  const [before, setBefore] = useState<string[]>([]);
  const [created, setCreated] = useState<string>();
  const lists = useId();
  const set = (next: Partial<Draft>) => setDraft({ ...draft, ...next });
  const allowed = can("create");
  const wrong = problem(view, draft);
  const gate: Capability | undefined = !allowed.available ? allowed
    : wrong ? { available: false, reason: wrong } : undefined;
  const names = (values: (string | null)[]) => [...new Set(values.filter(value => value !== null))].sort();

  useEffect(() => {
    if (created === undefined) return;
    const task = view.tasks.find(item => item.title === created && !before.includes(item.id));
    if (!task) return;
    setCreated(undefined);
    select({ task: task.id });
    onClose?.();
    // The closing dialog hands focus back one tick later. Go to the new task after that.
    setTimeout(() => setTimeout(() => document.getElementById(detailId)?.focus()));
  }, [view, created]);

  // The dialog stays outside the form, so its own submit never reaches this one.
  return <><form id={newTaskId} className="task-new" aria-label="New task" onSubmit={event => {
    event.preventDefault();
    setBefore(view.tasks.map(task => task.id));
    setReview(true);
  }}>
    <header className="task-detail-head"><h2>New task</h2>
      {onClose && <Button tone="quiet" onClick={onClose}>Close</Button>}</header>
    <p className="text-muted">Creating a task asks nobody to work. You send it to the builder afterwards.</p>
    <Field label="Title">
      <input required maxLength={120} value={draft.title} onChange={event => set({ title: event.target.value })} />
    </Field>
    <Field label="Instruction" hint="What should be done and what must not change. Up to 240 characters.">
      <textarea required rows={4} maxLength={240} value={draft.instruction}
        onChange={event => set({ instruction: event.target.value })} /></Field>
    <div className="task-new-pair">
      <Field label="Kind of work">
        <select value={draft.work} onChange={event => set({ work: event.target.value as Work })}>
          {workKinds.map(kind => <option key={kind}>{kind}</option>)}</select></Field>
      <Field label="Priority">
        <select value={draft.priority} onChange={event => set({ priority: event.target.value as Draft["priority"] })}>
          <option value="">Not set</option>
          <option value="1">1, most urgent</option><option value="2">2</option><option value="3">3</option>
        </select></Field>
    </div>
    <div className="task-new-pair">
      <Field label="Repository">
        <input maxLength={80} list={`${lists}r`} value={draft.repository}
          onChange={event => set({ repository: event.target.value })} /></Field>
      <Field label="Milestone">
        <input maxLength={80} list={`${lists}m`} value={draft.milestone}
          onChange={event => set({ milestone: event.target.value })} /></Field>
      <datalist id={`${lists}r`}>{names(view.tasks.map(task => task.repository)).map(name =>
        <option key={name} value={name} />)}</datalist>
      <datalist id={`${lists}m`}>{names(view.tasks.map(task => task.milestone)).map(name =>
        <option key={name} value={name} />)}</datalist>
    </div>
    <Field label="Reserved resources"
      hint="Names that no other running task may use, separated by spaces or commas. A build needs at least one.">
      <input value={draft.resources} onChange={event => set({ resources: event.target.value })} /></Field>
    <fieldset className="task-new-requires">
      <legend>Prerequisites</legend>
      {requirable(view).length === 0 && <p className="text-muted">No task can be required yet.</p>}
      {requirable(view).map(task => <label key={task.id} className="check">
        <input type="checkbox" checked={draft.requires.includes(task.id)}
          onChange={event => set({ requires: event.target.checked ? [...draft.requires, task.id]
            : draft.requires.filter(id => id !== task.id) })} />
        <span>{task.title}</span><TaskChip task={task} /></label>)}
    </fieldset>
    {wrong && <p className="text-muted" role="status">{wrong}</p>}
    <div className="task-actions">
      <Button type="submit" tone="primary" gate={gate} aria-haspopup="dialog">Review and create</Button>
      <Button tone="quiet" onClick={() => setDraft(undefined)}>Clear form</Button>
    </div>
  </form>
    <ActionDialog kind="create" title="Create task" confirm="Create task" open={review} onOpenChange={setReview}
      impact={seen => <Preview seen={seen} task={request(seen, draft)} />}
      body={seen => problem(seen, draft) ? null : { kind: "create", task: request(seen, draft) }}
      onDone={outcome => {
        if (outcome.status !== "confirmed") return;
        setCreated(draft.title.trim());
        setDraft(undefined);
      }} />
  </>;
}

function Preview({ seen, task }: { seen: WorkspaceView; task: NewTask }) {
  const by = director(seen);
  const required = seen.tasks.filter(item => task.requires.includes(item.id)).map(item => `“${item.title}”`);
  return <div className="task-impact">
    <section><h3>What changes</h3><ul>
      <li>Creates “{task.title}” as revision 1{by && `, directed by ${by.name}, the primary orchestrator`}.</li>
      <li>It starts as “Not sent”. Nobody works on it until you send it to the builder and the builder accepts.</li>
      {task.resources.length > 0 && <li>While it runs it reserves: {task.resources.join(", ")}.</li>}
      {required.length > 0 && <li>Work cannot start before these are done: {required.join(", ")}.</li>}
    </ul></section>
    <section><h3>What does not change</h3><ul>
      <li>No agent is contacted. Nothing is sent.</li>
      <li>The service sets the required check from the kind of work. If the assignment needs your approval,
        it appears in Approvals.</li>
    </ul></section>
    <Facts rows={[
      ["Instruction", task.instruction], ["Kind of work", task.work],
      ["Priority", task.priority ?? "Not set"], ["Repository", task.repository ?? "Not set"],
      ["Milestone", task.milestone ?? "Not set"]
    ]} />
  </div>;
}
