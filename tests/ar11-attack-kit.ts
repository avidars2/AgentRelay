// The attack kit of #48: a relay that keeps to no rule, between the two real ends of the
// sealed channel. The service is createRemote with the door of the host, the page is
// openRemote. The relay in between can hold, change, repeat, swap, drop and invent messages,
// and has a speed. It is not the real relay, so a fault of that one cannot hide an attack.
// It leaves out what the real one does for honest people: places, rates, sizes and queues.
// Everything here is in memory, and each computer has two clocks of its own that a test moves.
//
// The kit also writes down every key and number that this process seals with. A pair that
// comes twice fails the test in which it comes.
import "./no-store.js";
import assert from "node:assert/strict";
import nodeCrypto, { type KeyObject } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { afterEach } from "node:test";
import { WebSocket } from "ws";
import type { Connection, Outcome, WorkspaceView } from "../dashboard/src/contracts.js";
import { labels, noiseName } from "../dashboard/src/live/contracts/channel.js";
import { applyDelta, type ServerFrame } from "../dashboard/src/live/contracts/wire.js";
import { openBrowserEnd } from "../dashboard/src/live/remote/channel.js";
import type { BrowserRecord } from "../dashboard/src/live/remote/keys.js";
import type { Bytes } from "../dashboard/src/live/remote/seal.js";
import { openRemote, type AccountListener, type Outside, type RemoteStore } from "../dashboard/src/live/remote/source.js";
import type { DoorOptions, RelayDoor } from "../src/dashboard/host/access.js";
import type { Connection as DoorConnection } from "../src/dashboard/host/channels.js";
import type { Arrival, Line, Page, RemoteOptions, RemoteSeams } from "../src/dashboard/remote/index.js";
import { closeCodes, type FromService } from "../relay/src/wire.js";
import { twoClocks, webCrypto } from "./ar11-ends-kit.js";
import { createDoors, createRig, exchangeKey, publicOf, room, serviceSeed, turn, type Browser, type Link } from "./ar11-link-kit.js";
import { plainDoor } from "./ar11-remote-plain.js";

export const second = 1_000, minute = 60 * second, hour = 60 * minute;

// ---- Every pair of key and number, for both ends and for what the tests seal themselves.

// fails: the next seal of that end goes wrong, after it was written down.
export const seals = { count: 0, repeats: [] as string[], fails: null as "page" | "service" | null };
function goesWrong(end: "page" | "service") {
  if (seals.fails !== end) return false;
  seals.fails = null;
  return true;
}
const pairs = new Set<string>();
// The key only as its hash. All keys here are made up.
const nameOfKey = (raw: Uint8Array) => nodeCrypto.createHash("sha256").update(raw).digest("base64");
function seal(key: string, number: Uint8Array) {
  const pair = `${key} ${Buffer.from(number).toString("hex")}`;
  seals.count++;
  if (pairs.has(pair)) seals.repeats.push(pair);
  pairs.add(pair);
}
// The service seals with node:crypto. Written down before it seals, so one that fails counts too.
{
  const programs = nodeCrypto as unknown as { createCipheriv(...args: unknown[]): unknown };
  const real = programs.createCipheriv;
  programs.createCipheriv = (...args) => {
    const key = args[1] as KeyObject | Uint8Array;
    seal(nameOfKey(key instanceof Uint8Array ? key : key.export()), args[2] as Uint8Array);
    if (goesWrong("service")) throw Error("No seal");
    return real(...args);
  };
  syncBuiltinESMExports();
}
// The page seals with Web Crypto, whose keys give nothing away later. So their bytes are read
// when they are made.
{
  const names = new WeakMap<object, string>();
  const proto = Object.getPrototypeOf(crypto.subtle) as Record<"importKey" | "encrypt", (...args: unknown[]) => Promise<unknown>>;
  const { importKey, encrypt } = proto;
  proto.importKey = async function (...args) {
    const name = args[0] === "raw" ? nameOfKey(args[1] as Uint8Array) : "";
    const key = await importKey.apply(this, args);
    if (name) names.set(key as object, name);
    return key;
  };
  proto.encrypt = function (...args) {
    const name = names.get(args[1] as object);
    assert.ok(name, "each key that seals was seen when it was made");
    seal(name, (args[0] as AesGcmParams).iv as Uint8Array);
    return goesWrong("page") ? Promise.reject(Error("No seal")) : encrypt.apply(this, args);
  };
}
// For the one test that brings a repeat about on purpose.
export const takeRepeats = () => seals.repeats.splice(0);
afterEach(() => { assert.deepEqual(takeRepeats(), [], "no key sealed twice with one number"); });

