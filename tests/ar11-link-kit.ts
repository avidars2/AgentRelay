// The service's side of the link for tests: a relay in memory that does what a test says, and a
// browser written with node:crypto from docs/ar11/channel.md. Its clocks are moved by hand, no
// socket opens and no program starts. All keys are made up.
import "./no-store.js";
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, type KeyObject } from "node:crypto";
import { beatText, enrolNoiseName, kinds, labels, noiseName } from "../dashboard/src/live/contracts/channel.js";
import { createAccess } from "../src/dashboard/host/access.js";
import { defaults } from "../src/dashboard/host/index.js";
import { createRemote, type Arrival, type Knock, type Line, type Page, type RemoteEvent, type RemoteOptions, type RemoteSeams } from "../src/dashboard/remote/index.js";
import type { Dial, Dialled } from "../src/dashboard/remote/link.js";
import { encode, readFromService, relayLimits, type FromRelay, type FromService } from "../relay/src/wire.js";
import { actionDouble, stateDouble } from "./ar4-host-support.js";
import { frame, twoClocks, unsealed } from "./ar11-ends-kit.js";
import { made, roomKey, sha256 } from "./ar11-relay-kit.js";

const privateStart = Buffer.from("302e020100300506032b656e04220420", "hex");
export const exchangeKey = (seed: Uint8Array) => createPrivateKey({ key: Buffer.concat([privateStart, seed]), format: "der", type: "pkcs8" });
export const publicOf = (key: KeyObject) => Buffer.from(createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32));
const publicKeyOf = (raw: Uint8Array) => createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b656e032100", "hex"), raw]), format: "der", type: "spki" });

export const room = roomKey("link");
export const serviceSeed = made("service link");
// psk: it has the link of an enrolment, and this is the shared key.
// at: another service than the one of this kit.
export type Browser = { name: string; knock: Buffer; digest: Buffer; key: KeyObject; psk?: Buffer; at?: { workspace: Buffer<ArrayBuffer>; service: Buffer<ArrayBuffer> }; entry: Extract<Knock, { purpose: "browser" }> };
export function person(name: string): Browser {
  const knock = made(`knock ${name}`), key = exchangeKey(made(`browser ${name}`));
  const digest = sha256(knock);
  return { name, knock, digest, key, entry: { purpose: "browser", digest, key: publicOf(key), browser: name } };
}

// Messages 1 and 3 of Noise XK, or with a shared key of XKpsk3, and the two keys. In one turn, unlike the
// product's browser end.
export function initiator(key: KeyObject, psk?: Buffer, workspace = Buffer.from(room.workspace, "base64url"), service = publicOf(exchangeKey(serviceSeed))) {
  let h: Buffer = Buffer.alloc(32), ck: Buffer, k = Buffer.alloc(32), n = 0;
  h.write(psk ? enrolNoiseName : noiseName, "latin1");
  ck = Buffer.from(h);
  const own = generateKeyPairSync("x25519").privateKey;
  const mac = (secret: Uint8Array, ...data: Uint8Array[]) => createHmac("sha256", secret).update(Buffer.concat(data)).digest();
  const mix = (data: Uint8Array) => { h = sha256(h, data); };
  const mixKey = (privateKey: KeyObject, theirs: Uint8Array) => mixBytes(diffieHellman({ privateKey, publicKey: publicKeyOf(theirs) }));
  const mixBytes = (input: Uint8Array) => {
    const t = mac(ck, input);
    ck = mac(t, Uint8Array.of(1));
    k = mac(t, ck, Uint8Array.of(2));
    n = 0;
  };
  const iv = () => { const bytes = Buffer.alloc(12); bytes.writeUInt32BE(n++, 8); return bytes; };
  const seal = (plain: Uint8Array) => {
    const cipher = createCipheriv("aes-256-gcm", k, iv()).setAAD(h);
    const out = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    mix(out);
    return out;
  };
  const none = Buffer.alloc(0);
  mix(Buffer.concat([Buffer.from(`${psk ? labels.enrol : labels.channel}\0`), workspace]));
  mix(service);
  mix(publicOf(own));
  if (psk) mixBytes(publicOf(own));
  mixKey(own, service);
  const first = Buffer.concat([publicOf(own), seal(none)]);
  return {
    first,
    // shown is the public key it claims to have. Without the private one it proves nothing.
    third(second: Uint8Array, shown = publicOf(key)) {
      const theirs = second.subarray(0, 32);
      mix(theirs);
      if (psk) mixBytes(theirs);
      mixKey(own, theirs);
      createDecipheriv("aes-256-gcm", k, iv()).setAAD(h).setAuthTag(second.subarray(32)).final();
      mix(second.subarray(32));
      const name = seal(shown);
      mixKey(key, theirs);
      if (psk) {
        const t = mac(ck, psk);
        ck = mac(t, Uint8Array.of(1));
        const middle = mac(t, ck, Uint8Array.of(2));
        k = mac(t, middle, Uint8Array.of(3));
        n = 0;
        mix(middle);
      }
      const message = Buffer.concat([name, seal(none)]);
      const t = mac(ck, none), toService = mac(t, Uint8Array.of(1));
      return { message, hash: h, toService, toBrowser: mac(t, toService, Uint8Array.of(2)) };
    }
  };
}

