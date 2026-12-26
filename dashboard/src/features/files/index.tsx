// Files between the computers of the operator (AR7). The shell shows sections.Files.
// So far it holds the approved folders. Transfers and the received folder come here later.
import "./files.css";
import type { FeatureModule } from "../../shared/registry";
import { ApprovedFolders } from "./folders";
import { OutsideTools } from "./tools";

function Files() {
  return <div className="fi-page">
    <h1 className="fi-title">Files</h1>
    <section aria-label="Approved folders" className="fi-block">
      <h2 className="fi-heading">Approved folders</h2>
      <p className="text-muted">A chat at tier B or C sends from these without asking you. For most other files it asks under Approvals.</p>
      <ApprovedFolders />
    </section>
    <OutsideTools />
  </div>;
}

export const sections: FeatureModule["sections"] = { Files };
