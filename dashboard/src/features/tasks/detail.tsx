import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Empty, Facts, TaskChip, Unknown } from "../../components/ui";
import type { TaskView } from "../../contracts";
import { askedBefore } from "../../shared/asks";
import { ago, isOpen, span, type Tone } from "../../shared/format";
import { elsewhere, filesApart, ownerChecks, taskBar } from "../../shared/elsewhere";
import { runs } from "../../shared/session-end";
import { useWorkspace } from "../../shared/workspace";
import { TaskActions } from "./actions";
import { checkText, findAgent, findTask, pendingText, waitingOn } from "./model";
import { detailId, TaskProgress, useCloseTask, useOpenTask } from "./parts";

type Note = { tone: Tone; title: string; text: string; reason?: string | null };

// Why the task is where it is and what has to happen next, worst first.
// Evidence is quoted only where the step that led here always records it.
function notes(asOf: number, task: TaskView, owner: string): Note[] {
  const list: Note[] = [];
  const reason = task.evidence;
  const active = task.activeRevision;
  // A closed task keeps its last hold. Nothing waits for it any more.
  const hold = isOpen(task) ? task.hold : null;
  if (hold === "conflict") list.push({ tone: "danger", title: "Conflicting instructions", reason,
    text: "No work can start until you decide which instruction stands and resolve the hold." });
  if (hold === "blocked") list.push({ tone: "danger", title: "Blocked", reason,
    text: "No work can start until you resolve the hold." });
  if (hold === "partial") list.push({ tone: "unknown", title: "Partly done", reason,
    text: `Revision ${active} left some effects. Reconcile the rest before anything is retried.` });
  if (task.phase === "uncertain" && hold !== "partial") list.push({ tone: "unknown", title: "Outcome unknown",
    text: `Revision ${active} may or may not have taken effect. Reconcile the outcome with evidence before any retry.` });
  if (task.phase === "cancelling") list.push({ tone: "warn", title: "Stopping",
    text: `${owner} was asked to stop revision ${active}. The task closes after you reconcile what happened.` });
  if (task.phase === "correction") list.push(active === null
    ? { tone: "warn", title: "Changed, awaiting acknowledgment",
        text: `${owner} has not acknowledged revision ${task.revision} yet. No work continues before that.` }
    : { tone: "warn", title: "Changed while an earlier revision was active",
        text: `Revision ${active} may still have effects. Reconcile its outcome first. Then ${owner} must acknowledge revision ${task.revision}.` });
  if (task.phase === "superseded") list.push({ tone: "neutral", title: "Replaced", reason,
    text: "This task is closed. Nothing runs under it." });
  if (task.phase === "failed") list.push({ tone: "danger", title: "Failed", reason, text: "This task is closed." });
  if (task.phase === "cancelled") list.push({ tone: "neutral", title: "Cancelled", text: "This task is closed." });
  if (task.phase === "completed") list.push({ tone: "ok", title: "Done", text: "The result was checked. This task is closed." });
  if (task.overdue) list.push({ tone: "warn", title: "Overdue",
    text: `Nothing changed for ${span(asOf - task.changedAt)}.` });
  return list;
}

function Pending({ task }: { task: TaskView }) {
  const { view, go } = useWorkspace();
  if (!task.pending) return null;
  const approval = view.approvals.find(item => item.taskId === task.id);
  const before = askedBefore(view, task);
  const stopped = [task.origin, task.owner].map(id => findAgent(view, id))
    .find(agent => agent && (!agent.session || !runs(agent.session.expires, view.now)));
  return <div className="callout" data-tone="warn">
    <strong>{pendingText[task.pending]}.</strong>{" "}
    {task.pending === "profile_required" ? "No spending or upload profile is set up, so this work cannot start."
      : task.pending === "inactive_grant"
        ? <>Work waits until that agent has a working session again.{" "}
            {stopped && <button type="button" className="task-link"
              onClick={() => go("Agents", { agent: stopped.id })}>Open {stopped.name} in Agents</button>}</>
      : approval ? <>{approval.action}.{" "}<button type="button" className="task-link"
          onClick={() => go("Approvals", { approval: approval.id })}>Open the approval</button></>
      : "The request is not in this view."}{before && ` ${before}`}
  </div>;
}

function Prerequisites({ task }: { task: TaskView }) {
  const { view } = useWorkspace();
  const open = useOpenTask();
  if (!task.requires.length) return <p className="text-muted">None</p>;
  return <ul className="task-requires">{task.requires.map(id => {
    const required = findTask(view, id);
    return <li key={id}>{required
      ? <><button type="button" className="task-link" onClick={() => open(id)}>{required.title}</button>
          <TaskChip task={required} /></>
      : <><span>{id}</span><Unknown>Not in this view</Unknown></>}</li>;
  })}</ul>;
}

const Block = ({ title, children }: { title: string; children: ReactNode }) =>
  <section className="task-block"><h3>{title}</h3>{children}</section>;

