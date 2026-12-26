import { createHash } from "node:crypto";
import type { Clocks, Timers } from "../../../dashboard/src/live/contracts/ends.js";
import type { RemoteLink } from "../../../dashboard/src/live/contracts/remote.js";
import { addressesOf } from "./address.js";
import { createBrowsers, type BrowsersOptions } from "./browsers.js";
import { createEnrolments } from "./enrol.js";
import type { RemoteParts } from "./guard.js";
import type { Knock, Remote, RemoteEvent, RemoteOptions, RemoteSeams } from "./index.js";
import { createLocalRemote } from "./local.js";
import { createMinutes } from "./minutes.js";
import { answerMs, createRevoke, lastWordsMs } from "./revoke.js";
import { createRoleFacts } from "./role.js";
import { createShown } from "./shown.js";
import { RemoteState, type StateOptions } from "./state.js";
import type { CoveringTime } from "./window.js";

// Builds everything of remote access once for each service, gives the parts to each other and
// stops them in order. The door of the host is taken once and kept. Links to the relay come and
// go behind it: one for each opening of access, and none again once something is broken.

type Facts = Parameters<typeof createRoleFacts>[0];
type NumberName = Parameters<Facts["numberOf"]>[0];
export type JoinEvent = RemoteEvent
  // What is stored names no relay or no page that may be used. Access stays closed.
  | { event: "badAddress" }
  // No link could be made, or it did not take the list of browsers. Over until the next start.
  | { event: "broken" }
  // The start itself failed. What it threw is not told.
  | { event: "notStarted" };
export type JoinOptions = Omit<RemoteParts, "freezeAll"> & {
  // The name of this computer, for a browser that was just enrolled.
  computer: string;
  clocks: Clocks;
  timers: Timers;
  // Makes the one function that can freeze all work. It is given the epoch after the revoke.
  freezeAll(epoch: () => number): RemoteParts["freezeAll"];
  // Of the task service, which has room for one listener.
  onFreeze: CoveringTime["onFreeze"];
  read: BrowsersOptions["read"];
  // What the rule asks of the service. The rest of it is made here.
  facts: Omit<Facts, "db" | "shown" | "numberOf"> & { numberOf(name: Exclude<NumberName, "remote_minutes">): number | null };
  log?(event: JoinEvent): void;
};
// Only tests give these, and whatever starts a try on one computer.
export type JoinSeams = RemoteSeams & Pick<StateOptions, "localPage" | "files" | "slowHash">;

// Two of them would each have a door, a link and a memory of keys.
const joined = new WeakSet<object>();

