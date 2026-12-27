import { useEffect, useId, useRef, useState } from "react";
import { ActionDialog } from "../../components/action-dialog";
import { Button, Facts, Field, TaskChip } from "../../components/ui";
import { workKinds, type Capability, type Intent, type NewTask, type TaskView, type Work, type WorkspaceView } from "../../contracts";
import { asWritten, plainText } from "../../shared/plain-text";
import { hasMark } from "../../shared/secret";
import { runs } from "../../shared/session-end";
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
// What was sent and which tasks existed before, to find the task that the service created.
type Sent = { draft: Draft; before: string[] };
// The one create that was sent and has no known result. It holds its own
// operation, so it can be repeated also after its notice is gone.
type Pending = Sent & { intent: Intent };
const isResult = (task: TaskView, { draft, before }: Sent) => {
  const { title, instruction } = asWritten(task);
  return !before.includes(task.id) && task.revision === 1 && title === draft.title.trim() &&
    instruction === draft.instruction.trim() && task.work === draft.work;
};

// The bounds of the service, so a mistake shows before the request is sent.
const resourceName = /^[a-z0-9][a-z0-9._-]{0,47}$/;
const most = 8;

const director = (view: WorkspaceView) => view.agents.find(agent => agent.role === "orchestrator" &&
  agent.primary && !!agent.session && runs(agent.session.expires, view.now));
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
  const { view, can, selection, select, outcomeOf, retry, busy, connection } = useWorkspace();
  const [draft, setDraft] = useDraft<Draft>("tasks.new", empty);
  const [review, setReview] = useState(false);
  // The view that the review shows and the request is built from.
  const [seen, setSeen] = useState(view);
  const [refused, setRefused] = useState<string>();
  const [created, setCreated] = useState<Sent>();
  // Kept with the drafts from the moment of sending, so neither closing the
  // dialog nor leaving the section allows a second create. A reset clears it.
  const [pending, setPending] = useDraft<Pending | undefined>("tasks.new.pending", undefined);
  const waiting = !!pending && busy > 0;
  const latest = useRef(draft);
  latest.current = draft;
  const lists = useId();
  const set = (next: Partial<Draft>) => {
    // Work on another task has begun, so a late result must not close the form.
    setCreated(undefined);
    setRefused(undefined);
    setDraft({ ...draft, ...next });
  };
  const allowed = can("create");
  const wrong = problem(view, draft);
  const gate: Capability | undefined = waiting ? { available: false, reason: "Wait for the answer to this request." }
    : pending ? connection.state === "online" ? undefined
      : { available: false, reason: "Reconnect to the workspace service first." }
    : !allowed.available ? allowed : wrong ? { available: false, reason: wrong } : undefined;
  // The browser shows a suggestion as it is, so one that holds hidden characters is left out.
  const names = (key: "repository" | "milestone") => [...new Set(view.tasks.map(task => asWritten(task)[key])
    .filter((name): name is string => name !== null && plainText(name) === name && !(view.remote && hasMark(name))))].sort();

  useEffect(() => {
    if (created === undefined) return;
    const found = view.tasks.filter(task => isResult(task, created));
    if (!found.length) return;
    // Two equal tasks appeared at once. Selecting one would be a guess.
    const only = found.length === 1 ? found[0]!.id : null;
    // Close only once the detail of the new task is drawn, so it can take the focus.
    if (only !== null && selection.task !== only) return select({ task: only });
    setCreated(undefined);
    onClose?.();
    if (only === null) return;
    // The closing dialog hands focus back one tick later. Go to the new task after that.
    setTimeout(() => setTimeout(() => document.getElementById(detailId)?.focus()));
  }, [view, created, selection.task]);

  // The workspace mints a new operation for every submit. retry sends exactly
  // this one, so the first send and every repeat share one identity.
  const send = (intent: Intent) => void retry({ id: intent.operationId, tone: "unknown",
    title: "No answer. It may have happened.", text: "", intent });
  function create() {
    if (pending || !allowed.available || problem(seen, draft)) return;
    const intent: Intent = { kind: "create", task: request(seen, draft),
      operationId: crypto.randomUUID(), expectedVersion: view.version };
    setPending({ draft, before: seen.tasks.map(task => task.id), intent });
    setReview(false);
    send(intent);
  }
  // The answer can come from here or from a retry in the notice.
  useEffect(() => {
    if (!pending) return;
    // Not from the notice, which may have been dismissed or replaced meanwhile.
    const answer = outcomeOf(pending.intent.operationId);
    if (!answer) return;
    setPending(undefined);
    if (answer.status === "denied") return setRefused(answer.message);
    // Text written since then belongs to another task.
    if (latest.current !== pending.draft) return;
    setCreated(pending);
    setDraft(undefined);
  }, [outcomeOf, pending]);

  // The dialog stays outside the form, so its own submit never reaches this one.
  return <><form id={newTaskId} className="task-new" aria-label="New task" onSubmit={event => {
    event.preventDefault();
    if (waiting) return;
    if (pending) return send(pending.intent);
    setCreated(undefined);
    setRefused(undefined);
    setSeen(view);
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
      <datalist id={`${lists}r`}>{names("repository").map(name =>
        <option key={name} value={name} />)}</datalist>
      <datalist id={`${lists}m`}>{names("milestone").map(name =>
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
    {refused !== undefined && <div className="callout" data-tone="danger" role="alert">
      <strong>Not done.</strong> {refused}</div>}
    {pending ? <div className="callout" data-tone="unknown" role="status">
      <strong>{waiting ? "Waiting for the answer about" : "No answer yet about"} “{plainText(pending.draft.title.trim())}”.</strong>
      {" "}It may already exist. Check the list first.
      {" "}Retrying repeats the same request, so it cannot create a second task. Clear the form to give up on the
      {" "}answer and describe another task.</div>
      : wrong && <p className="text-muted" role="status">{wrong}</p>}
    <div className="task-actions">
      {/* One button for both, so closing the dialog returns the keyboard here. */}
      <Button type="submit" tone="primary" gate={gate} formNoValidate={!!pending}
        aria-haspopup={pending ? undefined : "dialog"}>
        {waiting ? "Waiting for confirmation" : pending ? "Retry same request" : "Review and create"}</Button>
      <Button tone="quiet" onClick={() => {
        setCreated(undefined);
        setRefused(undefined);
        setPending(undefined);
        setDraft(undefined);
      }}>Clear form</Button>
    </div>
  </form>
    {/* Takes the confirmed submit before the dialog sends it under an operation that this form cannot know. */}
    <div className="contents" onSubmitCapture={event => {
      event.preventDefault();
      event.stopPropagation();
      create();
    }}>
      <ActionDialog kind="create" title="Create task" confirm="Create task" open={review} onOpenChange={setReview}
        impact={() => <Preview seen={seen} task={request(seen, draft)} />}
        body={() => problem(seen, draft) ? null : { kind: "create", task: request(seen, draft) }} />
    </div>
  </>;
}

function Preview({ seen, task }: { seen: WorkspaceView; task: NewTask }) {
  const by = director(seen);
  const required = seen.tasks.filter(item => task.requires.includes(item.id)).map(item => `“${item.title}”`);
  return <div className="task-impact">
    <section><h3>What changes</h3><ul>
      <li>Creates “{plainText(task.title)}” as revision 1{by && `, directed by ${by.name}, the primary orchestrator`}.</li>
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
      ["Instruction", plainText(task.instruction)], ["Kind of work", task.work],
      ["Priority", task.priority ?? "Not set"], ["Repository", plainText(task.repository ?? "Not set")],
      ["Milestone", plainText(task.milestone ?? "Not set")]
    ]} />
  </div>;
}