// ---- The page

// The part of the page's store that the source needs. The real one cannot be compiled here.
export function createStore() {
  let view: WorkspaceView | null = null;
  let waiting = false;
  const store: RemoteStore = {
    receive(frame: ServerFrame) {
      if (frame.type === "bye") return "closed";
      if (frame.type === "snapshot") {
        view = { ...frame.view, now: frame.now };
        waiting = false;
        return "ok";
      }
      if (waiting) return "ok";
      const next = view && applyDelta(view, frame.delta, frame.now);
      waiting = !next;
      if (next) view = next;
      return next ? "ok" : "resync";
    },
    current: () => view, subscribe: () => () => {},
    clear() { view = null; waiting = false; }
  };
  return store;
}
const privateStart = Buffer.from("302e020100300506032b656e04220420", "hex");
export async function recordOf(who: Browser, workspace = room.workspace): Promise<BrowserRecord> {
  const raw = who.key.export({ format: "der", type: "pkcs8" }).subarray(-32);
  const bytes = (data: Uint8Array) => Uint8Array.from(data) as Bytes;
  return {
    keys: { privateKey: await crypto.subtle.importKey("pkcs8", Buffer.concat([privateStart, raw]), { name: "X25519" }, false, ["deriveBits"]), publicKey: bytes(publicOf(who.key)) },
    servicePublic: bytes(publicOf(exchangeKey(serviceSeed))), workspace, knock: who.knock.toString("base64url"),
    // Only a proof with a passkey reads it, and no page of these tests makes one.
    browser: "0123456789abcdef0123456789abcdef"
  };
}
const tags = (address: string) => ({ querySelectorAll: (query: string) => [{ getAttribute: () => query.includes("agentrelay-relay") ? address : room.workspace }] }) as unknown as Document;

// A page with clocks of its own, which show another time than those of the service. What it
// connects to is up to whoever opens it.
export async function openPage(who: Browser, given: { socket: Outside["socket"]; subtle?: SubtleCrypto; listener?: AccountListener; address?: string }) {
  const time = twoClocks();
  time.sleep(-7 * hour + 11, 3 * hour + 7);
  const store = createStore();
  const seen: Connection[] = [];
  const wakes = new Set<() => void>();
  const record = await recordOf(who);
  const source = openRemote(store, given.listener, {
    framed: () => false, able: () => true, page: () => tags(given.address ?? "wss://agents.example.com"), record: async () => record,
    socket: given.socket, open: options => openBrowserEnd(options, given.subtle ? { subtle: given.subtle } : {}),
    clocks: time.clocks, timers: time.timers, random: () => 0,
    onWake(call) { wakes.add(call); return () => { wakes.delete(call); }; }
  });
  source.watchConnection(next => { seen.push(next); });
  return {
    who, time, store, source, seen,
    get now() { return seen.at(-1)! as { state: string; reason?: string; cause?: string }; },
    get online() { return seen.at(-1)!.state === "online"; },
    wake() { for (const call of [...wakes]) call(); }
  };
}
export type OpenPage = Awaited<ReturnType<typeof openPage>>;

// ---- The service

