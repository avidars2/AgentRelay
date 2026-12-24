// #39. Text delivery for the dashboard service. Text is data: nothing here
// runs it, parses it for commands or builds a tool call from it.
export {
  createMessageProvider, answerTimeoutMs, longestHoldMs, mostSince, type MessageOptions, type MessageService, type Timers
} from "./provider.js";
export { createCoordinationTransport, type CoordinationTransport, type SessionLink } from "./coordination.js";
// send() and every other method reject with MessageRefused for a refusal. Its
// code is a DenialCode and its message is for the operator, so a caller answers
// { status: "denied", code: error.code, message: error.message }.
export { MessageRefused, type Posted } from "./input.js";
export { mostWindowHours, none, textLimits, TextRefused, type LimitName } from "./chain.js";
export type { OwnMessage, Stored, Written } from "./provider.js";
export type { Barrier, Outbound, Route, RouteRefusal, Submission, TextTransport, TransportEvent } from "./transport.js";
