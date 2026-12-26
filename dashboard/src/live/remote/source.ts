// The live source of a page that comes from a relay. It reads the relay and its workspaces
// from two tags of the page and the enrolment of this browser from its storage, and speaks
// with the service through the sealed channel. docs/ar11/channel.md has the rules. Every tab
// has a connection of its own, and nothing about it is shared, stored or logged.
import type {
  Connection, DenialCode, HistoryPage, HistoryQuery, Intent, Outcome, WorkspaceSource, WorkspaceView
} from "../../contracts.js";
import { ageMs, beforeFirstView, earlyTexts, handshakeMs, largeAgeMs, sizes, subprotocols, type byeReasons, type CoveredFrame, type EndWindowFrame, type WindowFrame } from "../contracts/channel.js";
import type { Clocks, Ending, Timers } from "../contracts/ends.js";
import { limits, protocolVersion, type ClientFrame, type ReplyFrame, type RequestFrame, type ServerFrame } from "../contracts/wire.js";
import { openBrowserEnd, type BrowserEnd, type Said } from "./channel.js";
import { bytesOf, readRecord, type BrowserRecord, type Found } from "./keys.js";
import { relayId, type Attempts } from "./proof.js";
import type { Bytes } from "./seal.js";

export const remoteTiming = {
  // Doubles after every end, up to the maximum. A random part of up to half is added.
  backoffMs: 1_000,
  maxBackoffMs: 60_000,
  // After a channel was open for so long the wait begins at backoffMs again. It counts up to the
  // last message that arrived, so a line that stalls earns nothing.
  heldMs: 60_000,
  // From the call to the open WebSocket. The handshake then has as long again.
  openMs: handshakeMs,
  // Ends in a row before "reconnecting" becomes "offline".
  offlineAfter: 3,
  // Attempts whose first view took too long, before the page stops.
  slowAfter: 5,
  // An action that is not sealed by then is taken back. One that is has no answer then.
  requestMs: 20_000,
  // The same for the freeze and a pause, where the operator must know sooner.
  stopMs: 10_000,
  // How long the page waits for a view that it asked for after a gap.
  freshMs: largeAgeMs,
  // While the page is updating it looks so often whether it is live again.
  updatingMs: 1_000,
  // And at least so often at its clocks. A computer can sleep and wake without any event here.
  lookMs: 5_000
} as const;
// Sealed bytes that may wait for an answer. This is the page's own bound. The relay has others,
// for the rate and for what waits for the service.
const unansweredBytes = sizes.windowBytes;
// The kinds of #49 that the service sends. They go to its listener.
export const accountKinds = ["account", "prove_with", "proved", "refused", "outcome", "signed_out", "revoke_result", "revoke_old"] as const;
// The time after a proof. Its frame goes to the listener too, but only with exactly this form.
const windowType: WindowFrame["type"] = "window", endWindow: EndWindowFrame["type"] = "end_window";
const windowValue = /^[\w-]{43}$/;

