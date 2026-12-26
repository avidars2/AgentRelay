// Remote access of the service: joins the link to the relay, the sealed channels and the door
// of the host. Nothing in the shipped program asks for it. Who may come in is not decided
// here: without arrived() nobody gets further than the handshake.
import { randomBytes, randomInt, timingSafeEqual, createHash } from "node:crypto";
import { beatMs, beatText, beforeFirstView } from "../../../dashboard/src/live/contracts/channel.js";
import type { ByeReason, Clocks, Timers } from "../../../dashboard/src/live/contracts/ends.js";
import { limits } from "../../../dashboard/src/live/contracts/wire.js";
import { relayLimits, type KnockEntry } from "../../../relay/src/wire.js";
import type { DoorOptions, RelayDoor } from "../host/access.js";
import type { Connection } from "../host/channels.js";
import type { Session } from "../host/sessions.js";
import { createServiceEnds, type EnrolEnd, type ServiceEnd } from "./channel.js";
import type { Enrolments, EnrolLine, EnrolPage, Meeting } from "./enrol.js";
import {
  clocksOf, createLink, createTurns, dialRelay, mostBrowsers, readAddress, roomKeyOf, workspaceOf,
  type Dial, type DialSeams, type LinkEvent, type LinkState, type Moment, type Receiver, type Speaker, type Wire
} from "./link.js";
import { join, type JoinOptions, type JoinSeams } from "./join.js";
import { privateKeyOf } from "./seal.js";

export type { JoinEvent, JoinSeams, Joined } from "./join.js";

export const remoteBounds = {
  browsers: mostBrowsers,
  // Pages of one browser.
  pages: relayLimits.admitted,
  // One that has been silent for longer gives its place to a new page.
  quietMs: 30_000,
  // Bytes that wait for one page, and for all.
  queueBytes: 2 * limits.frameBytes,
  totalBytes: 64 * 1_048_576,
  // Beats that nothing followed.
  unanswered: 2,
  // For a goodbye behind a window that stays full.
  goodbyeMs: 10_000,
  // For the goodbyes to browsers that are taken out of the list, before the new list leaves.
  removedMs: 2_000,
  stopMs: 2_000,
  logMs: 60_000
} as const;
export const replacedText = "Another copy of this service has taken the remote connection. Starting this one anew brings it back at once.";

// One page of a browser whose key was proven. When it is over all of these do nothing.
export type Line = {
  // Bytes of this page that have not left the computer.
  readonly waiting: number;
  // Keeps the order. What comes before the welcome goes after it. A text that no longer fits
  // beside what waits for this page ends it as "slow". One that fits, but is empty or larger
  // than one message may be, throws.
  send(text: string): void;
  // A sealed goodbye after everything before it, then the end.
  goodbye(reason: ByeReason): void;
  // The end after everything before it.
  finish(): void;
  // The end at once.
  cut(): void;
  // The door has this page. start() is called once, when it is its turn, and never after an
  // end. From then on the door sends the beats.
  firstView(start: () => void): void;
};
export type Arrival = {
  // Whose knock this connection showed.
  browser: string;
  // The key that the handshake proved, and its hash. 32 bytes each.
  key: Uint8Array; handshake: Uint8Array;
};
// What a page's owner is told. early() is asked before onText() until the door has started.
// closed() comes once, whoever ended the line, also when it ended inside arrived().
export type Page = { early(text: string): boolean; onText(text: string): void; closed(): void };

export type Knock =
  // digest is the SHA-256 of the knock. 32 bytes each.
  | { purpose: "browser"; digest: Uint8Array; key: Uint8Array; browser: string }
  | { purpose: "enrol"; digest: Uint8Array };
export type RemoteEvent = Exclude<LinkEvent, { event: "replaced" }>
  | { event: "replaced"; text: string }
  // The generator of this computer is broken. Remote access is over until the next start.
  | { event: "repeatedKey" }
  // How many connections were refused since the last such entry, by reason.
  | { event: "refused"; counts: Partial<Record<RefusedFor, number>> };
type RefusedFor = "unknown" | "busy" | "key" | "tabs" | "arrival";
export type RemoteState = LinkState | "broken";

