// The one connection of the service to the relay: the challenge, the claim, the envelope, the
// beat and the way back after a loss, and who of the waiting browsers sends next. It gives a
// browser's bytes on and reads none of them. docs/ar11/channel.md has every rule, and a relay
// that keeps to none of them costs no more than the bounds below.
import { createHash, createPrivateKey, sign, type KeyObject } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { WebSocket, type ClientOptions } from "ws";
import {
  beatMs, challengePath, challengeWaitMs, channelVersion, claimHeader, claimSizes, labels, subprotocols
} from "../../../dashboard/src/live/contracts/channel.js";
import type { Clocks, Timers } from "../../../dashboard/src/live/contracts/ends.js";
import {
  closeCodes, encode, readFromRelay, relayLimits, replacedBy, type FromService, type KnockEntry
} from "../../../relay/src/wire.js";
import { publicBytesOf } from "./seal.js";

const minute = 60_000;
// Browsers in one list of knocks.
export const mostBrowsers = 8;
const windowMs = 10_000;
// When the service ends a browser, what that browser had sent already still comes. So this many
// messages for browsers that are gone can reach the service in one window through a relay that
// keeps to its own limits, if every browser does its worst.
const { opensAtOnce, opensPerSecond, admitted, waitingForAdmit, messagesPerSecond, earlyMessages } = relayLimits;
const windowSeconds = windowMs / 1_000;
const refusedOpens = 200;
// Of one browser: new connections, and those from before the window. Each may send twice the
// messages of a second at once. In its places it goes on at the steady rate until "close" arrives.
const connectionsInWindow = opensAtOnce + opensPerSecond * windowSeconds + admitted + waitingForAdmit;
const straysOfOne = connectionsInWindow * 2 * messagesPerSecond + admitted * messagesPerSecond * windowSeconds;
export const honestStrays = mostBrowsers * straysOfOne + refusedOpens * earlyMessages;
export const linkBounds = {
  // From the claim to its answer, the connection included.
  claimMs: 10_000,
  // The usual wait: doubled each time, and up to half of it more by chance.
  firstWaitMs: 1_000,
  lastWaitMs: 60_000,
  // A link that held so long starts the usual wait anew.
  heldMs: 60_000,
  refusedRoomMs: minute,
  tooManyClaimsMs: 5_000,
  // For a service that was replaced. The last one repeats.
  replacedMs: [5 * minute, 10 * minute, 20 * minute, 40 * minute, 60 * minute],
  // Refused opens, and messages for browsers that are gone, within one stretch of time.
  refusedOpens,
  // Above what an honest relay can bring about, so that no browser can end the link for the others.
  strays: 2 * honestStrays,
  withinMs: windowMs,
  // What waits in the socket. Each message counts relayLimits.messageCost more than it is long.
  socketBytes: 262_144,
  controlBytes: 1_048_576,
  stalledMs: 60_000,
  // Pieces of one message, as at the relay.
  fragments: 64,
  chunks: 1_024,
  // Answers to pings that wait to be written, as at the relay. The next ping ends the link.
  pongs: 10,
  headerBytes: 8_192
} as const;
export const turnBounds = {
  // A first view waits so long for others, and so long after the last one that began.
  patienceMs: 5_000,
  brakeMs: 20_000,
  // Then the page is told "busy".
  busyMs: 5 * minute
} as const;

export type Moment = readonly [wall: number, steady: number];
// The larger of what both clocks say. A clock that gives no number has gone too far.
export function clocksOf(clocks: Clocks) {
  const now = (): Moment => [clocks.wall(), clocks.steady()];
  return {
    now,
    since(then: Moment) {
      const at = now();
      const passed = Math.max(0, at[0] - then[0], at[1] - then[1]);
      return Number.isFinite(passed) ? passed : Infinity;
    }
  };
}

