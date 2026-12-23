import { sections } from "../contracts";
import { useWorkspace } from "../shared/workspace";
import { NavItem } from "./nav";
import { SectionView } from "./section";

// Used until a design is present.
export function PlainLayout() {
  const { view } = useWorkspace();
  return <div className="plain">
    <nav aria-label="Sections">{sections.map(name => <NavItem key={name} section={name} />)}</nav>
    <SectionView overview={<><h1>{view.name}</h1>
      <ul>{view.tasks.map(task => <li key={task.id}>{task.title}</li>)}</ul></>} />
  </div>;
}
