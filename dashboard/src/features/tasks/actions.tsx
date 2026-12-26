import { Ellipsis } from "lucide-react";
import { useCallback, useId, useState, type ReactNode } from "react";
import type { IntentBody, TaskView, WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Menu } from "../../components/menu";
import { Button, Field } from "../../components/ui";
import { moveText } from "../../shared/asks";
import { elsewhere, filesApart, leftOut, notKnown, ownerChecks, taskBar, unsure } from "../../shared/elsewhere";
import { agentStatus, hasCutMark, isCut, taskStatus } from "../../shared/format";
import { hasMark } from "../../shared/secret";
import { asWritten } from "../../shared/plain-text";
import { useDraft, useWorkspace } from "../../shared/workspace";
import {
  actionLabel, agentLine, checkText, dependents, findAgent, findTask, handoffTargets, likely, offered, offers,
  phaseLabel, reconcileChoices, waitingOn, type ReconcileOutcome, type TaskAction
} from "./model";
import { returnToTask, type Home } from "./parts";

// From afar a likely secret can stand in a text as a mark. The mark must not take its place.
const isMasked = (view: WorkspaceView, text: string | null) => !!view.remote && hasMark(text);

type Start = (taskId: string, action: TaskAction) => void;
type Inputs = {
  instruction: string; setInstruction(next: string): void;
  outcome: ReconcileOutcome | null; setOutcome(next: ReconcileOutcome): void;
  closeAs: "failed" | "superseded" | null; setCloseAs(next: "failed" | "superseded"): void;
  target: string; setTarget(next: string): void;
};

// One dialog per list, so it stays open when its card moves to another column.
export function useTaskActions(home: Home): { start: Start; dialog: ReactNode } {
  const [current, setCurrent] = useState<{ taskId: string; action: TaskAction; run: number }>();
  const [open, setOpen] = useState(false);
  const start = useCallback<Start>((taskId, action) => {
    setCurrent(old => ({ taskId, action, run: (old?.run ?? 0) + 1 }));
    setOpen(true);
  }, []);
  return { start, dialog: current && <TaskActionDialog key={current.run} taskId={current.taskId}
    action={current.action} home={home} open={open} onOpenChange={setOpen} /> };
}

function useOffered(task: TaskView) {
  const { can, may } = useWorkspace();
  return (action: TaskAction) => { const body = likely(task, action); return body ? may(body) : can(action); };
}

// Every action that fits the task now. Unavailable ones stay and say why.
export function TaskActions({ task }: { task: TaskView }) {
  const { view } = useWorkspace();
  const able = useOffered(task);
  const { start, dialog } = useTaskActions("detail");
  const list = offers(view, task, able);
  // The dialog outlives the buttons, so a lost answer stays readable after the task closed.
  return <>
    {list.length > 0 && <div className="task-actions" role="group" aria-label={`Actions for ${task.title}`}>
      {list.map(offer => <Button key={offer.action} tone={offer.tone} gate={offer.gate} aria-haspopup="dialog"
        onClick={() => start(task.id, offer.action)}>{offer.label}</Button>)}</div>}
    {dialog}
  </>;
}

// The same actions for a card or a row. The caller renders the dialog once.
export function TaskMenu({ task, start }: { task: TaskView; start: Start }) {
  const { view } = useWorkspace();
  const able = useOffered(task);
  const list = offers(view, task, able);
  if (!list.length) return null;
  return <Menu label={`Actions for ${task.title}`} trigger={<Ellipsis aria-hidden="true" size={16} />}
    items={list.map(offer => ({ label: offer.label, gate: offer.gate, danger: offer.tone === "danger",
      onSelect: () => start(task.id, offer.action) }))} />;
}

const notes: Partial<Record<TaskAction, { label: string; required: true; hint?: string }>> = {
  verify: { label: "What you checked", required: true, hint: "Recorded as the evidence for this result." },
  resolve: { label: "What you decided and why", required: true },
  reconcile: { label: "Evidence: what you found and where", required: true,
    hint: "For example the output folder, a log line or the agent's own answer." },
  handoff: { label: "Why you hand it over", required: true },
  retire: { label: "Why it is closed", required: true }
};

