import { useId } from "react";
import { Chip, Empty, TaskChip } from "../../components/ui";
import type { Alert } from "../../features/notifications/alerts";
import { ago } from "../../shared/format";
import { useWorkspace } from "../../shared/workspace";
import { moveCursor } from "./cursor";
import { lastClosed, needs, type Needs } from "./model";
import { PanelHead } from "./overview";

const groups: { id: keyof Needs; title: string; hint: string }[] = [
  { id: "first", title: "Decide first", hint: "Conflicts, failures and stopped work" },
  { id: "unknown", title: "Outcome unknown", hint: "Not running. Settle before any retry." },
  { id: "held", title: "Held until you act", hint: "Quota, identity and approvals" }
];

function Item({ alert }: { alert: Alert }) {
  const { view, go } = useWorkspace();
  return <li><button type="button" className="cc-need" data-row={alert.key} data-tone={alert.tone}
    onClick={() => go(alert.target.section, alert.target.selection)}>
    <span className="cc-need-top"><Chip tone={alert.tone}>{alert.label}</Chip>
      {alert.at !== null && <span className="cc-time">{ago(view, alert.at)}</span>}</span>
    <strong>{alert.title}</strong>
    {alert.detail && <span className="cc-need-detail">{alert.detail}</span>}
  </button></li>;
}

// Everything that waits for the operator, most pressing first. One step opens
// the shared section where it is decided.
export function NeedsYou() {
  const { view, go } = useWorkspace();
  const id = useId();
  const closed = lastClosed(view);
  const found = needs(view);
  const total = groups.reduce((sum, group) => sum + found[group.id].length, 0);
  return <section className="cc-panel cc-needs" aria-label="Needs you">
    <PanelHead title="Needs you"><span className="cc-tally">{total}<span className="sr-only"> items</span></span></PanelHead>
    <div className="cc-scroll" onKeyDown={event => moveCursor(event)}>
      {!total && <Empty>Nothing needs you now.</Empty>}
      {groups.map(group => found[group.id].length > 0 && <div key={group.id} className="cc-group" data-group={group.id}>
        <div className="cc-group-head"><h3 id={id + group.id}>{group.title}</h3>
          <span className="cc-tally">{found[group.id].length}</span><p>{group.hint}</p></div>
        <ul aria-labelledby={id + group.id}>{found[group.id].map(alert => <Item key={alert.key} alert={alert} />)}</ul>
      </div>)}
      {closed.length > 0 && <div className="cc-group" data-group="closed">
        <div className="cc-group-head"><h3 id={id + "closed"}>Last closed</h3></div>
        <ul aria-labelledby={id + "closed"}>{closed.map(task => <li key={task.id}>
          <button type="button" className="cc-closed" data-row={task.id} onClick={() => go("Tasks", { task: task.id })}>
            <span className="cc-clip">{task.title}</span><TaskChip task={task} /></button></li>)}</ul>
      </div>}
    </div>
  </section>;
}
