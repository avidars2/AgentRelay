import type { Agent, Client, WorkspaceView } from "../contracts";

export const onlyOwn = "No end is only for chats on this computer and on computers marked as your own.";
// Why this chat cannot have a working session without an end, or null when it can. The
// service decides by its own facts, in src/dashboard/sessions/no-end.ts.
export function noEndBar({ noEnd, machines }: WorkspaceView, { kind, machine: id }: Pick<Agent | Client, "kind" | "machine">): string | null {
  if (!noEnd) return "This workspace service has no working sessions without an end.";
  if (!noEnd.available) return noEnd.reason;
  const machine = machines.find(item => item.id === id);
  if (!kind || !machine) return "It is not known yet where this chat joined, so No end cannot be chosen now.";
  return (kind === "client" && machine.host) || (kind === "remote" && !machine.host && machine.own?.agreed) ? null : onlyOwn;
}
