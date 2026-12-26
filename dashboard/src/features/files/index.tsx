// Files between the computers of the operator (AR7). The shell shows sections.Files.
// It holds transfers, the received folder, the approved folders and the record of transfers.
import "./files.css";
import { useEffect, useRef } from "react";
import { Button } from "../../components/ui";
import type { FeatureModule } from "../../shared/registry";
import { cannotReceive, toReceived } from "../../shared/receiving";
import { useWorkspace } from "../../shared/workspace";
import { ApprovedFolders } from "./folders";
import { OutsideTools } from "./tools";
import { ReceivedFolder } from "./received";
import { CurrentTransfers, PastTransfers } from "./transfers";

// A service that sends no transfers yet gets no list of them. It can have a record already, because each question gets a line.
function Files() {
  const { view, source, selection, select } = useWorkspace(), folder = useRef<HTMLElement>(null);
  const { received, receives, transfers } = view;
  const wanted = selection.filesPart === "received";
  useEffect(() => {
    if (!wanted) return;
    folder.current?.focus({ preventScroll: true });
    folder.current?.scrollIntoView?.({ block: "start" });
    select({ filesPart: null });
  }, [wanted]);
  // The two alerts about the received folder lead to this page, and transfers can stand above it. The same rules as in the bell.
  const needs = !received || !transfers?.length ? [] : [
    ...cannotReceive(received) && receives?.some(item => item.on) ? ["No files can arrive on this computer."] : [],
    ...received.unnamed.length ? [`${received.unnamed.length === 1 ? "A transfer is" : `${received.unnamed.length} transfers are`} here without a final name.`] : []
  ];
  return <div className="fi-page">
    <h1 className="fi-title">Files</h1>
    {needs.length > 0 && <div className="callout fi-old" data-tone="danger"><p>{needs.join(" ")}</p>
      <Button onClick={() => select(toReceived)}>See the received folder</Button></div>}
    {transfers && <section aria-label="Transfers now" className="fi-block">
      <h2 className="fi-heading">Transfers now</h2>
      <CurrentTransfers />
    </section>}
    <section ref={folder} tabIndex={-1} aria-label="Received folder" className="fi-block">
      <h2 className="fi-heading">Received folder</h2>
      <p className="text-muted">Files that chats on your other computers send to chats here arrive in it.</p>
      <ReceivedFolder />
    </section>
    <section aria-label="Approved folders" className="fi-block">
      <h2 className="fi-heading">Approved folders</h2>
      <p className="text-muted">A chat at tier B or C sends from these without asking you. For most other files it asks under Approvals.</p>
      <ApprovedFolders />
    </section>
    {view.recordVersion !== undefined && source.transferRecord && <section aria-label="Record of transfers" className="fi-block">
      <h2 className="fi-heading">Record of transfers</h2>
      <PastTransfers />
    </section>}
    <OutsideTools />
  </div>;
}

export const sections: FeatureModule["sections"] = { Files };