export type RelayAddress = {
  secure: boolean;
  // Where to connect.
  host: string; port: number;
  // What the claim signs and the Host line says.
  name: string;
  // What the certificate must be for.
  certificate: string;
};
// Only the one spelling that both sides have in their configuration. Without TLS it is this
// computer only, and by number, so that nobody is asked where "localhost" is.
export function readAddress(text: string): RelayAddress {
  const [, scheme, host = "", written] = /^(wss?):\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([1-9][0-9]{0,4}))?\/?$/.exec(text) ?? [];
  let same = false;
  try { same = host !== "" && !host.includes("..") && new URL(text).hostname === host; } catch { /* refused below */ }
  const secure = scheme === "wss";
  const port = written === undefined ? secure ? 443 : 80 : Number(written);
  if (!same || port > 65_535) throw TypeError("The address of the relay looks like wss://agents.example.com");
  const here = host === "localhost" || host === "127.0.0.1";
  if (!secure && !here) throw TypeError("Without TLS the relay can only be on this computer");
  return { secure, host: secure ? host : "127.0.0.1", port, name: port === 443 ? host : `${host}:${port}`, certificate: host };
}

const roomKeyStart = Buffer.from("302e020100300506032b657004220420", "hex");
export function roomKeyOf(raw: Uint8Array): KeyObject {
  if (raw.length !== 32) throw TypeError("A room key has 32 bytes");
  const der = Buffer.concat([roomKeyStart, raw]);
  try { return createPrivateKey({ key: der, format: "der", type: "pkcs8" }); } finally { der.fill(0); }
}
export function workspaceOf(room: KeyObject): Buffer {
  return createHash("sha256").update(`${labels.room}\0`, "latin1").update(publicBytesOf(room)).digest();
}
// The value of the header. Everything but the challenge is this program's own, so a relay that
// asks for a signature over something else gets none.
export function claimOf(room: KeyObject, name: string, process: Uint8Array, challenge: Uint8Array, takeover: boolean): string {
  if (challenge.length !== claimSizes.challenge || process.length !== claimSizes.process) throw TypeError("A field of the claim has the wrong size");
  const length = Buffer.alloc(2);
  length.writeUInt16BE(name.length);
  const last = Buffer.from([channelVersion, takeover ? 1 : 0]);
  const signature = sign(null, Buffer.concat([
    Buffer.alloc(64, " "), Buffer.from(`${labels.claim}\0`, "latin1"), length, Buffer.from(name, "latin1"), workspaceOf(room), challenge, process, last
  ]), room);
  return Buffer.concat([publicBytesOf(room), challenge, signature, process, last]).toString("base64url");
}

// An open connection to the relay, whatever it runs over.
export type Carrier = {
  // left() when the message has left this program, or never.
  send(bytes: Uint8Array, left: () => void): void;
  // Closes after everything before it.
  finish(): void;
  // Ends at once. Harmless when it is over.
  cut(): void;
};
export type Dialled = {
  opened(carrier: Carrier): void;
  // Once, instead of opened(): the status of the answer, or null when there was none.
  refused(step: "challenge" | "claim", status: number | null): void;
  // Null for a message that is not binary.
  message(bytes: Uint8Array | null): void;
  // Once, after opened().
  closed(code: number, reason: string): void;
};
// One try. What it returns gives it up, and nothing is told after that.
export type Dial = (claim: (challenge: Uint8Array) => string, tell: Dialled) => () => void;
// Only tests give these: where to connect instead, and whose certificates count.
export type DialSeams = { host?: string; port?: number; ca?: string };

