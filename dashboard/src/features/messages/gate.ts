import type { Address, Capability, WorkspaceView } from "../../contracts";
import { certainlyHere } from "../../shared/elsewhere";
import { secretNeedsReader, secretText } from "../../shared/secret";
import type { Draft } from "./compose";
import { barrier, reach, roleWait, type Target } from "./model";

const blocked = (reason: string): Capability => ({ available: false, reason });

// The first thing that stops sending. A serious one needs more than typing.
// waiting means that this same message was sent and got no answer yet.
export function sendGate(view: WorkspaceView, able: Capability, draft: Draft, to: Address | null, target: Target,
  waiting: boolean, nameOf: (id: string) => string): { gate?: Capability; serious: boolean } {
  if (!able.available) return { gate: able, serious: true };
  if (!to) {
    return { serious: false, gate: blocked(target.kind === "group" ? "Choose at least two agents. For one agent, send it directly."
      : `Choose ${target.kind === "role" ? "a role" : "an agent"} first.`) };
  }
  const { agents, missing } = reach(view, to);
  if (missing.length) {
    return { serious: true, gate: blocked(
      `${missing.map(nameOf).join(", ")} ${missing.length === 1 ? "is" : "are"} not in this workspace now.`) };
  }
  // A role without a working primary accepts the message. It waits for the next one.
  const waits = to.kind === "role" && roleWait(view, to.role) !== null;
  const unable = waits ? [] : agents.flatMap(agent => {
    const stop = barrier(view, agent);
    return stop?.never ? [`${agent.name} ${stop.text.charAt(0).toLowerCase()}${stop.text.slice(1)}`] : [];
  });
  if (!waits && unable.length === agents.length) return { serious: true, gate: blocked(unable.join(" ")) };
  // A link to something that left the view is never sent unseen.
  if (draft.replyTo !== null && !view.messages.some(message => message.id === draft.replyTo)) {
    return { serious: true, gate: blocked("The message that you answer is not in this view any more. Remove that link first.") };
  }
  if (draft.taskId !== null && !view.tasks.some(task => task.id === draft.taskId)) {
    return { serious: true, gate: blocked("The task that you linked is not in this view any more. Remove that link first.") };
  }
  if (!draft.text.trim()) return { serious: false, gate: blocked("Write the message first.") };
  const secret = secretText(draft.text);
  const far = secret ? agents.filter(agent => !certainlyHere(view, agent)) : [];
  if (far.length) {
    return { serious: true, gate: blocked(`This message looks like it holds ${secret}. Such a message is never sent to another computer, and ` +
      `${far.map(agent => agent.name).join(", ")} ${far.length === 1 ? "is" : "are"} not on this one, or that is not known. ` +
      "Remove that part, or write to an agent on this computer.") };
  }
  if (secret && to.kind === "role" && waits) return { serious: true, gate: blocked(secretNeedsReader(to.role)) };
  if (waiting) {
    return { serious: true, gate: blocked("This same message got no answer yet. Retry that request so it cannot be sent twice.") };
  }
  return { serious: false };
}
