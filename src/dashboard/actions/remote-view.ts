// What a remote browser gets to see, and the two numbers that belong to it. None of it gives agents
// anything, so the policy version stays.
import { remoteViewSummary } from "../../../dashboard/src/shared/remote-parts.js";
import type { Committed } from "./ledger.js";
import { placesFromAfar } from "../messages/afar.js";
import type { MessageService } from "../messages/index.js";
import { checkPolicy, need, refuse } from "./refusal.js";
import type { Body, Step } from "./tasks.js";

// See remote/shown.ts. changed() comes after the commit and can throw.
export interface RemoteViewControls { set(stricter: boolean): void; changed(): void; hasPages(): boolean }
export const noRemoteView = "Remote access is not connected to this workspace service.";
export const remoteViewNotFollowed = " It did not work for every remote page. One may still be open, or still get the stricter view. Choose this again.";

const atTheMachine = "What a remote browser gets to see is chosen only at the machine.";
const notStored = "The choice for remote browsers could not be stored. Nothing changed.";

export function remoteView({ tx }: Step, { operationId, stricter, policyVersion }: Body<"remote_view">, shown: RemoteViewControls): Committed {
  // Whatever the rule at the door says.
  need(!operationId.startsWith("relay:"), "forbidden", atTheMachine);
  // The stricter view can always be turned on, also from a page that is out of date.
  if (!stricter) checkPolicy(tx, policyVersion);
  try { shown.set(stricter); } catch { refuse("failed", notStored); }
  // Only for the words of the receipt, and changed() ends every page whatever it says.
  let open = true;
  try { open = shown.hasPages(); } catch { /* Then one may be open. */ }
  return { target: null, result: { stricter }, summary: remoteViewSummary(stricter, open) };
}

const onlyDown = "From a remote browser this number can only be turned down.";
const numberNotStored = "The number could not be stored. Nothing changed.";
// now: the number that counts, which is not always the stored one. Less is never refused as out of
// date. The rule at the door has judged the same, and this one holds whatever it says.
function turn({ tx }: Step, { operationId, policyVersion }: { operationId: string; policyVersion: number }, asked: number, now: number, store: () => void) {
  if (asked > now) {
    need(!operationId.startsWith("relay:"), "forbidden", onlyDown);
    checkPolicy(tx, policyVersion);
  }
  try { store(); } catch { refuse("failed", numberNotStored); }
}

export type PlaceControls = Pick<MessageService, "remotePlaces" | "setRemotePlaces">;
export function remotePlaces(step: Step, intent: Body<"remote_places">, places: PlaceControls): Committed {
  const { limit } = intent, { most } = placesFromAfar;
  need(limit <= most, "invalid", `Choose at most ${most} messages.`);
  turn(step, intent, limit, places.remotePlaces().places, () => places.setRemotePlaces(limit));
  return { target: null, result: { limit },
    summary: `Up to ${limit} ${limit === 1 ? "message" : "messages"} from remote browsers may wait for one chat. What waits already stays.` };
}

// See remote/minutes.ts. changed() comes after the commit, so that a time under other minutes ends at once.
export interface MinuteControls { now(): { minutes: number }; view(): { most: number }; set(minutes: number): void; changed?(): void }
export function remoteMinutes(step: Step, intent: Body<"remote_minutes">, proof: MinuteControls): Committed {
  const { minutes } = intent, { most } = proof.view();
  need(minutes <= most, "invalid", `Choose at most ${most} minutes.`);
  turn(step, intent, minutes, proof.now().minutes, () => proof.set(minutes));
  return { target: null, result: { minutes }, summary: minutes === 0 ? "In a remote browser each proof counts for one action."
    : `In a remote browser one proof counts for most actions for ${minutes} ${minutes === 1 ? "minute" : "minutes"}.` };
}