export type Joined = { connection: DoorConnection; line: Line; browser: string; closes: number; heard: string[] };
export type ServiceOptions = {
  people?: Browser[];
  mayAct?: DoorOptions["mayAct"];
  // In place of the door: who owns a page that arrives.
  owner?(line: Line, arrival: Arrival): Page | null;
  // Absent: the first view is asked for at once.
  view?(line: Line, start: () => void): void;
  bounds?: Parameters<typeof createDoors>[1];
  options?: Partial<RemoteOptions>;
  seams?: RemoteSeams;
};
// Remote access and the door of the host. Who comes in is a stand-in for the sign-in of #49: one
// session for each browser. It proves nothing about who somebody is.
export function createService(given: ServiceOptions = {}) {
  let door!: RelayDoor;
  const joined: Joined[] = [];
  const sessions = new Map<string, NonNullable<ReturnType<RelayDoor["begin"]>>>();
  const rig = createRig({
    ...given.people && { people: given.people }, connect: false, seams: given.seams,
    options: {
      takesDoor(take) { door = take({ mayAct: given.mayAct ?? (() => true), ...plainDoor, history: true }); },
      arrived: given.owner ?? ((line, { browser }) => {
        const channel = { get waiting() { return line.waiting; }, send: (text: string) => line.send(text), close: () => line.finish(), cut: () => line.cut() };
        const old = sessions.get(browser);
        let connection = old ? door.open(channel, old) : null;
        if (!connection) {
          const session = door.begin({ id: browser, expires: rig.time.clocks.wall() + hour });
          connection = session && door.open(channel, session);
          if (session) sessions.set(browser, session);
        }
        if (!connection) return null;
        const it: Joined = { connection, line, browser, closes: 0, heard: [] };
        joined.push(it);
        if (given.view) given.view(line, connection.start);
        else line.firstView(connection.start);
        return { early: () => true, onText(text) { it.heard.push(text); it.connection.receive(text); }, closed() { it.closes++; it.connection.closed(); } };
      }),
      ...given.options
    }
  });
  const host = createDoors(rig.time, given.bounds);
  rig.remote.takeDoor(host.access.relay);
  return Object.assign(rig, { joined, sessions, state: host.state, actions: host.actions, get door() { return door; } });
}
export type Service = ReturnType<typeof createService>;

// ---- The relay in between

export type Way = "up" | "down";
// Bytes in one ms. One after another, as on a line.
function pipe(time: ReturnType<typeof twoClocks>) {
  let free = 0;
  return { rate: Infinity, push(size: number, done: () => void) {
    if (this.rate === Infinity) return done();
    const now = time.clocks.steady();
    free = Math.max(free, now) + size / this.rate;
    // Whole ms, or rounding could leave a timer that no step reaches.
    time.timers.set(done, Math.ceil(free - now));
  } };
}
export const kbit = (perSecond: number) => perSecond / 8;

// The WebSocket of one page, with the relay at its other end. Message 1 and 3 of the handshake are
// the numbers 0 and 1 of the way up, message 2 and the welcome those of the way down.
export class Wire {
  protocol = "";
  extensions = "";
  binaryType: BinaryType = "blob";
  onopen: ((event: never) => void) | null = null;
  onmessage: ((event: never) => void) | null = null;
  onclose: ((event: never) => void) | null = null;
  n = 0;
  over = false;
  // The relay has ended it.
  private gone = false;
  // What came to the relay, whatever became of it.
  came: Record<Way, Uint8Array[]> = { up: [], down: [] };
  // What goes on in place of each message. Absent: the message.
  change: ((way: Way, bytes: Uint8Array, index: number) => readonly Uint8Array[]) | null = null;
  holds: Record<Way, boolean> = { up: false, down: false };
  readonly kept: Record<Way, (() => void)[]> = { up: [], down: [] };
  // How long each message stays at the relay. Shorter later on, the order still holds.
  delay: Record<Way, number> = { up: 0, down: 0 };
  private free: Record<Way, number> = { up: 0, down: 0 };
  readonly line: ReturnType<typeof pipe>;
  constructor(readonly names: readonly string[], private readonly toService: (wire: Wire, bytes: Uint8Array | null) => void, private readonly time: ReturnType<typeof twoClocks>) {
    this.line = pipe(time);
  }
  // The page's own calls. As with a real socket nothing comes of them before they return.
  send(bytes: Uint8Array) {
    const copy = Uint8Array.from(bytes);
    if (!this.over) queueMicrotask(() => { if (!this.gone) this.pass("up", copy); });
  }
  close() {
    if (this.over) return;
    this.over = true;
    queueMicrotask(() => this.later("up", () => this.toService(this, null)));
  }