export type Joined = ReturnType<typeof join>;
export function join(options: JoinOptions, seams: JoinSeams, makeLink: (options: RemoteOptions, seams: RemoteSeams) => Remote) {
  const { db, directory, self, credentials, clocks, timers, facts } = options;
  if (joined.has(db)) throw Error("Remote access is joined to this service already");
  joined.add(db);
  const { localPage = false, files, slowHash, ...network } = seams;
  const times = { clock: clocks.wall, steady: clocks.steady };
  const shown = createShown({ db }), minutes = createMinutes({ db });
  let browsers: ReturnType<typeof createBrowsers> | null = null;
  // One by one, so that nothing else gets in here by itself.
  const state = new RemoteState({
    db, directory, self, credentials, clock: times.clock, localPage, ...files && { files }, ...slowHash && { slowHash },
    schedule(run, ms) { const timer = timers.set(run, ms); return () => timers.clear(timer); },
    onLost: browser => browsers?.lost(browser), onProven: browser => browsers?.proven(browser)
  });
  function log(event: JoinEvent) {
    try { options.log?.(event); } catch { /* a log that fails ends nothing */ }
  }

  // over: it was told to stop. It is still this one until it has.
  let link: { remote: Remote; epoch: number; over: boolean } | null = null;
  // For good. No link is made any more until the next start, whatever the operator switches.
  let broken = false;
  // Whether that has ended every sign-in that is stored. Once, because each of them leads back into look().
  let signedOut = false;
  // The addresses cannot be used. Others can.
  let unusable = false;
  let stopped = false;
  // Of every link of this run, so a key that comes again in a later link is noticed too.
  const usedKeys = new Set<string>();
  // The end of the link after an end of access.
  let closing: unknown = null;
  // Whether a page asked for the end of access. It still waits for its answer then.
  let asking = false, byPage = false;

  // Never asked for while access is closed. It would be empty then, and the pages would hear "removed".
  const list = (): Knock[] => [
    ...state.browsers().flatMap(({ id, key }): Knock[] => {
      const knock = state.knock(id);
      return knock === null ? [] : [{ purpose: "browser", digest: createHash("sha256").update(knock, "hex").digest(), key: Buffer.from(key, "hex"), browser: id }];
    }),
    ...enrolments.digests().map((digest): Knock => ({ purpose: "enrol", digest }))
  ];
  const isBad = () => { const { addresses } = state; return !addresses || typeof addressesOf(addresses, localPage) === "string"; };
  function refuseAddress() {
    if (!unusable) log({ event: "badAddress" });
    unusable = true;
  }
  // With an old list a browser that was removed would stay at the relay, so there is no going on.
  function breakOff() {
    if (!broken) log({ event: "broken" });
    broken = true;
    lookLater();
  }

  function openLink() {
    const keys = state.serviceKeys(), { addresses, epoch } = state;
    if (!keys || !addresses || isBad()) return refuseAddress();
    unusable = false;
    const roomKey = Buffer.from(keys.room, "hex"), serviceKey = Buffer.from(keys.key, "hex");
    try {
      const remote = makeLink({
        relay: addresses.relayAddress, roomKey, serviceKey, knocks: list(), usedKeys, clocks, timers,
        arrived: (line, arrival) => browsers?.arrived(line, arrival) ?? null,
        enrolments: { meet: enrolments.meet, stop: enrolments.stop },
        log(event) {
          if (event.event === "repeatedKey") {
            broken = true;
            lookLater();
          }
          // A line that is lost during the last words is not made again.
          if (!state.open) lookLater();
          log(event);
        }
      }, network);
      link = { remote, epoch, over: false };
      remote.start();
    } catch { breakOff(); } finally {
      roomKey.fill(0);
      serviceKey.fill(0);
    }
  }
  function closeLink() {
    timers.clear(closing);
    closing = null;
    if (!link || link.over) return;
    link.over = true;
    void link.remote.stop().catch(() => { /* it is over either way */ }).then(() => {
      link = null;
      look();
    });
  }
  function sendList() {
    if (stopped || broken || !state.open || !link || link.over || closing !== null || link.epoch !== state.epoch) return;
    try { link.remote.knocks(list()); } catch { breakOff(); }
  }

  // The link follows the state, and nobody tells it anything else.
  function look() {
    const page = byPage;
    byPage = false;
    if (stopped) return;
    if (broken) {
      enrolments.stop();
      // A computer that repeats its keys asks everyone for a new proof, also after the next start. The keys
      // for that are there only while access is open.
      if (!signedOut && state.open) {
        signedOut = true;
        for (const { id } of state.browsers()) try { state.signOut(id); } catch { /* the others too */ }
      }
      for (const { id } of state.browsers()) try { browsers?.lost(id); } catch { /* the others too */ }
      return closeLink();
    }
    if (!state.open) {
      // Nobody is there to say goodbye to, and nothing is connected after the end.
      if (link && !link.over && link.remote.state !== "connected") return closeLink();
      // The goodbyes leave first. After "Revoke all" from a page revoke.ts says when, and this is only
      // the longest time that its answer can take.
      if (link && !link.over) closing ??= timers.set(closeLink, page ? answerMs + lastWordsMs : lastWordsMs);
      return;
    }
    if (!link) return openLink();
    // There are never two at a time. The new one comes when the old one is gone.
    if (closing !== null || link.epoch !== state.epoch) return closeLink();
    sendList();
  }
  let looking = false;
  function lookLater() {
    if (looking) return;
    looking = true;
    queueMicrotask(() => {
      looking = false;
      look();
    });
  }
  // This is called before the change is complete, so the look comes when the caller is done.
  state.guard.watch(() => {
    byPage ||= asking;
    lookLater();
  });

  const enrolments = createEnrolments({ state, ...times, timers, computer: options.computer, changed: sendList });
  const revoke = createRevoke({ state, freezeAll: options.freezeAll(() => state.epoch), timers, closeLink });

  function linkNow(): RemoteLink {
    if (broken) return "broken";
    if (unusable && state.mode === "on") return "bad_address";
    if (!state.open) return "none";
    // The one before is still on its way out.
    if (!link || link.over || closing !== null) return "connecting";
    const { state: now } = link.remote;
    return now === "off" ? "none" : now;
  }

  async function start() {
    try {
      // Before the store is asked for anything.
      if (state.mode === "on" && isBad()) return refuseAddress();
      await state.start();
    } catch { log({ event: "notStarted" }); }
  }

  async function stop() {
    stopped = true;
    timers.clear(closing);
    enrolments.stop();
    // Whoever waits for the answer to a revoke gets it before the link goes.
    const answered = revoke.stop();
    await Promise.all([browsers ? browsers.stop() : state.stop(), answered.then(() => link?.remote.stop())]);
  }
  let stopping: Promise<void> | undefined;

  return {
    // For the host when it gives its door away. In that turn, and once.
    takeDoor(take: BrowsersOptions["takeDoor"]) {
      const role = createRoleFacts({ ...facts, db, shown, numberOf: name => name === "remote_minutes" ? minutes.now().minutes : facts.numberOf(name) });
      browsers = createBrowsers({
        state, read: options.read, ...role, ...times, timers, shown, takeDoor: take,
        covering: { minutes: minutes.now, onFreeze: options.onFreeze },
        revokeAll(asked) {
          asking = true;
          try { revoke.revokeAll(asked); } finally { asking = false; }
        }
      });
    },
    // For the route of the page at the machine, and for nobody else.
    local: createLocalRemote({ state, enrolments, link: linkNow, localAddresses: localPage }),
    // For the view and for the two choices at the machine that belong to it.
    shown,
    minutes: { ...minutes, changed() { browsers?.windows.look(); } },
    // For the page at the machine alone: who has a time after a proof now, and "End now".
    windows: { list: () => browsers?.windows.list() ?? [], end: (browser: string) => browsers?.windows.end(browser) ?? false },
    link: linkNow,
    // The public name of this service at the relay, while there is a link. For whoever sets up the relay.
    workspace: () => link?.remote.workspace ?? null,
    // Once the door is taken. When access was on, it comes back here. Never rejects.
    start,
    // For good. Repeated calls share one stop.
    stop: () => stopping ??= stop()
  };
}
