// A tab with the real source and the real browser's end, and a double of the relay with the
// real service's end behind it, all in one process. The clocks, timers and random numbers
// belong to the test. No socket is opened and no key is a real one.
import { createServiceEnds, type ServiceEnd } from "../../../src/dashboard/remote/channel";
import { privateKeyOf } from "../../../src/dashboard/remote/seal";
import type { Connection, Intent, WorkspaceView } from "../../src/contracts";
import { beatMs, beatText, beforeFirstView, earlyTexts, subprotocols } from "../../src/live/contracts/channel";
import { protocolVersion } from "../../src/live/contracts/wire";
import { createViewStore } from "../../src/live/state";
import { openBrowserEnd } from "../../src/live/remote/channel";
import type { Found, StoredRecord } from "../../src/live/remote/keys";
import { openRemote, type AccountListener, type Outside } from "../../src/live/remote/source";

export const text43 = (fill: number) => Buffer.alloc(32, fill).toString("base64url");
export const workspace = text43(1);
export const knock = text43(2);
// The id by which the service knows this browser.
export const browserId = "0123456789abcdef0123456789abcdef";
export const relay = "wss://agents.example.com";
const serviceKey = privateKeyOf(Buffer.alloc(32, 7));
const x25519 = { name: "X25519" };

// As #49 will store it. Made here with Web Crypto, because the product cannot.
export async function madeRecord(more: Partial<StoredRecord> = {}): Promise<StoredRecord> {
  const pair = await crypto.subtle.generateKey(x25519, false, ["deriveBits"]) as CryptoKeyPair;
  const { createPublicKey } = await import("node:crypto");
  const jwk = createPublicKey(serviceKey).export({ format: "jwk" });
  return {
    privateKey: pair.privateKey, publicKey: new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    servicePublic: new Uint8Array(Buffer.from(jwk.x!, "base64url")), workspace, knock, browser: browserId, ...more
  };
}

export type Moment = [wall: number, steady: number];
export function twoClocks() {
  // Some afternoon, so that times of day can be read in a text.
  let at: Moment = [Date.UTC(2026, 11, 25, 14, 2, 0), 5_000];
  let id = 0;
  const waiting = new Map<number, { run: () => void; due: number }>();
  return {
    clocks: { wall: () => at[0], steady: () => at[1] },
    timers: {
      set(run: () => void, ms: number) { waiting.set(++id, { run, due: at[1] + ms }); return id; },
      clear(handle: unknown) { waiting.delete(handle as number); }
    },
    get pending() { return waiting.size; },
    // Only the clocks, as while a tab sleeps. No timer fires.
    sleep(wall: number, steady = wall) { at = [at[0] + wall, at[1] + steady]; },
    // The next timer that is due within ms, or null.
    next(until: number) {
      const [found] = [...waiting].filter(([, item]) => item.due <= until).sort((a, b) => a[1].due - b[1].due);
      if (!found) return null;
      waiting.delete(found[0]);
      const step = Math.max(0, found[1].due - at[1]);
      at = [at[0] + step, at[1] + step];
      return found[1].run;
    },
    to(steady: number) { at = [at[0] + Math.max(0, steady - at[1]), Math.max(at[1], steady)]; }
  };
}

// What the service lets pass before the first view, by the table of docs/ar11/channel.md.
export function mayComeEarly(text: string) {
  const { type } = JSON.parse(text) as { type: (typeof beforeFirstView)[number] };
  return beforeFirstView.includes(type) && (type === "intent" || Buffer.byteLength(text) <= earlyTexts.bodyBytes);
}

