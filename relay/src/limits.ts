// The limits of the server around the core. docs/ar11/channel.md has them in "The relay as
// its own app". Those of the core are in wire.ts.
export const httpLimits = {
  // From the connection to the end of the headers. Looked at every checkMs.
  headersMs: 5_000,
  // Node wants one that is not below headersMs. Every request is answered before its body.
  requestMs: 10_000,
  checkMs: 1_000,
  // From the answer until it has left whole.
  answerMs: 30_000,
  // Target, names and values of all headers together stay below it.
  headerBytes: 24_576,
  // Connections that are no WebSocket. One more closes the oldest without an answer, or the
  // oldest answer on its way when there are more than the second number of those.
  ordinary: 256,
  answers: 128,
  // WebSockets. The next upgrade gets 503.
  webSockets: 3_840,
  // Everything that is open, with those that are closing. The system's own limit may be lower.
  sockets: 4_352,
  // Files that the system must let the process open: the connections, and what Node needs itself.
  openFiles: 4_500,
  // Pings and pongs of one WebSocket.
  pingsAtOnce: 10,
  pingsPerSecond: 1,
  // Pieces of one message: frames of a WebSocket, and parts of the network's stream.
  fragments: 64,
  chunks: 1_024
} as const;
export type HttpLimits = { readonly [K in keyof typeof httpLimits]: number };
