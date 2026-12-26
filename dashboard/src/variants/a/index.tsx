// Design A, Command Center (#24). A dense console for one operator.
//
//   rail       the shared sections
//   status     machines and counts, on every section
//   Overview   Needs you | Chain of command over Live operations | Inspector
//
// The Overview decides nothing itself. Alerts, hierarchy, details, dialogs and
// gates come from the shared features. This folder only arranges them.
import "./command.css";
import {
  Activity, Bot, Folders, History, ListTodo, MessageSquare, MonitorSmartphone, Settings, ShieldCheck, type LucideIcon
} from "lucide-react";
import { sections, type Section } from "../../contracts";
import type { Design } from "../../shared/registry";
import { NavItem } from "../../shell/nav";
import { SectionView } from "../../shell/section";
import { Overview } from "./overview";
import { StatusStrip } from "./status-strip";

const icons: Record<Section, LucideIcon> = {
  Overview: Activity, Agents: Bot, Tasks: ListTodo, Messages: MessageSquare, Approvals: ShieldCheck,
  Machines: MonitorSmartphone, Files: Folders, History, Settings
};

function Layout() {
  return <div className="cc">
    <nav aria-label="Sections" className="cc-rail">{sections.map(section => {
      const Icon = icons[section];
      return <NavItem key={section} section={section} className="cc-nav"
        icon={<Icon aria-hidden="true" size={18} strokeWidth={1.75} />} />;
    })}</nav>
    <StatusStrip />
    <SectionView overview={<Overview />} />
  </div>;
}

export const design: Design = {
  name: "Command Center",
  summary: "Dense dark console: decisions, chain of command and live work on one screen.",
  theme: "theme-command",
  Layout
};
