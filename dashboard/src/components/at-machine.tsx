import type { Capability } from "../contracts";
import { isAtMachine } from "../shared/from-afar";

// Once for a group of buttons, so that no row has to repeat it. what: which of them, before the reason.
export function AtMachine({ what, gates }: { what: string; gates: (Capability | undefined)[] }) {
  const reasons = [...new Set(gates.flatMap(gate => isAtMachine(gate) ? [gate.reason] : []))];
  return reasons.length ? <p className="callout at-machine" role="note"><strong>{what}:</strong> {reasons.join(" ")}</p> : null;
}