  pass(way: Way, bytes: Uint8Array) {
    const index = this.came[way].push(bytes) - 1;
    for (const out of this.change ? this.change(way, bytes, index) : [bytes]) this.later(way, () => this.give(way, out));
  }
  private later(way: Way, run: () => void) {
    if (this.holds[way]) return void this.kept[way].push(run);
    const now = this.time.clocks.steady();
    const at = this.free[way] = Math.max(this.free[way], now + this.delay[way]);
    if (at > now) this.time.timers.set(run, at - now);
    else run();
  }
  // Hands a message on now, whether it ever came or not.
  give(way: Way, bytes: Uint8Array) {
    if (way === "up") return this.toService(this, bytes);
    this.line.push(bytes.length, () => { if (!this.over) this.onmessage?.({ data: Uint8Array.from(bytes).buffer } as never); });
  }
  release(way: Way, count = Infinity) {
    for (let i = 0; i < count && this.kept[way].length; i++) this.kept[way].shift()!();
    if (count === Infinity) this.holds[way] = false;
  }
  // The service has closed it. That comes after everything before it.
  end() { this.later("down", () => this.line.push(0, () => this.shut(closeCodes.done))); }
  shut(code: number) {
    if (this.over) return;
    this.over = this.gone = true;
    this.onclose?.({ code } as never);
  }
  // The relay ends it at both sides.
  cut(code = 1006) {
    if (this.over) return;
    this.shut(code);
    this.toService(this, null);
  }
}

