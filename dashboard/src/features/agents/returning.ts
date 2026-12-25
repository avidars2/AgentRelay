// A chat that joins with the name of an agent whose chat is away. By the rule it
// is a stranger, because its key belongs to its name and its conversation. This
// only finds the agent that the operator may want to give a new session for it.
import type { Agent, Client, WorkspaceView } from "../../contracts";

const plain = (name: string) => name.trim().toLowerCase();
// Its chat is not connected now. An ended session on an open connection is "expired".
export const isAway = (agent: Agent) => agent.state === "offline";
// The connector of a chat that is still open connects again by itself, after five
// minutes at most (returnMs in src/connector/chat.ts). One more minute lets it finish.
export const returnMs = 6 * 60_000;
const longAway = (view: WorkspaceView, agent: Agent) =>
  agent.awaySince !== undefined && view.now - agent.awaySince >= returnMs;

export type Returning =
  | { is: "offer"; agent: Agent }
  // Its chat may still come back by itself.
  | { is: "early"; agent: Agent }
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
  const open = same.find(agent => !isAway(agent));
  return open ? { is: "taken", agent: open } : same.length > 1 ? { is: "several", agents: same }
    : same[0] ? { is: longAway(view, same[0]) ? "offer" : "early", agent: same[0] } : null;
}
// Other chats that wait and say the same name.
export const namesakes = (view: WorkspaceView, client: Client) => view.clients.filter(other => other.id !== client.id &&
  other.kind === "client" && other.machine === client.machine && other.claims?.name !== undefined && other.claims.name === client.claims?.name);
