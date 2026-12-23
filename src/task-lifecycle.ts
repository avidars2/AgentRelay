// Service-side rules only. Callers must authenticate and authorize each
// action, then persist the returned version before dispatching any effect.
import { Denied } from "./protocol.js";

type Phase = "created" | "delivered" | "accepted" | "running" |
  "verification" | "correction" | "cancelling" | "uncertain" |
  "cancelled" | "completed" | "failed" | "superseded";

export type Task = Readonly<{
  version: number;
  revision: number;
  phase: Phase;
  owner: string | null;
  changedAt: number;
  // This stays bound to the original revision through a correction.
  activeRevision: number | null;
}>;

type Action =
  | { kind: "deliver" | "correct" | "cancel" | "verify" | "interrupt" }
  | { kind: "accept" | "start" | "report" | "acknowledge"; session: string }
  | { kind: "reconcile"; outcome: "no_effect" | "effect_observed" };

export function createTask(now: number): Task {
  return {
    version: 1, revision: 1, phase: "created", owner: null,
    changedAt: now, activeRevision: null
  };
}

export function isTerminal(task: Task) {
  return ["completed", "cancelled", "failed", "superseded"].includes(task.phase);
}

export function transition(
  task: Task, expectedVersion: number, action: Action, now: number
): Task {
  if (task.version !== expectedVersion) throw new Denied("stale_version");
  if (isTerminal(task)) {
    throw new Denied("terminal");
  }
  if ("session" in action) {
    if (!action.session.trim()) throw new Denied("missing_session");
    if (action.kind !== "accept" && task.owner !== action.session) {
      throw new Denied("not_owner");
    }
  }

  function next(phase: Phase, changes: Partial<Task> = {}): Task {
    return { ...task, ...changes, phase, changedAt: now, version: task.version + 1 };
  }

  switch (action.kind) {
    case "deliver":
      if (task.phase === "created") return next("delivered");
      break;
    case "accept":
      if (task.phase === "delivered" && !task.owner) {
        return next("accepted", { owner: action.session });
      }
      break;
    case "start":
      if (task.phase === "accepted" && task.activeRevision === null) {
        return next("running", { activeRevision: task.revision });
      }
      break;
    case "report":
      if (task.phase === "running" && task.activeRevision === task.revision) {
        return next("verification");
      }
      break;
    case "verify":
      if (task.phase === "verification" && task.activeRevision === task.revision) {
        return next("completed", { activeRevision: null });
      }
      break;
    case "correct":
      if (task.phase === "cancelling") break;
      return next(task.owner ? "correction" : "created", {
        revision: task.revision + 1
      });
    case "acknowledge":
      if (task.phase === "correction" && task.activeRevision === null) {
        return next("accepted");
      }
      break;
    case "cancel":
      if (task.phase === "cancelling") break;
      return next(task.activeRevision === null ? "cancelled" : "cancelling");
    case "interrupt":
      if (task.phase === "running") return next("uncertain");
      break;
    case "reconcile":
      if (task.activeRevision === null) break;
      if (action.outcome === "effect_observed") {
        // A real effect never grants permission to execute a second time.
        // Superseded or cancelled results require separate owner review.
        if (task.phase === "uncertain") return next("verification");
        break;
      }
      if (action.outcome !== "no_effect") break;
      if (task.phase === "cancelling") return next("cancelled", { activeRevision: null });
      if (task.phase === "correction") return next("correction", { activeRevision: null });
      if (task.phase === "uncertain") return next("accepted", { activeRevision: null });
      break;
  }
  throw new Denied("invalid_transition");
}
