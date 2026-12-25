// The core of the relay, without HTTP and without a listening socket. It is asked for a
// challenge, is given upgrade requests, and answers with a status or takes the socket.
// The clock, the random bytes, the timers and the log come from outside.
import { subprotocols } from "../../dashboard/src/live/contracts/channel.js";
import { createClaims, exactBytes, type Check, type Timers } from "./claim.js";
import { createRooms, type Accept, type LogEntry, type Refused } from "./rooms.js";
import { relayLimits } from "./wire.js";

export type { Timers } from "./claim.js";
export type { Accept, LinkEnd, LogEntry, Receiver, Refused, Socket } from "./rooms.js";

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
export type Answer = { status: 401 | 403 | 409 | 503; headers: Readonly<Record<string, string>> } | null;

export type RelayCore = ReturnType<typeof createRelayCore>;

const statusOf: Record<Check, 401 | 403> = { C0: 403, C1: 403, C2: 401, C3: 401, C4: 403, C5: 401 };

export function createRelayCore(options: RelayCoreOptions) {
  checkOptions(options);
  const { timers } = options;
  const started = options.steady();
  let latest = 0;
  const now = () => {
    const time = options.steady() - started;
    if (!Number.isFinite(time)) return Infinity;
    return latest = Math.max(latest, time);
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
    counting ??= timers.set(writeCounts, relayLimits.logMs);
  }

  const ids = new Set(options.rooms);
  const claims = createClaims({ name: options.name, rooms: ids, now, random: options.random, timers });
  const rooms = createRooms({ rooms: ids, origin: options.origin, now, timers, log: write, count,
    ...(options.lastNumber === undefined ? {} : { lastNumber: options.lastNumber }) });
  write({ event: "started" });

  const answer = (status: 401 | 403 | 409 | 503): Answer =>
    ({ status, headers: status === 401 ? { "WWW-Authenticate": "AgentRelay-Claim" } : {} });

  return {
    // 56 bytes, or null while the relay can give none. It keeps nothing for them.
    challenge: (): Uint8Array | null => stopped ? null : claims.challenge(),

    // The first offered name alone decides what the request is. One that fails as its kind
    // is not tried as another.
    upgrade({ protocols, claims: headers, origins, accept }: Upgrade): Answer {
      if (stopped) return answer(503);
      // Several lines of this header mean the same as one with commas.
      const names = protocols.length === 0 ? [] : protocols.join(",").split(",").map(name => name.replace(/^[ \t]+|[ \t]+$/g, ""));
      const [first] = names;
      if (first === subprotocols.room && names.length === 1) {
        const claim = claims.check(headers);
        if (typeof claim === "string") {
          const status = statusOf[claim];
          count(status === 401 ? "oldClaim" : "claim");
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
    },

    // Numbers for tests and measurements.
    counts: () => ({ ...rooms.counts(), rememberedChallenges: claims.remembered() }),

    // Closes every connection. Sockets that do not close are cut five seconds later.
    stop() {
      if (stopped) return;
      stopped = true;
      rooms.stop();
      claims.stop();
      timers.clear(counting);
      writeCounts();
      write({ event: "stopped" });
    }
  };
}

// The errors name the option and not its value.
function checkOptions({ name, rooms, origin }: RelayCoreOptions) {
  if (name.length > 255 || Number(name.split(":")[1] ?? 1) > 65_535 || !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[1-9][0-9]{0,4})?$/.test(name) || name.endsWith(":443")) {
    throw new Error("The relay's name must be a host in lower case, with a port only if it is not 443.");
  }
  if (rooms.length < 1 || rooms.length > relayLimits.rooms) throw new Error(`The relay needs 1 to ${relayLimits.rooms} rooms.`);
  if (rooms.some(id => !exactBytes(id, 32))) throw new Error("A workspace id has 43 characters of base64url.");
  if (new Set(rooms).size !== rooms.length) throw new Error("Each room may be named once.");
  const url = URL.canParse(origin) ? new URL(origin) : null;
  const here = url !== null && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!url || url.origin !== origin || !(url.protocol === "https:" || (url.protocol === "http:" && here))) {
    throw new Error("The origin of the page must be https and nothing but an origin.");
  }
}
