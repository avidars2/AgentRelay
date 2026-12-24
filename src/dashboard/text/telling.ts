// What a chat is told about its own role, and when. The full role prompt comes with
// the first answer of a connection and again after a change. In between, a short
// reminder comes with every Nth message handed over. Nothing is stored: a new
// connection may be a chat that forgot everything, so it is told everything.
import type { Role, Tier } from "../../../dashboard/src/contracts.js";
import { needsApproval, workKinds } from "../../task-policy.js";
import type { RolePart } from "./client-frames.js";
import type { RolePrompts } from "./role-prompts.js";
import type { Grant } from "./rules.js";

// key: what this connection was last told in full. since: messages handed over
// after that, or after the last reminder.
export type Told = { key: string | null; since: number };
export const nothingTold = (): Told => ({ key: null, since: 0 });

// A task to spend or upload never starts without a profile, at any tier. A request in a
// message has no such check, so the words name the operator also where the tier does not.
const always = "Spending and uploads always need the operator.";

export function tierMeans(tier: Tier) {
  const asks = workKinds.filter(kind => needsApproval(tier, kind));
  return asks.length === workKinds.length ? "Ask the operator before any work."
    : `Ask the operator before work of these kinds: ${asks.join(", ")}.${asks.includes("spend") && asks.includes("upload") ? "" : ` ${always}`}`;
}

export function createTelling(prompts: Pick<RolePrompts, "of">) {
  const about = ({ role, tier }: { role: Role; tier: Tier }) => ({ name: role, tier, tierMeans: tierMeans(tier) });
  const keyOf = ({ session, role, tier }: Grant, prompt: string) => JSON.stringify([session, role, tier, prompt]);

  return {
    // The chat asked for it, or has lost an answer.
    full(state: Told, grant: Grant): RolePart {
      const { prompt } = prompts.of(grant.role);
      state.key = keyOf(grant, prompt);
      state.since = 0;
      return { ...about(grant), prompt };
    },
    // What goes with an answer that hands over this many messages, or null.
    next(state: Told, grant: Grant, handed: number): RolePart | null {
      const { prompt, reminder, every } = prompts.of(grant.role);
      if (state.key !== keyOf(grant, prompt)) return this.full(state, grant);
      state.since += handed;
      if (!handed || every === null || state.since < every) return null;
      state.since = 0;
      return { ...about(grant), reminder };
    }
  };
}
