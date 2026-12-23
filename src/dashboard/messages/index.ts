// #39. Text delivery for the dashboard service. Text is data: nothing here
// runs it, parses it for commands or builds a tool call from it.
export {
  createMessageProvider, answerTimeoutMs, type MessageOptions, type MessageService, type Timers
} from "./provider.js";
export { createCoordinationTransport, type CoordinationTransport, type SessionLink } from "./coordination.js";
export { MessageRefused, type Posted } from "./input.js";
export type { Outbound, Submission, TextTransport, TransportEvent } from "./transport.js";
