// What a remote browser gets to see. It gives agents nothing, so the policy version stays.
import { remoteViewSummary } from "../../../dashboard/src/shared/remote-parts.js";
import type { Committed } from "./ledger.js";
import { checkPolicy } from "./refusal.js";
import type { Body, Step } from "./tasks.js";

// See remote/shown.ts. changed() comes after the commit and can throw.
export interface RemoteViewControls { set(stricter: boolean): void; changed(): void }
export const noRemoteView = "Remote access is not connected to this workspace service.";
export const remoteViewNotFollowed = " It did not work for every remote page. One may still be open, or still get the stricter view. Choose this again.";

export function remoteView({ tx }: Step, { stricter, policyVersion }: Body<"remote_view">, shown: RemoteViewControls): Committed {
  // The stricter view can always be turned on, also from a page that is out of date.
  if (!stricter) checkPolicy(tx, policyVersion);
  shown.set(stricter);
  return { target: null, result: { stricter }, summary: remoteViewSummary(stricter) };
}
