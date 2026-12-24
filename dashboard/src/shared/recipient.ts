import type { Address, Delivery, WorkspaceView } from "../contracts";

// Who one result of a message is about. A text for a role goes to whoever is
// primary when it leaves, so a former holder is not named for a text that never
// left: it waits for the next primary, or it failed for the role.
export function recipientOf(view: WorkspaceView, to: Address, { agent, state }: Pick<Delivery, "agent" | "state">):
  "agent" | "next" | "role" {
  if (to.kind !== "role") return "agent";
  const known = view.agents.find(item => item.id === agent);
  // While nobody held the role, the service names no agent at all.
  if (!known) return state === "queued" || agent.startsWith("next primary ") ? "next" : "agent";
  if (known.role === to.role && known.primary && known.session) return "agent";
  return state === "queued" ? "next" : state === "failed" ? "role" : "agent";
}