export function dialRelay(address: RelayAddress, given: { clocks: Clocks; timers: Timers }, seams: DialSeams = {}): Dial {
  const { timers } = given;
  const { now, since } = clocksOf(given.clocks);
  const { secure, name } = address;
  const host = seams.host ?? address.host, port = seams.port ?? address.port;
  const network = {
    host, port, insecureHTTPParser: false, maxHeaderSize: linkBounds.headerBytes,
    // Written out, so that no variable of the environment turns the check off.
    ...secure && { rejectUnauthorized: true, minVersion: "TLSv1.2" as const, ...!isIP(address.certificate) && { servername: address.certificate }, ...seams.ca && { ca: seams.ca } }
  };

  function ask(done: (challenge: Buffer | null, status: number | null) => void): () => void {
    let over = false;
    let status: number | null = null;
    const started = now();
    const request = (secure ? https : http).request({
      ...network, agent: false, setHost: false, method: "GET", path: challengePath, headers: { Host: name, "Accept-Encoding": "identity" }
    });
    const giveUp = () => {
      over = true;
      timers.clear(timer);
      request.destroy();
    };
    const end = (challenge: Buffer | null) => {
      if (over) return;
      giveUp();
      done(since(started) <= challengeWaitMs ? challenge : null, status);
    };
    const timer = timers.set(() => end(null), challengeWaitMs + 1);
    request.removeHeader("Connection");
    request.on("error", () => end(null));
    request.on("close", () => end(null));
    request.on("response", answer => {
      status = answer.statusCode ?? null;
      answer.on("error", () => end(null));
      if (status !== 200 || answer.headers["content-encoding"] !== undefined) return end(null);
      const parts: Buffer[] = [];
      let size = 0;
      answer.on("data", (part: Buffer) => {
        size += part.length;
        if (size > claimSizes.challenge) return end(null);
        parts.push(part);
      });
      answer.on("end", () => end(answer.complete && size === claimSizes.challenge ? Buffer.concat(parts) : null));
    });
    request.end();
    return giveUp;
  }

  function upgrade(claim: string, tell: Dialled): () => void {
    let phase: "waiting" | "open" | "over" = "waiting";
    let status: number | null = null;
    // ws reads two of these that its types do not name.
    const options: ClientOptions & { closeTimeout: number; maxPendingAutoPongs: number } = {
      ...network, headers: { Host: name, [claimHeader]: claim }, perMessageDeflate: false, followRedirects: false,
      maxPayload: relayLimits.toService, maxFragments: linkBounds.fragments, maxBufferedChunks: linkBounds.chunks,
      maxPendingAutoPongs: linkBounds.pongs, closeTimeout: 2_000
    };
    const socket = new WebSocket(`${secure ? "wss" : "ws"}://${host}:${port}/`, [subprotocols.room], options);
    const cut = () => {
      phase = "over";
      timers.clear(timer);
      socket.terminate();
    };
    const refuse = () => {
      if (phase !== "waiting") return;
      cut();
      tell.refused("claim", status);
    };
    const timer = timers.set(refuse, linkBounds.claimMs);
    // close follows each of them.
    socket.on("error", () => {});
    socket.on("unexpected-response", (_, answer) => {
      status = answer.statusCode ?? null;
      answer.on("error", () => {});
      refuse();
    });
    socket.on("open", () => {
      if (phase !== "waiting") return;
      if (socket.extensions !== "" || socket.protocol !== subprotocols.room) return refuse();
      phase = "open";
      timers.clear(timer);
      tell.opened({
        send: (bytes, left) => socket.send(bytes, { binary: true, compress: false }, error => { if (!error) left(); }),
        finish: () => socket.close(1000),
        cut
      });
    });
    socket.on("message", (data, isBinary) => { if (phase === "open") tell.message(isBinary ? data as Buffer : null); });
    socket.on("close", (code, reason) => {
      if (phase === "waiting") return refuse();
      if (phase !== "open") return;
      phase = "over";
      tell.closed(code, reason.toString("latin1"));
    });
    return cut;
  }

  return (claim, tell) => {
    let giveUp = ask((challenge, status) => {
      if (!challenge) return tell.refused("challenge", status);
      try { giveUp = upgrade(claim(challenge), tell); } catch { tell.refused("claim", null); }
    });
    return () => giveUp();
  };
}

// One browser on the link, for whoever holds its end of the sealed channel. After close() or
// after the browser has gone all of these do nothing.
export type Wire = {
  send(bytes: Uint8Array): void;
  admit(): void;
  // After everything that was sent before.
  close(): void;
  // Of this browser, in the socket.
  readonly waiting: number;
};
export type Receiver = { message(bytes: Uint8Array): void; closed(): void };
export type LinkState = "off" | "connecting" | "connected" | "waiting" | "replaced" | "refused";
export type LinkEvent =
  | { event: "connected" }
  // A link that was there, and why this side ended it. "closed": the relay did, or the line broke.
  | { event: "lost"; why: "closed" | "envelope" | "number" | "opens" | "strays" | "control" | "silent" | "stalled" }
  | { event: "notConnected"; step: "challenge" | "claim"; status: number | null }
  | { event: "roomRefused" }
  | { event: "replaced" };
type Lost = Extract<LinkEvent, { event: "lost" }>["why"];

