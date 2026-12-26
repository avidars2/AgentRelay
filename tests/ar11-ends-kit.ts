// What the tests of both ends of the sealed channel share: two clocks that move apart,
// Web Crypto that can be slowed down, and the other side of each end, written with
// node:crypto from docs/ar11/channel.md. No socket, no program and no real key.
import { createCipheriv, createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { beatText, kinds, sizes } from "../dashboard/src/live/contracts/channel.js";
import type { Ending } from "../dashboard/src/live/contracts/ends.js";
import { openBrowserEnd, type BrowserEnd, type BrowserEndOptions, type BrowserSeams } from "../dashboard/src/live/remote/channel.js";
import type { Bytes } from "../dashboard/src/live/remote/seal.js";
import { createServiceEnds, type ServiceEndOptions, type ServiceSeams } from "../src/dashboard/remote/channel.js";
import { privateKeyOf } from "../src/dashboard/remote/seal.js";

export const vectors = <T>(name: string) => JSON.parse(readFileSync(`tests/ar11-vectors/${name}.json`, "utf8")) as T;
export const hex = (text: string): Bytes => new Uint8Array(Buffer.from(text, "hex"));
export const shown = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
type Points = { serviceStatic: string; serviceEphemeral: string; browserStatic: string; browserEphemeral: string };
export const shake = vectors<{
  workspace: string; prologue: string; scalars: Points; points: Points; messages: { bytes: string }[]; handshakeHash: string;
  transport: { toService: string; toBrowser: string };
  mustFail: { name: string; message: 1 | 2 | 3; bytes: string; check: string; serviceEphemeral?: string }[];
}>("handshake");
export const transport = { service: hex(shake.transport.toService), browser: hex(shake.transport.toBrowser) };

// Every reason that some test has brought about.
export const reached = new Set<string>();

export type At = [wall: number, steady: number];
export function twoClocks() {
  let at: At = [0, 0];
  let id = 0;
  const waiting = new Map<number, { run: () => void; due: number }>();
  return {
    clocks: { wall: () => at[0], steady: () => at[1] },
    timers: {
      set(run: () => void, ms: number) { waiting.set(++id, { run, due: at[1] + ms }); return id; },
      clear(handle: unknown) { waiting.delete(handle as number); }
    },
    get pending() { return waiting.size; },
    // Only the clocks. No timer fires.
    set(to: At) { at = to; },
    // Only the clocks too, each by its own step, as while a computer sleeps.
    sleep(wall: number, steady: number) { at = [at[0] + wall, at[1] + steady]; },
    // How long until the next timer.
    due() { return Math.max(0, Math.min(...[...waiting.values()].map(item => item.due - at[1]))); },
    // Both clocks, and the timers that are due on the way.
    pass(ms: number) {
      const end = at[1] + ms;
      for (;;) {
        const [next] = [...waiting].filter(([, item]) => item.due <= end).sort((a, b) => a[1].due - b[1].due);
        if (!next) break;
        waiting.delete(next[0]);
        const step = Math.max(0, next[1].due - at[1]);
        at = [at[0] + step, at[1] + step];
        next[1].run();
      }
      at = [at[0] + end - at[1], end];
    }
  };
}

// Header and body, sealed as frame number of one direction.
function nonce(number: number) {
  const iv = Buffer.alloc(12);
  iv.writeBigUInt64BE(BigInt(number - 1), 4);
  return iv;
}
export function sealed(key: Uint8Array, number: number, inside: Uint8Array): Bytes {
  const cipher = createCipheriv("aes-256-gcm", key, nonce(number));
  return new Uint8Array(Buffer.concat([cipher.update(inside), cipher.final(), cipher.getAuthTag()]));
}
export function frame(key: Uint8Array, number: number, kind: number, seen: number, body: string | Uint8Array): Bytes {
  const header = Buffer.from([kind, 0, 0, 0, 0]);
  header.writeUInt32BE(seen, 1);
  return sealed(key, number, Buffer.concat([header, Buffer.from(body as string)]));
}
// Throws when the frame does not have this number.
export function unsealed(key: Uint8Array, number: number, bytes: Uint8Array) {
  const cipher = createDecipheriv("aes-256-gcm", key, nonce(number)).setAuthTag(bytes.subarray(-16));
  const plain = Buffer.concat([cipher.update(bytes.subarray(0, -16)), cipher.final()]);
  return { kind: plain[0]!, seen: plain.readUInt32BE(1), body: plain.subarray(5) };
}
export const spoiled = (bytes: Bytes) => {
  const out = bytes.slice();
  out[out.length - 1]! ^= 1;
  return out;
};

const turnOver = () => new Promise<void>(done => { setImmediate(done); });

// Web Crypto with a given ephemeral key. seal stands before each sealing of a frame.
// answer is called when an operation is done and before its caller hears of it.
type Operation = { name: string; args: unknown[]; result: unknown; call: number };
export function webCrypto(seal?: (call: number) => Promise<void> | void, ephemeral = shake.scalars.browserEphemeral,
  answer?: (operation: Operation) => void) {
  const real = crypto.subtle;
  let busy = 0;
  let calls = 0;
  let operations = 0;
  const used: string[] = [];
  const names = new Map<CryptoKey, number>();
  const counted = <T>(run: () => Promise<T>) => {
    busy++;
    return run().finally(() => { busy--; });
  };
  const subtle = new Proxy(real, { get(target, name) {
    const method = (target as unknown as Record<PropertyKey, (...args: unknown[]) => Promise<unknown>>)[name]!;
    return (...args: unknown[]) => counted(async () => {
      const call = operations++;
      const done = (result: unknown) => {
        answer?.({ name: String(name), args, result, call });
        return result;
      };
      if (name === "generateKey" && ephemeral) return done(await keyPair(ephemeral, "browserEphemeral"));
      const algorithm = args[0] as AesGcmParams;
      // Frames have no associated data, the messages of the handshake have.
      if (name === "encrypt" && !algorithm.additionalData) {
        const key = args[1] as CryptoKey;
        if (!names.has(key)) names.set(key, names.size);
        used.push(`${names.get(key)}:${shown(algorithm.iv as Uint8Array)}`);
        await seal?.(calls++);
      }
      return done(await method.apply(target, args));
    });
  } });
  // Until Web Crypto has nothing left to do and nobody asks for more.
  async function idle() {
    for (let quiet = 0; quiet < 4; quiet++) {
      await turnOver();
      if (busy) quiet = -1;
    }
  }
  return { subtle, idle, used };
}
export async function keyPair(scalar: string, name: keyof Points | null = null, point = name ? shake.points[name] : "") {
  const der = Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), hex(scalar)]);
  return {
    privateKey: await crypto.subtle.importKey("pkcs8", der, { name: "X25519" }, false, ["deriveBits"]),
    publicKey: await crypto.subtle.importKey("raw", hex(point), { name: "X25519" }, true, [])
  };
}
export const browserKeys = async () => ({
  privateKey: (await keyPair(shake.scalars.browserStatic, "browserStatic")).privateKey, publicKey: hex(shake.points.browserStatic)
});