// One accepted connection of the relay in memory. What is held has not left the service.
export function createCarrier(tell: Dialled) {
  const sent: FromService[] = [];
  const lefts: (() => void)[] = [];
  let waiting = 0;
  const at = { held: false, finished: false, isCut: false };
  // A relay that stands between two real ends hears each message here.
  const hears: { item: ((item: FromService) => void) | null } = { item: null };
  return {
    sent, at, lefts, hears,
    // What the service has to count for the messages that are held.
    get waiting() { return waiting; },
    carrier: {
      send(bytes: Uint8Array, left: () => void) {
        assert.ok(!at.isCut && !at.finished, "nothing is sent after the end");
        const item = readFromService(bytes);
        assert.ok(item, "the service keeps to the envelope");
        sent.push(item);
        const cost = bytes.length + relayLimits.messageCost;
        if (at.held) {
          waiting += cost;
          lefts.push(() => { waiting -= cost; left(); });
        }
        else left();
        hears.item?.(item);
      },
      finish() { at.finished = true; },
      cut() { at.isCut = true; }
    },
    give: (item: FromRelay) => tell.message(encode(item)),
    raw: (bytes: Uint8Array | null) => tell.message(bytes),
    drain(count = Infinity) { for (let i = 0; i < count && lefts.length; i++) lefts.shift()!(); },
    closed: (code = 1006, reason = "") => tell.closed(code, reason),
    // What came since the last look, as "admit 1".
    news: (() => {
      let looked = 0;
      return () => sent.slice(looked, looked = sent.length).map(item => "n" in item ? `${item.kind} ${item.n}` : item.kind);
    })()
  };
}
export type Link = ReturnType<typeof createCarrier>;

// Every try to connect waits here until the test answers it.
export function createDial() {
  const tries: { claim: (challenge: Uint8Array) => string; tell: Dialled; gaveUp: boolean }[] = [];
  const dial: Dial = (claim, tell) => {
    const item = { claim, tell, gaveUp: false };
    tries.push(item);
    return () => { item.gaveUp = true; };
  };
  return {
    dial, tries,
    // 1 when the claim of the last try asks for the place of another.
    takeover: () => Buffer.from(tries.at(-1)!.claim(new Uint8Array(56)), "base64url").at(-1),
    refuse(status: number | null, step: "challenge" | "claim" = "claim") { tries.at(-1)!.tell.refused(step, status); },
    accept(held = false): Link {
      const { tell } = tries.at(-1)!;
      const link = createCarrier(tell);
      link.at.held = held;
      tell.opened(link.carrier);
      return link;
    }
  };
}

