// The relay's core for tests: a clock that is moved by hand, timers that follow it, and
// sockets in memory. Nothing here opens a socket or starts a program. All keys are made up.
import assert from "node:assert/strict";
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import * as channel from "../dashboard/src/live/contracts/channel.js";
import { createRelayCore, type Answer, type LogEntry, type RelayCoreOptions, type Receiver, type Socket } from "../relay/src/index.js";
import {
  encode, readFromRelay, type FromRelay, type FromService, type KnockEntry, type Purpose
} from "../relay/src/wire.js";

const { labels, subprotocols } = channel;
export const sha256 = (...data: Uint8Array[]) => createHash("sha256").update(Buffer.concat(data)).digest();
export const made = (text: string) => sha256(Buffer.from(`AgentRelay test ${text}`));

export function createTime() {
  let now = 0;
  let order = 0;
  const waiting = new Map<number, { run: () => void; at: number }>();
  return {
    // Added to what the core reads, so that "since its start" is something else than zero.
    steady: () => 5_000.25 + now,
    now: () => now,
    timers: {
      set(run: () => void, ms: number) { waiting.set(++order, { run, at: now + ms }); return order; },
      clear(handle: unknown) { waiting.delete(handle as number); }
    },
    pending: () => waiting.size,
    // Only the clock moves, as when timers are late.
    jump(to: number) { now = to; },
    advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const next = [...waiting].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        waiting.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].run();
      }
      now = until;
    }
  };
}

// What the core did to a socket against its rules. The core catches what a socket throws,
// so an assertion in there would be lost. Each file looks after each test.
export const faults: string[] = [];
const allowed = (ok: boolean, what: string) => { if (!ok) faults.push(what); };

export class TestSocket implements Socket {
  readonly sent: Uint8Array[] = [];
  private lefts: (() => void)[] = [];
  // Bytes stay in the socket until drain().
  held = false;
  paused = false;
  closedWith: { code: number; reason?: string } | null = null;
  wasCut = false;
  isGone = false;
  // Runs inside the named call of the core, as a socket that answers in the same turn.
  within: Partial<Record<"send" | "pause" | "resume" | "close" | "cut", () => void>> = {};
  constructor(readonly protocol: string, readonly receiver: Receiver) {}
  send(bytes: Uint8Array, left: () => void) {
    allowed(!this.over && !this.isGone, "sent after the end");
    this.sent.push(bytes);
    if (this.held) this.lefts.push(left);
    else left();
    this.within.send?.();
  }
  pause() { this.flow(true); }
  resume() { this.flow(false); }
  private flow(paused: boolean) {
    allowed(!this.over && !this.isGone && this.paused !== paused, paused ? "paused for nothing" : "resumed for nothing");
    this.paused = paused;
    this.within[paused ? "pause" : "resume"]?.();
  }
  close(code: number, reason?: string) {
    allowed(!this.over && !this.isGone, "closed after the end");
    this.closedWith = reason === undefined ? { code } : { code, reason };
    this.within.close?.();
  }
  cut() {
    allowed(!this.wasCut && !this.isGone, "cut after the end");
    this.wasCut = true;
    this.within.cut?.();
  }
  drain(count = Infinity) {
    for (let i = 0; i < count && this.lefts.length > 0; i++) this.lefts.shift()!();
  }
  // The other side has gone, or has answered the close.
  gone() {
    this.isGone = true;
    this.receiver.closed();
  }
  get over() { return this.wasCut || this.closedWith !== null; }
}

export type RoomKey = { seed: Buffer; roomPublic: Buffer; workspace: string };
export function roomKey(text: string | Buffer): RoomKey {
  const seed = typeof text === "string" ? made(`room ${text}`) : text;
  const x = createPublicKey(privateOf(seed)).export({ format: "jwk" }).x!;
  const roomPublic = Buffer.from(x, "base64url");
  return { seed, roomPublic, workspace: sha256(Buffer.from(`${labels.room}\0`), roomPublic).toString("base64url") };
}
const privateOf = (seed: Buffer) =>
  createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8" });