function TaskActionDialog({ taskId, action, home, open, onOpenChange }: {
  taskId: string; action: TaskAction; home: Home; open: boolean; onOpenChange(open: boolean): void;
}) {
  const { view } = useWorkspace();
  const task = findTask(view, taskId);
  // Kept per task, so a long correction survives a closed dialog.
  const [instruction, setInstruction] = useDraft(`tasks.correct.${taskId}`,
    task && !isCut(task.instruction) && !isMasked(view, task.instruction) ? asWritten(task).instruction : "");
  const [outcome, setOutcome] = useState<ReconcileOutcome | null>(null);
  const [closeAs, setCloseAs] = useState<"failed" | "superseded" | null>(null);
  const [target, setTarget] = useState("");
  const inputs: Inputs = { instruction, setInstruction, outcome, setOutcome, closeAs, setCloseAs, target, setTarget };
  const label = task ? actionLabel(task, action) : "Task";
  // The action must still fit the task that the operator is looking at.
  const fits = (seen: WorkspaceView) => {
    const found = findTask(seen, taskId);
    return found && offered(found).includes(action) ? found : undefined;
  };
  return <ActionDialog kind={action} open={open} onOpenChange={onOpenChange}
    title={task ? `${label} · ${task.title}` : label} confirm={label}
    tone={action === "cancel" || action === "interrupt" || action === "retire" ? "danger" : "primary"}
    note={notes[action]}
    impact={seen => {
      const found = fits(seen);
      if (found) return <Impact action={action} task={found} seen={seen} inputs={inputs} />;
      const now = findTask(seen, taskId);
      return <p className="callout" data-tone="warn">{now
        ? `This no longer fits the task. It is now “${taskStatus(now).label}”. Keep it as is and look at the task again.`
        : "This task is not in the current view any more. Keep it as is."}</p>;
    }}
    body={(seen, values) => {
      const found = fits(seen);
      return found ? intent(action, found, seen, values.note, inputs) : null;
    }}
    onDone={result => {
      if (result.status !== "confirmed") return;
      if (action === "correct") setInstruction(undefined);
      returnToTask(taskId, home);
    }} />;
}

// A choice that is no longer listed after a review of the latest state counts as not made.
function intent(action: TaskAction, task: TaskView, seen: WorkspaceView, evidence: string,
  inputs: Inputs): IntentBody | null {
  const at = { taskId: task.id, taskVersion: task.version };
  switch (action) {
    case "deliver": case "cancel": case "interrupt": return { kind: action, ...at };
    case "verify": case "resolve": return { kind: action, evidence, ...at };
    case "correct": {
      const instruction = inputs.instruction.trim();
      return instruction && instruction !== asWritten(task).instruction && !hasCutMark(instruction) && !isMasked(seen, instruction) ? { kind: action, instruction, ...at } : null;
    }
    case "reconcile": {
      const found = reconcileChoices(task, "").find(choice => choice.outcome === inputs.outcome);
      return found ? { kind: action, evidence, outcome: found.outcome, ...at } : null;
    }
    case "handoff": {
      const next = handoffTargets(seen, task).find(agent => agent.id === inputs.target);
      return next ? { kind: action, target: next.id, evidence, ...at } : null;
    }
    case "retire": return inputs.closeAs && { kind: action, outcome: inputs.closeAs, evidence, ...at };
  }
}

function Choices<T extends string>({ legend, value, onChange, items }: {
  legend: string; value: T | null; onChange(next: T): void;
  items: { value: T; label: string; effect: string }[];
}) {
  const name = useId();
  return <fieldset className="task-choices">
    <legend>{legend}</legend>
    {items.map(item => <label key={item.value} className="task-choice">
      <input type="radio" name={name} value={item.value} checked={value === item.value}
        onChange={() => onChange(item.value)} />
      <span><strong>{item.label}</strong><small>{item.effect}</small></span>
    </label>)}
  </fieldset>;
}

const Quote = ({ label, children }: { label: string; children: ReactNode }) =>
  <div className="task-quote"><span>{label}</span><p>{children}</p></div>;

