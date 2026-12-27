import type { Intent, IntentKind, Role } from "../../../dashboard/src/contracts.js";
import { noteMissing } from "../../../dashboard/src/shared/decision.js";
import { isTerminal, type Task } from "../../task-lifecycle.js";
import type { OperatorConsole } from "../../task-service.js";
import type { Committed } from "./ledger.js";
import type { TaskBar } from "./own.js";
import { command, need, refuse, rulesChanged, taskChanged, type Reading, type Special } from "./refusal.js";

export type Body<K extends IntentKind> = Extract<Intent, { kind: K }>;
export type Step = { tx: OperatorConsole; name(step?: number): string };
// primary is set when the action gave a role another primary session. from is
// the one that held it, also when that session ended. Null means nobody did.
export type Done = Committed & { primary?: { role: Role; from: string | null; to: string } };

// What the service keeps about a task, as far as these rules read it.
type Snapshot = Task & {
  hold?: "conflict" | "blocked" | "partial";
  origin: string;
  check: "self" | "review" | "build" | "independent" | "human";
};
type TaskKind = "deliver" | "correct" | "cancel" | "interrupt" | "verify" | "resolve" |
  "reconcile" | "handoff" | "retire";

// Such a chat can run no task command, so a task would wait there for ever. One on
// another computer of the operator can, see barOf() in own.ts.
export const noTasks = "Tasks do not go to a chat on another computer.";

// The view and this module must name an approval in the same way. It names
// the exact task version, so an approval never outlives the state it was for.
export const approvalId = (taskId: string, taskVersion: number) => `gate-${taskId}-${taskVersion}`;

export function readTask(tx: OperatorConsole, id: string) {
  const seen = command(tx, { op: "read", id });
  return { job: seen.job as Snapshot, pending: seen.pending, policyVersion: seen.version };
}

// The task, only if it is still open and exactly as the operator saw it.
export function seenTask(tx: OperatorConsole, id: string, version: number) {
  const seen = readTask(tx, id);
  need(!isTerminal(seen.job), "terminal", "This task is already closed.");
  need(seen.job.version === version, "stale", taskChanged);
  return seen;
}

const stored = (result: Record<string, unknown>) => ({
  taskVersion: result.version, revision: result.revision, phase: result.phase, hold: result.hold ?? null
});

const checker = {
  self: "The owner checks this task.",
  build: "The agent that assigned this task checks the build.",
  independent: "An independent reviewer checks this task.",
  human: "Only you can check this task.",
  review: "The agent that assigned this task, or you, can check it."
};

export function decide({ tx, name }: Step, intent: Body<"decide">): Committed {
  const { taskId: id, taskVersion: version, note: evidence } = intent;
  const seen = seenTask(tx, id, version);
  need(seen.policyVersion === intent.policyVersion, "stale", rulesChanged);
  const gate = seen.pending === "assignment_approval" ? "assignment"
    : seen.pending === "work_approval" ? "work" : seen.pending === "human_check" ? "check" : null;
  need(gate && intent.approvalId === approvalId(id, version), "unknown_target",
    "That approval is not waiting any more.");
  need(evidence || (intent.approved && gate !== "check"), "invalid", intent.approved ? noteMissing.check : noteMissing.rejection);
  // A rejection stops the work, so it is allowed while everything is frozen.
  const op = !intent.approved ? "block" : gate === "check" ? "verify" : "approve";
  // An empty note counts as none, so nothing empty is stored.
  const result = command(tx, { op, opId: name(), id, version, ...evidence && { evidence } }, code =>
    code === "frozen" ? ["frozen", "Everything is frozen. Resume before you approve new work."] : undefined);
  return {
    target: id, result: { ...stored(result), decision: op },
    summary: !intent.approved ? "Rejected. The task is on hold until you resolve it."
      : gate === "check" ? "Confirmed the result. The task is done."
      : gate === "work" ? "Approved the work. The owner may start it under the current rules."
      : "Approved the assignment. Work that needs approval still asks again."
  };
}

export function create({ tx, name }: Step, intent: Body<"create">, id: string): Committed {
  const result = command(tx, { op: "create", opId: name(), id, ...intent.task }, code =>
    // The operator creates through the primary orchestrator, so the only
    // forbidden case left is a prerequisite that another one directs.
    code === "forbidden" ? ["prerequisite",
      "A required task is directed by another orchestrator, so it cannot be required here."]
    : code === "unknown_task" ? ["unknown_target", "A required task is not in this workspace."]
    : code === "frozen" ? ["frozen", "Everything is frozen. Resume before you add work."] : undefined);
  return { target: id, result: stored(result),
    summary: "Created the task. It waits to be sent to the primary builder." };
}