export type WorldOptions = ServiceOptions & {
  // Bytes in one ms from the service to the relay, for all pages together.
  uplink?: number;
  // The same from the relay to each page that connects from now on.
  downlink?: number;
};
export async function createWorld(given: WorldOptions = {}) {
  const service = createService(given);
  const relayTime = twoClocks();
  let holding: Promise<void> | null = null;
  let letGo = () => {};
  // One for all pages, so that one look tells whether any of them is at work. Real new keys.
  const web = webCrypto(() => holding ?? undefined, "", operation => hooks.crypto?.(operation));
  const pages: WorldPage[] = [];
  const wires: Wire[] = [];
  // The service's computer, like the pages have it: its timers do not run.
  const asleep = { service: false };
  const hooks: { crypto: Parameters<typeof webCrypto>[2] | null } = { crypto: null };
  const uplink = pipe(relayTime);
  let link: Link | null = null;
  let last = 0;
  const kept: (() => void)[] = [];
  // Of the tries of the service.
  let answered = 0;

  const relay = {
    // Every message of the service that is not data, and every one that the relay gave it.
    told: [] as Exclude<FromService, { kind: "data" }>[],
    refuses: false,
    // Leaves what the service sends in the line. passOn() then takes one message and brings it on.
    stuck: false,
    passOn() { kept.shift()?.(); },
    // The way from the service, for a world that has an uplink. Bytes in one ms.
    speed(rate: number) { uplink.rate = rate; },
    // Leaves the service without an answer when it connects.
    away: false,
    downlink: given.downlink ?? Infinity,
    get link() { return link!; },
    // Goes on while others sleep, from the start of the world on.
    clock: () => relayTime.clocks.steady(),
    wires,
    wireOf: (n: number) => wires.find(wire => wire.n === n && !wire.over),
    // Opens a browser that nobody has, and gives its number. hears gets what the service says to it.
    invent(digest: Uint8Array, hears?: (item: FromService) => void) {
      if (hears) relay.inventions.set(last + 1, hears);
      link!.give({ kind: "open", n: ++last, digest });
      return last;
    },
    // The answer to the claim that waits, and the beats from then on.
    accept() {
      const mine = link = service.relay.accept(given.uplink !== undefined);
      answered = service.relay.tries.length;
      // The list went out before anybody listened here.
      relay.told.push(...mine.sent.filter(item => item.kind !== "data"));
      uplink.rate = given.uplink ?? Infinity;
      last = 0;
      mine.hears.item = item => {
        const size = "bytes" in item ? item.bytes.length + 5 : 5;
        const on = () => uplink.push(size, () => {
          // What was on its way when the link ended is lost with it.
          if (mine !== link) return;
          if (mine.at.held) mine.drain(1);
          arrive(item);
        });
        if (relay.stuck) kept.push(on);
        else on();
        // The kit keeps what it needs by itself.
        queueMicrotask(() => { mine.sent.length = 0; });
      };
      mine.drain();
      const beat = () => {
        if (mine !== link || mine.at.isCut) return;
        mine.give({ kind: "beat" });
        relayTime.timers.set(beat, 20 * second);
      };
      relayTime.timers.set(beat, 20 * second);
    },
    // The relay goes away, and all pages with it.
    lose() {
      const mine = link;
      link = null;
      // The numbers of the next link begin at 1 again.
      kept.length = 0;
      relay.inventions.clear();
      for (const wire of wires) wire.shut(1006);
      mine?.closed();
    },
    inventions: new Map<number, (item: FromService) => void>()
  };
  function arrive(item: FromService) {
    if (item.kind !== "data") relay.told.push(item);
    if (!("n" in item)) return;
    relay.inventions.get(item.n)?.(item);
    const wire = relay.wireOf(item.n);
    if (!wire) return;
    if (item.kind === "data") wire.pass("down", item.bytes);
    if (item.kind === "close") wire.end();
  }
  function connect(names: readonly string[]) {
    const mine = link;
    const wire = new Wire(names, (from, bytes) => {
      if (link !== mine || !mine || mine.at.isCut || !from.n) return;
      mine.give(bytes ? { kind: "data", n: from.n, bytes } : { kind: "closed", n: from.n });
    }, relayTime);
    wire.line.rate = relay.downlink;
    wires.push(wire);
    queueMicrotask(() => {
      const who = service.people.find(person => person.knock.toString("base64url") === names[2]);
      if (wire.over) return;
      if (relay.refuses || !mine || mine !== link || mine.at.isCut || !who) return wire.shut(1006);
      wire.protocol = names[0]!;
      wire.n = ++last;
      mine.give({ kind: "open", n: wire.n, digest: who.digest });
      wire.onopen?.({} as never);
    });
    return wire;
  }

  // Until nobody has anything to do in this moment. A link that is over takes its pages along, and
  // a service that comes back is let in.
  async function idle() {
    // What is held never gets done.
    if (holding) for (let i = 0; i < 4; i++) await turn();
    else await web.idle();
    for (;;) {
      if (link?.at.isCut) relay.lose();
      else if (!link && !relay.away && service.relay.tries.length > answered) relay.accept();
      else return;
      await web.idle();
    }
  }
  const machines = () => [relayTime, ...asleep.service ? [] : [service.time], ...pages.filter(page => !page.asleep).map(page => page.time)];
  // Time goes by for every computer that is awake, in the order of their timers.
  async function pass(ms: number, each?: () => void) {
    let still = 0;
    for (let left = ms; ; ) {
      await idle();
      each?.();
      const all = machines();
      const step = Math.min(left, ...all.map(time => time.due()));
      // A timer that sets itself anew at once would go on for ever.
      still = step > 0 ? 0 : still + 1;
      assert.ok(still < 1_000, "time goes on");
      for (const time of all) time.pass(step);
      left -= step;
      if (left <= 0) break;
    }
    await idle();
    each?.();
  }

  const world = {
    service, relay, pages, web, idle, pass, asleep,
    // Called when an operation of Web Crypto is done and before its page hears of it.
    hooks,
    // Web Crypto of the pages stops before it seals a frame.
    hold() { holding = new Promise(done => { letGo = done; }); },
    async go() { holding = null; letGo(); await idle(); },
    async open(who = service.people[0]!, more: { listener?: AccountListener } = {}) {
      const mine: Wire[] = [];
      // The first connection comes before the page is known.
      let page: WorldPage | null = null;
      const opened = await openPage(who, { subtle: web.subtle, ...more, socket: (_, names) => {
        const wire = connect(names);
        mine.push(wire);
        page?.onWire?.(wire);
        return wire;
      } });
      // Not Object.assign, which would read now and online once.
      page = Object.assign(Object.create(opened) as typeof opened, { asleep: false, wires: mine, onWire: null });
      pages.push(page);
      await idle();
      return page;
    },
    async online(who?: Browser, more?: { listener?: AccountListener }) {
      const page = await world.open(who, more);
      assert.deepEqual(page.now, { state: "online" });
      return page;
    },
    // The pages at the door that this browser has or had.
    joinedBy: (page: WorldPage) => service.joined.filter(it => it.browser === page.who.name),
    async end() {
      for (const page of pages) page.source.close();
      const stopped = service.remote.stop();
      await web.idle();
      service.time.pass(5 * second);
      relay.lose();
      await stopped;
      await web.idle();
      assert.deepEqual([service.time.pending, ...pages.map(page => page.time.pending)], Array(pages.length + 1).fill(0), "no timer is left");
    }
  };
  service.remote.start();
  await idle();
  return world;
}
export type World = Awaited<ReturnType<typeof createWorld>>;
export type WorldPage = Omit<OpenPage, "now" | "online"> & {
  readonly now: { state: string; reason?: string; cause?: string }; readonly online: boolean;
  // Its timers do not run.
  asleep: boolean; wires: Wire[]; onWire: ((wire: Wire) => void) | null;
};
export const wireOf = (page: WorldPage) => page.wires.at(-1)!;

