import "./d.css";
import {
  ArrowLeft, CircleCheckBig, Clock3, Laptop, ListChecks, MessagesSquare, Rewind, Settings2, UsersRound
} from "lucide-react";
import { useId } from "react";
import type { HistoryEntry, Section } from "../../contracts";
import type { Design } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { NavItem } from "../../shell/nav";
import { SectionView } from "../../shell/section";
import { MarkProvider, useMark } from "./mark";
import { count, when } from "./model";
import { Lines, Overview } from "./overview";

// The order of someone who comes back: catch up, decide, then look things up.
const groups: { name: string; sections: Section[] }[] = [
  { name: "Catch up", sections: ["Overview"] },
  { name: "Decide", sections: ["Approvals", "Tasks", "Messages"] },
  { name: "Look up", sections: ["Agents", "Machines", "History", "Settings"] }
];
const icons: Record<Section, typeof Clock3> = {
  Overview: Rewind, Approvals: CircleCheckBig, Tasks: ListChecks, Messages: MessagesSquare,
  Agents: UsersRound, Machines: Laptop, History: Clock3, Settings: Settings2
};

function NavGroup({ name, sections }: typeof groups[number]) {
  const id = useId();
  return <div role="group" aria-labelledby={id} className="d-nav-group">
    <span id={id} className="d-nav-name">{name}</span>
    <div>{sections.map(section => {
      const Icon = icons[section];
      return <NavItem key={section} section={section} className="d-nav-item" icon={<Icon aria-hidden="true" size={16} />} />;
    })}</div>
  </div>;
}

// The mark goes along into every section. With something selected it answers
// the same question for that one thing.
function MarkLine() {
  const { view, section, selection, go, nameOf } = useWorkspace();
  const { mark, since, complete, old, problem } = useMark();
  const task = section === "Tasks" ? selection.task
    : section === "Approvals" ? view.approvals.find(item => item.id === selection.approval)?.taskId ?? null : null;
  const agent = section === "Agents" ? selection.agent : null;
  const subject = task ? view.tasks.find(item => item.id === task)?.title : agent ? nameOf(agent) : undefined;
  const about = (entry: HistoryEntry) => task ? entry.taskId === task : entry.actor === agent;
  const found = subject && since ? since.filter(about) : [];
  const least = complete ? "" : "at least ";
  return <aside className="d-line" aria-label="Since your mark">
    <button type="button" className="d-link" onClick={() => go("Overview")}>
      <ArrowLeft aria-hidden="true" size={15} /> Briefing</button>
    {mark && since
      ? <p>Since your mark at <mark>{when(view.now, mark.at)}</mark>: {least}{count(since.length, "change")} recorded
          {old && ", as loaded earlier"}</p>
      : <p className="text-unknown">{problem === null ? "Reading what changed" : "What changed is not known"}</p>}
    {subject && since && (found.length
      ? <details key={task ?? agent}><summary>{least}{found.length} {task ? "on" : "by"} “{subject}”</summary>
          <div className="d-line-list" role="region" tabIndex={0} aria-label={`Since your mark: ${subject}`}>
            <Lines entries={found} /></div></details>
      : <p>{complete ? "None" : "None loaded"} {task ? "on" : "by"} “{subject}”</p>)}
  </aside>;
}

function Layout() {
  const { section } = useWorkspace();
  return <MarkProvider>
    <div className="d-layout">
      <nav aria-label="Sections" className="d-nav">{groups.map(group => <NavGroup key={group.name} {...group} />)}</nav>
      {section !== "Overview" && <MarkLine />}
      <SectionView overview={<Overview />} />
    </div>
  </MarkProvider>;
}

export const design: Design = {
  name: "Catch-up",
  summary: "A briefing for coming back: what waits for you, what is not known, what changed and what can wait",
  theme: "theme-d",
  Layout
};
