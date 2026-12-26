import type { DenialCode } from "../../../dashboard/src/contracts.js";
import { Denied } from "../../protocol.js";
import { oldStore } from "../../task-authority.js";
import type { OperatorConsole } from "../../task-service.js";

// A refusal that the operator can read. Collaborators may throw it too.
export class Refusal extends Error {
  constructor(readonly code: DenialCode, message: string) { super(message); }
}

export function refuse(code: DenialCode, message: string): never {
  throw new Refusal(code, message);
}

export function need(ok: unknown, code: DenialCode, message: string): asserts ok {
  if (!ok) refuse(code, message);
}

const codes: Record<DenialCode, true> = {
  invalid: true, stale: true, frozen: true, forbidden: true, held: true, terminal: true, approval_required: true,
  confirmation_required: true, conflict: true, capacity: true, resource_busy: true, prerequisite: true,
  unavailable: true, unknown_target: true, expired: true, op_conflict: true, failed: true
};

// A refusal of another module, known by its shape: an error that carries a
// denial code of the contract. Null for any other fault.
export function refusalOf(error: unknown): Refusal | null {
  if (!(error instanceof Error) || !("code" in error) || typeof error.code !== "string" ||
    !Object.hasOwn(codes, error.code)) return null;
  return new Refusal(error.code as DenialCode, error.message.slice(0, 240) || nothingChanged);
}

export type Reading = [DenialCode, string];
// Says what a service denial means for one intent. Undefined keeps the default.
export type Special = (code: string) => Reading | undefined;

export const nothingChanged = "The action could not be done. Nothing changed.";
export const taskChanged = "This task changed after you opened it. Look at the current version and decide again.";
export const rulesChanged = "The access rules changed after you opened this. Look at them and decide again.";

// Every denial of the task service that an operator command can meet.
const readings: Record<string, Reading> = {
  invalid: ["invalid", "The workspace service does not accept this action as written."],
  forbidden: ["forbidden", "The current rules do not allow this."],
  frozen: ["frozen", "Everything is frozen. Resume before you start or hand over work."],
  held: ["held", "This task is on hold. Resolve the hold first."],
  terminal: ["terminal", "This task is already closed."],
  stale_version: ["stale", taskChanged],
  unknown_version: ["stale", taskChanged],
  approval_required: ["approval_required", "Approve this first."],
  op_conflict: ["op_conflict", "This action was already used for something else. Start it again."],
  unknown_task: ["unknown_target", "That task is not in this workspace."],
  unknown_grant: ["unknown_target", "That agent has no working session in this workspace."],
  unpaired: ["expired", "An agent that this needs has no active working session. Extend it or start a new one first."],
  already_paired: ["conflict", "That client already has a working session."],
  no_primary: ["unavailable", "No primary orchestrator is active, so nobody can direct a new task."],
  not_orchestrator: ["unavailable",
    "The agent that directs this task is no longer an orchestrator. Move the task to another one first."],
  old_store: ["unavailable", oldStore],
  unknown_route: ["invalid", "There is no such role communication limit."],
  capacity: ["capacity", "There are too many open tasks. Close some first."],
  resource_required: ["invalid", "Name at least one resource that the build reserves."],
  invalid_transition: ["unavailable", "This task is not in a state that allows this."],
  missing_evidence: ["unavailable", "This task has no result to check yet."],
  reconciliation_required: ["conflict", "This task may still have effects. Settle its outcome first."],
  interrupt_first: ["conflict", "This task is still running. Interrupt it first."]
};

// Null for anything that is not a refusal: a fault, to report as failed.
export function explain(error: unknown, special?: Special): Refusal | null {
  if (error instanceof Refusal) return error;
  if (!(error instanceof Denied)) return null;
  const [code, message] = special?.(error.message) ?? readings[error.message] ?? ["failed", nothingChanged];
  return new Refusal(code, message);
}

// Runs one service command inside the transaction of the intent.
export function command(tx: OperatorConsole, input: Record<string, unknown>, special?: Special) {
  let result: Record<string, unknown>;
  try {
    result = tx.run(input);
  } catch (error) {
    throw explain(error, special) ?? error;
  }
  // The service answered from its own receipt, so this command changed
  // nothing now. Its name was used by somebody else.
  need(result.duplicate !== true, "op_conflict", readings.op_conflict![1]);
  return result;
}

export function checkPolicy(tx: OperatorConsole, seen: number) {
  need(tx.policy().version === seen, "stale", rulesChanged);
}