const turn = () => new Promise<void>(done => { setImmediate(done); });
// Web Crypto that can be held before it seals a frame.
export function heldCrypto() {
  let busy = 0;
  let hold: Promise<void> | null = null;
  let stalled = false;
  let release = () => {};
  const subtle = new Proxy(crypto.subtle, { get(target, name) {
    const method = (target as unknown as Record<PropertyKey, (...args: unknown[]) => Promise<unknown>>)[name]!;
    return async (...args: unknown[]) => {
      const frame = name === "encrypt" && !(args[0] as AesGcmParams).additionalData;
      if (frame && hold) await hold;
      if (stalled && name === "decrypt") await new Promise(() => {});
      busy++;
      try { return await method.apply(target, args); } finally { busy--; }
    };
  } });
  return {
    subtle,
    hold() { hold = new Promise(done => { release = done; }); },
    go() { hold = null; release(); },
    // It opens nothing any more.
    stall() { stalled = true; },
    async idle() {
      for (let quiet = 0; quiet < 4; quiet++) {
        await turn();
        if (busy) quiet = -1;
      }
    }
  };
}

export const view = (version = 1, fields: Partial<WorkspaceView> = {}): WorkspaceView => ({
  id: "w", name: "Studio", version, policyVersion: 1, mode: "live", now: 1_000, frozen: false,
  machines: [], clients: [], agents: [], tasks: [], approvals: [], messages: [],
  omitted: { tasks: 0, messages: 0 }, routes: [], capabilities: {}, ...fields
});
export const snapshot = (version = 1, fields: Partial<WorkspaceView> = {}) =>
  ({ type: "snapshot", protocol: protocolVersion, now: 1_000, view: view(version, fields) });
