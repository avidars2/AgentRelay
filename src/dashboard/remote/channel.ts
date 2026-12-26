// The service's end of the sealed channel, without a network: handshake, frames, parts,
// the window and the rules on delay of docs/ar11/channel.md. Whoever uses it gives it
// sockets, both clocks and timers. index.ts does.
import { createHash, type KeyObject } from "node:crypto";
import {
  ageMs, beatText, earlyBeats, earlyTexts, handshakeMs, headerBytes, kinds, labels, lastFrame, pauseMs, rememberedKeys, sizes
} from "../../../dashboard/src/live/contracts/channel.js";
import {
  Refusal, type ByeReason, type Clocks, type Ending, type Timers
} from "../../../dashboard/src/live/contracts/ends.js";
import { createEnrolResponder, createResponder, newEphemeral, openFrame, publicBytesOf, sealFrame, type TransportKeys } from "./seal.js";

export type ServiceEndsOptions = {
  // The lasting X25519 key of the service. privateKeyOf makes it from 32 bytes.
  key: KeyObject;
  // The 32 bytes of the workspace id.
  workspace: Uint8Array;
  clocks: Clocks;
  timers: Timers;
  // An ephemeral key came a second time, so the generator of this computer is broken. All
  // connections have ended and open() gives none any more. Called once.
  onRepeatedKey(): void;
  // The digests of the ephemeral keys that were used, oldest first. Whoever makes one of these after
  // another gives each the same set. Absent: a new one.
  usedKeys?: Set<string>;
};
export type ServiceEndOptions = {
  // One browser, already open. close() is called once, unless the socket closed first.
  socket: { send(bytes: Uint8Array): void; close(): void };
  // What the WebSocket below says was agreed. Anything but an empty text ends the
  // connection before open() returns.
  extensions: string;
  // Check H4, and the place of this browser. Only exactly "accept" lets it in, in the same
  // turn. What say() is given here leaves after the welcome.
  arrived(browserKey: Uint8Array, handshakeHash: Uint8Array): "accept" | "refuse";
  // Whether a text may come before the door has started. Beats never get here. Without it
  // none may, and an error is a no. The number and the size of such texts are checked before.
  early?(text: string, bytes: number): boolean;
  // Every text that passed. Beats too once the door has started. None after goodbye() or
  // finish().
  onText(text: string): void;
  // step() may have a frame to send now.
  onReady(): void;
  // Called once, when everything else is over. That can be before open() returns, and the
  // end that it returns is then already over. What this throws is swallowed.
  onEnd(ending: Ending): void;
};
export type ServiceEnd = {
  // Each message, in order: bytes if it was binary, else its text. ws gives both as bytes
  // and says which it was in a second argument.
  receive(data: Uint8Array | string): void;
  // Takes a message into the queue and reads seen in the same turn. False when it was not
  // taken, because the connection is not open or is closing.
  say(text: string): boolean;
  // Seals and sends one frame, the first of the queue. False when there is none, or when
  // the window is full. Whoever owns the line decides whose turn it is.
  step(): boolean;
  // The door has started: beats go to onText, without a rate, and early() is not asked.
  doorStarted(): void;
  // A sealed goodbye after everything before it, then the end. A browser that reports
  // nothing can keep both waiting, so whoever calls this needs a time limit and cut().
  goodbye(reason: ByeReason): void;
  // The end after everything before it.
  finish(): void;
  // The end at once.
  cut(): void;
  // The socket closed.
  closed(): void;
  // Bytes of texts that have not been sealed, and the messages they belong to.
  readonly waiting: number;
  readonly queued: number;
  // Messages that have left whole, the welcome too.
  readonly done: number;
  // Frames of the browser that were opened. A beat was answered if this has grown.
  readonly opened: number;
  readonly ending: Ending | null;
};
// One browser with the link of an enrolment, as ServiceEndOptions. It has another question in place
// of arrived(), so that neither can stand for the other.
export type EnrolEndOptions = Omit<ServiceEndOptions, "arrived"> & {
  // The shared key of the link, 32 bytes. It is copied before openEnrolment() returns.
  psk: Uint8Array;
  // The browser has the link, and this is its key. H4 of an enrolment, which refuses a key that is
  // in the list, is for this to check. The rest is as for arrived().
  enrolling(browserKey: Uint8Array, handshakeHash: Uint8Array): "accept" | "refuse";
};
// It has no door and hears no bye. A ServiceEnd is asked for wherever there is a door.
export type EnrolEnd = Omit<ServiceEnd, "doorStarted" | "goodbye">;
// Only tests give these. A key is fresh for each connection, so a higher first number
// repeats nothing.
export type ServiceSeams = {
  ephemeral?(): KeyObject;
  seal?: typeof sealFrame;
  numbers?: { sent: number; opened: number; heard: number };
};

