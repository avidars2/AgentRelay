import type { Role } from "../../../dashboard/src/contracts.js";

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
  // Another machine has the text now, and its reader has not looked yet. It has
  // time until the text is too old.
  | { type: "outcome"; request: string; state: "waiting"; reason: string }
  // It never arrived, or was taken back before its reader saw it. It waits here
  // again and is offered with the next route event.
  | { type: "outcome"; request: string; state: "returned" }
  // unknown can still be followed by the real outcome of the same request.
  | { type: "outcome"; request: string; state: "failed" | "unknown"; reason: string };

// What submit() would answer now, whatever the text says.
export type RouteRefusal = { state: "failed" | "unsupported"; reason: string };

// One text and its reader. role: the role whose primary it is for, or null.
export type Route = { sender: string; agent: string; copy: boolean; role: Role | null };
// failed: no such text can ever be handed to that reader now. held: it waits,
// whatever the reader does, and does not hold back the texts behind it.
export type Barrier = { state: "failed" | "held"; reason: string };

// Carries text and nothing else. A transport never runs, parses or expands it.
export interface TextTransport {
  // Null while a text can leave now or later. "unsupported" means that no session
  // carries text for this agent, so a text that already waits is kept for the
  // next one. "failed" means that this session is used up, so nothing is kept.
  refusal(agent: string): RouteRefusal | null;
  // Why no text of this sender can ever be carried to this agent, or null.
  senderRefusal(sender: string, agent: string): RouteRefusal | null;
  // Why this agent can never get the copy that an orchestrator gets of text
  // between agents, or null. Then such a text is not taken either.
  copyRefusal?(agent: string): string | null;
  // What stands between a stored text and its reader at this moment, or null.
  // Asked before each submit(). Such a text counts nowhere as waiting.
  barrier?(route: Route): Barrier | null;
  submit(text: Outbound): Submission;
  // While frozen nothing new leaves and nothing is sent again. Outcomes of
  // texts that already left are still reported.
  freeze(enabled: boolean): void;
  subscribe(listener: (event: TransportEvent) => void): () => void;
}