const place = "the computer that runs AgentRelay";
const again = "Trying again from time to time.";
const look = "Look at the fresh view, or retry.";
const use = `Use ${place} if you can.`;
export const remoteText = {
  framed: "This page is shown inside another page. It makes no connection there. Open its own address in a tab.",
  tags: "This page does not name its relay and its workspace in the right way, so it makes no connection. Set up the relay again.",
  tooOld: "This browser is too old for remote access.",
  failed: "This page could not start, so it makes no connection. Reload the page to try again.",
  notEnrolled: "This browser is not enrolled, or it has forgotten its enrolment. Safari deletes it after seven days " +
    "without a visit. You can add it again only at the computer.",
  unreadable: "The enrolment of this browser could not be read, so it makes no connection. Reload the page to try again.",
  elsewhere: "This browser is enrolled for another workspace than this page is for. You can add it only at the computer.",
  connecting: "Connecting to the computer through the relay.",
  waiting: "Connected. Waiting for the view.",
  updating: "Updating. What you see can be two minutes old.",
  lost: "The connection to the computer was lost. Connecting again.",
  offline: "No connection to the computer. It may be off or without a network, remote access may be " +
    `switched off there, the relay may not answer, or this browser was removed or suspended at the computer. ${again}`,
  slow: "Five times in a row the view did not arrive in time. The connection may be too slow, or the relay holds " +
    "the view back. This page has stopped trying. Choose Try now.",
  mismatch: `This page and the workspace service do not match. Reload the page. ${again}`,
  // What happened, and what the page then does.
  bye: {
    expired: ["The operator session has ended.", "Connecting again for a new one."],
    shutdown: ["AgentRelay was stopped at the computer.", again],
    slow: ["This page was too slow for the updates of the workspace.", "Connecting again."],
    tabs: ["Too many tabs of this browser are open. Close one that you do not need, then choose Try now.",
      "This tab also tries again from time to time."],
    busy: ["The computer is busy with other pages.", again]
  } as Partial<Record<(typeof byeReasons)[number], readonly [string, string]>>,
  ended: ["The computer ended this connection.", again] as const,
  // In place of the second part when the listener keeps the page from connecting.
  stays: "This page connects again only when you choose Try now.",
  notConnected: "Not connected to the workspace service. Nothing was sent.",
  notSignedIn: "The computer has not confirmed on this connection that you are signed in. Nothing was sent.",
  notCovered: "This page cannot send this without a proof. Nothing was sent.",
  notSent: "The connection ended before this was sent. Nothing was sent.",
  late: "This could not be sent in time, so it was taken back. Nothing was sent.",
  // After each of these for a freeze or a pause that was not sent.
  use,
  full: "Too much is waiting for an answer from the computer. Nothing was sent. Try again in a moment.",
  tooLarge: `This action is larger than ${limits.intentBytes.toLocaleString("en-GB")} bytes, so a remote browser cannot send it. ` +
    `Nothing was sent. You can make this change only at ${place}.`,
  session: "The operator session is no longer valid. Nothing was changed.",
  refused: "The workspace service did not take this action. This attempt did nothing.",
  uncertain: "This attempt was not carried out. Another attempt of the same action may still have happened. Look at the fresh view, " +
    "then retry this same action.",
  noResult: `The workspace service could not say what came of it. ${look}`,
  noAnswer: "No answer.",
  cut: "The connection ended before an answer came.",
  notConfirmed: `Not confirmed. ${use}`,
  received: `The computer has received it. What came of it is not known here. ${look}`,
  until: (time: string) => `It can still start until ${time}. After that it has started, or it will not. ${look}`,
  history: "History could not be read from the workspace service.",
  closed: "The workspace connection was closed."
};

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Fields : null;
// The same forms that the local source accepts. That one is not part of what this page loads
// here, and the root build cannot read it.
function isOutcome(body: unknown): body is Outcome {
  const outcome = fields(body);
  switch (outcome?.status) {
    case "confirmed":
      return typeof outcome.summary === "string" && typeof outcome.version === "number" && typeof outcome.duplicate === "boolean";
    case "denied": return typeof outcome.code === "string" && typeof outcome.message === "string";
    case "unknown": return typeof outcome.message === "string";
    default: return false;
  }
}
const isPage = (body: unknown): body is HistoryPage => {
  const page = fields(body);
  return Array.isArray(page?.entries) && (page.next === null || typeof page.next === "string");
};
export type AccountFrame = Fields & { type: (typeof accountKinds)[number] | WindowFrame["type"] };
function parse(text: string): Exclude<ServerFrame, { type: "bye" }> | ReplyFrame | AccountFrame | null {
  let frame: Fields | null = null;
  try { frame = fields(JSON.parse(text)); } catch { /* not a frame */ }
  switch (frame?.type) {
    case "snapshot": return frame.protocol === protocolVersion && fields(frame.view) ? frame as ServerFrame & { type: "snapshot" } : null;
    case "delta": return fields(frame.delta) ? frame as ServerFrame & { type: "delta" } : null;
    case "reply": return Number.isSafeInteger(frame.id) && Number.isInteger(frame.status) ? frame as ReplyFrame : null;
    case windowType: return Object.keys(frame).length === 3 && typeof frame.value === "string" && windowValue.test(frame.value) &&
      Number.isSafeInteger(frame.until) && (frame.until as number) > 0 ? frame as AccountFrame : null;
    default: return (accountKinds as readonly unknown[]).includes(frame?.type) ? frame as AccountFrame : null;
  }
}

