import { useState } from "react";
import { roles, type Agent, type Role, type TaskView, type WorkspaceView } from "../../contracts";
import { ActionDialog } from "../../components/action-dialog";
import { Field, TaskChip } from "../../components/ui";
import { useWorkspace } from "../../shared/workspace";
import type { FlowOf } from "./actions";
import {
  capital, count, findAgent, handoffCaution, offeredWork, position, promotion, replacements, roleImpact,
  transferable
} from "./model";
import { Expiring, Gone, MessageLine, Outdated, TierLine, WorkList } from "./parts";

// Changes only the assignment. Accepted and directed work stays where it is,
// and a position that becomes empty stays empty until the operator fills it.
export function RoleFlow({ action, ...flow }: FlowOf<"role">) {
  const { nameOf } = useWorkspace();
  const [role, setRole] = useState(action.role);
  const [primary, setPrimary] = useState(action.primary);
  const name = nameOf(action.agentId);
  return <ActionDialog kind="role" title={`Change the role of ${name}`}
    confirm={`Make ${name} ${position(role, primary)}`} {...flow}
    impact={seen => {
      const agent = findAgent(seen, action.agentId);
      if (!agent) return <Gone />;
      return <>
        <div className="agent-fields">
          <Field label="Role">
            <select value={role} onChange={event => setRole(event.target.value as Role)}>
              {roles.map(item => <option key={item} value={item}>{capital(item)}</option>)}
            </select></Field>
          <Field label="Position">
            <select value={primary ? "primary" : "supporting"}
              onChange={event => setPrimary(event.target.value === "primary")}>
              <option value="primary">Primary</option>
              <option value="supporting">Supporting</option>
            </select></Field>
        </div>
        <RolePreview seen={seen} agent={agent} role={role} primary={primary} />
        <Outdated seen={seen} />
      </>;
    }}
    body={seen => {
      const agent = findAgent(seen, action.agentId);
      return !agent || (agent.role === role && agent.primary === primary) ? null
        : { kind: "role", agentId: agent.id, role, primary, policyVersion: seen.policyVersion };
    }} />;
}

function RolePreview({ seen, agent, role, primary }: {
  seen: WorkspaceView; agent: Agent; role: Role; primary: boolean;
}) {
  const impact = roleImpact(seen, agent, role, primary);
  if (impact.unchanged) {
    return <p>{agent.name} already is {position(role, primary)}. Choose a different role or position.</p>;
  }
  const { demoted, vacated } = impact;
  return <section className="agent-preview" aria-label="What changes">
    <p><strong>{agent.name} becomes {position(role, primary)}.</strong> It
      is {position(agent.role, agent.primary)} now.</p>
    <ul>
      {demoted && <li>{demoted.name} stops being primary {role} and becomes supporting.</li>}
      {vacated && <li><strong>No agent becomes primary {vacated} in its place.</strong> Nobody is
        promoted automatically. Until you choose one, messages to the {vacated} role
        wait{vacated === "builder" && " and offered work is not accepted"}.</li>}
      {primary && <TierLine agent={agent} />}
      {primary && <MessageLine seen={seen} role={role} next={agent.id} name={agent.name} />}
      <li>Accepted work stays with its owner. To move work, hand over single tasks or replace the agent.</li>
    </ul>
    <WorkList title={`${agent.name} keeps ${count(impact.kept.length, "open task")}`} tasks={impact.kept} />
    <WorkList title={`${agent.name} still directs ${count(impact.directed.length, "open task")}`}
      tasks={impact.directed} />
    {demoted && <WorkList title={`${demoted.name} keeps ${count(impact.demotedKeeps.length, "open task")}`}
      tasks={impact.demotedKeeps} />}
    <WorkList tasks={impact.offered} title={primary && role === "builder"
      ? `Offered work that ${agent.name} accepts from now on` : "Offered work that waits for a primary builder"} />
  </section>;
}

