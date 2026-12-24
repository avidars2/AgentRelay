import type { ReactNode } from "react";
import { Empty } from "../components/ui";
import { sectionComponent } from "../shared/registry";
import { useWorkspace } from "../shared/workspace";
import { Boundary } from "./boundary";

// Designs place this where shared sections belong. A design may pass its
// own overview, which replaces the shared one.
export function SectionView({ overview }: { overview?: ReactNode }) {
  const { section } = useWorkspace();
  const Section = sectionComponent(section);
  return <Boundary key={section}>
    <main id="content" tabIndex={-1} className="section" aria-label={section}>
      {section === "Overview" && overview ? overview
        : Section ? <Section /> : <Empty>{section} is not part of this build yet.</Empty>}
    </main>
  </Boundary>;
}
