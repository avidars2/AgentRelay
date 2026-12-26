// Files between the computers of the operator (AR7). The shell shows sections.Files.
// It holds the approved folders and the received folder. Transfers come here later.
import "./files.css";
import type { FeatureModule } from "../../shared/registry";
import { ApprovedFolders } from "./folders";
import { ReceivedFolder } from "./received";

function Files() {
  return <div className="fi-page">
    <h1 className="fi-title">Files</h1>
    {/* First, because an alert about it leads here and the list of folders can be long. */}
    <section aria-label="Received folder" className="fi-block">
      <h2 className="fi-heading">Received folder</h2>
      <p className="text-muted">Files that chats on your other computers send to chats here arrive in it.</p>
      <ReceivedFolder />
    </section>
    <section aria-label="Approved folders" className="fi-block">
      <h2 className="fi-heading">Approved folders</h2>
      <p className="text-muted">A chat at tier B or C sends from these without asking you. For most other files it asks under Approvals.</p>
      <ApprovedFolders />
    </section>
  </div>;
}

export const sections: FeatureModule["sections"] = { Files };
