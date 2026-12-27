import type { Capability, TaskView, Tier, WorkspaceView } from "../../contracts";
import { Button, TaskChip } from "../../components/ui";
import { tierText } from "../../shared/format";
import { isAtMachine } from "../../shared/from-afar";
import { useWorkspace } from "../../shared/workspace";
import { tiers } from "./model";

// Every change of tiers, limits or freeze ends approvals given under the old rules.
export const approvalsEnd = "Approvals you gave for work that has not started end. If the work still needs one, the request comes back to you.";
// A raise answers no question that is open or that an earlier tier asked.
export const stillAsks = "A task that waits for your approval now, or needed it when it was sent, still asks.";

// For inside a dialog, which keeps the view it was opened with.
export function Outdated({ seen, taskId }: { seen: WorkspaceView; taskId?: string }) {
  const { view } = useWorkspace();
  const version = (from: WorkspaceView) => from.tasks.find(task => task.id === taskId)?.version;
  if (view.policyVersion === seen.policyVersion && version(view) === version(seen)) return null;
  return <p className="callout" data-tone="warn">This changed after you opened it. The service refuses an
    action that is built on the old state. Open it again to see the current one.</p>;
}

// One button per tier. The pressed one is the current tier.
export function TierChoice({ label, current, gate, onPick }: {
  label: string; current: Tier | null; gate: (tier: Tier) => Capability; onPick: (tier: Tier) => void;
}) {
  const off = tiers.filter(tier => isAtMachine(gate(tier)));
  return <span role="group" aria-label={label} className="ap-tiers">
    {tiers.map(tier => <Button key={tier} gate={gate(tier)} told="group" aria-pressed={tier === current} aria-label={`Tier ${tier}`}
      title={tierText[tier]} onClick={() => { if (tier !== current) onPick(tier); }}>{tier}</Button>)}
    {off.length > 0 && <span aria-hidden="true" className="btn-why">{off.length === 1 ? `Tier ${off[0]}` : "Looser"} only at the machine</span>}
  </span>;
}

export function WorkList({ title, tasks, empty }: { title: string; tasks: TaskView[]; empty: string }) {
  const { go, nameOf, ownerOf } = useWorkspace();
  return <div className="ap-work">
    <h3 className="ap-label">{title} ({tasks.length})</h3>
    {tasks.length === 0 ? <p className="text-muted">{empty}</p> : <ul>
      {tasks.map(task => <li key={task.id}>
        <button type="button" className="ap-link" onClick={() => go("Tasks", { task: task.id })}>{task.title}</button>
        <TaskChip task={task} />
        <span className="text-muted">{task.owner ? ownerOf(task.owner) : "No owner yet"}</span>
      </li>)}
    </ul>}
  </div>;
}
