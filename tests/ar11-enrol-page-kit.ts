// The page's side of an enrolment with doubles for everything around it: the address, IndexedDB, the
// relay, the passkey and both clocks. The service's end of the channel is the real one. Nothing opens a
// socket, starts a program or touches a real passkey, and every key and secret here is made up.
import "./no-store.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { earlyTexts, subprotocols } from "../dashboard/src/live/contracts/channel.js";
import type { Clocks, Timers } from "../dashboard/src/live/contracts/ends.js";
import { openEnrolEnd, type EnrolEndOptions as PageEnd } from "../dashboard/src/live/remote/channel.js";
import { openEnrol, type EnrolOutside, type EnrolState } from "../dashboard/src/live/remote/enrol.js";
import { tryStorage, writeRecord } from "../dashboard/src/live/remote/enrol-store.js";
import { readRecord, recordPlace } from "../dashboard/src/live/remote/keys.js";
import { createServiceEnds, type EnrolEnd } from "../src/dashboard/remote/channel.js";
import { linkOf } from "../src/dashboard/remote/enrol-link.js";
import { privateKeyOf } from "../src/dashboard/remote/seal.js";
import { hex, shown, twoClocks, vectors, webCrypto } from "./ar11-ends-kit.js";
import { device, type Device } from "./ar11-remote-kit.js";

const { enrol, workspace } = vectors<{ workspace: string; enrol: { secret: string; psk: string; knock: string; knockDigest: string;
  scalars: { serviceStatic: string }; points: { serviceStatic: string } } }>("handshake");
export const made = { ...enrol, workspace, serviceStatic: enrol.points.serviceStatic };
export const origin = "https://agents.example.com";
export const text43 = (fill: number) => Buffer.alloc(32, fill).toString("base64url");
export const lasting = text43(9), browserId = "0123456789abcdef0123456789abcdef";
export const linkFor = (more: Partial<Record<"workspace" | "service" | "secret", string>> = {}) => linkOf(origin, {
  workspace: hex(more.workspace ?? workspace), service: hex(more.service ?? enrol.points.serviceStatic), secret: hex(more.secret ?? enrol.secret) });
export const codeOf = (link: string) => link.slice(link.indexOf("#"));

// As much of IndexedDB as is used, with whole transactions. kept is what is on the disk.
export type Storing = "right" | "no open" | "silent" | "no clone" | "full" | "no answer";
export function storage() {
  const kept = new Map<string, unknown>(), log: string[] = [];
  let there = false;
  const kit = { kept, log, how: "right" as Storing, factory: null as unknown as IDBFactory,
    // The transaction that got no answer.
    late: null as null | (() => void), stuck: false };
  const soon = (run: () => void) => { setImmediate(run); };
  function transaction(_store: string, mode: string, options?: { durability?: string }) {
    log.push(`${mode}${options?.durability ? ` ${options.durability}` : ""}`);
    const next = new Map(kept);
    let over = false;
    const it = { oncomplete: null as null | (() => void), onabort: null as null | (() => void),
      abort() {
        if (over || kit.stuck) throw Error("It is over");
        over = true;
        log.push("abort");
        soon(() => it.onabort?.());
      },
      objectStore: () => ({
        put(value: unknown, key: string) {
          if (kit.how === "no clone") throw Error("DataCloneError");
          next.set(key, structuredClone(value));
          log.push(`put ${key}`);
        },
        add(value: unknown, key: string) {
          if (kit.how === "no clone") throw Error("DataCloneError");
          log.push(`add ${key}`);
          if (next.has(key)) return it.abort();
          next.set(key, structuredClone(value));
        },
        delete(key: string) { next.delete(key); log.push(`delete ${key}`); },
        get(key: string) {
          const reading = { result: next.get(key), onsuccess: null as null | (() => void) };
          soon(() => reading.onsuccess?.());
          return reading;
        }
      }) };
    const finish = () => {
      if (over) return;
      if (kit.how === "full" && mode === "readwrite") return it.abort();
      over = true;
      kept.clear();
      for (const [key, value] of next) kept.set(key, value);
      it.oncomplete?.();
    };
    if (kit.how === "no answer" && mode === "readwrite") kit.late = finish;
    else soon(() => soon(finish));
    return it;
  }
  kit.factory = { open() {
    if (kit.how === "no open") throw Error("no storage");
    let taken = false;
    const opening = { result: { objectStoreNames: { contains: () => there }, createObjectStore() { there = true; }, close() {}, transaction },
      transaction: { abort() { taken = true; } }, onupgradeneeded: null as null | (() => void), onsuccess: null as null | (() => void), onerror: null as null | (() => void) };
    const answer = () => {
      if (!there) opening.onupgradeneeded?.();
      if (taken) opening.onerror?.();
      else opening.onsuccess?.();
    };
    if (kit.how === "silent") kit.late = answer;
    else soon(answer);
    return opening;
  } } as unknown as IDBFactory;
  return kit;
}

