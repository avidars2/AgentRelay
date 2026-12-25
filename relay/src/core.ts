// The core of the relay, without HTTP and without a listening socket. It is asked for a
// challenge, is given upgrade requests, and answers with a status or takes the socket.
// The clock, the random bytes, the timers and the log come from outside.
import { subprotocols } from "../../dashboard/src/live/contracts/channel.js";
import { createClaims, exactBytes, type Check, type Timers } from "./claim.js";
import { createRooms, type LogEntry, type Refused } from "./rooms.js";
import type { Accept } from "./socket.js";
import { relayLimits } from "./wire.js";

export type { Timers } from "./claim.js";
export type { LinkEnd, LogEntry, Refused } from "./rooms.js";
export type { Accept, Receiver, Socket } from "./socket.js";

export type RelayCoreOptions = {
  // The relay's name: its host in lower case, with :port only if that is not 443.
  name: string;
  // 1 to 16 workspace ids, 43 characters each.
  rooms: readonly string[];
  // The origin of the page. https, or http on this computer for tests.
  origin: string;
  // Milliseconds of a clock that nobody can set. The relay never asks for the time of day.
  steady(): number;
  // Bytes of the system's generator.
  random(size: number): Uint8Array;
  timers: Timers;
  // Events and counts. Nothing in them comes from a request.
  log(entry: LogEntry): void;
  // Only for tests: a link ends after this many browsers and not after 2^32 - 1.
  lastNumber?: number;
};
// An upgrade request whose Host and target are right. Each list has one value for each line
// of that header, as it came.
export type Upgrade = {
  protocols: readonly string[];
  claims: readonly string[];
  origins: readonly string[];
  accept: Accept;
};
// What to answer, without a body. Null: accept() was called, and nothing is left to answer.
export type Status = 401 | 403 | 409 | 429 | 503;
export type Answer = { status: Status; headers: Readonly<Record<string, string>> } | null;

export type RelayCore = ReturnType<typeof createRelayCore>;

const statusOf: Record<Check, Status> = { C0: 403, C1: 403, C2: 401, C3: 401, C4: 403, C5: 401, often: 429 };

