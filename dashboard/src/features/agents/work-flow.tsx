import { useState } from "react";
import type { Agent, TaskView, WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Field } from "../../components/ui";
import { moveText } from "../../shared/asks";
import { elsewhere, filesApart, leftOut } from "../../shared/elsewhere";
import { isOpen } from "../../shared/format";
import { onOwn } from "../../shared/own";
import { useWorkspace } from "../../shared/workspace";
import { reportsHereAlone } from "../machines/sessions";
import type { FlowOf } from "./actions";
import {
  count, findAgent, handoffCaution, handoffTargets, handoffTasks, offeredWork, ownedWork, position, takeoverGate
} from "./model";
import { Gone, Outdated, WorkList } from "./parts";

// Stops new work for one agent. Its role, session and tasks stay as they are.
export function PauseFlow({ action, ...flow }: FlowOf<"pause">) {
  const { nameOf } = useWorkspace();
  const title = `${action.paused ? "Pause" : "Resume"} ${nameOf(action.agentId)}`;
  return <ActionDialog kind="pause" title={title} confirm={title} {...flow}
    impact={seen => {
      const agent = findAgent(seen, action.agentId);
      if (!agent) return <Gone />;
      if (!agent.session) return <p>{agent.name} has no working session, so there is nothing to pause.</p>;
      if (agent.session.paused === action.paused) {
        return <p>{agent.name} is already {action.paused ? "paused" : "taking work"}. Nothing would change.</p>;
      }
      // Pausing only takes authority away, so the service never refuses it as out of date.
      return <><PausePreview seen={seen} agent={agent} paused={action.paused} />
        {!action.paused && <Outdated seen={seen} />}</>;
    }}
    body={seen => {
      const session = findAgent(seen, action.agentId)?.session;
      return !session || session.paused === action.paused ? null
        : { kind: "pause", agentId: action.agentId, paused: action.paused, policyVersion: seen.policyVersion };
    }} />;
}

function PausePreview({ seen, agent, paused }: { seen: WorkspaceView; agent: Agent; paused: boolean }) {
  const work = ownedWork(seen, agent.id);
  const accepts = agent.primary && agent.role === "builder";
  if (!paused) {
    return <section className="agent-preview" aria-label="What changes">
      <p><strong>{agent.name} can take work again.</strong> Its working session still ends when it was
        set to end.</p>
      {!!seen.chains?.ended.length && <p>This also lets all agents go on whose messages a limit had stopped.</p>}
      <WorkList title={`${agent.name} can continue ${count(work.length, "open task")}`} tasks={work} />
    </section>;
  }
  return <section className="agent-preview" aria-label="What changes">
    <p><strong>{agent.name} takes no new work.</strong> {onOwn(seen, agent) ? "It cannot report either, because it is on another computer."
      : reportsHereAlone(seen, agent) ? "It can still report on tasks of this computer, but not on tasks of another computer of yours before you resume it."
        : "It can still report on the work it has."}</p>
    <ul>
      <li>Work that has not started waits until you resume {agent.name}.</li>
      {agent.role === "orchestrator" && <li>It creates and sends no tasks meanwhile. You still can.</li>}
      {agent.primary && <li>{agent.name} stays {position(agent.role, true)}. Nobody is promoted in its
        place{accepts && ", so offered work is not accepted meanwhile"}.</li>}
      <li>Its role, its working session and its tasks do not change.</li>
    </ul>
    <WorkList title={`${agent.name} keeps ${count(work.length, "open task")}`} tasks={work} />
    {accepts && <WorkList title="Offered work that waits" tasks={offeredWork(seen)} />}
  </section>;
}