export type Place = { address: string; workspaces: string[] };
// The relay wrote the two tags, and they are checked here once more. Nothing else says where
// to connect. Null unless each is there exactly once and right.
export function readPlace(page: Pick<Document, "querySelectorAll">): Place | null {
  const tag = (name: string) => {
    const found = page.querySelectorAll(`meta[name="${name}"]`);
    return found.length === 1 ? found[0]!.getAttribute("content") : null;
  };
  const relay = tag("agentrelay-relay");
  const [, scheme, name] = /^(wss?):\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[1-9][0-9]{0,4})?)$/.exec(relay ?? "") ?? [];
  if (!relay || !name || name.length > 255 || name.includes("..")) return null;
  let url: URL;
  try { url = new URL(relay); } catch { return null; }
  // Another spelling of the same address, such as a number for a host or a port that is implied.
  if (url.host !== name) return null;
  if (scheme === "ws" && !["localhost", "127.0.0.1"].includes(url.hostname)) return null;
  const workspaces = tag("agentrelay-workspace")?.split(" ") ?? [];
  if (!workspaces.length || workspaces.length > 16 || !workspaces.every(bytesOf) || new Set(workspaces).size !== workspaces.length) return null;
  return { address: relay, workspaces };
}

// What this source needs of a view store. createViewStore has it.
export type RemoteStore = {
  receive(frame: ServerFrame): "ok" | "resync" | "closed";
  current(): WorkspaceView | null;
  subscribe(listener: (view: WorkspaceView) => void): () => void;
  clear(): void;
};
// What #49 gets of one open connection.
export type AccountLine = {
  // Names this connection, for a proof.
  readonly hash: Bytes;
  // Hands one text over, as say() of the channel does: seen is read and the place is taken
  // in this turn. Null when it was not taken: not connected, too large, too many texts
  // before the first view, a kind that is not one of #49, an end_window before that view, or too much without an answer.
  say(text: string): Said | null;
};
// The seam for #49. Without a listener a frame of its kinds ends the connection, because
// this page then does not understand what the service wants.
export type AccountListener = {
  frame(frame: AccountFrame, line: AccountLine): void;
  // A sealed goodbye. "stay": the page connects again only when the operator asks for it.
  goodbye(reason: (typeof byeReasons)[number]): "again" | "stay";
  // Whether the service has said on this connection that he is signed in. Without that no action leaves.
  readonly signedIn?: () => boolean;
  // It sends actions too, so both sides know what may have happened.
  readonly attempts?: Attempts;
};
// The answer to a covered action. outcome is as careful as that of submit(). refused: the service said this about
// this attempt and did nothing, also where outcome is unknown because of an attempt before it.
export type CoveredAnswer = { outcome: Outcome; refused: string | null };
export type RemoteSource = WorkspaceSource & {
  signOut(): Promise<boolean>; reconnect(): void; readonly remote: true;
  // Ends this connection and makes another one, which brings a whole view.
  renew(): void;
  // An action without a touch, in the time after a proof. value: from the window frame. policyVersion: of the view that the page shows.
  covered(intent: Intent, value: string, policyVersion: number): Promise<CoveredAnswer>;
};

type SocketLike = Pick<WebSocket, "protocol" | "extensions" | "binaryType" | "send" | "close"> & {
  onopen: ((event: never) => void) | null;
  onmessage: ((event: never) => void) | null;
  onclose: ((event: never) => void) | null;
};
// What the source takes from the browser. Only tests give another one.
export type Outside = {
  framed(): boolean;
  // Web Crypto and a storage are there.
  able(): boolean;
  page(): Pick<Document, "querySelectorAll">;
  record(timers: Timers): Promise<Found>;
  socket(address: string, names: string[]): SocketLike;
  open: typeof openBrowserEnd;
  clocks: Clocks;
  timers: Timers;
  // From 0 up to but not 1.
  random(): number;
  // Calls it whenever the tab may have slept. Gives back how to stop that.
  onWake(call: () => void): () => void;
};
const browser = (): Outside => ({
  // A browser that does not say counts as a frame.
  framed: () => { try { return window.top !== window.self; } catch { return true; } },
  able: () => Boolean(globalThis.crypto?.subtle && globalThis.indexedDB),
  page: () => document,
  record: timers => readRecord(indexedDB, timers),
  socket: (address, names) => new WebSocket(address, names),
  open: openBrowserEnd,
  clocks: { wall: () => Date.now(), steady: () => performance.now() },
  timers: { set: (run, ms) => setTimeout(run, ms), clear: handle => clearTimeout(handle as number) },
  random: () => Math.random(),
  onWake(call) {
    const events = [[document, "visibilitychange"], [document, "resume"], [window, "pageshow"], [window, "focus"], [window, "online"]] as const;
    for (const [target, name] of events) target.addEventListener(name, call);
    return () => { for (const [target, name] of events) target.removeEventListener(name, call); };
  }
});