export function createRelayCore(options: RelayCoreOptions) {
  checkOptions(options);
  const { timers } = options;
  // Infinity for everything that is no number. Each comparison in the relay is written so that
  // this closes and refuses.
  const read = () => {
    try {
      const time: unknown = options.steady();
      return typeof time === "number" && Number.isFinite(time) ? time : Infinity;
    } catch {
      return Infinity;
    }
  };
  const started = read();
  if (started === Infinity) throw new Error("The steady clock gives no number.");
  let latest = 0;
  const now = () => {
    const time = read() - started;
    return time === Infinity ? time : latest = Math.max(latest, time);
  };

  // One piece of work at a time. A socket, a timer or the log may call the core from inside a
  // call of the core. What they tell waits until that is done.
  let busy = false;
  const later: (() => void)[] = [];
  function run<T>(work: () => T): T {
    busy = true;
    try {
      const result = work();
      for (let next = later.shift(); next; next = later.shift()) next();
      return result;
    } finally {
      busy = false;
    }
  }
  const event = (work: () => void) => {
    if (busy) later.push(work);
    else run(work);
  };
  let stopped = false;

  // --- The log ---

  const write = (entry: LogEntry) => {
    try { options.log(entry); } catch { /* A log that fails ends nothing. */ }
  };
  let counted = new Map<Refused, number>();
  let counting: unknown = null;
  function writeCounts() {
    for (const [kind, times] of counted) write({ event: "refused", kind, times });
    counted = new Map();
    counting = null;
  }
  function count(kind: Refused) {
    counted.set(kind, (counted.get(kind) ?? 0) + 1);
    counting ??= timers.set(() => event(writeCounts), relayLimits.logMs);
  }

  const ids = new Set(options.rooms);
  const claims = createClaims({ name: options.name, rooms: ids, now, random: options.random, timers });
  const rooms = createRooms({ rooms: ids, origin: options.origin, now, timers, event, log: write, count,
    ...(options.lastNumber === undefined ? {} : { lastNumber: options.lastNumber }) });
  write({ event: "started" });

  const answer = (status: Status): Answer =>
    ({ status, headers: status === 401 ? { "WWW-Authenticate": "AgentRelay-Claim" } : {} });

  return {
    // 56 bytes, or null while the relay can give none. It keeps nothing for them.
    challenge: (): Uint8Array | null => stopped ? null : claims.challenge(),

    upgrade(request: Upgrade): Answer {
      // From inside another call nothing can be decided, and no server asks from there.
      if (stopped || busy) return answer(503);
      return run(() => decide(request));
    },

    // A refusal that the server around the core decided by itself. It is logged as the others are.
    refused(kind: Refused) {
      if (!stopped) count(kind);
    },

    // Numbers for tests and measurements.
    counts: () => ({ ...rooms.counts(), rememberedChallenges: claims.remembered() }),

    // Closes and cuts every connection. Afterwards no timer and no socket is left. From inside
    // another call of the core that is so when the outer call has returned.
    stop() {
      if (stopped) return;
      stopped = true;
      event(() => {
        rooms.stop();
        claims.stop();
        timers.clear(counting);
        writeCounts();
        write({ event: "stopped" });
      });
    }
  };

  // The first offered name alone decides what the request is. One that fails as its kind
  // is not tried as another.
  function decide({ protocols, claims: headers, origins, accept }: Upgrade): Answer {
    const names = namesOf(protocols);
    const [first] = names;
    if (first === subprotocols.room && names.length === 1) {
      const claim = claims.check(headers);
      if (typeof claim === "string") {
        const status = statusOf[claim];
        count(claim === "often" ? "claimsTooOften" : status === 401 ? "oldClaim" : "claim");
        return answer(status);
      }
      if (rooms.claim(claim, accept)) return null;
      count("roomHeld");
      return answer(409);
    }
    if ((first === subprotocols.channel || first === subprotocols.enrol) && headers.length === 0) {
      const status = rooms.browser(names, origins, accept);
      return status === null ? null : answer(status);
    }
    count("names");
    return answer(403);
  }
}

// The offered names. Several lines of the header mean the same as one with commas. A text that
// is longer than any right offer is not looked at: strangers send it, and work on it is theirs
// to ask for.
function namesOf(lines: readonly string[]): string[] {
  const length = lines.reduce((sum, line) => sum + line.length + 1, -1);
  return lines.length === 0 || length > relayLimits.offered ? [] : lines.join(",").split(",").map(bare);
}
// Without the spaces and tabs around it, in one pass from each side.
function bare(name: string): string {
  const blank = (at: number) => name[at] === " " || name[at] === "\t";
  let from = 0;
  let to = name.length;
  while (from < to && blank(from)) from++;
  while (to > from && blank(to - 1)) to--;
  return name.slice(from, to);
}

// A fault in what the operator has set. Its text names the setting and never its value, so it may
// be shown. That of any other error may hold a path or a value.
export class OptionError extends Error {}

export function checkOptions({ name, rooms, origin }: Pick<RelayCoreOptions, "name" | "rooms" | "origin">) {
  if (name.length > 255 || Number(name.split(":")[1] ?? 1) > 65_535 || !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[1-9][0-9]{0,4})?$/.test(name) || name.endsWith(":443")) {
    throw new OptionError("The relay's name must be a host in lower case, with a port only if it is not 443.");
  }
  if (rooms.length < 1 || rooms.length > relayLimits.rooms) throw new OptionError(`The relay needs 1 to ${relayLimits.rooms} rooms.`);
  if (rooms.some(id => !exactBytes(id, 32))) throw new OptionError("A workspace id has 43 characters of base64url.");
  if (new Set(rooms).size !== rooms.length) throw new OptionError("Each room may be named once.");
  const url = URL.canParse(origin) ? new URL(origin) : null;
  const here = url !== null && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!url || url.origin !== origin || !(url.protocol === "https:" || (url.protocol === "http:" && here))) {
    throw new OptionError("The origin of the page must be https and nothing but an origin.");
  }
}