// What will and will not change, from the task as it was when the dialog opened.
function Impact({ action, task, seen, inputs }: {
  action: TaskAction; task: TaskView; seen: WorkspaceView; inputs: Inputs;
}) {
  const { ownerOf } = useWorkspace();
  const title = `“${task.title}”`;
  const owner = task.owner === null ? "the owner" : ownerOf(task.owner);
  const active = task.activeRevision;
  const titles = (tasks: TaskView[]) => tasks.map(item => `“${item.title}”`).join(", ");
  const held = dependents(seen, task);
  const reserved = task.resources.length ? task.resources.join(", ") : null;
  const will: ReactNode[] = [];
  const wont: ReactNode[] = [];
  let extra: ReactNode = null;

  switch (action) {
    case "deliver": {
      const builder = seen.agents.find(agent => agent.role === "builder" && agent.primary);
      const waiting = waitingOn(seen, task).map(id => findTask(seen, id)?.title ?? id);
      will.push(builder ? `Offers ${title}, revision ${task.revision}, to ${builder.name}, the primary builder.`
        : `Offers ${title}, revision ${task.revision}, to the primary builder. No primary builder is in this view, so nobody may take it yet.`);
      const place = builder ? elsewhere(seen, builder) : null;
      const bar = builder && place !== null && taskBar(seen, builder, task);
      if (builder && bar) {
        will.push(`${builder.name} joined on ${place}. ${bar} This one stays offered until ${bar === ownerChecks ? "you make a builder on this computer primary" : "then, or until you make another builder primary"}.`);
      } else if (builder && builder.state !== "waiting" && builder.state !== "working") {
        will.push(`${builder.name} is “${agentStatus(builder).label}” now and may not answer soon.`);
      }
      if (builder && place !== null && !bar) will.push(`${builder.name} works on ${place}. ${filesApart(place)}`);
      if (builder && unsure(seen, builder)) will.push(notKnown);
      will.push("The task shows “Offered” until the builder accepts it. Delivery alone is not acceptance.");
      wont.push("No work starts. The builder accepts first, and work that needs approval asks you again.");
      if (waiting.length) wont.push(`Work also waits for: ${waiting.join(", ")}.`);
      wont.push(`The instruction and revision ${task.revision} stay as they are.`);
      break;
    }
    case "correct":
      will.push(`Replaces the instruction of revision ${task.revision} with revision ${task.revision + 1}. The earlier instruction no longer counts.`);
      will.push(task.owner !== null
        ? `${owner} must acknowledge revision ${task.revision + 1} before any work continues. Until then the task shows “Changed, awaiting owner”.`
        : task.phase === "delivered" ? "Nobody accepted it yet. The offer is withdrawn and the task goes back to “Not sent”. Send it again."
        : "Nobody owns it yet. It stays “Not sent”.");
      if (active !== null) will.push(`Revision ${active} is still active and may have effects. You must reconcile its outcome before ${owner} can take on revision ${task.revision + 1}.`);
      if (task.report !== null) will.push("The reported result is cleared, because it answered the earlier instruction.");
      will.push("Approvals already given for this task are asked again.");
      if (task.hold) wont.push(`The hold “${taskStatus(task).label}” stays. Resolve it separately.`);
      wont.push("Owner, prerequisites and reserved resources stay the same.");
      wont.push("Nothing that an agent already did is undone.");
      extra = <>
        <Quote label={`Current instruction, revision ${task.revision}`}>{task.instruction}</Quote>
        {task.alternative !== null && <><Quote label="Competing instruction">{task.alternative}</Quote>
          <Button gate={isCut(task.alternative) ? { available: false,
            reason: "The competing text is not complete here, because it is too long for this view. Write the full instruction." }
            : isMasked(seen, task.alternative) ? { available: false, reason: "The competing text is partly hidden from a remote browser. Write the whole instruction, or choose it at the machine." }
            : undefined} onClick={() => inputs.setInstruction(asWritten(task).alternative ?? "")}>Use the competing text</Button></>}
        {isCut(task.instruction) && <p className="callout" data-tone="warn">The current instruction is longer than this
          view can show, so it is not copied below. Write the full new instruction.</p>}
        {isMasked(seen, task.instruction) && <p className="callout" data-tone="warn">The current instruction is partly hidden here, so it is not
          copied below. Write the whole instruction, or correct it at the machine.</p>}
        <Field label={`New instruction, revision ${task.revision + 1}`}
          hint="Change the text to create the new revision. Up to 240 characters.">
          <textarea rows={4} maxLength={240} required value={inputs.instruction}
            onChange={event => inputs.setInstruction(event.target.value)} /></Field>
        {hasCutMark(inputs.instruction) && <p className="callout" data-tone="danger" role="alert">This text was cut to fit
          the view. Remove the whole mark at the cut and write what is missing.</p>}
        {isMasked(seen, inputs.instruction) && <p className="callout" data-tone="danger" role="alert">This text has the mark of a hidden part. Remove
          the mark and write what belongs there, or correct the task at the machine.</p>}
      </>;
      break;
    case "cancel":
      if (active === null) {
        will.push(`Closes ${title} as cancelled. It cannot be reopened.`);
        if (held.length) will.push(`These tasks require it and can then never start: ${titles(held)}.`);
        wont.push("No attempt is active, so nothing is left running.");
        wont.push("Its history stays readable.");
      } else {
        will.push(`Asks ${owner} to stop revision ${active}. The task shows “Stopping”.`);
        will.push(`It closes only after you reconcile what happened to revision ${active}.`);
        wont.push("It does not confirm that the work stopped. The agent may already have changed something.");
        if (reserved) wont.push(`Reserved resources stay in use until then: ${reserved}.`);
      }
      break;
    case "interrupt":
      will.push(`Stops waiting for ${owner} on revision ${active}. The outcome of ${title} becomes unknown.`);
      will.push("Nothing can be retried until you reconcile the outcome with evidence.");
      wont.push("It does not undo what the agent already did.");
      if (reserved) wont.push(`Reserved resources stay in use until then: ${reserved}.`);
      break;
    case "verify":
      will.push(`Closes ${title} as done. It cannot be reopened.`);
      will.push(`Records your evidence as the check of revision ${task.revision}.`);
      if (held.length) will.push(`Tasks that wait for it may then start: ${titles(held)}.`);
      wont.push("It does not repeat or test the work. You confirm that you checked the reported result yourself.");
      extra = <>
        <Quote label={`Result reported by ${owner}`}>{task.report ?? "No result was reported."}</Quote>
        <p className="text-muted">{checkText[task.check]}</p>
      </>;
      break;
    case "resolve":
      will.push(`Removes the hold “${taskStatus(task).label}”. ${title} continues from “${phaseLabel(task.phase)}”.`);
      if (task.hold === "conflict") {
        will.push(`The current instruction, revision ${task.revision}, stands.`);
        if (task.alternative !== null) will.push("The competing instruction is dropped.");
        wont.push("It does not change the instruction. To use the competing text, keep this as is and change the instruction first.");
        extra = <>
          <Quote label={`Stands: current instruction, revision ${task.revision}`}>{task.instruction}</Quote>
          {task.alternative !== null && <Quote label="Dropped: competing instruction">{task.alternative}</Quote>}
        </>;
      } else {
        wont.push("It does not remove the cause. Check first that the reason below no longer applies.");
        wont.push("Approvals that the task still needs are asked as usual.");
        extra = <Quote label="Why it is on hold">{task.evidence ?? "No reason was recorded."}</Quote>;
      }
      break;
    case "reconcile":
      will.push(`Records what happened to revision ${active} of ${title}, together with your evidence.`);
      will.push("What follows depends on what you found. Each choice below says where it leads.");
      wont.push("It does not retry anything by itself.");
      wont.push("It does not undo effects that already happened.");
      extra = <Choices legend="What did you find?" value={inputs.outcome} onChange={inputs.setOutcome}
        items={reconcileChoices(task, owner).map(choice => ({ value: choice.outcome, ...choice }))} />;
      break;
    case "handoff": {
      const targets = handoffTargets(seen, task);
      const next = findAgent(seen, inputs.target);
      will.push(`Moves ${title} from ${owner} to ${next?.name ?? "the builder you choose"}.`);
      will.push("The new owner must acknowledge it before work continues. Until then the task shows “Changed, awaiting owner”.");
      const asking = next && moveText(seen, task, next);
      if (asking) will.push(asking);
      will.push("An approval for the work that you gave earlier ends.");
      const there = next ? elsewhere(seen, next) : null;
      if (next && there !== null) will.push(`${next.name} works on ${there}. ${filesApart(there)}`);
      wont.push(`Instruction, revision ${task.revision}, prerequisites and reserved resources stay the same.`);
      wont.push(`${owner} keeps its role and its other tasks.`);
      extra = <Field label="New owner" hint={"Builders with a working session, other than the owner and the directing agent." + leftOut(seen, task)}>
        <select required value={inputs.target} onChange={event => inputs.setTarget(event.target.value)}>
          <option value="">Choose a builder</option>
          {targets.map(agent => <option key={agent.id} value={agent.id}>{agentLine(seen, agent)}</option>)}
        </select></Field>;
      break;
    }
    case "retire":
      will.push(`Closes ${title}${inputs.closeAs ? ` as ${inputs.closeAs === "failed" ? "failed" : "replaced"}` : ""}. It cannot be reopened.`);
      if (held.length) will.push(`These tasks require it and can then never start: ${titles(held)}.`);
      wont.push("Nobody is asked to stop, because no attempt is active.");
      wont.push("Its history stays readable.");
      extra = <Choices legend="Close as" value={inputs.closeAs} onChange={inputs.setCloseAs} items={[
        { value: "failed", label: "Failed", effect: "The work was tried and did not succeed." },
        { value: "superseded", label: "Replaced", effect: "It is no longer needed, or it was done another way." }
      ]} />;
      break;
  }
  return <div className="task-impact">
    <section><h3>What changes</h3><ul>{will.map((line, index) => <li key={index}>{line}</li>)}</ul></section>
    <section><h3>What does not change</h3><ul>{wont.map((line, index) => <li key={index}>{line}</li>)}</ul></section>
    {extra}
  </div>;
}
