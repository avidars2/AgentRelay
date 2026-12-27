import type { Agent, TaskView, WorkspaceView } from "../../contracts";
import { elsewhere } from "../../shared/elsewhere";
import { onOwn } from "../../shared/own";
import { heldTasks, removalBar, stranded } from "../../shared/removal";
import { runs } from "../../shared/session-end";
import { useWorkspace } from "../../shared/workspace";
import { GatedAction } from "./gated";

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const titles = (tasks: { title: string }[]) => tasks.map(task => `“${task.title}”`).join(", ");

// The computer that lists the chat as well, or null. Also of a guest there.
function otherPlace(view: WorkspaceView, agent: Agent) {
  const machine = view.machines.find(item => item.id === agent.machine);
  return elsewhere(view, agent) ?? (machine && !machine.host && agent.kind !== "client" ? machine.name : null);
}

function Impact({ seen, agent }: { seen: WorkspaceView; agent: Agent }) {
  const { ownerOf } = useWorkspace();
  // The other chat of the task loses it too, so it is named.
  const part = ({ owner, origin }: TaskView) => owner === agent.id
    ? `which it owns${origin === agent.id ? "" : ` and ${ownerOf(origin)} directs`}`
    : `which it directs${owner === null ? "" : ` and ${ownerOf(owner)} owns`}`;
  const now = seen.agents.find(item => item.id === agent.id);
  if (!now) return <p>{agent.name} is not on the list any more. There is nothing to remove.</p>;
  const bar = removalBar(seen, now);
  if (bar) return <p>{bar[1]}</p>;
  const closing = heldTasks(seen, now.id), stuck = stranded(seen, closing), place = otherPlace(seen, now);
  return <>
    <p>{count(closing.length, "open task")} {closing.length === 1 ? "closes" : "close"} as replaced:</p>
    <ul aria-label="Tasks that close">{closing.map(task => <li key={task.id}>“{task.title}”, {part(task)}</li>)}</ul>
    <ul>
      <li>This cannot be undone. To keep a task, hand it over or replace {now.name} first.</li>
      {stuck.length > 0 && <li><strong>{count(stuck.length, "other task")} can never start after this</strong>, because {stuck.length === 1
        ? "it requires" : "they require"} one that closes: {titles(stuck)}.</li>}
      {!!now.textsEnding && <li>{count(now.textsEnding, "message")} that {now.textsEnding === 1 ? "waits" : "wait"} for it or from it {now.textsEnding === 1 ? "fails" : "fail"}.</li>}
      {now.session && <li>Its working session is over and cannot be extended any more. Approvals that you gave before must be given again.</li>}
      <li>Its messages, its closed tasks and the history stay, with its name.</li>
      <li>If the chat connects again, it is a new client without a role or a task. It can work only after you start a new working session for it.</li>
      {place !== null && <li><strong>This removes it from the list here only, not on {place}.</strong>{onOwn(seen, now) &&
        ` With the working session that it has there it does not come back here, as long as this pairing lasts. After a new working session on ${place} it does.`}</li>}
    </ul>
  </>;
}

// Offered once the working session is over. While it runs, Revoke stands beside it and
// comes first. What stops it is said as text, because a greyed button tells it on hover only.
export function RemoveChat({ agent }: { agent: Agent }) {
  const { view } = useWorkspace();
  const over = !agent.session || !runs(agent.session.expires, view.now);
  const bar = removalBar(view, agent);
  return <>
    <GatedAction kind="remove" label="Remove from the list" offered={over} triggerLabel={`Remove ${agent.name} from the list`}
      triggerTone="danger" tone="danger" gate={bar ? { available: false, reason: bar[1] } : undefined}
      title={`Remove ${agent.name} from the list`} confirm="Remove from the list"
      impact={seen => <Impact seen={seen} agent={agent} />}
      body={seen => {
        const now = seen.agents.find(item => item.id === agent.id);
        return now && !removalBar(seen, now) ? { kind: "remove", agentId: now.id, failing: now.textsEnding ?? 0, policyVersion: seen.policyVersion,
          tasks: heldTasks(seen, now.id).map(task => ({ taskId: task.id, taskVersion: task.version })) } : null;
      }} />
    {bar && <span className="remove-why text-muted">{over ? "Cannot be removed from the list now" : "To remove it from the list"}: {bar[1]}</span>}
  </>;
}
