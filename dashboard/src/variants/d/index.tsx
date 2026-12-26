import "./d.css";
import {
  ArrowLeft, CircleCheckBig, Clock3, FolderOpen, Laptop, ListChecks, MessagesSquare, Rewind, Settings2, UsersRound
} from "lucide-react";
import { useId } from "react";
import type { HistoryEntry, Section } from "../../contracts";
import type { Design } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { NavItem } from "../../shell/nav";
import { SectionView } from "../../shell/section";
import { MarkProvider, useMark } from "./mark";
import { newestOf, when } from "./model";
import { Lines, Overview } from "./overview";
import { words } from "./words";

// The order of someone who comes back: catch up, decide, then look things up.
const groups: { name: string; sections: Section[] }[] = [
  { name: words.groupCatchUp, sections: ["Overview"] },
  { name: words.groupDecide, sections: ["Approvals", "Tasks", "Messages"] },
  { name: words.groupLookUp, sections: ["Agents", "Machines", "Files", "History", "Settings"] }
];
const icons: Record<Section, typeof Clock3> = {
  Overview: Rewind, Approvals: CircleCheckBig, Tasks: ListChecks, Messages: MessagesSquare,
  Agents: UsersRound, Machines: Laptop, Files: FolderOpen, History: Clock3, Settings: Settings2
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
  const { section, selection, go, nameOf } = useWorkspace();
  const { view, mark, since, gap, problem } = useMark();
  const task = section === "Tasks" ? selection.task
    : section === "Approvals" ? view.approvals.find(item => item.id === selection.approval)?.taskId ?? null : null;
  const agent = section === "Agents" ? selection.agent : null;
  const listed = view.tasks.find(item => item.id === task);
  const subject = task ? listed?.title : agent ? nameOf(agent) : undefined;
  const about = (entry: HistoryEntry) => task ? entry.taskId === task : entry.actor === agent;
  const found = subject && since ? since.filter(about) : [];
  const link = task ? "on" : "by";
  // The view can show a change that no loaded entry tells about.
  const newer = !!listed && !!mark && newestOf(view, listed) > mark.at;
  return <aside className="d-line" aria-label={words.lineName}>
    <button type="button" className="d-link" onClick={() => go("Overview")}>
      <ArrowLeft aria-hidden="true" size={15} /> {words.lineBack}</button>
    {mark && since
      ? <p>{words.lineSince} <mark>{when(view.now, mark.at)}</mark>{words.lineCount(gap === null, since.length)}</p>
      : <p className="text-unknown">{problem === null ? words.lineReading : words.lineUnknown}</p>}
    {subject && since && (found.length
      ? <details key={task ?? agent}><summary>{(task ? words.lineOnTask : words.lineByAgent)(gap === null, found.length, subject)}</summary>
          <div className="d-line-list" role="region" tabIndex={0} aria-label={words.lineList(subject)}>
            <Lines entries={found} /></div></details>
      : <p>{newer ? words.lineNewer : (gap === null ? words.lineNone : words.lineNoneLoaded)(link, subject)}</p>)}
  </aside>;
}

function Layout() {
  const { section } = useWorkspace();
  return <MarkProvider>
    <div className="d-layout">
      <nav aria-label={words.sections} className="d-nav">{groups.map(group => <NavGroup key={group.name} {...group} />)}</nav>
      {section !== "Overview" && <MarkLine />}
      <SectionView overview={<Overview />} />
    </div>
  </MarkProvider>;
}

export const design: Design = {
  name: words.name,
  summary: words.summary,
  theme: "theme-d",
  Layout
};