// Moves the primary position and only the tasks the operator lists. Nothing
// is listed at the start, and a promotion is always spelled out.
export function ReplaceFlow({ action, ...flow }: FlowOf<"replace">) {
  const { nameOf } = useWorkspace();
  const [replacementId, setReplacementId] = useState(action.replacementId ?? "");
  // Task id to the version that was ticked. A tick counts only for that
  // version, so a task that changed must be chosen again after a review.
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const name = nameOf(action.agentId);
  const listed = (seen: WorkspaceView, agent: Agent) =>
    transferable(seen, agent).filter(task => chosen[task.id] === task.version);
  const toggle = (task: TaskView) => setChosen(({ [task.id]: ticked, ...rest }) =>
    ticked === task.version ? rest : { ...rest, [task.id]: task.version });
  return <ActionDialog kind="replace" title={`Replace ${name}`}
    confirm={replacementId ? `Replace ${name} with ${nameOf(replacementId)}` : `Replace ${name}`} {...flow}
    note={{ label: `Why you replace ${name}`, required: true, hint: "Recorded with the change." }}
    impact={seen => {
      const agent = findAgent(seen, action.agentId);
      if (!agent) return <Gone />;
      const options = replacements(seen, agent);
      const next = options.find(item => item.id === replacementId);
      const moving = listed(seen, agent);
      return <>
        {options.length > 0
          ? <Field label="Replacement"
              hint={`Only another ${agent.role} with an active working session can take over.`}>
              <select value={next?.id ?? ""} onChange={event => setReplacementId(event.target.value)}>
                <option value="">Choose an agent</option>
                {options.map(item => <option key={item.id} value={item.id}>
                  {item.name}, {position(item.role, item.primary)}</option>)}
              </select></Field>
          : <p className="callout" data-tone="warn">No other {agent.role} has an active working session.
              Change the role of another agent first, or start a session for a waiting client.</p>}
        {next && <ReplacePreview seen={seen} agent={agent} next={next} moving={moving.map(task => task.id)}
          lapsed={Object.keys(chosen)} toggle={toggle} />}
        <Outdated seen={seen} tasks={moving.map(task => task.id)} />
      </>;
    }}
    body={(seen, { note }) => {
      const agent = findAgent(seen, action.agentId);
      const next = agent && replacements(seen, agent).find(item => item.id === replacementId);
      if (!agent || !next) return null;
      const tasks = listed(seen, agent);
      if (!tasks.length && !promotion(seen, agent.role, next.id, agent).becomesPrimary) return null;
      return {
        kind: "replace", agentId: agent.id, replacementId: next.id, evidence: note,
        tasks: tasks.map(task => ({ taskId: task.id, taskVersion: task.version })),
        policyVersion: seen.policyVersion
      };
    }} />;
}

function ReplacePreview({ seen, agent, next, moving, lapsed, toggle }: {
  seen: WorkspaceView; agent: Agent; next: Agent; moving: string[];
  // Ticked at some version. Those not in moving were ticked at an older one.
  lapsed: string[]; toggle: (task: TaskView) => void;
}) {
  const work = transferable(seen, agent);
  const directs = agent.role === "orchestrator";
  const { becomesPrimary, demoted, stays } = promotion(seen, agent.role, next.id, agent);
  return <section className="agent-preview" aria-label="What changes">
    {becomesPrimary
      ? <p><strong>{next.name} becomes primary {agent.role}.</strong>{" "}
          {demoted && `${demoted.name} stops being primary and becomes supporting.`}</p>
      : <p><strong>The primary {agent.role} does not change.</strong>{" "}
          {stays?.id === next.id ? `${next.name} stays primary and` : `${stays?.name} stays primary. ${next.name}`}
          {" "}takes over only the tasks you list.</p>}
    <ul>
      <TierLine agent={next} />
      {becomesPrimary && <MessageLine seen={seen} role={agent.role} next={next.id} name={next.name} />}
    </ul>
    <Expiring seen={seen} primary={stays?.id === next.id ? null : stays} instead={next.name} />
    {work.length > 0
      ? <fieldset className="agent-tasks">
          <legend>{directs ? `Tasks that ${next.name} directs from now on` : `Tasks that move to ${next.name}`}</legend>
          <p className="text-muted">None by default. Work that you do not list stays with {agent.name}.</p>
          {work.map(task => {
            const caution = directs ? null : handoffCaution(seen, task);
            return <label key={task.id} className="agent-check">
              <input type="checkbox" checked={moving.includes(task.id)} onChange={() => toggle(task)} />
              <span>{task.title} <TaskChip task={task} />
                {!moving.includes(task.id) && lapsed.includes(task.id) && <small>This task changed since you
                  chose it. Choose it again if it should still move.</small>}
                {caution && <small>{caution}</small>}</span>
            </label>;
          })}
        </fieldset>
      : <p>{agent.name} has no open work to pass on.</p>}
    {work.length > 0 && <p>
      {moving.length
        ? `${moving.length} of ${count(work.length, "open task")} will ${directs ? "pass" : "move"} to ${next.name}. ` +
          `The listed tasks change together, or nothing changes.`
        : becomesPrimary ? `No task moves. ${agent.name} keeps all ${count(work.length, "open task")}.`
        : "Choose at least one task. Otherwise nothing would change."}
    </p>}
    {!work.length && !becomesPrimary && <p>Nothing would change.</p>}
    {becomesPrimary && agent.role === "builder" && <WorkList tasks={offeredWork(seen)}
      title={`Offered work that ${next.name} accepts from now on`} />}
  </section>;
}