export type LinkOptions = {
  dial: Dial;
  room: KeyObject;
  name: string;
  // Drawn once for each start of the program.
  process: Uint8Array;
  clocks: Clocks;
  timers: Timers;
  // From 0 up to 1.
  random(): number;
  // The list as it is now.
  knocks(): KnockEntry[];
  // Whether a digest, in hex, is in that list.
  knows(id: string): boolean;
  // A browser within the bounds. Null refuses it.
  opened(wire: Wire, id: string): Receiver | null;
  // An open was refused here, before anything was computed.
  refused(why: "unknown" | "busy"): void;
  // There is more room in the socket.
  onRoom(): void;
  tell(event: LinkEvent): void;
};

// How often something came within the last stretch. True while it is not too often.
function within(most: number, steady: () => number) {
  // The oldest that counts is at first. What lies before it goes when it is half of the list, or
  // each message would cost as much as the list is long.
  let times: number[] = [];
  let first = 0;
  return () => {
    const now = steady();
    while (first < times.length && now - times[first]! >= linkBounds.withinMs) first++;
    if (first * 2 > times.length) {
      times = times.slice(first);
      first = 0;
    }
    return times.push(now) - first <= most;
  };
}

export function createLink(options: LinkOptions) {
  const { room, name, process, clocks, timers } = options;
  const { now, since } = clocksOf(clocks);
  let state: LinkState = "off";
  let stopped = false;
  // For good once another process took the room. Then this one takes only an empty one.
  let replaced = false;
  let turnedAway = 0;
  let failures = 0;
  let timer: unknown;
  let giveUp = () => {};
  let current: ReturnType<typeof serve> | null = null;
  let whenOver = () => {};
  // What was last told of a failed try. The same again is not told.
  let told = "";

  const again = (ms: number, as: LinkState) => {
    if (stopped) return;
    state = as;
    timer = timers.set(attempt, ms);
  };
  function usualWait() {
    const ms = Math.min(linkBounds.lastWaitMs, linkBounds.firstWaitMs * 2 ** failures++);
    return ms + ms / 2 * Math.min(1, Math.max(0, options.random() || 0));
  }
  function giveWay() {
    if (!replaced) options.tell({ event: "replaced" });
    replaced = true;
    const waits = linkBounds.replacedMs;
    again(waits[Math.min(turnedAway++, waits.length - 1)]!, "replaced");
  }

  function attempt() {
    if (stopped) return;
    if (state !== "replaced") state = "connecting";
    giveUp = options.dial(challenge => claimOf(room, name, process, challenge, !replaced), {
      opened(carrier) {
        if (stopped) return carrier.cut();
        turnedAway = 0;
        told = "";
        state = "connected";
        current = serve(carrier);
        options.tell({ event: "connected" });
        current.begin();
      },
      refused(step, status) {
        if (stopped) return;
        const seen = `${step} ${status}`;
        // To a claim with takeover the relay never says that, so then it is like any other answer.
        if (step === "claim" && status === 409 && replaced) return giveWay();
        if (step === "claim" && status === 403) {
          if (told !== seen) options.tell({ event: "roomRefused" });
          told = seen;
          return again(linkBounds.refusedRoomMs, "refused");
        }
        if (told !== seen) options.tell({ event: "notConnected", step, status });
        told = seen;
        const ms = usualWait();
        again(step === "claim" && status === 429 ? Math.max(linkBounds.tooManyClaimsMs, ms) : ms, "waiting");
      },
      message: bytes => current?.message(bytes),
      closed: (code, reason) => current?.lose("closed", code, reason)
    });
  }

  function serve(carrier: Carrier) {
    const opened = now();
    let over = false;
    // The number of the last browser that the relay has told.
    let last = 0;
    const live = new Map<number, { id: string; admitted: boolean; waiting: number; receiver: Receiver | null }>();
    // For each digest: the opens that it may still make, filled evenly.
    const stores = new Map<string, { left: number; at: number }>();
    const mayRefuse = within(linkBounds.refusedOpens, clocks.steady);
    const mayStray = within(linkBounds.strays, clocks.steady);
    let data = 0, control = 0;
    let heard = opened, beaten = opened;
    // Since when nothing has left, while something waits.
    let stalled: Moment | null = null;
    let watch: unknown;

    function lose(why: Lost, code = 0, reason = "") {
      if (over) return;
      over = true;
      current = null;
      timers.clear(watch);
      carrier.cut();
      const gone = [...live.values()];
      live.clear();
      for (const { receiver } of gone) receiver?.closed();
      const held = clocks.steady() - opened[1];
      if (held >= linkBounds.heldMs) failures = 0;
      whenOver();
      if (stopped) return;
      const by = code === closeCodes.replaced ? replacedBy(reason) : null;
      // Its own number is that of an older connection of this very process.
      if (by && !Buffer.from(by).equals(process)) return giveWay();
      options.tell({ event: "lost", why });
      again(usualWait(), "waiting");
    }
    function push(item: FromService, browser?: { waiting: number }) {
      if (over || stopped) return;
      const bytes = encode(item);
      const cost = bytes.length + relayLimits.messageCost;
      if (!browser && control + cost > linkBounds.controlBytes) return lose("control");
      stalled ??= now();
      if (browser) {
        data += cost;
        browser.waiting += cost;
      } else control += cost;
      const left = () => {
        if (browser) {
          data -= cost;
          browser.waiting -= cost;
        } else control -= cost;
        stalled = data + control > 0 ? now() : null;
        if (!over) options.onRoom();
      };
      try { carrier.send(bytes, left); } catch { lose("closed"); }
    }

    // The relay takes a list as a whole. One that it has already is not sent again.
    let listed: string | null = null;
    function list() {
      const entries = options.knocks();
      const now = entries.map(({ digest, purpose }) => `${purpose} ${Buffer.from(digest).toString("hex")}`).sort().join();
      if (now === listed) return;
      listed = now;
      push({ kind: "knocks", entries });
    }

    function look() {
      if (since(heard) >= relayLimits.silenceMs) return lose("silent");
      if (stalled && since(stalled) >= linkBounds.stalledMs) return lose("stalled");
      if (since(beaten) >= beatMs) {
        beaten = now();
        push({ kind: "beat" });
      }
      if (!over) arm();
    }
    function arm() {
      const ms = Math.min(beatMs - since(beaten), relayLimits.silenceMs - since(heard), stalled ? linkBounds.stalledMs - since(stalled) : Infinity);
      watch = timers.set(look, Math.max(1, Math.ceil(ms)));
    }

    function refuse(n: number, why: "unknown" | "busy") {
      if (!mayRefuse()) return lose("opens");
      push({ kind: "close", n, code: closeCodes.done });
      options.refused(why);
    }
    // One digest cannot take the places or the time of another.
    function mayOpen(id: string) {
      if ([...live.values()].filter(item => item.id === id && !item.admitted).length >= relayLimits.waitingForAdmit) return false;
      const at = clocks.steady();
      let store = stores.get(id);
      if (!store) stores.set(id, store = { left: relayLimits.opensAtOnce, at });
      if (at > store.at) {
        store.left = Math.min(relayLimits.opensAtOnce, store.left + (at - store.at) / 1_000 * relayLimits.opensPerSecond);
        store.at = at;
      }
      if (store.left < 1) return false;
      store.left--;
      return true;
    }
    function open(n: number, digest: Uint8Array) {
      if (n !== last + 1) return lose("number");
      last = n;
      const id = Buffer.from(digest).toString("hex");
      if (!options.knows(id)) return refuse(n, "unknown");
      if (!mayOpen(id)) return refuse(n, "busy");
      const item = { id, admitted: false, waiting: 0, receiver: null as Receiver | null };
      const here = () => !over && live.get(n) === item;
      live.set(n, item);
      item.receiver = options.opened({
        send(bytes) { if (here()) push({ kind: "data", n, bytes }, item); },
        admit() {
          if (!here() || item.admitted) return;
          item.admitted = true;
          push({ kind: "admit", n });
        },
        close() {
          if (!here()) return;
          live.delete(n);
          push({ kind: "close", n, code: closeCodes.done });
        },
        get waiting() { return item.waiting; }
      }, id);
      if (item.receiver || !here()) return;
      live.delete(n);
      refuse(n, "unknown");
    }

    return {
      lose,
      begin() {
        list();
        if (!over) arm();
      },
      announce: list,
      finish() { carrier.finish(); },
      get data() { return data; },
      get waiting() { return data + control; },
      message(bytes: Uint8Array | null) {
        if (over) return;
        heard = now();
        const item = bytes && readFromRelay(bytes);
        if (!item) return lose("envelope");
        if (item.kind === "beat") return;
        if (item.kind === "open") return open(item.n, item.digest);
        const browser = live.get(item.n);
        if (!browser) {
          // One that ended here a moment ago can still have messages on their way.
          if (item.n > last) return lose("number");
          if (!mayStray()) lose("strays");
          return;
        }
        if (item.kind === "data") return browser.receiver?.message(item.bytes);
        live.delete(item.n);
        browser.receiver?.closed();
      }
    };
  }

  let ending: Promise<void> | undefined;
  function stop(): Promise<void> {
    stopped = true;
    state = "off";
    timers.clear(timer);
    if (!current) {
      giveUp();
      return Promise.resolve();
    }
    const open = current;
    return new Promise<void>(done => {
      whenOver = done;
      open.finish();
    });
  }

  return {
    start() { if (state === "off" && !stopped) attempt(); },
    // The list has changed. Without a link it goes out with the next one.
    announce() { current?.announce(); },
    get state() { return state; },
    // Room for the largest frame that can come next.
    get room() {
      return current !== null && current.data + relayLimits.fromService + relayLimits.messageCost <= linkBounds.socketBytes;
    },
    get waiting() { return current?.waiting ?? 0; },
    // Resolves when the connection is closed. cut() brings that about. Repeated calls share one stop.
    stop: () => ending ??= stop(),
    cut() { current?.lose("closed"); }
  };
}

