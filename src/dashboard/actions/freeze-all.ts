import { randomBytes } from "node:crypto";
import type { ActionOrigin } from "../../../dashboard/src/live/contracts/service.js";

// The one thing that "Revoke all" of a remote browser may do to the work. The action is written
// here, so whoever gets this function can freeze and nothing else. It never lifts a freeze.
export function createFreezeAll({ submit, epoch, frozen, run = randomBytes(16).toString("hex") }: {
  // The way into the action layer. It stays in here.
  submit(input: unknown, origin: ActionOrigin): Promise<unknown>;
  // The epoch of remote access after the revoke. It only makes the audit record readable.
  epoch(): number;
  // Whether all work is frozen now, from what is stored and from everything that has to follow it.
  frozen(): boolean;
  // Another one at each start of the service. Without it the freeze of a later run could have the
  // id of an earlier one. The ledger would then call it a repeat, and work would go on.
  run?: string;
}) {
  const isId = (value: unknown) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
  // Never rejects. The answer is read from the state of the work and never from the outcome of the
  // action, because a repeat is confirmed also when work goes on again since.
  return async (browserId: string, requestId: string): Promise<{ frozen: boolean }> => {
    try {
      if (isId(browserId) && isId(requestId)) {
        // Freezing works from an old view, so no version is asked for. The same ones each time,
        // or a repeat would be another action under the same id.
        await submit({ operationId: `relay:revoke-${epoch()}-${run}-${requestId}`, expectedVersion: 0, kind: "freeze", enabled: true, policyVersion: 1 },
          { transport: "relay", session: browserId });
      }
    } catch { /* the state says what came of it */ }
    try { return { frozen: frozen() === true }; } catch { return { frozen: false }; }
  };
}
