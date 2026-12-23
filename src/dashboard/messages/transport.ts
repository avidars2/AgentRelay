import type { Capability } from "../../../dashboard/src/contracts.js";

// One text for one recipient. delivery never changes, so a transport can
// recognise a repeat. sender and copy are attribution, never part of the text.
export type Outbound = { delivery: string; agent: string; sender: string; copy: boolean; text: string };

export type Submission =
  // Handed over. request names it for replay. Its outcome follows as an event,
  // never before submit() has returned.
  | { state: "submitted"; request: string }
  // Nothing left the service. The text stays queued and is offered again after
  // the next route event for this agent.
  | { state: "deferred"; reason: string }
  // Nothing left the service and it is never offered again.
  | { state: "failed" | "unsupported"; reason: string };

export type TransportEvent =
  // The way to this agent changed. Its waiting texts may be offered again.
  | { type: "route"; agent: string }
  | { type: "outcome"; request: string; state: "delivered"; reply: string | null }
  | { type: "outcome"; request: string; state: "acknowledged" | "accepted" }
  // unknown can still be followed by the real outcome of the same request.
  | { type: "outcome"; request: string; state: "failed" | "unknown"; reason: string };

// Carries text and nothing else. A transport never runs, parses or expands it.
export interface TextTransport {
  // Unavailable exactly when submit() would answer "unsupported" for any text.
  capability(agent: string): Capability;
  submit(text: Outbound): Submission;
  // While frozen nothing new leaves and nothing is sent again. Outcomes of
  // texts that already left are still reported.
  freeze(enabled: boolean): void;
  subscribe(listener: (event: TransportEvent) => void): () => void;
}
