// What each decision about a request costs from a remote browser and what the service says to it, with
// each kind of note. The tests of the service and those of the preview both go through this one list, so
// neither can change alone.
type Gate = "assignment" | "work" | "check";
export type DecisionCase = { gate: Gate; approved: boolean; note: string | undefined;
  // From a remote browser. At the machine nothing costs a proof.
  needs: "proof" | "nothing";
  // null: it is done. Otherwise the sentence of the refusal, which is the same with a proof and at the machine.
  refusal: string | null };

const none = [undefined, "", "  \n "], written = "Looks right.";
const noted = (gate: Gate, approved: boolean, refusal: string | null): DecisionCase[] =>
  [...none, written].map(note => ({ gate, approved, note, needs: approved ? "proof" : "nothing", refusal: note === written ? null : refusal }));
export const decisionCases: readonly DecisionCase[] = [
  ...noted("assignment", true, null), ...noted("work", true, null), ...noted("check", true, "Enter what you checked."),
  ...(["assignment", "work", "check"] as const).flatMap(gate => noted(gate, false, "Enter a reason for the rejection."))
];
