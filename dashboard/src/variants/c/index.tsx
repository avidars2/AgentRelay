// Design C · Mission Control (AR4.05). The overview is a chart of delegation:
// machines are land, agents stand on it, and lines show who directs whom and
// where work flows. The list is the same chart as text.
//
//   model.ts     what the map and the list show, from one view
//   layout.ts    where it stands on the map, computed without measuring
//   focus.ts     what the side panel shows, on top of the shared selection
//   overview.tsx, map.tsx, list.tsx, panel.tsx
import {
  Bot, ChartNetwork, Folders, History, MessagesSquare, Monitor, Settings2, ShieldCheck, SquareKanban, type LucideIcon
} from "lucide-react";
import { sections, type Section } from "../../contracts";
import type { Design } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { NavItem } from "../../shell/nav";
import { SectionView } from "../../shell/section";
import "./c.css";
import { Overview } from "./overview";

const icons: Record<Section, LucideIcon> = {
  Overview: ChartNetwork, Agents: Bot, Tasks: SquareKanban, Messages: MessagesSquare, Approvals: ShieldCheck,
  Machines: Monitor, Files: Folders, History, Settings: Settings2
};

function Layout() {
  const { view } = useWorkspace();
  return <div className="c-layout">
    <div className="c-top">
      <p className="c-title">{view.name}</p>
      <nav aria-label="Sections">{sections.map(section => {
        const Icon = icons[section];
        return <NavItem key={section} section={section} className="c-tab" icon={<Icon aria-hidden="true" size={16} />} />;
      })}</nav>
    </div>
    <SectionView overview={<Overview />} />
  </div>;
}

export const design: Design = {
  name: "Mission Control", theme: "theme-c", Layout,
  summary: "A chart of machines, agents and the work that flows between them, with the same chart as a list."
};
