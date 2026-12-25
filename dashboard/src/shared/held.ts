import type { Agent } from "../contracts";

// Why a text for an agent waits or is refused, in the words of the service. A
// live view shows what the service wrote for each result, so the preview and
// every hint use the same sentences. held.test.ts compares them with it.
export const held = {
  frozen: "Everything is frozen. It is sent after you resume.",
  paused: "This agent is paused. It is sent after you resume the agent.",
  usage: "This agent has used up its usage. It is sent after its client reports that there is some again.",
  untrusted: "The machine of this agent is not trusted now.",
  // No view says that another machine is frozen. Only a result can.
  frozenThere: "The machine of this agent is frozen. It is sent after its operator resumes.",
  offline: "The machine of this agent is not connected. It is sent after it reconnects.",
  // For a chat that joined through a connector, whether it can be woken or not.
  looks: "It waits until this agent looks for its messages.",
  // What a text says that has left and still waits for its answer.
  sent: "Sent. No answer has arrived yet.",
  busy: "The text session is answering an earlier message. This one waits its turn.",
  // A new text is refused. One that waited already goes on waiting.
  // ended is for a guest, over for a chat that joined through a connector.
  over: "The working session of this agent has ended. Extend it or start a new one.",
  ended: "The working session of this agent has ended. Extend it or start a new one, then connect its text session again.",
  lost: "This agent has no usable text session now. This message waits for a new one, until it is older than a message may be."
} as const;
export const endedOf = ({ kind }: Pick<Agent, "kind">) => kind === "client" || kind === "remote" ? held.over : held.ended;

// What the service wrote for busy before its words changed. A row that waits
// keeps it until the service tries again to hand that message over.
export const busyBefore = "The session is answering an earlier text. This one waits its turn.";