// The browser's passkeys, with the made-up device of the other tests. The challenge is the one that the page worked out.
export function passkeys(own: Device = device()) {
  const buffer = (text: string) => Uint8Array.from(Buffer.from(text, "base64url")).buffer;
  const kit = { own, asked: [] as { kind: "create" | "get"; options: any; signal: AbortSignal }[], fails: false, keyless: false, more: {} as object,
    // A prompt that stays open until this is called.
    holds: false, touch: () => {} };
  const ready = async (signal: AbortSignal) => {
    if (kit.fails) throw Error("NotAllowedError");
    if (kit.holds) await new Promise<void>((done, stop) => { kit.touch = done; signal.addEventListener("abort", () => stop(Error("AbortError"))); });
  };
  const container = {
    async create({ publicKey, signal }: { publicKey: any; signal: AbortSignal }) {
      kit.asked.push({ kind: "create", options: publicKey, signal });
      await ready(signal);
      const answer = own.create({ challenge: publicKey.challenge, ...kit.more });
      own.user = Buffer.from(publicKey.user.id).toString("base64url");
      return { rawId: buffer(answer.id), response: { clientDataJSON: buffer(answer.clientData), getAuthenticatorData: () => buffer(answer.authenticatorData),
        getPublicKey: () => kit.keyless ? null : buffer(answer.key), getPublicKeyAlgorithm: () => answer.algorithm } };
    },
    async get({ publicKey, signal }: { publicKey: any; signal: AbortSignal }) {
      kit.asked.push({ kind: "get", options: publicKey, signal });
      await ready(signal);
      const answer = own.get({ challenge: publicKey.challenge, user: own.user, ...kit.more });
      return { rawId: buffer(answer.id), response: { clientDataJSON: buffer(answer.clientData), authenticatorData: buffer(answer.authenticatorData),
        signature: buffer(answer.signature), userHandle: answer.userHandle ? buffer(answer.userHandle) : null } };
    }
  };
  return Object.assign(kit, { container: container as unknown as Pick<CredentialsContainer, "create" | "get"> });
}

// How the service meets a knock. Null: the relay does not know it.
export type Met = { psk: Uint8Array; enrolling(end: () => EnrolEnd, key: Uint8Array, hash: Uint8Array): { early?(text: string): boolean; onText(text: string): void; closed?(): void } | null };
type Wire = {
  readonly to: string; readonly names: string[]; protocol: string; extensions: string; binaryType: BinaryType; closed: boolean; sent: Uint8Array[];
  onopen: ((event: never) => void) | null; onmessage: ((event: never) => void) | null; onclose: ((event: never) => void) | null;
  service: EnrolEnd | null; hash: string; key: string;
  send(data: Uint8Array): void; close(): void; drop(): void; say(frame: object | string): void;
};

// The buffers that held a link while run() took it: all its bytes, and the copy of its secret. Taking
// a link has no pause in it, so nothing else makes a buffer meanwhile.
function linkBuffers<T>(into: Uint8Array[], run: () => T): T {
  const real = Uint8Array;
  globalThis.Uint8Array = new Proxy(real, { construct(target, args) {
    const bytes = Reflect.construct(target, args) as Uint8Array;
    // The other ones of that moment are a workspace or shorter.
    if (bytes.length > 32) into.push(bytes);
    return bytes;
  } });
  Object.defineProperty(real.prototype, "slice", { configurable: true, value(this: Uint8Array, ...args: number[]) {
    const bytes = Reflect.apply(Object.getPrototypeOf(real.prototype).slice, this, args) as Uint8Array;
    if (shown(bytes) === enrol.secret) into.push(bytes);
    return bytes;
  } });
  try { return run(); } finally {
    globalThis.Uint8Array = real;
    delete (real.prototype as Partial<Uint8Array>).slice;
  }
}