export type RemoteOptions = {
  // wss://agents.example.com. The relay has the same name in its own configuration.
  relay: string;
  // The Ed25519 key of the room and the X25519 key of this service, 32 bytes each.
  roomKey: Uint8Array;
  serviceKey: Uint8Array;
  knocks: readonly Knock[];
  // Called once, while the host is made. Without it nobody takes the door of the relay.
  takesDoor?(take: (options: DoorOptions) => RelayDoor): void;
  // Whether a browser comes in. In the same turn: a page lets it in, everything else refuses.
  // Absent: nobody does.
  arrived?(line: Line, arrival: Arrival): Page | null;
  // Those of enrol.ts, whose digest is in the list of knocks too. meet() is asked before
  // anything is computed for a browser. stop() is called when the generator of this computer is
  // broken, because no link works after that. Absent: nobody is enrolled.
  enrolments?: Pick<Enrolments, "meet" | "stop">;
  // What the links before this one have used, see channel.ts. Absent: there were none.
  usedKeys?: Set<string>;
  clocks: Clocks;
  timers: Timers;
  log?(event: RemoteEvent): void;
};
// Only tests give these.
export type RemoteSeams = DialSeams & { dial?: Dial; random?(): number; ephemeral?: () => ReturnType<typeof privateKeyOf>; totalBytes?: number };

type BrowserEntry = { purpose: "browser"; digest: Buffer; key: Buffer; browser: string };
type EnrolEntry = { purpose: "enrol"; digest: Buffer };
type Entry = BrowserEntry | EnrolEntry;
// What a connection of either kind has.
type Common = {
  id: string; wire: Wire; speaker: Speaker;
  // It has a place. closing: it was told to go, and nothing more is said or taken.
  accepted: boolean; closing: boolean; over: boolean;
  timer: unknown; unanswered: number; answered: number;
};
type Tab = Common & {
  kind: "browser"; entry: BrowserEntry; end: ServiceEnd | null; line: Line; page: Page | null;
  heard: { count: number; at: Moment };
  // The owner wants a first view, and the call that begins it until its turn is asked for.
  asked: boolean; view: (() => void) | null; door: boolean;
};
// One with the link of an enrolment. It has no first view and no door, and hears no goodbye.
type EnrolTab = Common & { kind: "enrol"; entry: EnrolEntry; end: EnrolEnd | null; line: EnrolLine; page: EnrolPage | null };

function readKnocks(list: readonly Knock[], workspace: Buffer): Map<string, Entry> {
  const wrong = (what: string) => TypeError(`The list of knocks ${what}`);
  const read = new Map<string, Entry>();
  const names = new Set<string>();
  const own = createHash("sha256").update(workspace).digest("hex");
  let enrolments = 0;
  for (const item of list) {
    const digest = Buffer.from(item.digest);
    const id = digest.toString("hex");
    // The relay refuses a knock that is the workspace id, and that is no secret.
    if (digest.length !== 32 || read.has(id) || id === own) throw wrong("has a digest that cannot be used");
    if (item.purpose === "enrol") {
      if (++enrolments > relayLimits.enrolments) throw wrong("has more than one enrolment");
      read.set(id, { purpose: "enrol", digest });
      continue;
    }
    if (item.purpose !== "browser" || item.key.length !== 32 || typeof item.browser !== "string" || !item.browser || names.has(item.browser)) {
      throw wrong("has a browser that cannot be used");
    }
    if (names.add(item.browser).size > remoteBounds.browsers) throw wrong(`has more than ${remoteBounds.browsers} browsers`);
    read.set(id, { purpose: "browser", digest, key: Buffer.from(item.key), browser: item.browser });
  }
  return read;
}
const sameEntry = (a: Entry | undefined, b: Entry) => a !== undefined && a.purpose === b.purpose &&
  (a.purpose === "enrol" || b.purpose === "enrol" || (a.key.equals(b.key) && a.browser === b.browser));
const isPage = (given: unknown): given is Page => {
  const page = given as Page | null | undefined;
  return typeof page?.early === "function" && typeof page.onText === "function" && typeof page.closed === "function";
};
// A promise is no answer, and one that fails must not end the program.
function drop(given: unknown) {
  if (given instanceof Promise) given.catch(() => {});
}
const chance = () => randomInt(0, 2 ** 32) / 2 ** 32;