export const freeze: Intent = { operationId: "op-1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };
export const cancel: Intent = { operationId: "op-2", expectedVersion: 1, kind: "cancel", taskId: "t", version: 1 } as unknown as Intent;

type Time = ReturnType<typeof twoClocks>;
// One WebSocket of the page, with the relay and the service at its other end.
export class Wire {
  protocol = "";
  extensions = "";
  binaryType: BinaryType = "blob";
  onopen: ((event: never) => void) | null = null;
  onmessage: ((event: never) => void) | null = null;
  onclose: ((event: never) => void) | null = null;
  closed = false;
  // What left the page, in bytes, and what the service made of it.
  sent: Uint8Array[] = [];
  texts: { [field: string]: unknown }[] = [];
  service: ServiceEnd | null = null;
  // What the service does as soon as it knows the browser. It leaves behind the welcome.
  arrived: (() => void) | null = null;
  // The relay holds back what it is given, in one direction or both.
  holds = { up: false, down: false };
  private kept: { up: Uint8Array[]; down: Uint8Array[] } = { up: [], down: [] };
  constructor(readonly address: string, readonly names: string[], private readonly time: Time) {}
  send(data: Uint8Array) {
    if (this.closed) return;
    this.sent.push(data);
    this.pass("up", data);
  }
  close() { this.closed = true; this.service?.closed(); }
  private pass(way: "up" | "down", data: Uint8Array) {
    if (this.holds[way]) return void this.kept[way].push(data);
    if (way === "up") this.service?.receive(data);
    else this.onmessage?.({ data: Uint8Array.from(data).buffer } as never);
  }
  release(way: "up" | "down") {
    this.holds[way] = false;
    for (const data of this.kept[way].splice(0)) this.pass(way, data);
  }
  // The relay accepts, and the service answers from here on.
  accept(protocol: string = subprotocols.channel, extensions = "") {
    this.protocol = protocol;
    this.extensions = extensions;
    const ends = createServiceEnds({ key: serviceKey, workspace: Buffer.from(this.names[1]!, "base64url"), clocks: this.time.clocks,
      timers: this.time.timers, onRepeatedKey() {} });
    const end = ends.open({
      socket: { send: data => this.pass("down", data), close: () => { if (!this.closed) this.drop(1000); } }, extensions: "",
      arrived: () => { this.arrived?.(); return "accept"; }, early: mayComeEarly, onText: text => { this.texts.push(JSON.parse(text)); },
      onReady: () => { while (this.service!.step()); }, onEnd() {}
    });
    this.service = end;
    this.onopen?.({} as never);
  }
  say(frame: object | string) { this.service!.say(typeof frame === "string" ? frame : JSON.stringify(frame)); }
  beat() { this.say(beatText); }
  bytes(data: Uint8Array) { this.onmessage?.({ data: Uint8Array.from(data).buffer } as never); }
  drop(code?: number) {
    this.closed = true;
    this.onclose?.({ code } as never);
    this.service?.closed();
  }
  last(type: string) { return this.texts.filter(text => text.type === type).at(-1) as { id: number; body: string; query: string } | undefined; }
}

const tags = (address: string | null, rooms: string | null) => ({ querySelectorAll: (query: string) => {
  const content = query.includes("agentrelay-relay") ? address : rooms;
  return content === null ? [] : [{ getAttribute: () => content }];
} }) as unknown as Document;

export async function tab(given: { outside?: Partial<Outside>; record?: Found; address?: string | null; rooms?: string | null;
  listener?: AccountListener; random?: number; joined?(text: string, seen: number): void } = {}) {
  const time = twoClocks();
  const web = heldCrypto();
  const wires: Wire[] = [];
  const stored = await madeRecord();
  const record: Found = given.record ?? { keys: { privateKey: stored.privateKey, publicKey: Uint8Array.from(stored.publicKey) },
    servicePublic: Uint8Array.from(stored.servicePublic), workspace, knock, browser: stored.browser };
  const wakes = new Set<() => void>();
  const store = createViewStore();
  let reads = 0;
  let fails = false;
  const source = openRemote(store, given.listener, {
    framed: () => false, able: () => true, page: () => tags(given.address === undefined ? relay : given.address, given.rooms === undefined ? workspace : given.rooms),
    record: async () => { reads++; return record; },
    socket(address, names) { if (fails) throw Error("no socket"); wires.push(new Wire(address, names, time)); return wires.at(-1)!; },
    open: options => openBrowserEnd(options, { subtle: web.subtle, joined: given.joined }),
    clocks: time.clocks, timers: time.timers, random: () => given.random ?? 0,
    onWake(call) { wakes.add(call); return () => { wakes.delete(call); }; },
    ...given.outside
  });
  const seen: Connection[] = [];
  source.watchConnection(next => { seen.push(next); });
  const kit = {
    time, web, wires, source, store, seen, wakes, record,
    get reads() { return reads; },
    // From now on no WebSocket can be made.
    set fails(value: boolean) { fails = value; },
    get wire() { return wires.at(-1)!; },
    get now() { return seen.at(-1)! as { state: string; reason?: string; cause?: string }; },
    idle: web.idle,
    // Both clocks and the timers that are due on the way. With beats the service lives.
    async pass(ms: number, { beats = false } = {}) {
      const until = time.clocks.steady() + ms;
      for (;;) {
        const run = time.next(until);
        if (!run) break;
        run();
        await web.idle();
      }
      time.to(until);
      if (beats) kit.wire.beat();
      await web.idle();
    },
    // An honest idle connection.
    async live(ms: number) {
      for (let left = ms; left > 0; left -= beatMs) await kit.pass(Math.min(left, beatMs), { beats: true });
    },
    wake() { for (const call of [...wakes]) call(); },
    async open() {
      kit.wire.accept();
      await web.idle();
    },
    async online(version = 1) {
      await kit.open();
      kit.wire.say(snapshot(version));
      kit.wire.service!.doorStarted();
      await web.idle();
    },
    async cut(code?: number) {
      kit.wire.drop(code);
      await web.idle();
    },
    async answer(status: number, body: unknown, id = kit.wire.last("intent")!.id) {
      kit.wire.say({ type: "reply", id, status, body });
      await web.idle();
    }
  };
  await web.idle();
  return kit;
}
export type Tab = Awaited<ReturnType<typeof tab>>;