// A page of a browser on such a link. It answers nothing by itself.
export function openPage(link: Link, n: number, who: Browser, key = who.key) {
  const texts: string[] = [];
  const side = initiator(key, who.psk, who.at?.workspace, who.at?.service);
  let keys: ReturnType<typeof side.third> | null = null;
  let looked = 0, opened = 0, said = 0, welcome = false;
  let parts: Buffer[] = [];
  const page = {
    n, texts,
    get hash() { return keys!.hash; },
    get seen() { return opened; },
    get welcome() { page.read(); return welcome; },
    get over() { return link.sent.some(item => item.kind === "close" && item.n === n); },
    get admitted() { return link.sent.some(item => item.kind === "admit" && item.n === n); },
    first() { link.give({ kind: "data", n, bytes: side.first }); },
    third() {
      const second = link.sent.slice(looked).find(item => item.kind === "data" && item.n === n);
      assert.ok(second && "bytes" in second, "message 2 came");
      looked = link.sent.indexOf(second) + 1;
      keys = side.third(second.bytes);
      link.give({ kind: "data", n, bytes: keys.message });
    },
    // Opens what has come, in order, and gives the whole texts of this look.
    read(): string[] {
      const before = texts.length;
      for (; looked < link.sent.length; looked++) {
        const item = link.sent[looked]!;
        if (item.kind !== "data" || item.n !== n) continue;
        const { kind, body } = unsealed(keys!.toBrowser, ++opened, item.bytes);
        if (kind === kinds.welcome) {
          assert.equal(opened, 1, "the welcome is frame 1");
          welcome = true;
          continue;
        }
        parts.push(body);
        if (kind !== kinds.last) continue;
        texts.push(Buffer.concat(parts).toString());
        parts = [];
      }
      return texts.slice(before);
    },
    say(text: string | object, seen?: number) {
      page.read();
      link.give({ kind: "data", n, bytes: frame(keys!.toService, ++said, kinds.last, seen ?? opened, typeof text === "string" ? text : JSON.stringify(text)) });
    },
    report() { page.say(beatText); },
    gone() { link.give({ kind: "closed", n }); }
  };
  link.give({ kind: "open", n, digest: who.digest });
  return page;
}
export type TestPage = ReturnType<typeof openPage>;

// Notes what the service tells the owner of a page. It lets every text come.
export function owner(line: Line, arrival: Arrival) {
  const heard: string[] = [];
  const it: { line: Line; arrival: Arrival; heard: string[]; closes: number; allows(text: string): boolean; page: Page } = {
    line, arrival, heard, closes: 0, allows: () => true,
    page: { early: text => it.allows(text), onText: text => { heard.push(text); }, closed: () => { it.closes++; } }
  };
  return it;
}
export type Owner = ReturnType<typeof owner>;

export function createRig(given: { people?: Browser[]; knocks?: Knock[]; options?: Partial<RemoteOptions>; seams?: RemoteSeams; connect?: boolean; held?: boolean } = {}) {
  const time = twoClocks();
  time.pass(5_000);
  const people = given.people ?? [person("phone"), person("laptop")];
  const relay = createDial();
  const log: RemoteEvent[] = [];
  const owners: Owner[] = [];
  const options: RemoteOptions = {
    relay: "ws://localhost:443", roomKey: room.seed, serviceKey: serviceSeed, knocks: given.knocks ?? people.map(item => item.entry),
    clocks: time.clocks, timers: time.timers, log: event => { log.push(event); },
    arrived(line, arrival) {
      const it = owner(line, arrival);
      owners.push(it);
      return it.page;
    },
    ...given.options
  };
  const remote = createRemote(options, { dial: relay.dial, random: () => 0, ...given.seams });
  let numbers = 0;
  let link!: Link;
  const rig = {
    time, people, relay, log, owners, remote, options,
    get link() { return link; },
    accept(held = false) {
      link = relay.accept(held);
      numbers = 0;
      return link;
    },
    // Opens without a word.
    open: (who = people[0]!, key?: KeyObject) => openPage(link, ++numbers, who, key),
    // Up to message 3.
    enter(who = people[0]!, key?: KeyObject) {
      const page = rig.open(who, key);
      page.first();
      page.third();
      return page;
    }
  };
  if (given.connect !== false) {
    remote.start();
    rig.accept(given.held);
  }
  return rig;
}
export type Rig = ReturnType<typeof createRig>;

// The view, the actions and the sessions of a host without its server.
export function createDoors(time: ReturnType<typeof twoClocks>, bounds: Partial<typeof defaults> = {}) {
  const state = stateDouble(time.clocks.wall);
  const actions = actionDouble(state);
  const access = createAccess({
    state: state.provider, actions: actions.provider, clock: time.clocks.wall, steady: time.clocks.steady, timers: time.timers, bounds: { ...defaults, ...bounds }
  });
  return { state, actions, access };
}
export const turn = () => new Promise<void>(done => { setImmediate(done); });