// The product's browser end, with the keys of the vectors, and this file as its service.
export async function browser(given: { seal?: (call: number) => Promise<void> | void; upTo?: "start" | "third" | "welcome";
  // Gets the end and its clocks too, since the first operations come before this returns.
  answer?(page: { end: BrowserEnd; time: ReturnType<typeof twoClocks>; out: Bytes[] }, operation: Operation): void;
  options?: Partial<BrowserEndOptions>; seams?: BrowserSeams } = {}) {
  const time = twoClocks();
  const out: Bytes[] = [];
  const web = webCrypto(given.seal, undefined, operation => given.answer?.({ end, time, out }, operation));
  const texts: string[] = [];
  const endings: Ending[] = [];
  const joined: { text: string; seen: number }[] = [];
  const hashes: string[] = [];
  let closes = 0;
  let number = given.seams?.numbers?.opened ?? 0;
  const end: BrowserEnd = openBrowserEnd({
    keys: await browserKeys(), servicePublic: hex(shake.points.serviceStatic), workspace: hex(shake.workspace),
    clocks: time.clocks, timers: time.timers, extensions: "",
    socket: { send: bytes => { out.push(bytes); }, close: () => { closes++; } },
    onOpen: hash => { hashes.push(shown(hash)); }, onText: text => { texts.push(text); },
    onEnd: ending => { endings.push(ending); reached.add(ending.by); },
    ...given.options
  }, { subtle: web.subtle, joined: (text, seen) => { joined.push({ text, seen }); }, ...given.seams });
  const kit = {
    end, time, out, texts, endings, joined, hashes, idle: web.idle, used: web.used,
    get closes() { return closes; },
    make: (kind: number, seen: number, body: string | Uint8Array = "") => frame(transport.browser, ++number, kind, seen, body),
    async give(...frames: unknown[]) {
      for (const bytes of frames) end.receive(bytes);
      await web.idle();
    },
    say: (kind: number, seen: number, body: string | Uint8Array = "") => kit.give(kit.make(kind, seen, body)),
    // The frames that left, opened under the numbers 1, 2, 3 in the order of the wire.
    left: (first = 1) => out.slice(2).map((bytes, i) => unsealed(transport.service, first + i, bytes))
      .map(({ seen, body }) => ({ seen, text: body.toString() }))
  };
  const upTo = given.upTo ?? "welcome";
  await web.idle();
  if (upTo !== "start") await kit.give(hex(shake.messages[1]!.bytes));
  if (upTo === "welcome" && !number) await kit.say(kinds.welcome, 0);
  return kit;
}