// One connection as the order of sending sees it.
export type Speaker = {
  // Sends one frame. False when it has none or must wait for a report.
  step(): boolean;
  // Messages that wait, and those that have left whole.
  readonly queued: number;
  readonly done: number;
};
// Who sends next. Ready connections take turns, a frame each, and one whose window is full is
// passed over. A first view is built when it is its turn and not before.
export function createTurns(options: { clocks: Clocks; timers: Timers; room(): boolean }) {
  const { timers } = options;
  const { now, since } = clocksOf(options.clocks);
  // In the order of their turns.
  const ready = new Set<Speaker>();
  const waiting = new Map<Speaker, { since: Moment; begin(): void; busy(): void }>();
  // First views that have begun and not wholly left, with the message that is their last.
  const under = new Map<Speaker, number>();
  let began: Moment | null = null;
  let pumping = false, again = false;
  let timer: unknown;

  function viewIsDue() {
    const [oldest] = waiting.values();
    if (!oldest) return false;
    if (!ready.size) return true;
    return since(oldest.since) >= turnBounds.patienceMs && (!under.size || !began || since(began) >= turnBounds.brakeMs);
  }
  function round() {
    for (const [speaker, last] of under) if (speaker.done >= last) under.delete(speaker);
    for (const [speaker, item] of waiting) if (since(item.since) >= turnBounds.busyMs) {
      waiting.delete(speaker);
      item.busy();
      return true;
    }
    if (!options.room()) return false;
    if (viewIsDue()) {
      const [speaker, item] = [...waiting][0]!;
      waiting.delete(speaker);
      began = now();
      item.begin();
      under.set(speaker, speaker.done + speaker.queued);
      return true;
    }
    const [next] = ready;
    if (!next) return false;
    ready.delete(next);
    if (next.step()) ready.add(next);
    return true;
  }
  function pump() {
    if (pumping) {
      again = true;
      return;
    }
    pumping = true;
    try {
      do {
        again = false;
        while (round());
      } while (again);
    } finally { pumping = false; }
    timers.clear(timer);
    timer = undefined;
    const [oldest] = waiting.values();
    if (!oldest) return;
    const waits = [turnBounds.busyMs - since(oldest.since), turnBounds.patienceMs - since(oldest.since)];
    if (began) waits.push(turnBounds.brakeMs - since(began));
    timer = timers.set(pump, Math.max(1, Math.ceil(Math.min(minute, ...waits.filter(ms => ms > 0)))));
  }

  return {
    pump,
    ready(speaker: Speaker) {
      ready.add(speaker);
      pump();
    },
    // Its first view waits from now on. begin() builds it, and busy() comes instead after five
    // minutes.
    wait(speaker: Speaker, begin: () => void, busy: () => void) {
      waiting.set(speaker, { since: now(), begin, busy });
      pump();
    },
    // It wants no first view any more.
    withdraw(speaker: Speaker) {
      if (waiting.delete(speaker)) pump();
    },
    remove(speaker: Speaker) {
      ready.delete(speaker);
      waiting.delete(speaker);
      under.delete(speaker);
      pump();
    }
  };
}