// One task to one builder. The side that opened the dialog is fixed.
export function HandoffFlow({ action, ...flow }: FlowOf<"handoff">) {
  const { nameOf, ownerOf, view } = useWorkspace();
  const [taskId, setTaskId] = useState(action.taskId ?? "");
  const [targetId, setTargetId] = useState(action.targetId ?? "");
  // The title it was opened for, also after the task has left the view.
  const [fixed] = useState(() => view.tasks.find(task => task.id === action.taskId)?.title);
  const pick = (seen: WorkspaceView) => {
    const task = seen.tasks.find(item => item.id === taskId && isOpen(item) && item.owner !== null);
    const target = findAgent(seen, targetId);
    return { task, target: task && target && handoffTargets(seen, task).includes(target) ? target : undefined };
  };
  return <ActionDialog kind="handoff"
    title={fixed ? `Hand over “${fixed}”` : `Hand a task to ${nameOf(action.targetId)}`}
    confirm={targetId ? `Hand over to ${nameOf(targetId)}` : "Hand over"} {...flow}
    note={{ label: "What you checked before handing over", required: true, hint: "Recorded with the handoff." }}
    impact={seen => {
      const { task, target } = pick(seen);
      const given = findAgent(seen, action.targetId);
      if (action.targetId && !given) return <Gone />;
      if (!action.targetId && !task) {
        return <p className="callout" data-tone="warn">This task is closed, has no owner or is no longer in
          this view. Close this and look again.</p>;
      }
      const tasks = given ? handoffTasks(seen, given) : [];
      const targets = task ? handoffTargets(seen, task) : [];
      const able = given ? takeoverGate(seen, given) : null;
      if (able && !able.available) return <p className="callout" data-tone="warn">{able.reason}</p>;
      return <>
        {given
          ? tasks.length > 0
            ? <Field label="Task">
                <select value={task?.id ?? ""} onChange={event => setTaskId(event.target.value)}>
                  <option value="">Choose a task</option>
                  {tasks.map(item => <option key={item.id} value={item.id}>
                    {item.title} (now with {ownerOf(item.owner)})</option>)}
                </select></Field>
            : <p className="callout" data-tone="warn">No open task of another agent can go to {given.name}.</p>
          : targets.length > 0
            ? <Field label="New owner" hint={`Only a builder with an active working session can take it over.${leftOut(seen, task)}`}>
                <select value={target?.id ?? ""} onChange={event => setTargetId(event.target.value)}>
                  <option value="">Choose a builder</option>
                  {targets.map(item => <option key={item.id} value={item.id}>
                    {item.name}, {position(item.role, item.primary)}</option>)}
                </select></Field>
            : <p className="callout" data-tone="warn">No other builder with an active working session can
                take this task.{leftOut(seen, task)}</p>}
        {task && target && <HandoffPreview seen={seen} task={task} target={target} />}
        <Outdated seen={seen} policy={false} tasks={task ? [task.id] : []} />
      </>;
    }}
    body={(seen, { note }) => {
      const { task, target } = pick(seen);
      return !task || !target ? null
        : { kind: "handoff", taskId: task.id, taskVersion: task.version, target: target.id, evidence: note };
    }} />;
}

function HandoffPreview({ seen, task, target }: { seen: WorkspaceView; task: TaskView; target: Agent }) {
  const { ownerOf } = useWorkspace();
  const place = elsewhere(seen, target);
  const caution = handoffCaution(seen, task);
  const rest = ownedWork(seen, task.owner!).filter(item => item.id !== task.id);
  return <section className="agent-preview" aria-label="What changes">
    <p><strong>“{task.title}” moves from {ownerOf(task.owner)} to {target.name}.</strong></p>
    <ul>
      <li>{target.name} must take on the current version before work continues.</li>
      <li>A work approval given earlier ends. {moveText(seen, task, target)}</li>
      <li>Nothing else moves.</li>
      {place !== null && <li>{target.name} works on {place}. {filesApart(place)}</li>}
    </ul>
    {caution && <p className="callout" data-tone="warn">{caution}</p>}
    <WorkList title={`${ownerOf(task.owner)} keeps ${count(rest.length, "other open task")}`} tasks={rest} />
  </section>;
}