function refine(tx: OperatorConsole, intent: Body<TaskKind>): Special {
  const job = () => readTask(tx, intent.taskId).job;
  const notBuilder: Reading = ["forbidden", "The new owner must be a builder, and not the agent that directs this task."];
  const stuck = (message: string): Reading => ["unavailable", message];
  switch (intent.kind) {
    case "deliver": return code =>
      code === "approval_required" ? ["approval_required", "Approve the assignment of this task first."]
      : code === "unpaired" ? ["expired",
        "The orchestrator that directs this task has no active working session. Extend it or replace it first."]
      : code === "invalid_transition" ? stuck("This task was already sent.") : undefined;
    case "correct": return code =>
      code === "invalid_transition" ? stuck("This task is being stopped.") : undefined;
    case "cancel": return code =>
      code === "invalid_transition" ? stuck("This task is already being stopped.") : undefined;
    case "interrupt": return code =>
      code === "invalid_transition" ? stuck("This task is not running.") : undefined;
    case "verify": return code =>
      code === "missing_evidence" ? (job().hold ? ["held", "This task is on hold. Resolve the hold first."]
        : stuck("This task has no result to check yet."))
      : code === "forbidden" ? ["forbidden", checker[job().check]]
      : code === "invalid_transition" ? stuck("This task is not waiting for a check.") : undefined;
    case "resolve": return code =>
      code !== "forbidden" ? undefined
      : job().hold ? ["held", "This task is partly done. Settle its outcome instead."]
      : stuck("This task is not on hold.");
    case "reconcile": return code =>
      code === "forbidden" ? stuck("This task has no open outcome to settle.")
      : code === "invalid_transition" ? stuck(intent.outcome === "effect_observed"
        ? "Only an unknown outcome can be reported as done." : "This task has no unknown outcome.")
      : undefined;
    case "handoff": return code => {
      if (code === "unpaired") return ["expired", "The new owner has no active working session."];
      if (code !== "forbidden") return undefined;
      const { activeRevision, owner } = job();
      return activeRevision !== null
        ? ["conflict", "This task may still have effects. Settle its outcome first."]
        : !owner ? stuck("This task has no owner yet.")
        : tx.session(intent.target)?.role !== "builder" ? notBuilder
        : owner === intent.target ? ["invalid", "That agent already owns this task."] : notBuilder;
    };
    case "retire": return () => undefined;
  }
}

function summary(intent: Body<TaskKind>, result: Record<string, unknown>) {
  switch (intent.kind) {
    case "deliver": return "Offered the task to the primary builder.";
    // The service puts two crossed instructions on hold instead of choosing.
    case "correct": return result.version === intent.taskVersion + 1
      ? "Changed the instruction. An owner must take it on before work continues."
      : "The task has two different instructions now. Work waits for your decision.";
    case "cancel": return result.phase === "cancelled" ? "Cancelled the task."
      : "Asked to stop the task. Settle its outcome to finish.";
    case "interrupt": return "Interrupted the task. Its outcome is unknown.";
    case "verify": return "Checked the result. The task is done.";
    case "resolve": return "Resolved the hold.";
    case "reconcile": return {
      stopped: "Confirmed that the work stopped. The task is closed.",
      partial: "The task is partly done. It stays on hold.",
      effect_observed: "Recorded the result. It still needs a check.",
      no_effect: "Confirmed that the work had no effect."
    }[intent.outcome];
    case "handoff": return "Handed the task over. The new owner must take it on before work continues.";
    case "retire": return intent.outcome === "failed" ? "Closed the task as failed." : "Closed the task as replaced.";
  }
}

// The service checks the version, ownership, holds, freeze and the state of
// the attempt. This only names its command and explains its answer.
export function advance({ tx, name }: Step, intent: Body<TaskKind>, barOf: TaskBar): Committed {
  const bar = intent.kind === "handoff" ? barOf(intent.target, () => readTask(tx, intent.taskId).job) : null;
  if (bar) refuse(...bar);
  const op = intent.kind === "retire" ? (intent.outcome === "failed" ? "fail" : "supersede") : intent.kind;
  const result = command(tx, {
    op, opId: name(), id: intent.taskId, version: intent.taskVersion,
    ...("evidence" in intent ? { evidence: intent.evidence } : {}),
    ...(intent.kind === "correct" ? { instruction: intent.instruction } : {}),
    ...(intent.kind === "handoff" ? { target: intent.target } : {}),
    ...(intent.kind === "reconcile" ? { outcome: intent.outcome } : {})
  }, refine(tx, intent));
  return { target: intent.taskId, result: stored(result), summary: summary(intent, result) };
}
