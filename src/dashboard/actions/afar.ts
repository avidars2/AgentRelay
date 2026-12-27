// The second guard on what a remote browser may do. The rule at the door judges before the
// transaction, and what it read can have changed by then. So whoever gives an agent more, or
// closes its work, also asks here, in the transaction of the change.
import type { ActionOrigin } from "../../../dashboard/src/live/contracts/service.js";
import type { Tier } from "../../../dashboard/src/contracts.js";
import { need } from "./refusal.js";

// What stands behind an action. here: it did not come from a remote browser. nothing: it came from
// one without a proof. covered: only a proof for another action. proven: a proof for this very one.
// The door gives a note to the proof that it has checked, and never both.
export type Backing = "here" | "nothing" | "covered" | "proven";
export const backingOf = (origin?: ActionOrigin): Backing => !origin || origin.transport === "local" ? "here"
  : origin.covered !== undefined ? "covered" : origin.proven ? "proven" : "nothing";

export const needsProof = "From a remote browser this needs your passkey or password. Look at the latest state, then try again.";
export const tierAtTheMachine = "From a remote browser an agent can be raised only from tier A to B. Tier C is given only at the machine.";

// held: the tier that is stored now. Each tier is looser than the one before it.
export function checkRaise(backing: Exclude<Backing, "here">, held: Tier, asked: Tier) {
  if (asked <= held) return;
  need(held === "A" && asked === "B", "forbidden", tierAtTheMachine);
  need(backing === "proven", "forbidden", needsProof);
}
