// The browser's end of the sealed channel, without a network: handshake, frames, parts,
// reports and the rules on delay of docs/ar11/channel.md. Whoever uses it gives it a
// socket, both clocks and timers.
import {
  ageMs, beatText, byeReasons, handshakeMs, headerBytes, kinds, labels, largeAgeMs, lastFrame, pauseMs, reportMs, sizes
} from "../contracts/channel.js";
import { Refusal, type ByeReason, type Clocks, type Ending, type Timers } from "../contracts/ends.js";
import { createEnrolInitiator, createInitiator, join, openFrame, sealFrame, type BrowserKeys, type Bytes, type TransportKeys } from "./seal.js";

export type BrowserEndOptions = {
  keys: BrowserKeys;
  servicePublic: Bytes;
  // The 32 bytes of the workspace id.
  workspace: Bytes;
  clocks: Clocks;
  timers: Timers;
  // Of a WebSocket that is open. close() is called once, unless the socket closed first.
  socket: { send(bytes: Bytes): void; close(): void };
  // What the WebSocket says was agreed. Anything but an empty text ends the connection.
  extensions: string;
  // The welcome is here, and say() works from now on. The hash names this connection (#49).
  onOpen(handshakeHash: Bytes): void;
  // Every text of the service but beats and the goodbye.
  onText(text: string): void;
  // Called once, when everything else is over. What it throws is lost.
  onEnd(ending: Ending): void;
};
// The same with the link of an enrolment. psk is its shared key, 32 bytes. It is copied before
// openEnrolEnd() returns.
export type EnrolEndOptions = BrowserEndOptions & { psk: Bytes };
export type Said = {
  // What this browser had opened when the message was handed over.
  readonly seen: number;
  // The number of its frame, null while it waits. The service has it once heard is as high.
  // Still null when the connection is over: it was not sent.
  readonly number: number | null;
  // Takes it back while it waits. False when it is too late for that.
  drop(): boolean;
};
export type BrowserEnd = {
  // Each message of the socket, in order. Its binaryType is "arraybuffer".
  receive(data: unknown): void;
  // Hands a message over: reads seen and takes the place in the queue in one turn. Null
  // before the welcome and after the end. Do asynchronous work before calling it.
  say(text: string): Said | null;
  // Looks at the clocks. The end has a timer for it. Call it too when the tab wakes.
  look(): void;
  // The socket closed. What has arrived before is still opened and handed on, in order, and then
  // comes the end. Nothing is sent any more, and say() gives null.
  closed(): void;
  // The page ends the connection.
  leave(): void;
  // Null while there is no open connection, and once the age is past its bound.
  readonly page: "live" | "updating" | null;
  // How many frames of this browser the service has opened, as far as it said.
  readonly heard: number;
  readonly ending: Ending | null;
};
// It shows no view, so it is neither live nor updating.
export type EnrolEnd = Omit<BrowserEnd, "page">;
// Only tests give these. A key is fresh for each connection, so a higher first number
// repeats nothing.
export type BrowserSeams = {
  subtle?: SubtleCrypto;
  // Awaited before the next message leaves the queue.
  hold?(): Promise<void> | undefined;
  joined?(text: string, seen: number): void;
  numbers?: { sent: number; opened: number; heard: number };
};

// How long what arrived before the close may take. Only Web Crypto that hangs needs so long.
export const lastWordMs = 2_000;
// As many windows of frames as unopenedBytes has windows of bytes.
const unopenedFrames = sizes.unopenedBytes / sizes.windowBytes * sizes.windowFrames;

type Moment = readonly [wall: number, steady: number];
type Waiting = { body: Bytes; seen: number; number: number | null };

const encoder = new TextEncoder();
// A byte order mark is kept, so a text arrives as it was sent.
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const byes = new Map<string, ByeReason>(byeReasons.map(reason => [JSON.stringify({ type: "bye", reason }), reason]));

