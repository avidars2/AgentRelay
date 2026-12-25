// Who holds a room, the knocks of browsers, and the way of each message between a browser
// and the service, with the limits of docs/ar11/channel.md. The relay cannot read what it
// forwards. It sees sizes, numbers and times.
import { createHash, timingSafeEqual } from "node:crypto";
import { channelVersion, subprotocols } from "../../dashboard/src/live/contracts/channel.js";
import { createStore, exactBytes, type Claim, type Store, type Timers } from "./claim.js";
import { createLines, type Accept, type Line } from "./socket.js";
import {
  closeCodes, digestBytes, encode, lastNumber, readFromService, relayLimits as limits, replacedReason,
  type FromRelay, type KnockEntry, type Purpose
} from "./wire.js";

// Kinds of refusals and of ends that the log counts. None names a room, a browser or a value.
export type Refused = "names" | "origin" | "noService" | "knock" | "limit" | "otherVersion" | "socketGone"
  | "claim" | "oldClaim" | "claimsTooOften" | "roomHeld"
  | "notAdmitted" | "badMessage" | "tooFast" | "noPlace" | "slow" | "waiting"
  // Decided by the server around the core, before it is asked.
  | "otherName" | "plainHttp" | "path" | "method" | "badRequest" | "connections";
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
  // Runs the work now, or after what is under way. So nothing changes in the middle of it.
  event(work: () => void): void;
  log(entry: LogEntry): void;
  count(kind: Refused): void;
  // The highest number of a browser on one link. Tests lower it.
  lastNumber?: number;
};

// `id` names the digest also after the list was sent anew.
type Knock = { id: string; digest: Uint8Array; purpose: Purpose; waiting: number; admitted: number; opens: Store };
type Item = { bytes: Uint8Array; kind: "open" | "data" | "closed"; cost: number };
type Browser = {
  room: Room; link: Link; knock: Knock; n: number; line: Line;
  // Messages pass in both directions. False once either side or the relay has ended it.
  live: boolean;
  admitted: boolean;
  // The service may still name it. It keeps its place so long.
  placed: boolean;
  // "closed" is on its way to the service or not needed.
  reported: boolean;
  opened: number;
  // Waits for its turn on the way to the service, and the cost of the data in it.
  queue: Item[]; queued: number;
  // Cost of what waits in its own socket.
  down: number;
  paused: boolean;
  // Messages before it was admitted, and the rates that hold from then on.
  early: number;
  messages: Store | null; volume: Store | null;
  timer: unknown;
};
type Link = {
  room: Room; line: Line; process: Uint8Array; version: number;
  over: boolean;
  heardAt: number;
  // Highest number that was given, and the highest that the service was told.
  last: number; told: number;
  // The knocks in 64 places, and their digests side by side. A free place has zeros.
  knocks: Knock[]; digests: Buffer;
  browsers: Map<number, Browser>;
  admitted: Record<Purpose, number>;
  turns: Browser[]; ahead: number;
  beatWaits: boolean;
  beat: unknown; silence: unknown;
};
// `open` counts the connections of browsers, also those that the service can no longer name.
type Room = { link: Link | null; browsers: Set<Browser>; open: number; held: number };

const emptyPlaces = Buffer.alloc(limits.knocks * digestBytes);
const placesOf: Record<Purpose, number> = { browser: limits.browsers, enrol: limits.enrolments };
const admittedOf: Record<Purpose, number> = { browser: limits.admitted, enrol: limits.enrolments };
const largestCost = limits.fromBrowser + limits.messageCost;

export type BrowserAnswer = 403 | 503 | null;