type Moment = readonly [wall: number, steady: number];
type Waiting = { body: Buffer; seen: number; offset: number; welcome: boolean };

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const nothing = Buffer.alloc(0);

export function createServiceEnds(options: ServiceEndsOptions, seams: ServiceSeams = {}) {
  const { key, workspace, clocks, timers } = options;
  if (key.type !== "private" || key.asymmetricKeyType !== "x25519") throw TypeError("The key of the service is a private X25519 key");
  if (workspace.length !== 32) throw TypeError("A workspace id has 32 bytes");
  const prologueOf = (label: string) => Buffer.concat([Buffer.from(label, "latin1"), Buffer.alloc(1), workspace]);
  const prologue = prologueOf(labels.channel);
  const enrolPrologue = prologueOf(labels.enrol);
  const makeKey = seams.ephemeral ?? newEphemeral;
  const seal = seams.seal ?? sealFrame;

  const now = (): Moment => [clocks.wall(), clocks.steady()];
  // The larger of what both clocks say. A clock that gives no number has gone too far.
  function since(then: Moment) {
    const at = now();
    const passed = Math.max(0, at[0] - then[0], at[1] - then[1]);
    return Number.isFinite(passed) ? passed : Infinity;
  }

  const live = new Set<ServiceEnd & { stop(why: Ending): void }>();
  let stopped = false;
  function endAll(why: Ending) {
    stopped = true;
    for (const end of [...live]) end.stop(why);
  }
  // Of both kinds of handshake together, oldest first.
  const remembered = options.usedKeys ?? new Set<string>();
  // Null when it came before. Only a fresh key keeps an old handshake from working again.
  function freshKey() {
    const made = makeKey();
    const digest = createHash("sha256").update(publicBytesOf(made)).digest("base64");
    if (remembered.has(digest)) return null;
    remembered.add(digest);
    if (remembered.size > rememberedKeys) for (const oldest of remembered) {
      remembered.delete(oldest);
      break;
    }
    return made;
  }

  const open = (connection: ServiceEndOptions) => stopped ? null
    : begin(connection, createResponder({ prologue, key }), (...of) => connection.arrived(...of), false);
  function openEnrolment(connection: EnrolEndOptions): EnrolEnd | null {
    if (stopped) return null;
    const end = begin(connection, createEnrolResponder({ prologue: enrolPrologue, key, psk: connection.psk }),
      (...of) => connection.enrolling(...of), true);
    return {
      receive: end.receive, say: end.say, step: end.step, finish: end.finish, cut: end.cut, closed: end.closed,
      get waiting() { return end.waiting; },
      get queued() { return end.queued; },
      get done() { return end.done; },
      get opened() { return end.opened; },
      get ending() { return end.ending; }
    };
  }
  function begin(connection: Omit<ServiceEndOptions, "arrived">, handshake: ReturnType<typeof createResponder>,
    ask: ServiceEndOptions["arrived"], enrolment: boolean): ServiceEnd {
    const { socket } = connection;
    const started = now();
    let phase: "first" | "third" | "arriving" | "open" | "over" = "first";
    let ending: Ending | null = null;
    const over = () => phase === "over";
    let responder: typeof handshake | null = handshake;
    let keys: TransportKeys | null = null;
    let timer: unknown;

    // Frames to the browser, from the one it named last.
    let sent = 0;
    let lastSent = started;
    const left = new Map<number, { sealed: number; at: Moment }>();
    let unreported = 0;
    const queue: Waiting[] = [];
    let waiting = 0;
    let done = 0;
    let closing: Ending | null = null;

    // Frames from the browser.
    let opened = 0;
    let heard = 0;
    let door = false;
    let earlyCount = 0;
    // The store of early beats, in milliseconds of the steady clock.
    const full = earlyBeats.atOnce * earlyBeats.everyMs;
    let store = full;
    let storedAt = started[1];

    function stop(why: Ending) {
      if (over()) return;
      phase = "over";
      ending = why;
      responder?.drop();
      responder = keys = null;
      queue.length = waiting = 0;
      left.clear();
      timers.clear(timer);
      live.delete(end);
      if (why.by !== "closed") try { socket.close(); } catch { /* it is over either way */ }
      // Out of here it would reach the handler of a socket or a timer and stop the program.
      try { connection.onEnd(why); } catch { /* it has no other place to go */ }
    }
    // Everything that can fail runs in here. The other side is told nothing.
    function guarded(run: () => void) {
      try { run(); } catch (error) { stop(error instanceof Refusal ? error.ending : { by: "failed" }); }
    }
    function give(message: Uint8Array) {
      try { socket.send(message); } catch { throw new Refusal("send"); }
    }

    const shaking = () => phase === "first" || phase === "third" || phase === "arriving";
    function inTime() { if (since(started) > handshakeMs) throw new Refusal("handshakeMs"); }
    function watch() {
      timer = timers.set(() => {
        if (!shaking()) return;
        guarded(inTime);
        if (!over()) watch();
      }, Math.max(1, Math.ceil(handshakeMs - since(started) + 1)));
    }

    function answer(message: Uint8Array) {
      responder!.first(message);
      const fresh = freshKey();
      if (!fresh) {
        endAll({ by: "repeatedKey" });
        return options.onRepeatedKey();
      }
      const second = responder!.second(fresh);
      phase = "third";
      lastSent = now();
      give(second);
    }
    function admit(message: Uint8Array) {
      const third = responder!.third(message);
      // arrived gives out a place, so it is not asked too late.
      inTime();
      responder = null;
      keys = third.keys;
      phase = "arriving";
      let said: unknown;
      try { said = ask(third.browserKey, third.hash); } catch { throw new Refusal("unknown", "H4"); }
      if (over()) return;
      if (said !== "accept") {
        // A promise is no answer, and one that fails must not end the program.
        if (said instanceof Promise) said.catch(() => {});
        throw new Refusal("unknown", "H4");
      }
      inTime();
      phase = "open";
      timers.clear(timer);
      const { numbers } = seams;
      if (numbers) {
        ({ sent, opened, heard } = numbers);
        for (let number = heard; number <= sent; number++) left.set(number, { sealed: 0, at: lastSent });
      }
      if (!sent) queue.unshift({ body: nothing, seen: 0, offset: 0, welcome: true });
      connection.onReady();
    }

    function beat() {
      const steady = clocks.steady();
      // A clock that goes back or gives no number earns nothing.
      if (steady > storedAt) {
        store = Math.min(full, store + steady - storedAt);
        storedAt = steady;
      }
      if (store < earlyBeats.everyMs) throw new Refusal("beats", 7);
      store -= earlyBeats.everyMs;
    }
    // Only an action may be larger than the other texts before the door. An enrolment has none.
    function mayComeEarly(text: string, bytes: number) {
      if (++earlyCount > earlyTexts.most) return false;
      try {
        if (bytes > earlyTexts.bodyBytes && (enrolment || JSON.parse(text)?.type !== "intent")) return false;
        return connection.early?.(text, bytes) === true;
      } catch { return false; }
    }
    function take(sealed: Uint8Array) {
      const number = opened + 1;
      if (sealed.length < sizes.smallestFrame || sealed.length > sizes.browserFrame) throw new Refusal("size", 1);
      const plain = number > lastFrame ? null : openFrame(keys!.toService, number, sealed);
      if (!plain) throw new Refusal("tag", 2);
      if (plain[0] !== kinds.last || plain.length <= headerBytes) throw new Refusal("kind", 3);
      const seen = plain.readUInt32BE(1);
      if (seen < heard || seen > sent) throw new Refusal("seen", 4);
      if (seen === 0) throw new Refusal("seen", 5);
      if (since(left.get(seen)!.at) > ageMs) throw new Refusal("age", 6);

      opened = number;
      const more = seen > heard;
      for (; heard < seen; heard++) {
        left.delete(heard);
        unreported -= left.get(heard + 1)!.sealed;
      }
      let text: string;
      try { text = decoder.decode(plain.subarray(headerBytes)); } catch { throw new Refusal("utf8", 7); }
      const early = !door;
      if (early && text === beatText) beat();
      else if (!closing) {
        if (early && !mayComeEarly(text, plain.length - headerBytes)) throw new Refusal("early", 7);
        // early() may have ended the connection or said goodbye.
        if (!over() && !closing) connection.onText(text);
      }
      if (more && queue.length && !over()) connection.onReady();
    }

    function enter(text: string) {
      if ((phase !== "arriving" && phase !== "open") || closing) return false;
      const body = Buffer.from(text);
      if (!body.length || body.length > sizes.messageBytes) throw RangeError(`A message of the service has 1 to ${sizes.messageBytes} bytes`);
      if (text.startsWith("\uFEFF")) throw RangeError("A message begins without a byte order mark");
      queue.push({ body, seen: opened, offset: 0, welcome: false });
      waiting += body.length;
      return true;
    }
    function step() {
      const item = queue[0];
      if (phase !== "open" || !item) return false;
      const rest = item.body.length - item.offset;
      const body = item.body.subarray(item.offset, item.offset + sizes.partBytes);
      const sealedBytes = body.length + sizes.smallestFrame;
      if (unreported + sealedBytes > sizes.windowBytes || sent - heard >= sizes.windowFrames) return false;
      const plain = Buffer.alloc(headerBytes + body.length);
      plain[0] = item.welcome ? kinds.welcome : rest > sizes.partBytes ? kinds.part : kinds.last;
      plain.writeUInt32BE(item.seen, 1);
      plain.set(body, headerBytes);
      // N5, and the number in the same turn. A number that was taken never comes again:
      // what fails from here on ends the connection.
      if (since(lastSent) > pauseMs) throw new Refusal("pause", "N5");
      if (sent >= lastFrame) throw new Refusal("lastFrame");
      const number = ++sent;
      let sealed: Buffer;
      try { sealed = seal(keys!.toBrowser, number, plain); } catch { throw new Refusal("seal"); }
      left.set(number, { sealed: sealedBytes, at: lastSent = now() });
      unreported += sealedBytes;
      item.offset += body.length;
      waiting -= body.length;
      if (item.offset >= item.body.length) {
        queue.shift();
        done++;
      }
      give(sealed);
      // A goodbye that is the last frame is still a goodbye.
      if (closing && !queue.length) stop(closing);
      else if (number === lastFrame) stop({ by: "lastFrame" });
      return true;
    }
    function close(why: Ending) {
      if (over() || closing) return;
      if (phase === "first" || phase === "third") return stop(why);
      closing = why;
      if (!queue.length && phase === "open") stop(why);
    }

    const end: ServiceEnd & { stop(why: Ending): void } = {
      stop,
      receive(data) {
        if (over()) return;
        guarded(() => {
          if (typeof data === "string" || !(data instanceof Uint8Array)) throw new Refusal("text");
          if (phase === "open") return take(data);
          inTime();
          if (phase === "first") answer(data);
          else if (phase === "third") admit(data);
          else throw new Refusal("failed");
        });
      },
      say(text) {
        if (!enter(text)) return false;
        if (phase === "open") guarded(() => { connection.onReady(); });
        return true;
      },
      step() {
        let went = false;
        guarded(() => { went = step(); });
        return went;
      },
      doorStarted() { door = true; },
      goodbye(reason) {
        const why: Ending = { by: "bye", reason };
        if (!enter(JSON.stringify({ type: "bye", reason }))) return close(why);
        closing = why;
        if (phase === "open") guarded(() => { connection.onReady(); });
      },
      finish: () => close({ by: "own" }),
      cut: () => stop({ by: "own" }),
      closed: () => stop({ by: "closed" }),
      get waiting() { return waiting; },
      get queued() { return queue.length; },
      get done() { return done; },
      get opened() { return opened; },
      get ending() { return ending; }
    };
    live.add(end);
    if (connection.extensions !== "") stop({ by: "extension" });
    else watch();
    return end;
  }

  return {
    // For one browser whose WebSocket has just opened. Null after a stop or a repeated key.
    // onEnd can run before this returns, and the end that comes back is then already over.
    // What onEnd throws is swallowed.
    open,
    // The same for one whose knock is that of an enrolment. Throws for a shared key that cannot be one.
    openEnrolment,
    // Ends every connection at once and gives no new ones.
    stop: () => endAll({ by: "own" })
  };
}