// ---- The same two ends over real sockets, for tests with the real relay

// The WebSocket of a browser, by the library. It has the same calls.
export function socketTo(port: number, name = "localhost"): Outside["socket"] {
  return (_, names) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/`, names, { headers: { Host: name, Origin: `http://${name}` }, perMessageDeflate: false });
    // A close follows.
    socket.on("error", () => {});
    return socket as unknown as ReturnType<Outside["socket"]>;
  };
}
// The service with its own way of connecting. Its clocks and those of the pages are still moved by hand.
export function createRealService(port: number, given: ServiceOptions = {}) {
  return createService({ ...given, options: { relay: "ws://localhost:443", ...given.options }, seams: { dial: undefined, port, ...given.seams } });
}

// ---- A service that is none

// A right message 2 but for one thing: whoever makes it needs the private key of the service for the
// secret of message 1, es. All else is public. From channel.md, with node:crypto.
export function forged(first: Uint8Array, es: Uint8Array) {
  let h: Buffer = Buffer.alloc(32), ck: Buffer;
  h.write(noiseName, "latin1");
  ck = Buffer.from(h);
  const mix = (data: Uint8Array) => { h = nodeCrypto.createHash("sha256").update(h).update(data).digest(); };
  const agree = (secret: Uint8Array) => {
    const both = Buffer.from(nodeCrypto.hkdfSync("sha256", secret, ck, Buffer.alloc(0), 64));
    ck = both.subarray(0, 32);
    return both.subarray(32);
  };
  mix(Buffer.concat([Buffer.from(`${labels.channel}\0`), Buffer.from(room.workspace, "base64url")]));
  mix(publicOf(exchangeKey(serviceSeed)));
  mix(first.subarray(0, 32));
  agree(es);
  mix(first.subarray(32));
  const own = nodeCrypto.generateKeyPairSync("x25519").privateKey;
  mix(publicOf(own));
  const cipher = nodeCrypto.createCipheriv("aes-256-gcm", agree(secretOf(own, first)), Buffer.alloc(12)).setAAD(h);
  return Buffer.concat([publicOf(own), cipher.final(), cipher.getAuthTag()]);
}
// Of a private key and the public one at the start of a message.
export const secretOf = (privateKey: KeyObject, message: Uint8Array) => nodeCrypto.diffieHellman({
  privateKey, publicKey: nodeCrypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b656e032100", "hex"), message.subarray(0, 32)]), format: "der", type: "spki" })
});

// ---- Small things

export const freeze = { operationId: "freeze-1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 } as const;
export const cancel = (id: string) => ({ operationId: id, expectedVersion: 1, kind: "cancel", taskId: "t", version: 1 }) as never;
export function watched(result: Promise<Outcome>) {
  const it: { outcome: Outcome | null } = { outcome: null };
  void result.then(outcome => { it.outcome = outcome; });
  return it;
}
export const changed = (bytes: Uint8Array, at: number) => {
  const out = Uint8Array.from(bytes);
  const place = at < 0 ? out.length + at : at;
  assert.ok(place >= 0 && place < out.length, "there is such a byte");
  out[place]! ^= 1;
  return out;
};
