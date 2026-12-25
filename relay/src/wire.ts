// The envelope between relay and service, the close codes and the limits of the relay.
// docs/ar11/channel.md explains each of them, and tests/ar11-relay-wire.test.ts compares
// the two. The service will import this file too, so it holds nothing of the relay itself.
import { claimSizes, handshakeSizes, sizes } from "../../dashboard/src/live/contracts/channel.js";

// First byte of each message. n is the number of a browser on this link, in 4 bytes.
export const linkKinds = {
  open: 1,    // relay: n and the digest of the knock
  data: 2,    // both: n and one message of the browser or for it
  closed: 3,  // relay: n
  beat: 4,    // both
  admit: 5,   // service: n
  close: 6,   // service: n and a close code, 2 bytes
  knocks: 7   // service: 0 to 64 times a digest and one byte of purpose
} as const;
export const purposes = { browser: 0, enrol: 1 } as const;
export type Purpose = keyof typeof purposes;

export const digestBytes = 32;
const entryBytes = digestBytes + 1;
// Kind and n.
export const dataHeader = 5;
export const lastNumber = 0xffff_ffff;

export const relayLimits = {
  rooms: 16,
  // Entries of one list of knocks.
  knocks: 64,
  // Admitted at the same time in one room.
  browsers: 32,
  enrolments: 1,
  // For each knock. The one of an enrolment has one admitted place.
  admitted: 4,
  waitingForAdmit: 4,
  admitMs: 10_000,
  // Right claims for one room.
  claimsAtOnce: 8,
  claimsPerSecond: 0.2,
  // Characters of all offered names together. The longest right offer has 110.
  offered: 512,
  // Before admission a browser sends messages 1 and 3 of the handshake and nothing else.
  earlyMessages: 2,
  earlyBytes: handshakeSizes[2],
  // Open connections of one room, also those that are ending and those of another version.
  // A sixteenth of what the server takes, so that one stolen room key does not fill it.
  connections: 240,
  // New connections of one knock.
  opensAtOnce: 8,
  opensPerSecond: 1,
  // Messages and bytes from one browser. Twice as much may come at once.
  messagesPerSecond: 60,
  bytesPerSecond: 262_144,
  // The largest messages. The second and third have the header of the envelope.
  fromBrowser: sizes.browserFrame,
  toBrowser: sizes.serviceFrame,
  toService: sizes.browserFrame + dataHeader,
  fromService: sizes.serviceFrame + dataHeader,
  // Bytes that wait: for one browser, in one room and in the whole relay. Each message
  // counts this much more than it is long, because an empty one takes memory too.
  messageCost: 128,
  waitingBrowser: 524_288,
  waitingRoom: 16_777_216,
  waitingRelay: 67_108_864,
  // From one browser for the service. Above it the relay stops reading from that browser.
  // What was read already still comes, up to the second value.
  waitingService: 131_072,
  waitingServiceMost: 262_144,
  // What the socket to the service holds before the next browser gets its turn.
  linkAhead: 65_536,
  // From a close code until the socket is cut. The longer one is for a browser that the
  // service ends: its goodbye may lie behind a full window on a slow line.
  closeMs: 5_000,
  goodbyeMs: 30_000,
  beatMs: 20_000,
  silenceMs: 60_000,
  logMs: 60_000
} as const;

export const closeCodes = {
  // The service has ended this browser, and said why in a sealed text if at all.
  done: 1000,
  relayStops: 1001,
  // To the service.
  replaced: 4000,
  badEnvelope: 4001,
  silent: 4002,
  numbersUsed: 4003,
  // To a browser.
  serviceGone: 4100,
  notAdmitted: 4101,
  badMessage: 4102,
  tooFast: 4103,
  noPlace: 4104,
  knockGone: 4105,
  // And the version of the service's channel, 0 to 255.
  otherVersion: 4200
} as const;
// What a service may give for a browser, besides 1000. None of them has a meaning yet.
export const serviceCodes = { first: 4500, last: 4599 } as const;

export type FromRelay =
  | { kind: "open"; n: number; digest: Uint8Array }
  | { kind: "data"; n: number; bytes: Uint8Array }
  | { kind: "closed"; n: number }
  | { kind: "beat" };
export type KnockEntry = { digest: Uint8Array; purpose: Purpose };
export type FromService =
  | { kind: "data"; n: number; bytes: Uint8Array }
  | { kind: "beat" }
  | { kind: "admit"; n: number }
  | { kind: "close"; n: number; code: number }
  | { kind: "knocks"; entries: KnockEntry[] };

