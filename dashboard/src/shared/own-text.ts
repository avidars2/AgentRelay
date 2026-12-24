// A text that the operator writes wakes its chat also when a limit on wakes is
// reached. The other rules of waking hold it back like any other.
import type { Agent } from "../contracts";

// How such a text reaches the agent.
export const reachOfYours = ({ reach }: Pick<Agent, "reach">) => reach?.yours ?? reach ?? null;

const unread = "A notice is in this chat already and it has not looked since. A second one follows only after it looks, or after an hour.";
const inTurn = "A Codex chat that used a tool of AgentRelay just now gets its notice 20 seconds after that.";

// Why one that waits has not woken its chat, or null when nothing is known that
// stops it.
export function whyYoursWaits(agent: Pick<Agent, "reach" | "claims" | "wakes">): string | null {
  const reach = reachOfYours(agent);
  if (!reach) return null;
  if (reach.reason) return `Your text wakes nobody now: ${reach.reason}`;
  if (agent.claims?.wake !== "codex") return null;
  return agent.wakes?.days.some(row => row.outcome === "asked") ? unread : inTurn;
}

// Beside the reason of a limit. Null while no limit is reached.
export function yoursAtLimit({ reach }: Pick<Agent, "reach">): string | null {
  if (!reach?.yours) return null;
  return reach.yours.reason ? `This limit does not hold back your own text, but something else does: ${reach.yours.reason}`
    : "Your own text still wakes it.";
}