export function createRooms(options: RoomsOptions) {
  const { now, timers, count, event } = options;
  const highest = Math.min(options.lastNumber ?? lastNumber, lastNumber);
  const rooms = new Map<string, Room>([...options.rooms].map(id => [id, { link: null, browsers: new Set(), open: 0, held: 0 }]));
  let held = 0;

  const lines = createLines({ timers, event });

  // --- Memory ---

  function hold(room: Room, cost: number) {
    room.held += cost;
    held += cost;
  }
  // Above a limit the knock that holds most pays with its largest connection, in the room that
  // holds most. All connections of a knock count together, also those that are ending. So
  // two browsers with many of them cannot bring down a third one with a single large one.
  function relieve(room: Room) {
    while (room.held > limits.waitingRoom) free(largest(room));
    while (held > limits.waitingRelay) {
      free(largest([...rooms.values()].reduce((most, other) => other.held > most.held ? other : most)));
    }
  }
  function largest(room: Room): Browser {
    const sums = new Map<string, number>();
    const holds = (browser: Browser) => browser.down + browser.queued;
    for (const browser of room.browsers) sums.set(browser.knock.id, (sums.get(browser.knock.id) ?? 0) + holds(browser));
    const [most] = [...sums].reduce((one, other) => other[1] > one[1] ? other : one);
    return [...room.browsers].filter(browser => browser.knock.id === most).reduce((one, other) => holds(other) > holds(one) ? other : one);
  }
  function free(browser: Browser) {
    count("waiting");
    dropData(browser);
    endBrowser(browser, null);
    browser.line.cut();
  }

  // --- One browser ---

  function dropData(browser: Browser) {
    browser.queue = browser.queue.filter(item => item.kind !== "data");
    hold(browser.room, -browser.queued);
    browser.queued = 0;
  }
  // Its socket has ended, whoever ended it. What it had sent still goes to the service.
  function socketEnded(browser: Browser) {
    browser.live = false;
    timers.clear(browser.timer);
    hold(browser.room, -browser.down);
    browser.down = 0;
    tidy(browser);
    report(browser);
  }
  function tidy(browser: Browser) {
    if (browser.line.over && !browser.placed) browser.room.browsers.delete(browser);
  }
  function report(browser: Browser) {
    if (browser.reported) return;
    browser.reported = true;
    enqueue(browser, "closed");
  }
  // The service cannot name it any more, so its place is free.
  function giveUpPlace(browser: Browser) {
    browser.placed = false;
    browser.reported = true;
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
    if (code === null) browser.line.cut();
    else browser.line.close(code, ms);
  }
  // The relay ends it, with a code or at once. The service hears "closed". What the browser
  // had sent and what still waits here is dropped.
  function endBrowser(browser: Browser, code: number | null) {
    if (!browser.live) return;
    dropData(browser);
    stopHearing(browser, code);
    report(browser);
  }
  function toBrowser(browser: Browser, bytes: Uint8Array) {
    const cost = bytes.length + limits.messageCost;
    if (browser.down + cost > limits.waitingBrowser) {
      count("slow");
      return endBrowser(browser, null);
    }
    browser.down += cost;
    hold(browser.room, cost);
    // A copy. The message may be a small part of a large buffer, and would keep all of it.
    browser.line.send(new Uint8Array(bytes), () => {
      browser.down -= cost;
      hold(browser.room, -cost);
    });
    relieve(browser.room);
  }

  // --- To the service, by turns ---

  function enqueue(browser: Browser, kind: Item["kind"], bytes?: Uint8Array) {
    const { link, n, knock } = browser;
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
  }
  function toLink(link: Link, bytes: Uint8Array, after?: () => void) {
    const cost = bytes.length + limits.messageCost;
    link.ahead += cost;
    link.line.send(bytes, () => {
      link.ahead -= cost;
      after?.();
      pump(link);
    });
  }
  // Reading stops while the next message might not fit.
  function flow(browser: Browser) {
    const full = browser.queued + largestCost > limits.waitingService;
    if (!browser.live || full === browser.paused) return;
    browser.paused = full;
    if (full) browser.line.pause();
    else browser.line.resume();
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
    if (code !== null) link.line.close(code, limits.closeMs, reason);
    options.log({ event: "roomLost", by });
  }
  const silent = (link: Link, time: number) => !(time - link.heardAt < limits.silenceMs);
  function watch(link: Link, wait: number) {
    link.silence = timers.set(() => event(() => {
      if (link.over) return;
      const time = now();
      if (silent(link, time)) endLink(link, "silent", closeCodes.silent);
      else watch(link, Math.ceil(link.heardAt + limits.silenceMs - time));
    }), wait);
  }
  function beat(link: Link) {
    link.beat = timers.set(() => event(() => {
      if (link.over) return;
      beat(link);
      // A second one in a socket that does not move would say nothing new.
      if (link.beatWaits) return;
      link.beatWaits = true;
      toLink(link, encode({ kind: "beat" }), () => { link.beatWaits = false; });
    }), limits.beatMs);
  }

  function fromService(link: Link, bytes: Uint8Array, binary: boolean) {
    if (link.over) return;
    const time = now();
    if (silent(link, time)) return endLink(link, "silent", closeCodes.silent);
    const bad = () => endLink(link, "badEnvelope", closeCodes.badEnvelope);
    const item = binary ? readFromService(bytes) : null;
    if (!item) return bad();
    link.heardAt = time;
    if (item.kind === "beat") return;
    if (item.kind === "knocks") return setKnocks(link, item.entries, time);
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
    if (late(browser, time)) return notAdmitted(browser);
    if (item.kind === "data") return toBrowser(browser, item.bytes);
    if (browser.admitted) return bad();
    admit(browser, time);
  }
  function admit(browser: Browser, time: number) {
    const { link, knock } = browser;
    if (knock.admitted >= admittedOf[knock.purpose] || link.admitted[knock.purpose] >= placesOf[knock.purpose]) {
      count("noPlace");
      return endBrowser(browser, closeCodes.noPlace);
    }
    timers.clear(browser.timer);
    browser.admitted = true;
    knock.waiting--;
    knock.admitted++;
    link.admitted[knock.purpose]++;
    browser.messages = createStore(2 * limits.messagesPerSecond, limits.messagesPerSecond, time);
    browser.volume = createStore(2 * limits.bytesPerSecond, limits.bytesPerSecond, time);
  }
  // Looked at wherever the connection is used, because a timer may come late.
  const late = (browser: Browser, time: number) => !browser.admitted && !(time - browser.opened < limits.admitMs);
  function waitForAdmit(browser: Browser, wait: number) {
    browser.timer = timers.set(() => event(() => {
      if (!browser.live || browser.admitted) return;
      const time = now();
      if (late(browser, time)) notAdmitted(browser);
      else waitForAdmit(browser, Math.ceil(browser.opened + limits.admitMs - time));
    }), wait);
  }
  function notAdmitted(browser: Browser) {
    count("notAdmitted");
    endBrowser(browser, closeCodes.notAdmitted);
  }

  // The whole list. A knock that stays keeps its counts, so sending the list again gives
  // nobody new places. The browsers of one that is gone are closed.
  function setKnocks(link: Link, entries: readonly KnockEntry[], time: number) {
    const before = link.knocks;
    link.knocks = entries.map(({ digest, purpose }) =>
      before.find(knock => knock.purpose === purpose && Buffer.compare(knock.digest, digest) === 0)
      ?? { id: Buffer.from(digest).toString("hex"), digest, purpose, waiting: 0, admitted: 0,
        opens: createStore(limits.opensAtOnce, limits.opensPerSecond, time) });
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
      const line = lines.take(accept, subprotocols.room, {
        message: (bytes, binary) => fromService(link!, bytes, binary),
        over: () => endLink(link!, "closed", null)
      });
      // Its socket has closed meanwhile, so the present holder stays.
      if (!line) { count("socketGone"); return true; }
      if (room.link) endLink(room.link, "replaced", closeCodes.replaced, replacedReason(claim.process));
      room.link = link = {
        room, line, process: claim.process, version: claim.version, over: false, heardAt: claim.at, last: 0, told: 0,
        knocks: [], digests: emptyPlaces, browsers: new Map(), admitted: { browser: 0, enrol: 0 },
        turns: [], ahead: 0, beatWaits: false, beat: null, silence: null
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
      // The library that answers the upgrade refuses a name that comes twice.
      if (names.length !== 3 || !knockBytes || shown === workspace) return refuse("names");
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
      if (full || room.open >= limits.connections || knock.waiting >= limits.waitingForAdmit || !knock.opens.take(1, time)) {
        count("limit");
        return 503;
      }
      if (link.last >= highest) {
        endLink(link, "numbersUsed", closeCodes.numbersUsed);
        return refuse("noService");
      }
      if (link.version !== channelVersion) {
        let early = 0;
        const line = lines.take(accept, protocol!, {
          // It may have sent its first message already. A flood costs it the code.
          message: () => { if (++early > limits.earlyMessages) line!.cut(); },
          over: () => { room.open--; }
        });
        if (line) room.open++;
        count(line ? "otherVersion" : "socketGone");
        line?.close(closeCodes.otherVersion + link.version, limits.closeMs);
        return null;
      }

      let browser: Browser | null = null;
      const line = lines.take(accept, protocol!, {
        message: (bytes, binary) => fromBrowser(browser!, bytes, binary),
        over: () => {
          room.open--;
          socketEnded(browser!);
        }
      });
      if (!line) { count("socketGone"); return null; }
      room.open++;
      browser = {
        room, link, knock, n: ++link.last, line, live: true, admitted: false, placed: true, reported: false, opened: time,
        queue: [], queued: 0, down: 0, paused: false, early: 0, messages: null, volume: null, timer: null
      };
      knock.waiting++;
      link.browsers.set(browser.n, browser);
      room.browsers.add(browser);
      waitForAdmit(browser, limits.admitMs);
      enqueue(browser, "open");
      return null;
    },

    counts: () => ({
      rooms: [...rooms.values()].filter(room => room.link).length,
      // Places that the service can still name, and connections with those that are ending.
      places: [...rooms.values()].reduce((sum, room) => sum + (room.link?.browsers.size ?? 0), 0),
      browsers: [...rooms.values()].reduce((sum, room) => sum + room.browsers.size, 0),
      sockets: lines.open(),
      waitingBytes: held
    }),
    stop() {
      for (const { link } of rooms.values()) {
        if (link) endLink(link, "relayStops", closeCodes.relayStops, undefined, closeCodes.relayStops);
      }
      // Nothing is waited for: not the codes, not a goodbye under way.
      lines.cutAll();
    }
  };

  function fromBrowser(browser: Browser, bytes: Uint8Array, binary: boolean) {
    const time = now();
    const wrong = !binary || bytes.length === 0 || bytes.length > (browser.admitted ? limits.fromBrowser : limits.earlyBytes);
    const inRate = () => browser.admitted
      ? browser.messages!.take(1, time) && browser.volume!.take(bytes.length, time)
      : ++browser.early <= limits.earlyMessages;
    if (!browser.live) {
      // It is ending and nobody hears it, but what it sends still costs work.
      if (wrong || !inRate()) browser.line.cut();
      return;
    }
    if (late(browser, time)) return notAdmitted(browser);
    if (wrong) {
      count("badMessage");
      return endBrowser(browser, closeCodes.badMessage);
    }
    if (!inRate()) {
      count("tooFast");
      return endBrowser(browser, closeCodes.tooFast);
    }
    if (browser.queued + bytes.length + limits.messageCost > limits.waitingServiceMost) {
      count("waiting");
      return endBrowser(browser, null);
    }
    enqueue(browser, "data", bytes);
    flow(browser);
    relieve(browser.room);
  }
}
