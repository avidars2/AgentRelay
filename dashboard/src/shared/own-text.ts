// A text that the operator writes wakes its chat also when a limit on wakes is
// reached. The other rules of waking hold it back like any other.
import type { Agent, Message, WorkspaceView } from "../contracts";
import { clockFrom } from "./format";

// How such a text reaches the agent.
export const reachOfYours = ({ reach }: Pick<Agent, "reach">) => reach?.yours ?? reach ?? null;

const unread = "A notice is in this chat already and it has not looked since. A second one follows only after it looks, or after an hour.";
const inTurn = "A Codex chat that used a tool of AgentRelay just now gets its notice 20 seconds after that.";

// One that he writes on another computer of his passes a limit too, but only so often in
// an hour. Why the next one cannot now, or null.
const noLift = ({ own }: Pick<WorkspaceView, "own">) => own?.restarts != null && own.roomAt !== null
  ? `Your messages from your other computers have lifted limits here as often as you allow in one hour, and that is ${own.restarts}. The next one can at ${clockFrom(own.roomAt)}.` : null;

// Why one that waits has not woken its chat, or null when nothing is known that
// stops it.
export function whyYoursWaits(view: Pick<WorkspaceView, "own">, agent: Pick<Agent, "reach" | "claims" | "wakes">, message?: Pick<Message, "writtenOn" | "hadWake">): string | null {
  const reach = reachOfYours(agent);
  if (!reach) return null;
  // First what holds it back whatever the limits are. No time can be said then.
  if (reach.reason) return `Your message wakes nobody now: ${reach.reason}`;
  const spent = message?.writtenOn === undefined || !agent.reach?.yours ? null
    : message.hadWake ? "It has woken this chat already, and a message passes a limit only once." : noLift(view);
  if (spent) return `Your message wakes nobody now: ${agent.reach!.reason} ${spent}`;
  if (agent.claims?.wake !== "codex") return null;
  return agent.wakes?.days.some(row => row.outcome === "asked") ? unread : inTurn;
}

// Beside the reason of a limit. Null while no limit is reached.
export function yoursAtLimit(view: Pick<WorkspaceView, "own">, { reach }: Pick<Agent, "reach">): string | null {
  if (!reach?.yours) return null;
  return reach.yours.reason ? `This limit does not hold back your own message, but something else does: ${reach.yours.reason}`
    : noLift(view) === null ? "Your own message still wakes it." : `Your own message from this page still wakes it. ${noLift(view)}`;
}
