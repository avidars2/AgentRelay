// A chat that joins with the name of an agent whose chat is gone. By the rule it
// is a stranger, because its key belongs to its name and its conversation. This
// only finds the agent that the operator may want to give a new session for it.
import type { Agent, Client, WorkspaceView } from "../../contracts";

const plain = (name: string) => name.trim().toLowerCase();
// The connection of its chat has ended. An ended session on an open connection is "expired".
export const isGone = (agent: Agent) => agent.state === "offline";

export type Returning =
  | { is: "offer"; agent: Agent }
  // The chat of that agent is still connected, so two chats say one name.
  | { is: "taken"; agent: Agent }
  | { is: "several"; agents: Agent[] };

// Only chats of this computer: another one does not say what name its chats took.
// An agent whose access was revoked is no match, because the operator took it away.
export function returning(view: WorkspaceView, client: Client | undefined): Returning | null {
  const said = client?.kind === "client" ? client.claims?.name : undefined;
  if (!client || said === undefined) return null;
  const same = view.agents.filter(agent => agent.kind === "client" && agent.session && agent.machine === client.machine &&
    (plain(agent.name) === plain(said) || agent.claims?.name === said));
  const open = same.find(agent => !isGone(agent));
  return open ? { is: "taken", agent: open } : same.length > 1 ? { is: "several", agents: same }
    : same[0] ? { is: "offer", agent: same[0] } : null;
}
// Other chats that wait and say the same name.
export const namesakes = (view: WorkspaceView, client: Client) => view.clients.filter(other => other.id !== client.id &&
  other.kind === "client" && other.machine === client.machine && other.claims?.name !== undefined && other.claims.name === client.claims?.name);