// The product's service end, with the keys of the vectors, and this file as its browser.
export function service(given: { upTo?: "start" | "second" | "third" | "welcome"; options?: Partial<ServiceEndOptions>;
  seams?: ServiceSeams; ephemeral?: string; onRepeatedKey?: () => void } = {}) {
  const time = twoClocks();
  const out: Uint8Array[] = [];
  const texts: string[] = [];
  const endings: Ending[] = [];
  const arrivals: { key: string; hash: string }[] = [];
  let closes = 0;
  let ready = 0;
  let number = given.seams?.numbers?.opened ?? 0;
  const ends = createServiceEnds({
    key: privateKeyOf(hex(shake.scalars.serviceStatic)), workspace: hex(shake.workspace), clocks: time.clocks, timers: time.timers,
    onRepeatedKey: given.onRepeatedKey ?? (() => {})
  }, { ephemeral: () => privateKeyOf(hex(given.ephemeral ?? shake.scalars.serviceEphemeral)), ...given.seams });
  const open = (options: Partial<ServiceEndOptions> = {}) => ends.open({
    socket: { send: bytes => { out.push(bytes); }, close: () => { closes++; } }, extensions: "",
    arrived(key, hash) {
      arrivals.push({ key: shown(key), hash: shown(hash) });
      return shown(key) === shake.points.browserStatic ? "accept" : "refuse";
    },
    early: () => true, onText: text => { texts.push(text); }, onReady: () => { ready++; },
    onEnd: ending => { endings.push(ending); reached.add(ending.by); },
    ...given.options, ...options
  });
  const end = open()!;
  const kit = {
    ends, open, end, time, out, texts, endings, arrivals,
    get closes() { return closes; },
    get ready() { return ready; },
    make: (seen: number, body: string | Uint8Array, kind: number = kinds.last) => frame(transport.service, ++number, kind, seen, body),
    say: (seen: number, body: string | Uint8Array, kind?: number) => { end.receive(kit.make(seen, body, kind)); },
    report: (seen: number) => { kit.say(seen, beatText); },
    all() { while (end.step()); },
    left: (first = 1) => out.slice(1).map((bytes, i) => unsealed(transport.browser, first + i, bytes))
  };
  const upTo = given.upTo ?? "welcome";
  if (upTo !== "start") end.receive(hex(shake.messages[0]!.bytes));
  if (upTo === "third" || upTo === "welcome") end.receive(hex(shake.messages[2]!.bytes));
  if (upTo === "welcome") end.step();
  return kit;
}

// Collects what nobody holds any more, after the work of this turn is done.
setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;
export async function collected() {
  for (let round = 0; round < 3; round++) {
    await turnOver();
    collect();
  }
}

// The text of a frame of this sealed size.
export const filled = (sealedBytes: number) => "x".repeat(Math.max(0, sealedBytes - sizes.smallestFrame));
