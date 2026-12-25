// Who holds a room, the knocks of browsers, and the way of each message between a browser
// and the service, with the limits of docs/ar11/channel.md. The relay cannot read what it
// forwards. It sees sizes, numbers and times.
import { createHash, timingSafeEqual } from "node:crypto";
import { channelVersion, subprotocols } from "../../dashboard/src/live/contracts/channel.js";
import { exactBytes, type Claim, type Timers } from "./claim.js";
import {
  closeCodes, digestBytes, encode, lastNumber, readFromService, relayLimits as limits, replacedReason,
  type FromRelay, type KnockEntry, type Purpose
} from "./wire.js";

// One open WebSocket, as the core needs it. Whoever joins the core to a server makes it.
export type Socket = {
  // One binary message. left() runs once, when the bytes have left this process.
  send(bytes: Uint8Array, left: () => void): void;
  // No message comes after this but those that were read already.
  pause(): void;
  resume(): void;
  // Closes after everything that was sent before has left.
  close(code: number, reason?: string): void;
  // Ends the socket at once and drops what waits in it.
  cut(): void;
};
export type Receiver = { message(bytes: Uint8Array, binary: boolean): void; closed(): void };
// Answers the upgrade with 101 and this one subprotocol. It does so in the same turn, or
// gives null because the socket has closed meanwhile. No extension may be agreed.
export type Accept = (protocol: string, receiver: Receiver) => Socket | null;

// Kinds of refusals and of ends that the log counts. None names a room, a browser or a value.
export type Refused = "names" | "origin" | "noService" | "knock" | "limit" | "otherVersion" | "socketGone"
  | "claim" | "oldClaim" | "roomHeld"
  | "notAdmitted" | "badMessage" | "tooFast" | "noPlace" | "slow" | "waiting";
export type LinkEnd = "replaced" | "closed" | "badEnvelope" | "silent" | "numbersUsed" | "relayStops";
export type LogEntry =
  | { event: "started" } | { event: "stopped" }
  | { event: "roomTaken" } | { event: "roomLost"; by: LinkEnd }
  | { event: "refused"; kind: Refused; times: number };

export type RoomsOptions = {
  rooms: ReadonlySet<string>;
  // The origin of the page, compared as it stands.
  origin: string;
  now(): number;
  timers: Timers;
  log(entry: LogEntry): void;
  count(kind: Refused): void;
  // The highest number of a browser on one link. Tests lower it.
  lastNumber?: number;
};

// Fills evenly up to `most`. A clock that gives no number earns nothing.
type Store = { take(amount: number, now: number): boolean };
function createStore(most: number, perSecond: number, start: number): Store {
  let level = most;
  let at = start;
  return {
    take(amount, now) {
      if (!Number.isFinite(now)) return false;
      level = Math.min(most, level + Math.max(0, now - at) * perSecond / 1000);
      at = now;
      if (level < amount) return false;
      level -= amount;
      return true;
    }
  };
}

type Knock = { digest: Uint8Array; purpose: Purpose; waiting: number; admitted: number; opens: Store };
type Item = { bytes: Uint8Array; kind: "open" | "data" | "closed"; cost: number };
type Browser = {
  room: Room; link: Link; knock: Knock; n: number; socket: Socket;
  // Messages pass in both directions. False once either side or the relay has ended it.
  live: boolean;
  admitted: boolean;
  // The service may still name it. It keeps its place so long.
  placed: boolean;
  socketOver: boolean;
  opened: number;
  // Waits for its turn on the way to the service, and the cost of the data in it.
  queue: Item[]; queued: number;
  // Cost of what waits in its own socket.
  down: number;
  paused: boolean;
  messages: Store; volume: Store;
  timer: unknown;
};
type Link = {
  room: Room; socket: Socket; process: Uint8Array; version: number;
  over: boolean;
  heardAt: number;
  // Highest number that was given, and the highest that the service was told.
  last: number; told: number;
  // The knocks in 64 places, and their digests side by side. A free place has zeros.
  knocks: Knock[]; digests: Buffer;
  browsers: Map<number, Browser>;
  admitted: Record<Purpose, number>;
  turns: Browser[]; ahead: number; pumping: boolean;
  beatWaits: boolean;
  beat: unknown; silence: unknown;
};
type Room = { link: Link | null; browsers: Set<Browser>; held: number };