// What both handshakes need. The label is that of the kind of connection.
function shakingOf({ keys, servicePublic, workspace }: BrowserEndOptions, label: string, { subtle = crypto.subtle }: BrowserSeams) {
  if (workspace.length !== 32) throw TypeError("A workspace id has 32 bytes");
  return { subtle, keys, servicePublic, prologue: join(encoder.encode(label), new Uint8Array(1), workspace) };
}
export const openBrowserEnd = (options: BrowserEndOptions, seams: BrowserSeams = {}): BrowserEnd =>
  openEnd(options, createInitiator(shakingOf(options, labels.channel, seams)), seams);
// Throws for a shared key that cannot be one.
export function openEnrolEnd(options: EnrolEndOptions, seams: BrowserSeams = {}): EnrolEnd {
  const end = openEnd(options, createEnrolInitiator({ ...shakingOf(options, labels.enrol, seams), psk: options.psk }), seams);
  return {
    receive: end.receive, say: end.say, look: end.look, closed: end.closed, leave: end.leave,
    get heard() { return end.heard; },
    get ending() { return end.ending; }
  };
}

function openEnd(options: BrowserEndOptions, handshake: ReturnType<typeof createInitiator>, seams: BrowserSeams): BrowserEnd {
  const { clocks, timers, socket } = options;
  const subtle = seams.subtle ?? crypto.subtle;

  const now = (): Moment => [clocks.wall(), clocks.steady()];
  // The larger of what both clocks say. A clock that gives no number has gone too far.
  function since(then: Moment) {
    const [wall, steady] = now();
    const passed = Math.max(0, wall - then[0], steady - then[1]);
    return Number.isFinite(passed) ? passed : Infinity;
  }

  const started = now();
  let phase: "handshake" | "welcome" | "open" | "over" = "handshake";
  let ending: Ending | null = null;
  const over = () => phase === "over";
  // When the socket closed, while something that had arrived still waits to be opened.
  let shut: Moment | null = null;
  let initiator: typeof handshake | null = handshake;
  let keys: TransportKeys | null = null;
  let hash: Bytes = new Uint8Array(0);
  let timer: unknown;

  // Frames to the service. taken is the last number given out, sent the last one that left.
  let taken = 0;
  let sent = 0;
  let sentSeen = 0;
  let lastSent = started;
  // From the frame that the service named last. 0 is message 3 of the handshake.
  const sentAt = new Map<number, Moment>();
  const queue: Waiting[] = [];
  let sealing: Waiting | null = null;
  let pumping = false;

  // Frames from the service.
  let opened = 0;
  let heard = 0;
  let unopened = 0;
  let unopenedCount = 0;
  // Opened, and not covered by a seen that has left.
  let fresh: { number: number; sealed: number; at: Moment }[] = [];
  let parts: Bytes[] = [];
  let partsBytes = 0;
  // Why the bound is longer: a large message arrives, or was complete at that moment.
  let large: "arriving" | Moment | null = null;

  function end(why: Ending) {
    if (over()) return;
    phase = "over";
    ending = why;
    initiator?.drop();
    initiator = keys = sealing = null;
    queue.length = 0;
    fresh = [];
    parts = [];
    sentAt.clear();
    timers.clear(timer);
    if (why.by !== "closed" && !shut) try { socket.close(); } catch { /* it is over either way */ }
    try { options.onEnd(why); } catch { /* it has no other place to go */ }
  }
  function fail(error: unknown) { end(error instanceof Refusal ? error.ending : { by: "failed" }); }

  // Once over, the longer bound stays over, also if a clock is set back.
  function bound() {
    if (large && large !== "arriving" && since(large) >= ageMs) large = null;
    return large ? largeAgeMs : ageMs;
  }
  const age = () => since(sentAt.get(heard)!);
  // Looks at the time limit of this moment. False when the connection is over.
  function alive() {
    if (over()) return false;
    if (shut && since(shut) > lastWordMs) end({ by: "closed" });
    else if (phase === "handshake") {
      if (since(started) > handshakeMs) end({ by: "handshakeMs" });
    } else if (age() > bound()) end({ by: "deadline", check: 6 });
    return !over();
  }

  // What no message has reported, or is about to.
  function unreported() {
    const reported = Math.max(sentSeen, sealing?.seen ?? 0, queue.at(-1)?.seen ?? 0);
    return fresh.filter(frame => frame.number > reported);
  }
  function report() {
    if (phase !== "open") return;
    const open = unreported();
    if (!open.length) return;
    if (open.reduce((sum, frame) => sum + frame.sealed, 0) >= sizes.reportBytes || open.length >= sizes.reportFrames ||
      since(open[0]!.at) >= reportMs) enter(beatText);
  }
  // One timer, for whatever comes first. The clocks decide when it fires.
  function arm() {
    timers.clear(timer);
    if (over()) return;
    const waits = phase === "handshake" ? [handshakeMs - since(started) + 1] : [bound() - age() + 1];
    if (large && large !== "arriving") waits.push(ageMs - since(large));
    const [first] = phase === "open" ? unreported() : [];
    if (first) waits.push(reportMs - since(first.at));
    if (shut) waits.push(lastWordMs - since(shut) + 1);
    timer = timers.set(look, Math.max(1, Math.ceil(Math.min(...waits))));
  }
  function look() {
    if (!alive()) return;
    report();
    arm();
  }

  // Reads seen and takes the place, with nothing between the two.
  function enter(text: string) {
    const body = encoder.encode(text);
    if (!body.length || body.length > sizes.requestBytes) throw RangeError(`A message of a browser has 1 to ${sizes.requestBytes} bytes`);
    if (text.startsWith("\uFEFF")) throw RangeError("A message begins without a byte order mark");
    const item: Waiting = { body, seen: opened, number: null };
    queue.push(item);
    seams.joined?.(text, item.seen);
    void pump();
    return item;
  }

  // The only place that seals frames. It runs once at a time: the next number is taken
  // when the frame before has left.
  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (phase === "open" && !shut && queue.length) {
        if (seams.hold) {
          await seams.hold();
          if (!alive() || shut) return;
        }
        const item = queue[0];
        if (!item) continue;
        // N5, and the number in the same turn.
        if (since(lastSent) > pauseMs) throw new Refusal("pause", "N5");
        if (taken >= lastFrame) throw new Refusal("lastFrame");
        const number = item.number = ++taken;
        sealing = queue.shift()!;
        const plain = join(new Uint8Array(headerBytes), item.body);
        plain[0] = kinds.last;
        new DataView(plain.buffer).setUint32(1, item.seen);
        let sealed: Bytes;
        try { sealed = await sealFrame(subtle, keys!.toService, number, plain); } catch { throw new Refusal("seal"); }
        // The tab may have slept meanwhile, or the socket closed.
        if (!alive() || shut) return;
        sent = number;
        sentAt.set(number, lastSent = now());
        sentSeen = Math.max(sentSeen, item.seen);
        fresh = fresh.filter(frame => frame.number > sentSeen);
        sealing = null;
        give(sealed);
        if (number === lastFrame) throw new Refusal("lastFrame");
      }
      arm();
    } catch (error) { fail(error); } finally { pumping = false; }
  }
  function give(message: Bytes) {
    if (shut) return;
    try { socket.send(message); } catch { throw new Refusal("send"); }
  }

  async function begin() {
    // So that no callback runs before the caller has this end.
    await null;
    if (!alive()) return;
    if (options.extensions !== "") throw new Refusal("extension");
    const message = await initiator!.first();
    if (alive()) give(message);
  }
  async function finish(message: Bytes) {
    const shaking = initiator!;
    await shaking.second(message);
    if (!alive()) return;
    const third = await shaking.third();
    if (!alive()) return;
    ({ hash, keys } = third);
    initiator = null;
    phase = "welcome";
    sentAt.set(0, lastSent = now());
    const { numbers } = seams;
    if (numbers) {
      ({ sent, opened, heard } = numbers);
      taken = sent;
      for (let number = heard; number <= sent; number++) sentAt.set(number, lastSent);
      if (opened) phase = "open";
    }
    give(third.message);
  }

  async function take(sealed: Bytes) {
    if (phase === "handshake") return finish(sealed);
    const number = opened + 1;
    if (sealed.length < sizes.smallestFrame || sealed.length > sizes.serviceFrame) throw new Refusal("size", 1);
    if (number > lastFrame) throw new Refusal("tag", 2);
    const plain = await openFrame(subtle, keys!.toBrowser, number, sealed);
    if (!alive()) return;
    if (!plain) throw new Refusal("tag", 2);
    const kind = plain[0];
    const seen = new DataView(plain.buffer).getUint32(1);
    const body = plain.subarray(headerBytes);
    if (number === 1 ? kind !== kinds.welcome || body.length > 0
      : kind === kinds.part ? body.length !== sizes.partBytes
        : kind !== kinds.last || !body.length) throw new Refusal("kind", 3);
    if (seen < heard || seen > sent) throw new Refusal("seen", 4);
    if (since(sentAt.get(seen)!) > bound()) throw new Refusal("age", 6);

    opened = number;
    for (; heard < seen; heard++) sentAt.delete(heard);
    fresh.push({ number, sealed: sealed.length, at: now() });
    if (partsBytes + body.length > sizes.messageBytes) throw new Refusal("messageBytes", 7);
    if (kind === kinds.welcome) {
      phase = "open";
      return options.onOpen(hash.slice());
    }
    parts.push(body);
    partsBytes += body.length;
    if (kind === kinds.part) {
      large = "arriving";
      return;
    }
    if (large === "arriving") large = now();
    const whole = parts.length === 1 ? body : join(...parts);
    parts = [];
    partsBytes = 0;
    let text: string;
    try { text = decoder.decode(whole); } catch { throw new Refusal("utf8", 7); }
    const reason = byes.get(text);
    if (reason) end({ by: "bye", reason });
    // The answer comes before the look at reports, so one message is enough.
    else if (text === beatText) enter(beatText);
    else options.onText(text);
  }

  // Strictly one after another, the handshake too.
  let turn = begin().catch(fail).then(arm);
  arm();
  return {
    receive(data) {
      if (shut || !alive()) return;
      const view = data instanceof ArrayBuffer ? new Uint8Array(data) : data instanceof Uint8Array ? new Uint8Array(data) : null;
      if (!view) return end({ by: "text" });
      // An empty message takes memory too.
      const counted = Math.max(view.length, sizes.smallestFrame);
      unopened += counted;
      if (unopened > sizes.unopenedBytes || ++unopenedCount > unopenedFrames) return end({ by: "unopenedBytes" });
      turn = turn.then(async () => {
        if (!alive()) return;
        await take(view);
        unopened -= counted;
        unopenedCount--;
        look();
      }).catch(fail);
    },
    say(text) {
      if (phase !== "open" || shut || !alive()) return null;
      const item = enter(text);
      arm();
      return {
        seen: item.seen,
        get number() { return item.number; },
        drop() {
          const place = queue.indexOf(item);
          if (place < 0) return false;
          queue.splice(place, 1);
          look();
          return true;
        }
      };
    },
    look,
    closed() {
      if (over() || shut) return;
      if (!unopenedCount) return end({ by: "closed" });
      shut = now();
      arm();
      turn = turn.then(() => end({ by: "closed" }));
    },
    leave: () => end({ by: "own" }),
    get page() {
      if (phase !== "open") return null;
      const passed = age();
      return passed > bound() ? null : passed <= ageMs ? "live" : "updating";
    },
    get heard() { return heard; },
    get ending() { return ending; }
  };
}
