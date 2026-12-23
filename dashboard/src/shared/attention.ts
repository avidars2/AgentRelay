import type { TaskView } from "../contracts";
import { isOpen } from "./format";

// An attempt that may have effects and that only the operator can settle.
export const needsSettling = (task: Pick<TaskView, "phase" | "activeRevision">) => task.activeRevision !== null &&
  (task.phase === "uncertain" || task.phase === "cancelling" || task.phase === "correction");

// The one rule for "needs attention" of tasks, for every count and column.
export const needsAttention = (task: Pick<TaskView, "phase" | "activeRevision" | "hold">) =>
  isOpen(task) && (task.hold !== null || needsSettling(task));
