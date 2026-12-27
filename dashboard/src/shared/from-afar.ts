// What the page of a remote browser says about an action before it is sent (#50). The rule is the
// one of the service, asked with the facts of the view. It only labels buttons: the service decides.
import type { Capability, Connection, IntentBody, IntentKind, Outcome, WorkspaceView } from "../contracts.js";
import type { Method } from "./proof.js";
import { mostNamed } from "./remote-parts.js";
import { changedMeanwhile, factsOfView, machineOnly, moveOf, remoteProofNeeded, ruleOf, type Move } from "./remote-role.js";

// proof: the move, when it costs one. covered: an earlier proof can be enough for it. alone: why it never is.
export type May = { available: true; proof?: Move; covered?: boolean; alone?: string | undefined } | Extract<Capability, { available: false }>;

export function mayFromAfar(able: Capability, body: IntentBody, view: WorkspaceView, now: number): May {
  if (!able.available || !view.remote) return able;
  const facts = factsOfView(view, now), move = moveOf(body, facts);
  // A move that the service did not name is at the machine.
  const need = Object.hasOwn(view.remote, move) ? view.remote[move] : "machine";
  if (need === "nothing") return { available: true };
  if (need === "proof") {
    const { covered } = ruleOf(body, facts), work = "taskId" in body && body.taskId ? facts.taskOf(body.taskId)?.work ?? null : null;
    // With 0 minutes every proof is for one action, so there is nothing to tell apart.
    const alone = covered || !view.remoteMinutes?.minutes ? undefined : whyAlone[move] ?? (work ? `Work of the kind “${work}” needs a touch of its own each time.` : ownTouch);
    return { available: true, proof: move, covered, alone };
  }
  const cut = "taskId" in body && body.taskId ? facts.taskOf(body.taskId)?.cut : false;
  return { available: false, reason: machineOnly(move, cut) };
}

// What only takes something away. The page offers it also while it waits for the view of now, because
// the service never refuses it as stale, or refuses only that.
export const onlyTakes = (body: IntentBody) => body.kind === "freeze" ? body.enabled : body.kind === "pause" ? body.paused
  : body.kind === "decide" ? !body.approved : body.kind === "revoke";
// The connection stands, and what is on the screen is from before.
export const isUpdating = (view: WorkspaceView, connection: Connection) => !!view.remote && "connected" in connection && connection.connected === true;
export const waitForView = "Wait until the view is up to date.";
// Before the machine has told on this connection how this browser stands.
export const waitForAccount = "Wait until the machine has confirmed that you are signed in.";

const start = "Only at the machine.";
export const isAtMachine = (gate: Capability | undefined): gate is Extract<Capability, { available: false }> =>
  !!gate && !gate.available && gate.reason.startsWith(start);

// Why some moves cost a proof although others of the same kind are free.
const whyProof: Partial<Record<Move, string>> = {
  handoff_stopped: "The agent that has the task is stopped now, or that is not known. So this starts work that waits.",
  handoff_looser: "The new agent asks you less often than the one that has the task now, or that cannot be compared.",
  correct_looser: "The agent that has the task does nearly all without asking you, or is not known.",
  deliver_looser: "The agent that gets the task does nearly all without asking you, or is not known.",
  later_end: "The working session would end later than now.",
  tier_to_b: "The agent would ask you less often.",
  no_end: "The working session would go on until you end it.",
  remove: "Its open tasks close, and that cannot be undone."
};
// A browser has one of the two. Both are named only while the page does not know which.
export const proofName = (method: Method | null) => method === null ? "your passkey or password" : `your ${method}`;
export const proofText = (move: Move, method: Method | null) => `This needs ${proofName(method)}.${whyProof[move] ? ` ${whyProof[move]}` : ""}`;

// How many messages from remote browsers wait. Null when it is not known: the view does not say it,
// or says something that is no such number. That is never taken for none.
export const waitsFromAfar = ({ waitingFromAfar: n }: WorkspaceView) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= mostNamed ? n : null;

// The rules or the task are other ones than the action names, so the service would refuse it after
// the touch.
export const isOutdated = (body: IntentBody, seen: WorkspaceView, view: WorkspaceView) =>
  ("policyVersion" in body ? body.policyVersion : seen.policyVersion) !== view.policyVersion ||
  ("taskVersion" in body && view.tasks.find(task => task.id === body.taskId)?.version !== body.taskVersion);
// Or it names a number of waiting messages, and another one holds now. He has to see that one first.
// The number of the action itself, because the one of a retry is from before this view.
export const isOvertaken = (body: IntentBody, seen: WorkspaceView, view: WorkspaceView) => isOutdated(body, seen, view) ||
  (body.kind === "chain_resume" && body.waiting !== undefined && body.waiting !== waitsFromAfar(view));
// The service does not say which of the two this browser has.
export const inOwnWords = (outcome: Outcome, method: Method | null): Outcome => outcome.status === "denied" && asksForProof(outcome.message)
  ? { ...outcome, message: outcome.message.replace(proofName(null), proofName(method)) } : outcome;
export const saysChanged = (message: string) => message === changedMeanwhile;

// Why no earlier proof counts for it.
const ownTouch = "This needs a touch of its own each time.";
const whyAlone: Partial<Record<Move, string>> = {
  later_end: "A later end of a working session needs a touch of its own each time.",
  no_end: "A working session without an end needs a touch of its own each time.",
  tier_to_b: "Raising a tier needs a touch of its own each time.",
  chain_resume: "Letting stopped agents go on needs a touch of its own each time.",
  message_secret: "What was sent cannot be taken back, so this needs a touch of its own each time."
};
export const asksForProof = (message: string | null) => message === remoteProofNeeded;

// Limits that a remote browser may only turn down.
const onlyDown: ReadonlySet<IntentKind> = new Set(["wake", "wake_total", "chain", "write_limit", "own_restarts", "remote_places", "remote_minutes"]);
export const isOnlyDown = (view: WorkspaceView, kind: IntentKind) => !!view.remote && onlyDown.has(kind);
// The hint beside a number: what the page at the machine says, or from afar the number that holds now.
// Null: no limit holds, so every number is less.
export const highest = (view: WorkspaceView, now: number | null, atTheMachine: string) => !view.remote ? atTheMachine
  : now === null ? `There is no limit now. ${atTheMachine}` : `Up to ${now}, the number that holds now. A higher one can be set only at the machine.`;

// Who passes a limit on wake-ups, as the start of a sentence. A message from a remote browser does not.
export const yourMessage = (view: WorkspaceView) => view.remote ? "A message that you write at the machine" : "Your own message";
// What starts chains again that a limit has stopped. The start of the sentence says who stops.
export const untilYou = (view: WorkspaceView) => view.remote ? "until you write to an agent or resume one at the machine, or let them go on"
  : "until you write to an agent, resume one, or let them go on";
