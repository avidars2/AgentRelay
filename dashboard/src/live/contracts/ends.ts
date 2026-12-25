// What the two ends of the sealed channel share beside the values in channel.ts: the
// names of the reasons for which a connection ends, and the clocks they are given. The
// names never travel. docs/ar11/channel.md explains the checks.
import type { byeReasons } from "./channel.js";

export type ByeReason = (typeof byeReasons)[number];
// The numbers of the document. A reason without one has no number there.
export type Check = "H1" | "H2" | "H3" | "H4" | 1 | 2 | 3 | 4 | 5 | 6 | 7 | "N5";

export const endedBy = [
  // The handshake: H1 to H4. "tag" is H3 there and check 2 for a frame.
  "length", "zero", "tag", "unknown",
  // Checks 1 and 3 to 6. "deadline" is check 6 without a frame.
  "size", "kind", "seen", "age", "deadline",
  // Check 7. "early" is a text that may not come before the door has started.
  "messageBytes", "utf8", "beats", "early",
  // N5.
  "pause",
  // A message of the WebSocket that is not binary, and an agreed extension such as compression.
  "text", "extension",
  "handshakeMs", "unopenedBytes", "lastFrame",
  // An ephemeral key of the service came a second time.
  "repeatedKey",
  // Sealing failed, the socket refused a frame, or something else in this program threw.
  "seal", "send", "failed",
  // A sealed goodbye of the service, sent or received.
  "bye",
  // The socket closed. That says nothing about the other end.
  "closed",
  // This program ended it.
  "own"
] as const;
export type EndedBy = (typeof endedBy)[number];
export type Ending = { by: EndedBy; check?: Check; reason?: ByeReason };

// Thrown inside an end and caught there. It carries a name and no content.
export class Refusal extends Error {
  readonly ending: Ending;
  constructor(by: EndedBy, check?: Check) {
    super(by);
    this.ending = check === undefined ? { by } : { by, check };
  }
}

// Milliseconds. An end never reads the time by itself.
export type Clocks = { wall(): number; steady(): number };
export type Timers = { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