const emptyPlaces = Buffer.alloc(limits.knocks * digestBytes);
const placesOf: Record<Purpose, number> = { browser: limits.browsers, enrol: limits.enrolments };
const admittedOf: Record<Purpose, number> = { browser: limits.admitted, enrol: limits.enrolments };
const largestCost = limits.fromBrowser + limits.messageCost;

export type BrowserAnswer = 403 | 503 | null;

export function createRooms(options: RoomsOptions) {
  const { now, timers, count } = options;
  const highest = Math.min(options.lastNumber ?? lastNumber, lastNumber);
  const rooms = new Map<string, Room>([...options.rooms].map(id => [id, { link: null, browsers: new Set(), held: 0 }]));
  let held = 0;

  // --- Sockets ---

  function take(accept: Accept, protocol: string, receiver: Receiver): Socket | null {
    let ready = false;
    let early = false;
    let socket: Socket | null = null;
    try {
      socket = accept(protocol, {
        message: (bytes, binary) => { if (ready) receiver.message(bytes, binary); else early = true; },
        closed: () => { if (ready) receiver.closed(); else early = true; }
      });
    } catch {
      // The upgrade failed. What was thrown may hold the request, so nobody gets it.
    }
    if (socket && early) cut(socket);
    if (!socket || early) {
      count("socketGone");
      return null;
    }
    ready = true;
    return socket;
  }
  function cut(socket: Socket) {
    try { socket.cut(); } catch { /* It is over either way. */ }
  }
  // Closes with a code, and cuts a socket that has not closed in time. Gives the timer.
  function shut(socket: Socket, code: number, ms: number, after: () => void, reason?: string): unknown {
    try { socket.close(code, reason); } catch { /* The timer cuts it. */ }
    return timers.set(after, ms);
  }

  // --- Memory ---

  function hold(room: Room, cost: number) {
    room.held += cost;
    held += cost;
  }
  // Above a limit the browser that holds most is cut, in the room that holds most.
  function relieve(room: Room) {
    while (room.held > limits.waitingRoom) free(largest(room));
    while (held > limits.waitingRelay) {
      free(largest([...rooms.values()].reduce((most, other) => other.held > most.held ? other : most)));
    }
  }
  const largest = (room: Room) =>
    [...room.browsers].reduce((most, other) => other.down + other.queued > most.down + most.queued ? other : most);
  function free(browser: Browser) {
    count("waiting");
    dropData(browser);
    if (browser.live) endBrowser(browser, null);
    else overAtOnce(browser);
  }

  // --- One browser ---

  function dropData(browser: Browser) {
    browser.queue = browser.queue.filter(item => item.kind !== "data");
    hold(browser.room, -browser.queued);
    browser.queued = 0;
  }
  function socketEnded(browser: Browser) {
    browser.socketOver = true;
    timers.clear(browser.timer);
    hold(browser.room, -browser.down);
    browser.down = 0;
    tidy(browser);
  }
  function overAtOnce(browser: Browser) {
    if (browser.socketOver) return;
    socketEnded(browser);
    cut(browser.socket);
  }
  function tidy(browser: Browser) {
    if (browser.socketOver && !browser.placed) browser.room.browsers.delete(browser);
  }
  // The service cannot name it any more, so its place is free.
  function giveUpPlace(browser: Browser) {
    if (!browser.placed) return;
    browser.placed = false;
    const { link, knock } = browser;
    link.browsers.delete(browser.n);
    if (browser.admitted) {
      knock.admitted--;
      link.admitted[knock.purpose]--;
    } else knock.waiting--;
    dropData(browser);
    browser.queue = [];
    tidy(browser);
  }
  function stopHearing(browser: Browser, code: number | null, ms: number = limits.closeMs) {
    browser.live = false;
    timers.clear(browser.timer);
    if (code === null) overAtOnce(browser);
    else browser.timer = shut(browser.socket, code, ms, () => overAtOnce(browser));
  }
  // The relay ends it, with a code or at once. The service hears "closed". What the browser
  // had sent and what still waits here is dropped.
  function endBrowser(browser: Browser, code: number | null) {
    if (!browser.live) return;
    stopHearing(browser, code);
    dropData(browser);
    enqueue(browser, "closed");
  }
  function toBrowser(browser: Browser, bytes: Uint8Array) {
    const cost = bytes.length + limits.messageCost;
    if (browser.down + cost > limits.waitingBrowser) {
      count("slow");
      return endBrowser(browser, null);
    }
    browser.down += cost;
    hold(browser.room, cost);
    let gone = false;
    try {
      // A copy. The message may be a small part of a large buffer, and would keep all of it.
      browser.socket.send(new Uint8Array(bytes), () => {
        if (gone || browser.socketOver) return;
        gone = true;
        browser.down -= cost;
        hold(browser.room, -cost);
      });
    } catch {
      return endBrowser(browser, null);
    }
    relieve(browser.room);
  }

  // --- To the service, by turns ---

  function enqueue(browser: Browser, kind: Item["kind"], bytes?: Uint8Array) {
    const { link, n, knock } = browser;
    if (link.over || !browser.placed) return;
    const item: FromRelay = kind === "data" ? { kind, n, bytes: bytes! } : kind === "open" ? { kind, n, digest: knock.digest } : { kind, n };
    const cost = kind === "data" ? bytes!.length + limits.messageCost : 0;
    if (browser.queue.length === 0) link.turns.push(browser);
    browser.queue.push({ kind, bytes: encode(item), cost });
    browser.queued += cost;
    hold(browser.room, cost);
    pump(link);
  }
  // One message of each browser in turn, while the socket holds little.
  function pump(link: Link) {
    if (link.pumping) return;
    link.pumping = true;
    while (!link.over && link.ahead < limits.linkAhead && link.turns.length > 0) {
      const browser = link.turns.shift()!;
      const item = browser.queue.shift();
      // Its queue was dropped after it had taken its turn.
      if (!item) continue;
      if (browser.queue.length > 0) link.turns.push(browser);
      browser.queued -= item.cost;
      hold(browser.room, -item.cost);
      if (item.kind === "open") link.told = browser.n;
      if (item.kind === "closed") giveUpPlace(browser);
      toLink(link, item.bytes);
      flow(browser);
    }
    link.pumping = false;
  }
  function toLink(link: Link, bytes: Uint8Array, after?: () => void) {
    const cost = bytes.length + limits.messageCost;
    link.ahead += cost;
    let gone = false;
    try {
      link.socket.send(bytes, () => {
        if (gone) return;
        gone = true;
        link.ahead -= cost;
        after?.();
        pump(link);
      });
    } catch {
      cut(link.socket);
      endLink(link, "closed", null);
    }
  }
  // Reading stops while the next message might not fit.
  function flow(browser: Browser) {
    const full = browser.queued + largestCost > limits.waitingService;
    if (!browser.live || full === browser.paused) return;
    browser.paused = full;
    try {
      if (full) browser.socket.pause();
      else browser.socket.resume();
    } catch {
      endBrowser(browser, null);
    }
  }

  // --- The link ---

  function endLink(link: Link, by: LinkEnd, code: number | null, reason?: string, browserCode: number = closeCodes.serviceGone) {
    if (link.over) return;
    link.over = true;
    timers.clear(link.beat);
    timers.clear(link.silence);
    // A link that is not over is always the one of its room.
    link.room.link = null;
    for (const browser of [...link.browsers.values()]) {
      const live = browser.live;
      giveUpPlace(browser);
      if (live) stopHearing(browser, browserCode);
    }
    // Without a code its socket has ended already.
    if (code !== null) link.silence = shut(link.socket, code, limits.closeMs, () => cut(link.socket), reason);
    options.log({ event: "roomLost", by });
  }
  const silent = (link: Link) => !(now() - link.heardAt < limits.silenceMs);
  function watch(link: Link, wait: number) {
    link.silence = timers.set(() => {
      if (silent(link)) endLink(link, "silent", closeCodes.silent);
      else watch(link, Math.max(1, Math.ceil(link.heardAt + limits.silenceMs - now())));
    }, wait);
  }
  function beat(link: Link) {
    link.beat = timers.set(() => {
      beat(link);
      // A second one in a socket that does not move would say nothing new.
      if (link.beatWaits) return;
      link.beatWaits = true;
      toLink(link, encode({ kind: "beat" }), () => { link.beatWaits = false; });
    }, limits.beatMs);
  }

  function fromService(link: Link, bytes: Uint8Array, binary: boolean) {
    if (link.over) return;
    if (silent(link)) return endLink(link, "silent", closeCodes.silent);
    const bad = () => endLink(link, "badEnvelope", closeCodes.badEnvelope);
    const item = binary ? readFromService(bytes) : null;
    if (!item) return bad();
    link.heardAt = now();
    if (item.kind === "beat") return;
    if (item.kind === "knocks") return setKnocks(link, item.entries);
    if (item.n > link.told) return bad();
    const browser = link.browsers.get(item.n);
    // It has ended here, and the service did not know yet.
    if (!browser) return;
    if (item.kind === "close") {
      const live = browser.live;
      giveUpPlace(browser);
      if (live) stopHearing(browser, item.code, limits.goodbyeMs);
      return;
    }
    if (!browser.live) return;
    if (item.kind === "data") return toBrowser(browser, item.bytes);
    if (browser.admitted) return bad();
    admit(browser);
  }
  function admit(browser: Browser) {
    const { link, knock } = browser;
    if (!(now() - browser.opened < limits.admitMs)) return notAdmitted(browser);
    if (knock.admitted >= admittedOf[knock.purpose] || link.admitted[knock.purpose] >= placesOf[knock.purpose]) {
      count("noPlace");
      return endBrowser(browser, closeCodes.noPlace);
    }
    timers.clear(browser.timer);
    browser.admitted = true;
    knock.waiting--;
    knock.admitted++;
    link.admitted[knock.purpose]++;
  }
  function notAdmitted(browser: Browser) {
    count("notAdmitted");
    endBrowser(browser, closeCodes.notAdmitted);
  }

  // The whole list. A knock that stays keeps its counts, so sending the list again gives
  // nobody new places. The browsers of one that is gone are closed.
  function setKnocks(link: Link, entries: readonly KnockEntry[]) {
    const before = link.knocks;
    link.knocks = entries.map(({ digest, purpose }) =>
      before.find(knock => knock.purpose === purpose && Buffer.compare(knock.digest, digest) === 0)
      ?? { digest, purpose, waiting: 0, admitted: 0, opens: createStore(limits.opensAtOnce, limits.opensPerSecond, now()) });
    link.digests = Buffer.alloc(emptyPlaces.length);
    link.knocks.forEach((knock, i) => link.digests.set(knock.digest, i * digestBytes));
    for (const browser of [...link.browsers.values()]) {
      if (!link.knocks.includes(browser.knock)) endBrowser(browser, closeCodes.knockGone);
    }
  }
  // Looks at all 64 places, also without a service. So the time tells neither which knock
  // it was nor whether there is a service.
  function knockOf(link: Link | null, digest: Buffer): Knock | null {
    const digests = link?.digests ?? emptyPlaces;
    let found = -1;
    for (let i = 0; i < limits.knocks; i++) {
      if (timingSafeEqual(digests.subarray(i * digestBytes, (i + 1) * digestBytes), digest)) found = i;
    }
    return link?.knocks[found] ?? null;
  }

  return {
    // The claim has passed C0 to C5. False when another process holds the room.
    claim(claim: Claim, accept: Accept): boolean {
      const room = rooms.get(claim.workspace)!;
      const holder = room.link;
      if (holder && !claim.takeover && Buffer.compare(holder.process, claim.process) !== 0) return false;
      let link: Link | null = null;
      const socket = take(accept, subprotocols.room, {
        message: (bytes, binary) => fromService(link!, bytes, binary),
        closed: () => {
          if (link!.over) timers.clear(link!.silence);
          else endLink(link!, "closed", null);
        }
      });
      // Its socket has closed meanwhile, so the present holder stays.
      if (!socket) return true;
      if (room.link) endLink(room.link, "replaced", closeCodes.replaced, replacedReason(claim.process));
      room.link = link = {
        room, socket, process: claim.process, version: claim.version, over: false, heardAt: now(), last: 0, told: 0,
        knocks: [], digests: emptyPlaces, browsers: new Map(), admitted: { browser: 0, enrol: 0 },
        turns: [], ahead: 0, pumping: false, beatWaits: false, beat: null, silence: null
      };
      watch(link, limits.silenceMs);
      beat(link);
      options.log({ event: "roomTaken" });
      return true;
    },

    // The offered names of a browser or an enrolment. Null when the upgrade was answered.
    browser(names: readonly string[], origins: readonly string[], accept: Accept): BrowserAnswer {
      const refuse = (kind: Refused) => { count(kind); return 403 as const; };
      const [protocol, workspace = "", shown = ""] = names;
      const knockBytes = exactBytes(shown, digestBytes);
      if (names.length !== 3 || !knockBytes) return refuse("names");
      const purpose: Purpose = protocol === subprotocols.enrol ? "enrol" : "browser";
      const room = rooms.get(workspace);
      const link = room?.link ?? null;
      const knock = knockOf(link, createHash("sha256").update(knockBytes).digest());
      if (origins.length !== 1 || origins[0] !== options.origin) return refuse("origin");
      if (!room || !link) return refuse("noService");
      if (!knock || knock.purpose !== purpose) return refuse("knock");

      const time = now();
      // A browser that has all its own places may pass: the service can close a dead one of
      // them first. Places that others hold cannot come free that way.
      const full = link.admitted[purpose] >= placesOf[purpose] && knock.admitted < admittedOf[purpose];
      if (full || knock.waiting >= limits.waitingForAdmit || !knock.opens.take(1, time)) {
        count("limit");
        return 503;
      }
      if (link.last >= highest) {
        endLink(link, "numbersUsed", closeCodes.numbersUsed);
        return refuse("noService");
      }
      if (link.version !== channelVersion) {
        let timer: unknown;
        const socket = take(accept, protocol!, { message: () => {}, closed: () => timers.clear(timer) });
        if (socket) {
          count("otherVersion");
          timer = shut(socket, closeCodes.otherVersion + link.version, limits.closeMs, () => cut(socket));
        }
        return null;
      }

      let browser: Browser | null = null;
      const socket = take(accept, protocol!, {
        message: (bytes, binary) => fromBrowser(browser!, bytes, binary),
        closed: () => {
          browser!.live = false;
          socketEnded(browser!);
          // What it had sent still goes to the service, and "closed" after it. If one waits
          // there already, the first gives up the place and drops the second.
          enqueue(browser!, "closed");
        }
      });
      if (!socket) return null;
      browser = {
        room, link, knock, n: ++link.last, socket, live: true, admitted: false, placed: true, socketOver: false, opened: time,
        queue: [], queued: 0, down: 0, paused: false, timer: null,
        messages: createStore(2 * limits.messagesPerSecond, limits.messagesPerSecond, time),
        volume: createStore(2 * limits.bytesPerSecond, limits.bytesPerSecond, time)
      };
      const opened = browser;
      knock.waiting++;
      link.browsers.set(browser.n, browser);
      room.browsers.add(browser);
      browser.timer = timers.set(() => notAdmitted(opened), limits.admitMs);
      enqueue(browser, "open");
      return null;
    },

    counts: () => ({
      rooms: [...rooms.values()].filter(room => room.link).length,
      // Places that the service can still name, and connections with those that are ending.
      places: [...rooms.values()].reduce((sum, room) => sum + (room.link?.browsers.size ?? 0), 0),
      browsers: [...rooms.values()].reduce((sum, room) => sum + room.browsers.size, 0),
      waitingBytes: held
    }),
    stop() {
      for (const { link } of rooms.values()) {
        if (link) endLink(link, "relayStops", closeCodes.relayStops, undefined, closeCodes.relayStops);
      }
    }
  };

  function fromBrowser(browser: Browser, bytes: Uint8Array, binary: boolean) {
    if (!browser.live) return;
    if (!binary || bytes.length === 0 || bytes.length > limits.fromBrowser) {
      count("badMessage");
      return endBrowser(browser, closeCodes.badMessage);
    }
    const time = now();
    if (!browser.messages.take(1, time) || !browser.volume.take(bytes.length, time)) {
      count("tooFast");
      return endBrowser(browser, closeCodes.tooFast);
    }
    enqueue(browser, "data", bytes);
    flow(browser);
    relieve(browser.room);
  }
}