// A copy with memory of its own, so nobody else's bytes stay alive with it.
function message(kind: number, n: number | null, rest: Uint8Array = new Uint8Array(0)) {
  const bytes = new Uint8Array((n === null ? 1 : dataHeader) + rest.length);
  bytes[0] = kind;
  if (n !== null) viewOf(bytes).setUint32(1, n);
  bytes.set(rest, bytes.length - rest.length);
  return bytes;
}
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.length);

export function encode(item: FromRelay | FromService): Uint8Array {
  switch (item.kind) {
    case "open": return message(linkKinds.open, item.n, item.digest);
    case "data": return message(linkKinds.data, item.n, item.bytes);
    case "closed": return message(linkKinds.closed, item.n);
    case "beat": return message(linkKinds.beat, null);
    case "admit": return message(linkKinds.admit, item.n);
    case "close": return message(linkKinds.close, item.n, Uint8Array.of(item.code >> 8, item.code & 0xff));
    case "knocks": return message(linkKinds.knocks, null,
      Buffer.concat(item.entries.map(entry => Buffer.concat([entry.digest, Uint8Array.of(purposes[entry.purpose])]))));
  }
}

// Both give null for a kind that the other side may not send, for a wrong length and for
// a value that does not exist. The receiver ends the link then.
export function readFromRelay(bytes: Uint8Array): FromRelay | null {
  if (bytes.length === 1) return bytes[0] === linkKinds.beat ? { kind: "beat" } : null;
  if (bytes.length < dataHeader) return null;
  const n = viewOf(bytes).getUint32(1);
  const rest = bytes.subarray(dataHeader);
  if (n === 0) return null;
  switch (bytes[0]) {
    case linkKinds.open: return rest.length === digestBytes ? { kind: "open", n, digest: rest } : null;
    case linkKinds.data: return rest.length > 0 && bytes.length <= relayLimits.toService ? { kind: "data", n, bytes: rest } : null;
    case linkKinds.closed: return rest.length === 0 ? { kind: "closed", n } : null;
    default: return null;
  }
}

export function readFromService(bytes: Uint8Array): FromService | null {
  if (bytes[0] === linkKinds.knocks) return knocksOf(bytes.subarray(1));
  if (bytes.length === 1) return bytes[0] === linkKinds.beat ? { kind: "beat" } : null;
  if (bytes.length < dataHeader) return null;
  const n = viewOf(bytes).getUint32(1);
  const rest = bytes.subarray(dataHeader);
  if (n === 0) return null;
  switch (bytes[0]) {
    case linkKinds.data: return rest.length > 0 && bytes.length <= relayLimits.fromService ? { kind: "data", n, bytes: rest } : null;
    case linkKinds.admit: return rest.length === 0 ? { kind: "admit", n } : null;
    case linkKinds.close: {
      if (rest.length !== 2) return null;
      const code = viewOf(rest).getUint16(0);
      const known = code === closeCodes.done || (code >= serviceCodes.first && code <= serviceCodes.last);
      return known ? { kind: "close", n, code } : null;
    }
    default: return null;
  }
}

function knocksOf(list: Uint8Array): FromService | null {
  if (list.length % entryBytes !== 0 || list.length > relayLimits.knocks * entryBytes) return null;
  const entries: KnockEntry[] = [];
  const seen = new Set<string>();
  for (let at = 0; at < list.length; at += entryBytes) {
    const digest = new Uint8Array(list.subarray(at, at + digestBytes));
    const purpose = list[at + digestBytes];
    if (purpose !== purposes.browser && purpose !== purposes.enrol) return null;
    seen.add(Buffer.from(digest).toString("hex"));
    entries.push({ digest, purpose: purpose === purposes.enrol ? "enrol" : "browser" });
  }
  // The same digest twice could be a browser and an enrolment at once.
  return seen.size === entries.length ? { kind: "knocks", entries } : null;
}

// "Replaced" names the process of the new holder: 16 bytes as the reason of the close.
export const replacedReason = (processId: Uint8Array) => Buffer.from(processId).toString("base64url");
export function replacedBy(reason: string): Uint8Array | null {
  const processId = Buffer.from(reason, "base64url");
  return processId.length === claimSizes.process && processId.toString("base64url") === reason ? new Uint8Array(processId) : null;
}
