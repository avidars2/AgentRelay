// Design B, the workspace: a light page that reads from top to bottom, with
// the work first and the agents beside it as the people who do it.
import { sections } from "../../contracts";
import type { Design } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { NavItem } from "../../shell/nav";
import { SectionView } from "../../shell/section";
import { Today } from "./overview";
import "./b.css";

function Layout() {
  const { view, section } = useWorkspace();
  return <div className="b-shell" data-section={section}>
    <header className="b-masthead">
      <p className="b-brand" title={view.name}>{view.name}</p>
      <nav aria-label="Sections" className="b-nav">{sections.map(name => <NavItem key={name} section={name} />)}</nav>
    </header>
    <SectionView overview={<Today />} />
  </div>;
}

export const design: Design = {
  name: "Workspace",
  summary: "A calm page about the work: what needs you, what is in progress and what finished.",
  theme: "theme-b",
  Layout
};