type Moment = readonly [wall: number, steady: number];
// One text that was handed over and has no answer yet.
type Ask = {
  // Null for a text without a reply. It is answered once the service has opened it.
  id: number | null;
  // The name of a covered action. Its answer is an outcome with this name, and no reply.
  ref: string | null;
  bytes: number;
  said: Said;
  at: Moment;
  limit: number;
  // The page has told its result. It still counts until the service answers.
  told: boolean;
  reply(status: number, body: unknown): void;
  // sent is false only when it is certain that it never leaves.
  fail(why: "late" | "ended", sent: boolean, received: boolean): void;
};
type Line = {
  socket: SocketLike | null;
  end: BrowserEnd | null;
  // Messages that left. The first and the second belong to the handshake.
  out: number;
  // When each frame left that the service has not named yet. 0 is the last message of the handshake.
  sentAt: Map<number, Moment>;
  hash: Bytes | null;
  openedAt: number;
  // When the first view of this connection was complete.
  viewedAt: number | null;
  // Asked for a fresh view after a gap.
  gapAt: Moment | null;
  // Texts before the first view.
  early: number;
  asks: Set<Ask>;
  lastId: number;
  mismatch: boolean;
  // When the last message came, and whether the socket has closed.
  heardAt: Moment | null;
  shut: boolean;
  // The limit for the open WebSocket.
  opening: unknown;
  timer: unknown;
};
const encoder = new TextEncoder();
// What a listener, a watcher or the store throws must not stop what comes after it.
function safely<T>(call: () => T): T | undefined {
  try { return call(); } catch { return undefined; }
}
const timeOf = (wall: number) => new Date(Math.ceil(wall / 1_000) * 1_000).toLocaleTimeString("en-GB");