// Everything about the selected task, with the actions that fit it now.
export function TaskDetail() {
  const { view, asOf, selection, nameOf, ownerOf, go } = useWorkspace();
  const close = useCloseTask();
  const id = selection.task;
  if (id === null) return null;
  const task = findTask(view, id);
  const frame = (label: string, body: ReactNode) =>
    <section id={detailId} tabIndex={-1} className="task-detail" aria-label={label}>{body}</section>;
  if (!task) {
    return frame("Selected task", <>
      <header className="task-detail-head"><h2>Task not in this view</h2>
        <Button tone="quiet" aria-label="Close task detail" onClick={() => close(id)}>
          <X aria-hidden="true" size={16} /></Button></header>
      <Empty>The selected task is not part of the current view.
        {view.omitted.tasks > 0 && ` It may be one of ${view.omitted.tasks} older tasks that are left out.`}
        {" "}History has every task.</Empty>
      <Button onClick={() => go("History")}>Open History</Button>
    </>);
  }
  const owner = task.owner === null ? "The owner" : ownerOf(task.owner);
  const machine = view.machines.find(item => item.id === findAgent(view, task.owner)?.machine);
  const worker = findAgent(view, task.owner);
  const place = worker && isOpen(task) ? elsewhere(view, worker) : null;
  const primary = task.owner === null && isOpen(task) ? view.agents.find(agent => agent.role === "builder" && agent.primary) : undefined;
  const untaken = !!primary && taskBar(view, primary, task) === ownerChecks;
  const waiting = isOpen(task) ? waitingOn(view, task) : [];
  const active = task.activeRevision;
  const person = (agent: string | null, missing: string) => agent === null ? <Unknown>{missing}</Unknown>
    : <button type="button" className="task-link" onClick={() => go("Agents", { agent })}>{agent === task.owner ? ownerOf(agent) : nameOf(agent)}</button>;
  return frame(`Task: ${task.title}`, <>
    <header className="task-detail-head">
      <div><h2>{task.title}</h2>
        <p className="task-detail-sub"><TaskChip task={task} /><span>{task.id}</span><span>{task.work} work</span></p></div>
      <Button tone="quiet" aria-label="Close task detail" onClick={() => close(task.id)}>
        <X aria-hidden="true" size={16} /></Button>
    </header>
    {notes(asOf, task, owner).map(note => <div key={note.title} className="callout" data-tone={note.tone}>
      <strong>{note.title}.</strong> {note.text}
      {note.reason && <p className="task-reason">Recorded reason: {note.reason}</p>}</div>)}
    {untaken && <div className="callout" data-tone="warn"><strong>The primary builder cannot take it.</strong> {ownerChecks}</div>}
    <Pending task={task} />
    {waiting.length > 0 && active === null && <div className="callout">
      <strong>Waits for {waiting.length === 1 ? "a prerequisite" : `${waiting.length} prerequisites`}.</strong>
      {" "}Work cannot start before every prerequisite is done.</div>}
    <TaskActions task={task} />
    <Block title={`Instruction · revision ${task.revision}`}>
      <p className="task-text">{task.instruction}</p>
      {task.alternative !== null && <><h4>Competing instruction</h4>
        <p className="task-text" data-tone="danger">{task.alternative}</p></>}
    </Block>
    <Facts rows={[
      ["Revision", active === null ? `Revision ${task.revision}. No attempt is active.`
        : active === task.revision ? `Revision ${task.revision}. This attempt is active and may have effects.`
        : `Revision ${task.revision} is current. Revision ${active} is still active and may have effects.`],
      ["Owner", person(task.owner, "No owner yet")],
      ["Directed by", person(task.origin, "Not reported")],
      ["Machine", task.owner === null ? <span className="text-muted">No owner yet</span>
        : machine?.name ?? <Unknown />],
      ["Progress", <TaskProgress task={task} />],
      ["Required check", checkText[task.check]],
      ["Priority", task.priority ?? <Unknown>Not set</Unknown>],
      ["Repository", task.repository ?? <Unknown>Not set</Unknown>],
      ["Milestone", task.milestone ?? <Unknown>Not set</Unknown>],
      ["Changed", `${ago(view, task.changedAt)}, version ${task.version}`]
    ]} />
    <Block title="Prerequisites"><Prerequisites task={task} /></Block>
    <Block title="Reserved resources">{task.resources.length
      ? <ul className="task-resources">{task.resources.map(name => <li key={name}><code>{name}</code></li>)}</ul>
      : <p className="text-muted">None</p>}
      {place !== null && <p className="text-muted">{filesApart(place)}</p>}</Block>
    <Block title="Reported result">{task.report === null
      ? <Unknown>No result reported for revision {task.revision}</Unknown>
      : <p className="task-text">{task.report}</p>}</Block>
    <Block title="Latest evidence">{task.evidence === null ? <Unknown>None recorded</Unknown>
      : <p className="task-text">{task.evidence}</p>}</Block>
    {view.omitted.tasks > 0 && <p className="text-muted">{view.omitted.tasks} older {view.omitted.tasks === 1
      ? "task is" : "tasks are"} left out of this view, so a prerequisite can be missing here.</p>}
  </>);
}