export type ClaimFields = { name?: string; process?: Uint8Array; version?: number; takeover?: number; signer?: RoomKey };
// The value of the claim's header, written from the document.
export function claimOf(room: RoomKey, challenge: Uint8Array, fields: ClaimFields = {}) {
  const { name = "agents.example.com", process = made("process").subarray(0, 16), version = 1, takeover = 0, signer = room } = fields;
  const last = Buffer.from([version, takeover]);
  const signed = Buffer.concat([Buffer.alloc(64, " "), Buffer.from(`${labels.claim}\0`), Buffer.from([name.length >> 8, name.length & 255]),
    Buffer.from(name), Buffer.from(room.workspace, "base64url"), challenge, process, last]);
  return Buffer.concat([room.roomPublic, challenge, sign(null, signed, privateOf(signer.seed)), process, last]).toString("base64url");
}

export const pageOrigin = "https://agents.example.com";
export type Rig = ReturnType<typeof createRig>;
export function createRig(options: Partial<RelayCoreOptions> & { keys?: RoomKey[]; time?: ReturnType<typeof createTime> } = {}) {
  const { keys = [roomKey("one")], time = createTime(), ...rest } = options;
  const log: LogEntry[] = [];
  let draws = 0;
  const core = createRelayCore({
    name: "agents.example.com", rooms: keys.map(key => key.workspace), origin: pageOrigin, steady: time.steady,
    random: size => Buffer.concat([made(`draw ${++draws}`), Buffer.alloc(size)]).subarray(0, size),
    timers: time.timers, log: entry => log.push(entry), ...rest
  });
  const sockets: TestSocket[] = [];
  // A socket that has closed before it could be answered gives null.
  const upgrade = (protocols: readonly string[], claims: readonly string[] = [], origins: readonly string[] = [], dead = false) => {
    let socket = null as TestSocket | null;
    const answer = core.upgrade({ protocols, claims, origins, accept: (protocol, receiver) => {
      assert.equal(socket, null, "accepted once");
      if (dead) return null;
      sockets.push(socket = new TestSocket(protocol, receiver));
      return socket;
    } });
    return { answer, socket };
  };
  const claim = (fields: ClaimFields & { key?: RoomKey; dead?: boolean } = {}) => {
    const { key = keys[0]!, dead = false, ...others } = fields;
    return upgrade([subprotocols.room], [claimOf(key, core.challenge()!, others)], [], dead);
  };
  return {
    core, time, log, sockets, upgrade, claim, key: keys[0]!,
    // A service that has taken its room.
    service(fields: Parameters<typeof claim>[0] = {}) {
      const { answer, socket } = claim(fields);
      assert.equal(answer, null);
      return createService(socket!);
    },
    browser(knock: Uint8Array, more: { key?: RoomKey; purpose?: Purpose; origins?: string[]; dead?: boolean } = {}) {
      const { key = keys[0]!, purpose = "browser", origins = [pageOrigin], dead = false } = more;
      return upgrade([offer(key, knock, purpose)], [], origins, dead);
    },
    // One that is let in and, unless told otherwise, admitted.
    enter(service: ReturnType<typeof createService>, knock: Uint8Array, more: { key?: RoomKey; purpose?: Purpose; admit?: boolean } = {}) {
      const { answer, socket } = this.browser(knock, more);
      assert.equal(answer, null);
      const last = service.heard().filter(item => item.kind === "open").at(-1)!;
      if (more.admit !== false) service.say({ kind: "admit", n: last.n });
      return { socket: socket!, n: last.n };
    }
  };
}
export const offer = (key: RoomKey, knock: Uint8Array, purpose: Purpose = "browser") =>
  [purpose === "enrol" ? subprotocols.enrol : subprotocols.channel, key.workspace, Buffer.from(knock).toString("base64url")].join(", ");
export const entry = (knock: Uint8Array, purpose: Purpose = "browser"): KnockEntry => ({ digest: sha256(knock), purpose });

export function createService(socket: TestSocket) {
  return {
    socket,
    say(item: FromService) { socket.receiver.message(encode(item), true); },
    knocks(...entries: KnockEntry[]) { this.say({ kind: "knocks", entries }); },
    heard: (): FromRelay[] => socket.sent.map(bytes => {
      const item = readFromRelay(bytes);
      assert.ok(item, "the relay keeps to its envelope");
      return item;
    }),
    // The kinds and numbers since the last look.
    news: (() => {
      let looked = 0;
      return () => socket.sent.slice(looked, looked = socket.sent.length).map(bytes => {
        const item = readFromRelay(bytes)!;
        return "n" in item ? `${item.kind} ${item.n}` : item.kind;
      });
    })()
  };
}
export const statusOf = (answer: Answer) => answer?.status ?? null;
export const bytesOf = (size: number, fill = 7) => new Uint8Array(size).fill(fill);