export async function enrolPage(given: { hash?: string; meet?(digest: Buffer): Met | null; keys?: { service: Uint8Array; workspace: Uint8Array };
  time?: { clocks: Clocks; timers: Timers; pass(ms: number): void }; outside?: Partial<EnrolOutside>; protocol?: string; extensions?: string;
  store?: ReturnType<typeof storage>; rooms?: string; silent?: boolean; delay?: number;
  // What the page takes from the real browser after all, and what happens before Web Crypto gives a result back.
  real?: (keyof EnrolOutside)[]; answer?(operation: { name: string; args: unknown[] }): void; hold?(): Promise<void> | void } = {}) {
  const time = given.time ?? twoClocks(), store = given.store ?? storage(), keys = passkeys();
  // Every buffer that Web Crypto was given or gave back, to look at it later.
  const seen: { name: string; args: unknown[]; result: unknown }[] = [];
  const { subtle, idle: quiet } = webCrypto(undefined, "", operation => { seen.push(operation); given.answer?.(operation); });
  const idle = async () => { for (let i = 0; i < 3; i++) await quiet(); };
  const wires: Wire[] = [], states: EnrolState[] = [], psks: Uint8Array[] = [], links: Uint8Array[] = [];
  const texts: string[] = [];
  let reloads = 0;
  const address = { origin, hostname: "agents.example.com", pathname: "/", search: "", hash: given.hash ?? codeOf(linkFor()) };
  const history = { entries: [] as unknown[], replaceState(state: unknown, _: string, url?: string | URL | null) {
    // As a browser: read from the address of now, and only on the same server.
    const to = new URL(url ?? "", origin + address.pathname + address.search + address.hash);
    if (to.origin !== origin) throw Error("SecurityError");
    history.entries.push([state, url]);
    Object.assign(address, { pathname: to.pathname, search: to.search, hash: to.hash });
  } };
  const listeners = { wake: new Set<() => void>(), address: new Set<() => void>() };
  const listen = (to: Set<() => void>) => (call: () => void) => { to.add(call); return () => { to.delete(call); }; };
  const scripted: Met = { psk: hex(enrol.psk), enrolling: () => ({ onText: text => { texts.push(text); } }) };
  const meet = given.meet ?? (digest => shown(digest) === enrol.knockDigest ? scripted : null);
  const ends = createServiceEnds({ key: privateKeyOf(given.keys?.service ?? hex(enrol.scalars.serviceStatic)), workspace: given.keys?.workspace ?? hex(workspace),
    clocks: time.clocks, timers: time.timers, onRepeatedKey() {} });

  function wireOf(to: string, names: string[]): Wire {
    const wire: Wire = {
      to, names, protocol: "", extensions: given.extensions ?? "", binaryType: "blob", closed: false, sent: [],
      onopen: null, onmessage: null, onclose: null, service: null, hash: "", key: "",
      send(data) {
        if (wire.closed) return;
        wire.sent.push(Uint8Array.from(data));
        wire.service?.receive(data);
      },
      close() { wire.closed = true; wire.service?.closed(); },
      drop() {
        if (wire.closed) return;
        wire.closed = true;
        wire.onclose?.({ code: 1000 } as never);
        wire.service?.closed();
      },
      say(frame) { wire.service!.say(typeof frame === "string" ? frame : JSON.stringify(frame)); }
    };
    // As the relay: the first name alone when it lets this browser in, and else no open WebSocket.
    const answers = (run: () => void) => { given.delay ? time.timers.set(run, given.delay) : setImmediate(run); };
    answers(() => {
      if (given.silent || wire.closed) return;
      const met = meet(createHash("sha256").update(Buffer.from(names[2]!, "base64url")).digest());
      if (!met) return wire.drop();
      let page: ReturnType<Met["enrolling"]> = null;
      wire.protocol = given.protocol ?? subprotocols.enrol;
      wire.service = ends.openEnrolment({
        psk: met.psk, extensions: "",
        socket: { send: data => { if (!wire.closed) wire.onmessage?.({ data: Uint8Array.from(data).buffer } as never); }, close: () => { setImmediate(() => wire.drop()); } },
        enrolling(key, hash) {
          Object.assign(wire, { key: shown(key), hash: shown(hash) });
          page = met.enrolling(() => wire.service!, key, hash);
          return page ? "accept" : "refuse";
        },
        early: text => page?.early?.(text) ?? true, onText: text => page!.onText(text),
        onReady: () => { while (wire.service!.step()); }, onEnd: () => page?.closed?.()
      });
      wire.onopen?.({} as never);
    });
    return wire;
  }

  const tags = { querySelectorAll: (query: string) => [{ getAttribute: () => query.includes("agentrelay-relay") ? "wss://agents.example.com"
    : given.rooms ?? Buffer.from(given.keys?.workspace ?? hex(workspace)).toString("base64url") }] } as unknown as Document;
  const outside: EnrolOutside = {
    framed: () => false, able: () => true, subtle, page: () => tags, address: () => address, history: () => history, passkeys: () => keys.container,
    agent: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Mobile/15E148 Safari/604.1",
    record: timers => readRecord(store.factory, timers), tryStorage: (timers, key) => tryStorage(store.factory, timers, key),
    write: (timers, record, replace) => writeRecord(store.factory, timers, record, replace),
    socket(to, names) { const wire = wireOf(to, names); wires.push(wire); return wire; },
    open(options: PageEnd) { psks.push(options.psk); return openEnrolEnd(options, { subtle, ...(given.hold && { hold: async () => given.hold!() }) }); },
    clocks: time.clocks, timers: time.timers, onWake: listen(listeners.wake), onAddress: listen(listeners.address), reload: () => { reloads++; },
    ...given.outside
  };
  const taken: Partial<EnrolOutside> = outside;
  for (const name of given.real ?? []) delete taken[name];
  const opened = linkBuffers(links, () => openEnrol(taken));
  const page = Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(opened),
    take: { value: (text: string) => linkBuffers(links, () => opened.take(text)) } }) as typeof opened;
  states.push(page.state);
  page.watch(() => { states.push(page.state); });

  const kit = {
    page, time, store, keys, wires, states, address, history, listeners, seen, psks, links, idle,
    // A link that is opened in this tab, or another part of the address.
    open(hash: string) { address.hash = hash; linkBuffers(links, () => { for (const call of [...listeners.address]) call(); }); },
    // Texts of the page to the service, and all kinds of them.
    texts, frames: () => texts.map(text => JSON.parse(text)),
    get wire() { return wires.at(-1)!; }, get reloads() { return reloads; },
    get step() { return page.state.step; }, get why() { return page.state.step === "failed" ? page.state.why : null; },
    record: () => store.kept.get(recordPlace.key) as Record<string, unknown> | undefined,
    async pass(ms: number) { time.pass(ms); await idle(); },
    async say(...frames: (object | string)[]) { for (const frame of frames) kit.wire.say(frame); await idle(); },
    async begin(replace?: boolean) { page.begin(replace); await idle(); },
    ready: (more: object = {}) => ({ type: "enrol_ready", id: browserId, user: text43(5), password: true, nonce: text43(6), expires: 120_000, ...more }),
    check: (more: object = {}) => ({ type: "enrol_check", credential: keys.own.id, nonce: text43(7), expires: 130_000, ...more }),
    wait: (more: object = {}) => ({ type: "enrol_wait", knock: lasting, ...more }),
    done: { type: "enrol_done", name: "Studio desk" },
    async tap(what: "makePasskey" | "usePasskey" | "usePassword") { page[what](); await idle(); },
    // Up to the frame of this name, which the page has taken.
    async upTo(step: "make" | "use" | "confirm", method: "passkey" | "password" = "passkey") {
      await kit.begin();
      await kit.say(kit.ready());
      assert.equal(kit.step, "make");
      if (step === "make") return kit;
      await kit.tap(method === "passkey" ? "makePasskey" : "usePassword");
      if (method === "passkey") {
        await kit.say(kit.check());
        assert.equal(kit.step, "use");
        if (step === "use") return kit;
        await kit.tap("usePasskey");
      }
      await kit.say(kit.wait());
      assert.equal(kit.step, "confirm");
      return kit;
    },
    // The bytes that must be gone once it is over. The link itself too, also when nothing was derived from it.
    secrets() {
      const derived = seen.filter(({ name, args }) => name === "deriveBits" && (args[0] as Algorithm).name === "HKDF").map(({ result }) => result);
      const secret = seen.filter(({ name, args }) => name === "importKey" && args[2] === "HKDF").map(({ args }) => args[1]);
      return [...links, ...secret, ...psks, ...derived].map(bytes => shown(new Uint8Array(bytes as ArrayBuffer)));
    }
  };
  await idle();
  return kit;
}
export const mostBytes = earlyTexts.bodyBytes;
