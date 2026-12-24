// One text for one recipient. delivery never changes, so a transport can
// recognise a repeat. sender and copy are attribution, never part of the text.
// After expires a transport neither hands the text over nor repeats it.
export type Outbound = { delivery: string; agent: string; sender: string; copy: boolean; text: string;
  expires: number };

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

// What submit() would answer now, whatever the text says.
export type RouteRefusal = { state: "failed" | "unsupported"; reason: string };

// Carries text and nothing else. A transport never runs, parses or expands it.
export interface TextTransport {
  // Null while a text can leave now or later. "unsupported" means that no session
  // carries text for this agent, so a text that already waits is kept for the
  // next one. "failed" means that this session is used up, so nothing is kept.
  refusal(agent: string): RouteRefusal | null;
  // Why no text of this sender can ever be carried to this agent, or null.
  senderRefusal(sender: string, agent: string): RouteRefusal | null;
  submit(text: Outbound): Submission;
  // While frozen nothing new leaves and nothing is sent again. Outcomes of
  // texts that already left are still reported.
  freeze(enabled: boolean): void;
  subscribe(listener: (event: TransportEvent) => void): () => void;
}