export function openRemote(store: RemoteStore, listener?: AccountListener, given: Partial<Outside> = {}): RemoteSource {
  const outside = { ...browser(), ...given };
  const { clocks, timers } = outside;
  const watchers = new Set<(connection: Connection) => void>();
  let connection: Connection = { state: "reconnecting", reason: remoteText.connecting };
  let first: { promise: Promise<WorkspaceView>; resolve(view: WorkspaceView): void; reject(error: Error): void } | null = null;
  let closed = false;
  // Null until all checks have passed. Without it there is never a connection.
  let ready: { address: string; record: BrowserRecord } | null = null;
  let line: Line | null = null;
  // The wait before the next attempt.
  let waiting: unknown;
  let step = 0;
  let failures = 0;
  let slow = 0;
  const operations: Attempts = listener?.attempts ?? new Map();

  const now = (): Moment => [clocks.wall(), clocks.steady()];
  // As in the channel: the larger of both clocks, and one without a number has gone too far.
  function since(then: Moment) {
    const at = now();
    const passed = Math.max(0, at[0] - then[0], at[1] - then[1]);
    return Number.isFinite(passed) ? passed : Infinity;
  }
  function report(next: Connection) {
    if (JSON.stringify(next) === JSON.stringify(connection)) return;
    connection = next;
    for (const call of [...watchers]) safely(() => call(next));
  }

  // --- One connection ---

  const left = (of: Line, { said }: Ask) => said.number !== null && of.out - 2 >= said.number;
  const received = (of: Line, { said }: Ask) => said.number !== null && of.end!.heard >= said.number;

  function connect() {
    timers.clear(waiting);
    // A callback can ask for a connection while one is being made.
    if (line || closed) return;
    const { address, record } = ready!;
    const mine: Line = { socket: null, end: null, out: 0, sentAt: new Map(), hash: null, openedAt: 0, viewedAt: null, gapAt: null,
      early: 0, asks: new Set(), lastId: 0, mismatch: false, heardAt: null, shut: false, opening: undefined, timer: undefined };
    line = mine;
    let socket: SocketLike;
    // Never in the address, because hosts log addresses.
    try { socket = outside.socket(address, [subprotocols.channel, record.workspace, record.knock]); } catch { return finish(mine); }
    mine.socket = socket;
    socket.binaryType = "arraybuffer";
    mine.opening = timers.set(() => finish(mine), remoteTiming.openMs);
    socket.onopen = () => {
      timers.clear(mine.opening);
      // A relay could also answer with one of the two others.
      if (socket.protocol !== subprotocols.channel) return finish(mine);
      try {
        mine.end = outside.open({
          keys: record.keys, servicePublic: record.servicePublic, workspace: bytesOf(record.workspace)!, clocks, timers,
          extensions: socket.extensions,
          socket: { send: bytes => leave(mine, bytes), close: () => socket.close() },
          onOpen(hash) {
            mine.hash = hash;
            mine.openedAt = clocks.steady();
            tick(mine);
          },
          onText: text => receive(mine, text),
          onEnd: ending => finish(mine, ending)
        });
      } catch { finish(mine); }
    };
    socket.onmessage = ({ data }: MessageEvent) => {
      mine.heardAt = now();
      mine.end?.receive(data);
    };
    // The code of the close is not looked at. A relay can forge it.
    socket.onclose = () => {
      if (mine.shut) return;
      mine.shut = true;
      if (!mine.end) return finish(mine);
      mine.end.closed();
    };
  }

  // The last look before a frame leaves. A tab can have slept while it was sealed.
  function leave(mine: Line, bytes: Bytes) {
    const number = mine.out - 1;
    for (const ask of mine.asks) {
      if (ask.said.number === number && since(ask.at) >= ask.limit) throw Error("Too late");
    }
    if (number >= 0) mine.sentAt.set(number, now());
    mine.socket!.send(bytes);
    mine.out++;
    // Not in here: the channel is at work on this frame.
    queueMicrotask(() => tick(mine));
  }

  // Whatever is due by the clocks, then what the page says about itself, then the timer.
  function tick(mine: Line) {
    if (line !== mine || !mine.end) return;
    for (const ask of mine.asks) {
      if (ask.told || since(ask.at) < ask.limit) continue;
      if (ask.said.drop()) {
        mine.asks.delete(ask);
        ask.told = true;
        ask.fail("late", false, false);
      } else if (left(mine, ask)) {
        ask.told = true;
        ask.fail("late", true, received(mine, ask));
      } else {
        // It is being sealed. Only the end of the connection keeps it from leaving.
        return mine.end.leave();
      }
    }
    if (mine.gapAt && since(mine.gapAt) >= remoteTiming.freshMs) return mine.end.leave();
    // The view is too old to be shown as live, and the timer of the channel has not run yet.
    if (!mine.end.page) mine.end.look();
    if (line !== mine) return;
    show(mine);
    arm(mine);
  }
  function show(mine: Line) {
    if (!mine.hash) return;
    const page = mine.end!.page;
    if (!page) return;
    if (mine.viewedAt === null || mine.gapAt) report({ state: "reconnecting", cause: "view", connected: true, reason: remoteText.waiting });
    else if (page === "live") report({ state: "online" });
    else report({ state: "reconnecting", cause: "view", connected: true, reason: remoteText.updating });
  }
  function arm(mine: Line) {
    timers.clear(mine.timer);
    const end = mine.end!;
    const waits: number[] = [remoteTiming.lookMs];
    for (const ask of mine.asks) if (!ask.told) waits.push(ask.limit - since(ask.at));
    if (mine.gapAt) waits.push(remoteTiming.freshMs - since(mine.gapAt));
    for (const number of mine.sentAt.keys()) {
      if (number >= end.heard) break;
      mine.sentAt.delete(number);
    }
    const heard = mine.sentAt.get(end.heard);
    if (end.page === "updating") waits.push(remoteTiming.updatingMs);
    // One millisecond after the last at which it may call itself live.
    else if (heard) waits.push(ageMs - since(heard) + 1);
    mine.timer = timers.set(() => tick(mine), Math.max(1, Math.ceil(Math.min(...waits))));
  }

  const connected = () => line !== null;
  // The one way on for every end, whatever the relay says about it.
  function finish(mine: Line, ending?: Ending) {
    if (line !== mine) return;
    line = null;
    timers.clear(mine.opening);
    timers.clear(mine.timer);
    const { socket } = mine;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = null;
      if (!mine.end) try { socket.close(); } catch { /* it is over either way */ }
    }
    const heard = mine.heardAt?.[1] ?? 0;
    if (mine.hash && heard - mine.openedAt >= remoteTiming.heldMs) step = 0;
    if (mine.viewedAt !== null && heard - mine.viewedAt >= remoteTiming.heldMs) slow = 0;
    // By the clocks of this page and not by a word of the relay.
    if (mine.hash && mine.viewedAt === null && (ending?.by === "deadline" || ending?.by === "age")) slow++;
    failures++;
    for (const ask of mine.asks) if (!ask.told) {
      const sent = left(mine, ask);
      ask.told = true;
      ask.fail("ended", sent, sent && received(mine, ask));
    }

    const reason = ending?.by === "bye" ? ending.reason! : null;
    // What a session showed is not given out again after one of these.
    if (reason && !(reason in remoteText.bye)) safely(() => store.clear());
    const stay = reason !== null && safely(() => listener?.goodbye(reason)) === "stay";
    // The listener can have closed this source, or have made the next connection by itself.
    if (closed || connected()) return;
    const stopped = slow >= remoteTiming.slowAfter;
    const late = stay || stopped || reason === "shutdown" || failures > remoteTiming.offlineAfter;
    // Before anyone hears of it, so that a reconnect() of a watcher takes the wait away again.
    if (!stay && !stopped) {
      const wait = Math.min(remoteTiming.maxBackoffMs, remoteTiming.backoffMs * 2 ** step++);
      timers.clear(waiting);
      waiting = timers.set(connect, wait * (1 + outside.random() / 2));
    }
    const [what, next] = reason ? remoteText.bye[reason] ?? remoteText.ended : [];
    report({
      state: late ? "offline" : "reconnecting",
      reason: stopped ? remoteText.slow : what ? `${what} ${stay ? remoteText.stays : next}`
        : mine.mismatch ? remoteText.mismatch : late ? remoteText.offline : remoteText.lost,
      ...(reason === "tabs" ? { cause: "tabs" } : {})
    });
  }

  // --- What the service sends ---

  function receive(mine: Line, text: string) {
    if (line !== mine) return;
    const frame = parse(text);
    const wrong = () => {
      mine.mismatch = true;
      mine.end!.leave();
    };
    if (!frame) return wrong();
    if (frame.type === "reply") {
      const ask = [...mine.asks].find(item => item.id === frame.id && item.ref === null);
      if (!ask) return wrong();
      mine.asks.delete(ask);
      if (!ask.told) {
        ask.told = true;
        ask.reply(frame.status, frame.body);
      }
    } else if (frame.type === "snapshot") {
      if (store.receive(frame) !== "ok") return wrong();
      mine.gapAt = null;
      mine.viewedAt ??= clocks.steady();
      failures = 0;
      const view = store.current();
      if (view) first?.resolve(view);
      if (view) first = null;
    } else if (frame.type === "delta") {
      // The store may still hold the view of an earlier connection.
      if (mine.viewedAt === null) return wrong();
      if (store.receive(frame) === "resync" && !mine.gapAt) {
        mine.gapAt = now();
        // Without this text no fresh view comes. After the close only what has arrived is read.
        const fail = () => mine.end!.leave();
        const asked = hand(mine, { type: "resync" } satisfies ClientFrame, { fail: (_, sent) => { if (!sent) fail(); } });
        if (typeof asked === "string" && !mine.shut) return fail();
      }
    } else if (frame.type === "outcome" && [...mine.asks].some(item => item.ref !== null && item.ref === frame.ref)) {
      // Taken out here, because the listener ends the connection at an outcome that it did not ask for.
      const ask = [...mine.asks].find(item => item.ref === frame.ref)!;
      if (!Number.isInteger(frame.status)) return wrong();
      mine.asks.delete(ask);
      if (!ask.told) {
        ask.told = true;
        ask.reply(frame.status as number, frame.body);
      }
    } else {
      if (!listener) return wrong();
      listener.frame(frame, { hash: mine.hash!.slice(), say: words => account(mine, words) });
    }
    tick(mine);
  }

  // --- What the page sends ---

  type Refused = "closed" | "large" | "early" | "full";
  const plain = { id: null, ref: null, limit: remoteTiming.requestMs, reply() {}, fail() {} };
  // Hands a text over in the turn of the press, with nothing that waits before it.
  function hand(mine: Line | null, what: string | object, more: Partial<Ask> = {}): Ask | Refused {
    if (!mine?.hash || !mine.end || line !== mine || mine.shut) return "closed";
    const text = typeof what === "string" ? what : JSON.stringify(what);
    const length = encoder.encode(text).length;
    if (!length || length > sizes.requestBytes) return "large";
    // One more would end the connection.
    if (mine.viewedAt === null && mine.early >= earlyTexts.most) return "early";
    const bytes = length + sizes.smallestFrame;
    let open = bytes;
    for (const ask of mine.asks) {
      if (ask.id === null && received(mine, ask)) mine.asks.delete(ask);
      else open += ask.bytes;
    }
    if (open > unansweredBytes) return "full";
    const at = now();
    const said = mine.end.say(text);
    // It can end the connection by itself. Then the text has no number and was not sent.
    if (!said || line !== mine) return "closed";
    if (mine.viewedAt === null) mine.early++;
    const ask: Ask = { ...plain, ...more, bytes, said, at, told: false };
    mine.asks.add(ask);
    arm(mine);
    return ask;
  }
  function account(mine: Line, text: string): Said | null {
    let frame: Fields | null = null;
    // It also refuses a byte order mark, at which the channel would throw.
    try { frame = fields(JSON.parse(text)); } catch { return null; }
    const type = frame?.type;
    // The service takes it only after the first view, and with nothing else in it.
    if (type === endWindow) { if (mine.viewedAt === null || Object.keys(frame!).length !== 1) return null; }
    // An action has its own way, with its size, its time limit and its doubt. That goes for a covered one too.
    else if (type === "intent" || !(beforeFirstView as readonly unknown[]).includes(type)) return null;
    if (mine.viewedAt === null && encoder.encode(text).length > earlyTexts.bodyBytes) return null;
    const ask = hand(mine, text);
    if (typeof ask === "string") return null;
    const { said } = ask;
    return {
      seen: said.seen,
      get number() { return said.number; },
      // One that was taken back here must not count as one that waits.
      drop: () => said.drop() && mine.asks.delete(ask)
    };
  }

  const submit = (intent: Intent) => act(intent);
  async function covered(intent: Intent, value: string, policyVersion: number): Promise<CoveredAnswer> {
    let refused: string | null = null;
    const outcome = await act(intent, { value, policyVersion, refused(message) { refused = message; } });
    return { outcome, refused };
  }
  // cover: it goes without a touch, in the time after a proof. The doubt about an action is one for both ways.
  function act(intent: Intent, cover?: { value: string; policyVersion: number; refused(message: string): void }): Promise<Outcome> {
    const operationId = relayId(intent.operationId);
    const stops = intent.kind === "freeze" || intent.kind === "pause";
    const known = operations.get(operationId);
    const unknown = (message: string): Outcome => ({ status: "unknown", message });
    // This attempt did nothing. Another one of the same action may have, and then it stays unknown.
    const refused = (doubt: boolean, code: DenialCode, message: string, help = ""): Outcome =>
      doubt ? unknown(remoteText.uncertain + help) : { status: "denied", code, message: message + help };
    const unsent = (doubt: boolean, message: string) => refused(doubt, "unavailable", message, stops ? ` ${remoteText.use}` : "");
    const before = known !== undefined;
    const body = JSON.stringify({ ...intent, operationId });
    if (encoder.encode(body).length > limits.intentBytes) return Promise.resolve(refused(before, "invalid", remoteText.tooLarge));
    // A frame of another form is answered without its name, and the listener would take that for its own.
    if (cover && !(windowValue.test(cover.value) && Number.isSafeInteger(cover.policyVersion) && cover.policyVersion >= 0)) return Promise.resolve(refused(before, "invalid", remoteText.notCovered));
    // Before the first view a covered one would end the connection.
    const mine = cover && line?.viewedAt === null ? null : line;
    // The one look for every action, whatever a screen offers. From a page that is not signed in it would end the connection.
    if (mine?.hash && listener?.signedIn?.() === false) return Promise.resolve(unsent(before, remoteText.notSignedIn));
    return new Promise(resolve => {
      const operation = known ?? { marked: false };
      const tell = (outcome: Outcome) => {
        // A refusal of a marked one is told as unknown, so it does not come past here.
        if (outcome.status === "unknown") operation.marked = true;
        else if (operations.get(operationId) === operation) operations.delete(operationId);
        resolve(outcome);
      };
      const id = mine ? ++mine.lastId : 0;
      const pressed = clocks.wall();
      const ref = cover ? `covered-${id}` : null;
      const ask = hand(mine, cover ? { type: "covered", ref: ref!, value: cover.value, policyVersion: cover.policyVersion, body } satisfies CoveredFrame
        : { type: "intent", id, body } satisfies RequestFrame, {
        id, ref, limit: stops ? remoteTiming.stopMs : remoteTiming.requestMs,
        reply(status, answer) {
          const { marked } = operation;
          if (isOutcome(answer)) {
            // Only with 200 is it the answer to the operation. Any other is about this attempt.
            if (status === 200 || answer.status === "unknown") return tell(answer);
            if (answer.status === "denied" && status === 403) cover?.refused(answer.message);
            if (answer.status === "denied" && status < 500) return tell(refused(marked, answer.code, answer.message));
          } else if (status === 401) return tell(refused(marked, "expired", remoteText.session));
          else if (status >= 400 && status < 500) return tell(refused(marked, "failed", remoteText.refused));
          tell(unknown(remoteText.noResult));
        },
        fail(why, sent, known) {
          if (!sent) return tell(unsent(operation.marked, why === "ended" ? remoteText.notSent : remoteText.late));
          const start = stops ? remoteText.notConfirmed : why === "ended" ? remoteText.cut : remoteText.noAnswer;
          tell(unknown(known ? stops ? `${remoteText.notConfirmed} ${remoteText.received}` : remoteText.received
            : `${start} ${remoteText.until(timeOf(pressed + ageMs))}`));
        }
      });
      if (typeof ask === "string") {
        return resolve(ask === "large" ? refused(before, "invalid", remoteText.tooLarge)
          : unsent(before, ask === "closed" ? remoteText.notConnected : remoteText.full));
      }
      // From here on it may happen.
      if (known) known.marked = true;
      operations.set(operationId, operation);
    });
  }

  function history(query: HistoryQuery): Promise<HistoryPage> {
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) if (value !== undefined) search.set(name, String(value));
    return new Promise((resolve, reject) => {
      const fail = (why?: string) => reject(Error(why === "full" ? remoteText.full : remoteText.history));
      const mine = line;
      // Before the first view it would end the connection.
      if (!mine || mine.viewedAt === null) return fail();
      const id = ++mine.lastId;
      const ask = hand(mine, { type: "history", id, query: search.toString() } satisfies RequestFrame, {
        id, fail: () => fail(),
        reply: (status, body) => status === 200 && isPage(body) ? resolve(body) : fail()
      });
      if (typeof ask === "string") fail(ask);
    });
  }

  // --- The start ---

  const stop = (reason: string) => report({ state: "error", reason });
  async function start() {
    if (outside.framed()) return stop(remoteText.framed);
    if (!outside.able()) return stop(remoteText.tooOld);
    const here = readPlace(outside.page());
    if (!here) return stop(remoteText.tags);
    const record = await outside.record(timers);
    if (closed) return;
    if (record === "none") return stop(remoteText.notEnrolled);
    if (record === "unreadable") return stop(remoteText.unreadable);
    if (!here.workspaces.includes(record.workspace)) return stop(remoteText.elsewhere);
    ready = { address: here.address, record };
    connect();
  }
  const sleepless = outside.onWake(() => {
    if (!line?.end) return;
    const mine = line;
    // First what the page takes back, then the deadline of the channel.
    tick(mine);
    mine.end!.look();
    tick(mine);
  });
  start().catch(() => { if (!connected()) stop(remoteText.failed); });

  return {
    remote: true,
    snapshot() {
      const view = store.current();
      if (view) return Promise.resolve(view);
      if (!first) {
        let resolve!: (view: WorkspaceView) => void;
        let reject!: (error: Error) => void;
        const promise = new Promise<WorkspaceView>((yes, no) => { resolve = yes; reject = no; });
        first = { promise, resolve, reject };
      }
      return first.promise;
    },
    subscribe: call => store.subscribe(call),
    watchConnection(call) {
      watchers.add(call);
      call(connection);
      return () => { watchers.delete(call); };
    },
    submit,
    covered,
    history,
    // Signing out belongs to #49. Until then nothing confirms it.
    signOut: () => Promise.resolve(false),
    renew() { if (line?.end) line.end.leave(); },
    reconnect() {
      if (!ready || line || closed) return;
      slow = 0;
      report({ state: "reconnecting", reason: remoteText.connecting });
      connect();
    },
    close() {
      if (closed) return;
      closed = true;
      sleepless();
      watchers.clear();
      const mine = line;
      if (mine) mine.end ? mine.end.leave() : finish(mine);
      timers.clear(waiting);
      first?.reject(Error(remoteText.closed));
      first = null;
    }
  };
}
