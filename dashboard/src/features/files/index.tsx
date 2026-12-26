// Files between the computers of the operator (AR7). The shell shows sections.Files.
// It holds transfers, approved folders and the record of transfers. The received folder comes later.
import "./files.css";
import type { FeatureModule } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { ApprovedFolders } from "./folders";
import { OutsideTools } from "./tools";
import { CurrentTransfers, PastTransfers } from "./transfers";

// A service that sends no transfers yet gets neither of their two parts.
function Files() {
  const { view, source } = useWorkspace();
  return <div className="fi-page">
    <h1 className="fi-title">Files</h1>
    {view.transfers && <section aria-label="Transfers now" className="fi-block">
      <h2 className="fi-heading">Transfers now</h2>
      <CurrentTransfers />
    </section>}
    <section aria-label="Approved folders" className="fi-block">
      <h2 className="fi-heading">Approved folders</h2>
      <p className="text-muted">A chat at tier B or C sends from these without asking you. For most other files it asks under Approvals.</p>
      <ApprovedFolders />
    </section>
    {view.transfers && source.transferRecord && <section aria-label="Record of transfers" className="fi-block">
      <h2 className="fi-heading">Record of transfers</h2>
      <PastTransfers />
    </section>}
    <OutsideTools />
  </div>;
}

export const sections: FeatureModule["sections"] = { Files };