export type Remote = ReturnType<typeof createRemote>;
export function createRemote(options: RemoteOptions, seams: RemoteSeams = {}) {
  const { clocks, timers } = options;
  const { now, since } = clocksOf(clocks);
  const address = readAddress(options.relay);
  const room = roomKeyOf(options.roomKey);
  const workspace = workspaceOf(room);
  const totalBytes = seams.totalBytes ?? remoteBounds.totalBytes;
  let entries = readKnocks(options.knocks, workspace);

  const tabs = new Set<Tab | EnrolTab>();
  let stopping = false;
  let broken = false;

  function log(event: RemoteEvent) {
    try { options.log?.(event); } catch { /* a log that fails ends nothing */ }
  }
  let counts: Partial<Record<RefusedFor, number>> = {};
  let logTimer: unknown;
  function tellCounts() {
    timers.clear(logTimer);
    logTimer = undefined;
    if (!Object.keys(counts).length) return;
    log({ event: "refused", counts });
    counts = {};
  }
  function count(why: RefusedFor) {
    counts[why] = (counts[why] ?? 0) + 1;
    logTimer ??= timers.set(tellCounts, remoteBounds.logMs);
  }

  // The door, once the host has given it. What an arrival takes there is written down, because
  // an arrival that is refused in the end has to give it back.
  let taking: { sessions: { door: RelayDoor; session: Session }[]; connections: Connection[] } | null = null;
  const sessions = new Map<string, { door: RelayDoor; session: Session }>();
  function watched(door: RelayDoor): RelayDoor {
    return {
      ...door,
      begin(wanted) {
        const session = door.begin(wanted);
        if (!session) return null;
        const wall = clocks.wall();
        for (const [id, { session: old }] of sessions) if (old.expires <= wall) sessions.delete(id);
        const it = { door, session };
        sessions.set(session.id, it);
        taking?.sessions.push(it);
        return session;
      },
      open(channel, session) {
        const connection = door.open(channel, session);
        if (connection) taking?.connections.push(connection);
        return connection;
      },
      end(session) {
        if (sessions.get(session.id)?.session === session) sessions.delete(session.id);
        door.end(session);
      }
    };
  }
  function takeDoor(give: (options: DoorOptions) => RelayDoor): void {
    // Once the first view has begun nobody else sends beats, so the door always does.
    const answer: unknown = options.takesDoor?.(wanted => watched(give({ ...wanted, heartbeatMs: beatMs })));
    if (answer instanceof Promise) {
      drop(answer);
      throw TypeError("The door is taken in the same turn");
    }
  }

  const ends = createServiceEnds({
    key: privateKeyOf(options.serviceKey), workspace, clocks, timers, ...options.usedKeys && { usedKeys: options.usedKeys },
    onRepeatedKey() {
      broken = true;
      log({ event: "repeatedKey" });
      // Nobody waits for it. All connections are over already.
      void link.stop();
      link.cut();
      // Their lines are over too. This overwrites the shared key and tells the page at the machine.
      options.enrolments?.stop();
    }
  }, seams.ephemeral ? { ephemeral: seams.ephemeral } : {});
  const turns = createTurns({ clocks, timers, room: () => link.room });
  const link = createLink({
    dial: seams.dial ?? dialRelay(address, { clocks, timers }, seams), room, name: address.name, process: randomBytes(16), clocks, timers,
    random: seams.random ?? chance,
    knocks: (): KnockEntry[] => [...entries.values()].map(({ digest, purpose }) => ({ digest, purpose })),
    knows: id => !stopping && entries.has(id),
    opened, refused: count, onRoom: turns.pump,
    tell: event => log(event.event === "replaced" ? { event: "replaced", text: replacedText } : event)
  });

  // Tells a page to go. A browser that reports nothing could keep it waiting for ever.
  function leave<Of extends Tab | EnrolTab>(tab: Of, say: (end: NonNullable<Of["end"]>) => void) {
    if (tab.over || tab.closing) return;
    tab.closing = true;
    if (tab.kind === "browser") tab.view = null;
    timers.clear(tab.timer);
    tab.timer = timers.set(() => tab.end!.cut(), remoteBounds.goodbyeMs);
    turns.withdraw(tab.speaker);
    say(tab.end!);
  }
  // Not for an enrolment. Its owner has said the last word, and no bye may follow it.
  const goodbye = (tab: Tab, reason: ByeReason) => leave(tab, end => end.goodbye(reason));

  // A connection that is over, whoever ended it.
  function forget(tab: Tab | EnrolTab) {
    tab.over = true;
    timers.clear(tab.timer);
    tabs.delete(tab);
    turns.remove(tab.speaker);
    closePage(tab);
    settle();
  }
  function closePage(tab: Tab | EnrolTab) {
    const { page } = tab;
    tab.page = null;
    try { page?.closed(); } catch { /* the other pages stay */ }
  }

  // All that waits, for every page. The one that holds most gives way.
  function trim() {
    for (;;) {
      let all = link.waiting, most: Tab | EnrolTab | null = null;
      for (const tab of tabs) {
        const mine = tab.line.waiting;
        all += mine - tab.wire.waiting;
        if (!most || mine > most.line.waiting) most = tab;
      }
      if (all <= totalBytes || !most) return;
      most.end!.cut();
    }
  }

  function beatLater(tab: Tab | EnrolTab) {
    tab.timer = timers.set(() => {
      const { opened } = tab.end!;
      if (opened > tab.answered) tab.unanswered = 0;
      tab.answered = opened;
      if (tab.unanswered >= remoteBounds.unanswered) return tab.end!.cut();
      tab.unanswered++;
      tab.line.send(beatText);
      // Its turn can have come with the beat. Then the door sends them.
      if (!tab.over && !tab.closing && !(tab.kind === "browser" && tab.door)) beatLater(tab);
    }, beatMs);
  }

  function arrive(tab: Tab, key: Uint8Array, handshake: Uint8Array): "accept" | "refuse" {
    const { entry } = tab;
    // H4: the knock of this connection belongs to the browser with this key.
    if (entries.get(tab.id) !== entry || !timingSafeEqual(key, entry.key)) {
      count("key");
      return "refuse";
    }
    tab.heard.at = now();
    const mine = [...tabs].filter((other): other is Tab => other.kind === "browser" && other.accepted && other.entry.browser === entry.browser);
    if (mine.length >= remoteBounds.pages) {
      const [quiet] = mine.sort((a, b) => since(b.heard.at) - since(a.heard.at));
      if (since(quiet!.heard.at) <= remoteBounds.quietMs) {
        count("tabs");
        // Let in for the goodbye alone. The relay would drop it after an admit without a place.
        goodbye(tab, "tabs");
        return "accept";
      }
      // Its page is closed before the new one arrives.
      quiet!.end!.cut();
    }

    const taken: NonNullable<typeof taking> = taking = { sessions: [], connections: [] };
    // Nobody came in, so nothing of it stays at the door. Each call for itself, because one that
    // throws must not keep the others.
    const giveBack = () => {
      for (const connection of taken.connections) try { connection.closed(); } catch { /* the others too */ }
      for (const it of taken.sessions) {
        if (sessions.get(it.session.id) === it) sessions.delete(it.session.id);
        try { it.door.end(it.session); } catch { /* the others too */ }
      }
      return "refuse" as const;
    };
    let given: unknown;
    try { given = options.arrived?.(tab.line, { browser: entry.browser, key: Uint8Array.from(key), handshake: Uint8Array.from(handshake) }); } catch { /* refused below */ } finally { taking = null; }
    if (!isPage(given)) {
      drop(given);
      count("arrival");
      // First, so that nothing the door still says gets anywhere.
      tab.end!.cut();
      return giveBack();
    }
    tab.page = given;
    if (tab.over) {
      closePage(tab);
      return giveBack();
    }
    tab.accepted = true;
    // A page that is told to go at once needs no place.
    if (!tab.closing) {
      tab.wire.admit();
      if (!tab.over) beatLater(tab);
    }
    return tab.over ? giveBack() : "accept";
  }

  // The browser has the link, and this is its key. Whether it may be enrolled is for the owner to
  // say. It has the one place of an enrolment from here on, and only a finished handshake gets here.
  function enrol(tab: EnrolTab, meeting: Meeting, key: Uint8Array, handshake: Uint8Array): "accept" | "refuse" {
    let given: unknown;
    // The owner cuts an older connection of the same browser in here, so it is closed first.
    try { given = meeting.enrolling(tab.line, { key: Uint8Array.from(key), handshake: Uint8Array.from(handshake) }); } catch { /* refused below */ }
    if (!isPage(given)) {
      drop(given);
      count("arrival");
      return "refuse";
    }
    tab.page = given;
    // There is one place, whatever the owner did with an older connection. One that is over already
    // takes it from nobody. The older one's owner can end this one too, so it is asked again.
    if (!tab.over) for (const other of [...tabs]) if (other !== tab && other.kind === "enrol" && other.accepted) other.end!.cut();
    if (tab.over) {
      closePage(tab);
      return "refuse";
    }
    tab.accepted = true;
    if (!tab.closing) {
      tab.wire.admit();
      if (!tab.over) beatLater(tab);
    }
    return tab.over ? "refuse" : "accept";
  }

  const idle = (tab: Tab | EnrolTab) => tab.over || tab.closing;
  const waitingOf = (tab: Tab | EnrolTab) => tab.over ? 0 : tab.end!.waiting + tab.end!.queued * relayLimits.messageCost + tab.wire.waiting;
  // Takes a text for this connection, or does what is to be done with one that is too slow.
  function send(tab: Tab | EnrolTab, text: string, slow: () => void) {
    if (idle(tab)) return;
    if (waitingOf(tab) + Buffer.byteLength(text) + relayLimits.messageCost > remoteBounds.queueBytes) return slow();
    tab.end!.say(text);
    trim();
  }
  const speakerOf = (tab: () => Tab | EnrolTab): Speaker => ({
    step: () => tab().end!.step(), get queued() { return tab().end!.queued; }, get done() { return tab().end!.done; }
  });
  const socketOf = (wire: Wire) => ({ send: (bytes: Uint8Array) => wire.send(bytes), close: () => wire.close() });

  function opened(wire: Wire, id: string): Receiver | null {
    const entry = entries.get(id);
    if (stopping || !entry) return null;
    return entry.purpose === "enrol" ? openedEnrolment(wire, id, entry) : openedBrowser(wire, id, entry);
  }
  // Nothing here leads to arrived(), to a first view or to the door.
  function openedEnrolment(wire: Wire, id: string, entry: EnrolEntry): Receiver | null {
    let meeting: Meeting | null | undefined;
    try { meeting = options.enrolments?.meet(Uint8Array.from(entry.digest)); } catch { /* refused below */ }
    if (!(meeting?.psk instanceof Uint8Array)) {
      drop(meeting);
      return null;
    }
    const { psk } = meeting, of = meeting;
    // The owner may have stopped everything in there. Then nobody would end this one.
    if (stopping) {
      psk.fill(0);
      return null;
    }
    const tab: EnrolTab = {
      kind: "enrol", id, entry, end: null, wire, accepted: false, closing: false, over: false, page: null, speaker: speakerOf(() => tab),
      line: {
        get waiting() { return waitingOf(tab); },
        send: text => send(tab, text, () => tab.end!.cut()),
        finish: () => leave(tab, end => end.finish()),
        cut: () => tab.end?.cut()
      },
      timer: undefined, unanswered: 0, answered: 0
    };
    try {
      tab.end = ends.openEnrolment({
        socket: socketOf(wire), extensions: "", psk,
        enrolling: (key, handshake) => enrol(tab, of, key, handshake),
        early: text => tab.page!.early(text) === true,
        onText: text => tab.page!.onText(text),
        onReady: () => turns.ready(tab.speaker),
        // This can come before the end is there.
        onEnd: () => forget(tab)
      });
    } catch { /* a shared key that cannot be one, refused below */ } finally { psk.fill(0); }
    // One that is over already stays nowhere.
    if (!tab.end || tab.over) return null;
    tabs.add(tab);
    return { message: bytes => tab.end!.receive(bytes), closed: () => tab.end!.closed() };
  }
  function openedBrowser(wire: Wire, id: string, entry: BrowserEntry): Receiver | null {
    const line: Line = {
      get waiting() { return waitingOf(tab); },
      send: text => send(tab, text, () => goodbye(tab, "slow")),
      goodbye: reason => goodbye(tab, reason),
      finish: () => leave(tab, end => end.finish()),
      cut: () => tab.end?.cut(),
      firstView(start) {
        if (idle(tab) || tab.asked) return;
        tab.asked = true;
        tab.view = start;
        // While it arrives the welcome has not been queued. Then onReady asks for the turn.
        if (tab.accepted) askTurn(tab);
      }
    };
    const tab: Tab = {
      kind: "browser", id, entry, end: null, wire, line, accepted: false, closing: false, over: false, page: null, speaker: speakerOf(() => tab),
      heard: { count: 0, at: now() }, asked: false, view: null, door: false, timer: undefined, unanswered: 0, answered: 0
    };
    tab.end = ends.open({
      socket: socketOf(wire),
      // The browser's socket ends at the relay, which offers and accepts none.
      extensions: "",
      arrived: (key, handshake) => arrive(tab, key, handshake),
      early(text) {
        // Before it has asked for a view a page is locked, and its owner alone knows what may come.
        if (tab.asked && !(beforeFirstView as readonly unknown[]).includes(JSON.parse(text)?.type)) return false;
        return tab.page!.early(text) === true;
      },
      onText: text => tab.page!.onText(text),
      onReady() {
        turns.ready(tab.speaker);
        if (tab.view && tab.accepted) askTurn(tab);
      },
      onEnd: () => forget(tab)
    });
    if (!tab.end || tab.over) return null;
    tabs.add(tab);
    return {
      message(bytes) {
        const end = tab.end!;
        end.receive(bytes);
        if (end.opened > tab.heard.count) tab.heard = { count: end.opened, at: now() };
      },
      closed: () => tab.end!.closed()
    };
  }
  function askTurn(tab: Tab) {
    const start = tab.view!;
    tab.view = null;
    turns.wait(tab.speaker, () => {
      tab.door = true;
      timers.clear(tab.timer);
      tab.end!.doorStarted();
      try { start(); } catch { tab.end!.cut(); }
    }, () => goodbye(tab, "busy"));
  }

  // Changes of the list. Here they hold at once. The relay gets the new list when every browser
  // that is not in it any more has had its goodbye, because it closes them for the list.
  const stale = (tab: Tab | EnrolTab) => entries.get(tab.id) !== tab.entry;
  let changing = false;
  let changeTimer: unknown;
  let whenEmpty = () => {};
  function settle() {
    if (changing && ![...tabs].some(stale)) {
      changing = false;
      timers.clear(changeTimer);
      link.announce();
    }
    if (!tabs.size) whenEmpty();
  }
  function knocks(list: readonly Knock[]): void {
    const next = readKnocks(list, workspace);
    if (stopping) return;
    for (const [id, entry] of next) {
      const old = entries.get(id);
      if (old && sameEntry(old, entry)) next.set(id, old);
    }
    entries = next;
    if (!changing) {
      changing = true;
      changeTimer = timers.set(() => { for (const tab of [...tabs]) if (stale(tab)) tab.end!.cut(); }, remoteBounds.removedMs);
    }
    for (const tab of [...tabs]) if (stale(tab)) {
      // An enrolment is in the list until its last message is out, so nothing of it is lost.
      if (tab.kind === "browser" && tab.accepted) goodbye(tab, "removed");
      else tab.end!.cut();
    }
    settle();
  }

  let stopped: Promise<void> | undefined;
  async function stop() {
    stopping = true;
    timers.clear(changeTimer);
    changing = false;
    const emptied = new Promise<void>(done => { whenEmpty = done; });
    const timer = timers.set(() => {
      ends.stop();
      // First, so that the cut is no loss that would be logged or followed by another try.
      void link.stop();
      link.cut();
    }, remoteBounds.stopMs);
    for (const tab of [...tabs]) {
      if (!tab.accepted) tab.end!.cut();
      else if (tab.kind === "browser") goodbye(tab, "shutdown");
      else leave(tab, end => end.finish());
    }
    for (const { door, session } of [...sessions.values()]) try { door.end(session); } catch { /* the others end too */ }
    sessions.clear();
    if (tabs.size) await emptied;
    ends.stop();
    await link.stop();
    timers.clear(timer);
    tellCounts();
  }

  return {
    // For createRemote of the host. In the same turn, and an error in it ends the start.
    takeDoor,
    // Connects, and goes on trying until stop().
    start: () => link.start(),
    // The whole list each time. Throws for a list that cannot be used, and changes nothing then. The
    // relay gets it only when it is another one. After a stop it does nothing.
    knocks,
    get state(): RemoteState { return broken ? "broken" : link.state; },
    // The public name of the room, as the relay has it in its configuration.
    workspace: workspace.toString("base64url"),
    // Every page hears "shutdown". After two seconds at most nothing is left.
    stop: () => stopped ??= stop()
  };
}

// All of remote access for one service, with its state, its browsers and its links. See join.ts.
export const joinRemote = (options: JoinOptions, seams: JoinSeams = {}) => join(options, seams, createRemote);
