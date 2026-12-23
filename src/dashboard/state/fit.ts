// Row limits alone do not bound a view in bytes: long text in many rows can
// pass one frame. The oldest closed tasks leave first, then the oldest
// messages. They stay readable through history. An open task never leaves.
import { isTerminal } from "../../task-lifecycle.js";
import type { WorkspaceView } from "../../../dashboard/src/contracts.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";

// Room for the frame around a view, and for the id lists of a delta that
// replaces every row.
export const viewBytes = limits.frameBytes - 65_536;

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

export function fit(view: WorkspaceView, budget: number): WorkspaceView {
  let excess = bytes(view) - budget;
  if (excess <= 0) return view;
  const left = new Set<unknown>();
  for (const row of [
    ...view.tasks.filter(isTerminal).sort((a, b) => a.changedAt - b.changedAt),
    ...[...view.messages].sort((a, b) => a.at - b.at)
  ]) {
    if (excess <= 0) break;
    left.add(row);
    // The row and the comma that joined it to the next one.
    excess -= bytes(row) + 1;
  }
  const tasks = view.tasks.filter(row => !left.has(row));
  const messages = view.messages.filter(row => !left.has(row));
  return {
    ...view, tasks, messages, omitted: {
      tasks: view.omitted.tasks + view.tasks.length - tasks.length,
      messages: view.omitted.messages + view.messages.length - messages.length
    }
  };
}
