// Approvals, permission tiers and freeze controls (#31).
//
// The shell shows the Approvals section and puts FreezeControl in its bar,
// so Freeze all is reachable in every section and design. A design can also
// place these blocks itself. They take everything from useWorkspace():
//
//   ApprovalQueue     The decision inbox, longest waiting first. Selecting
//                     sets selection.approval. With link it also opens the
//                     Approvals section, for an overview.
//   ApprovalDetail    The request in selection.approval: requester, target,
//                     scope, revision, tier and impact, then Approve and
//                     Reject with a note. With nothing selected it selects
//                     the longest waiting request.
//   QuestionDetail    One transfer that asks (AR7): what, where, from whom and
//                     why, then Allow once, Allow and add the folder, and Refuse.
//   FreezeControl     Freeze all, or the frozen state with Resume work.
//   FrozenWork        Only while frozen: work in flight and work held back.
//   PermissionsPanel  Tier A, B or C for each agent and the limits between
//                     roles. Marks the agent in selection.agent. Link to it
//                     with go("Approvals", { agent }).
//
// Every action goes through ActionDialog with the versions the operator saw.
import "./approvals.css";
import type { FeatureModule } from "../../shared/registry";
import { useWorkspace } from "../../shared/workspace";
import { FreezeControl, FreezeSwitch, FrozenWork } from "./freeze";
import { ApprovalDetail, ApprovalQueue, DecisionDetail, OtherDecisions } from "./inbox";
import { count } from "./model";
import { PermissionsPanel } from "./permissions";
import { QuestionDetail } from "./questions";
import { waitingCount } from "../../shared/questions";

export { ApprovalDetail, ApprovalQueue, FreezeControl, FrozenWork, PermissionsPanel, QuestionDetail };

function Approvals() {
  const { view } = useWorkspace();
  const waiting = waitingCount(view);
  return <div className="ap-page">
    <div className="ap-head">
      <div><h1 className="ap-title">Approvals</h1>
        <p className="text-muted">{waiting ? `${count(waiting, "request")} ${waiting === 1 ? "waits" : "wait"} for your decision.`
          : "Nothing waits for your decision."} Dispatch is {view.frozen ? "frozen" : "running"}.</p></div>
      <FreezeSwitch />
    </div>
    <FrozenWork />
    <section aria-label="Decision inbox" className="ap-block">
      <h2 className="ap-heading">Waiting for your decision</h2>
      <div className="ap-inbox">
        <div className="ap-side"><ApprovalQueue /><OtherDecisions /></div>
        <DecisionDetail />
      </div>
    </section>
    <PermissionsPanel />
  </div>;
}

export const sections: FeatureModule["sections"] = { Approvals };
export const globals: FeatureModule["globals"] = [FreezeControl];
