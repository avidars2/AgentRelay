// #49, step 7a. The handshake of an enrolment at both ends, the product's code, against the vectors
// of docs/ar11/channel.md and against everything that must be refused. The frames after it are those
// of a channel, which tests/ar11-ends*.test.ts hold. Nothing here starts a program or opens a socket.
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { test, type TestContext } from "node:test";
import { inspect } from "node:util";
import { beatText, earlyTexts, enrolNoiseName, handshakeMs, kinds, rememberedKeys } from "../dashboard/src/live/contracts/channel.js";
import type { Ending } from "../dashboard/src/live/contracts/ends.js";
import { openBrowserEnd, openEnrolEnd, type BrowserEnd, type EnrolEnd as PageEnd, type EnrolEndOptions as PageOptions } from "../dashboard/src/live/remote/channel.js";
import { createEnrolInitiator, createInitiator, openFrame as openInBrowser, sealFrame as sealInBrowser, type Bytes } from "../dashboard/src/live/remote/seal.js";
import { createServiceEnds, type EnrolEnd, type EnrolEndOptions, type ServiceEnd } from "../src/dashboard/remote/channel.js";
import { fromSecret } from "../src/dashboard/remote/enrol-link.js";
import { createEnrolResponder, createResponder, openFrame, privateKeyOf, sealFrame } from "../src/dashboard/remote/seal.js";
import { browser, frame, hex, keyPair, service, shake, shown, spoiled, twoClocks, unsealed, vectors, webCrypto } from "./ar11-ends-kit.js";

type Shake = typeof shake;
const { enrol } = vectors<{ enrol: Pick<Shake, "prologue" | "scalars" | "points" | "messages" | "handshakeHash" | "transport" | "mustFail"> & {
  secret: string; psk: string; knock: string; knockDigest: string } }>("handshake");
const message = (number: 1 | 2 | 3) => hex(enrol.messages[number - 1]!.bytes);
const otherShared = hex("5a".repeat(32));

type Seen = { name: string; args: unknown[]; result: unknown; call: number };
// Web Crypto with this ephemeral key. seen is told of every other operation when it is done.
function web(scalar: string, point: string, seen?: (operation: Seen) => void) {
  const { subtle, idle } = webCrypto(undefined, undefined, seen);
  return { idle, subtle: new Proxy(subtle, { get: (target, name) =>
    name === "generateKey" ? () => keyPair(scalar, null, point) : Reflect.get(target, name) }) };
}
const pageKeys = async () => ({ privateKey: (await keyPair(enrol.scalars.browserStatic, null, enrol.points.browserStatic)).privateKey,
  publicKey: hex(enrol.points.browserStatic) });

type Page = { end: PageEnd; out: Bytes[]; time: ReturnType<typeof twoClocks> };
async function page(given: { options?: Partial<PageOptions>; seen?(page: Page, operation: Seen): void; second?: boolean } = {}) {
  const time = twoClocks();
  const out: Bytes[] = [];
  const endings: Ending[] = [];
  const hashes: string[] = [];
  const texts: string[] = [];
  let closes = 0;
  const { subtle, idle } = web(enrol.scalars.browserEphemeral, enrol.points.browserEphemeral, operation => given.seen?.({ end, out, time }, operation));
  const end: PageEnd = openEnrolEnd({
    keys: await pageKeys(), servicePublic: hex(enrol.points.serviceStatic), workspace: hex(shake.workspace), psk: hex(enrol.psk),
    clocks: time.clocks, timers: time.timers, extensions: "",
    socket: { send: bytes => { out.push(bytes); }, close: () => { closes++; } },
    onOpen: hash => { hashes.push(shown(hash)); }, onText: text => { texts.push(text); }, onEnd: ending => { endings.push(ending); },
    ...given.options
  }, { subtle });
  const kit = { end, out, time, endings, hashes, texts, idle, get closes() { return closes; },
    async give(...messages: Uint8Array[]) {
      for (const bytes of messages) end.receive(bytes);
      await idle();
    } };
  await idle();
  if (given.second) await kit.give(message(2));
  return kit;
}

type HomeOptions = { options?: Partial<EnrolEndOptions>; upTo?: 1 | 3; ephemeral?: () => KeyObject; onRepeatedKey?(): void };
function home(given: HomeOptions = {}) {
  const time = twoClocks();
  const out: Uint8Array[] = [];
  const endings: Ending[] = [];
  const arrivals: { key: string; hash: string }[] = [];
  const texts: string[] = [];
  let closes = 0;
  const ends = createServiceEnds({ key: privateKeyOf(hex(enrol.scalars.serviceStatic)), workspace: hex(shake.workspace),
    clocks: time.clocks, timers: time.timers, onRepeatedKey: given.onRepeatedKey ?? (() => {}) },
  { ephemeral: given.ephemeral ?? (() => privateKeyOf(hex(enrol.scalars.serviceEphemeral))) });
  const shared = {
    socket: { send(bytes: Uint8Array) { out.push(bytes); }, close() { closes++; } }, extensions: "",
    early: () => true, onText(text: string) { texts.push(text); }, onReady() {}, onEnd(ending: Ending) { endings.push(ending); }
  };
  const open = (options: Partial<EnrolEndOptions> = {}) => ends.openEnrolment({ ...shared, psk: hex(enrol.psk),
    enrolling(key, hash) {
      arrivals.push({ key: shown(key), hash: shown(hash) });
      // The list has the browser of the channel.
      return shown(key) === shake.points.browserStatic ? "refuse" : "accept";
    }, ...given.options, ...options });
  const end = open()!;
  if (given.upTo) end.receive(message(1));
  if (given.upTo === 3) end.receive(message(3));
  return { ends, end, open, out, time, endings, arrivals, texts, get closes() { return closes; },
    channel: () => ends.open({ ...shared, arrived: () => "accept" })! };
}

// --- The vectors ---

test("the code of both ends gives the published vector of the pattern", async () => {
  const { vectors: [v, ...others] } = vectors<{ vectors: ({ init_psks: string[]; resp_psks: string[];
    messages: { payload: string; ciphertext: string }[] } & Record<string, string>)[] }>("published-enrol");
  assert.ok(v);
  assert.deepEqual([others, v.protocol_name], [[], enrolNoiseName]);
  const at = (name: string) => hex(v[name]!);
  const publicOf = (name: string) => shown(createPublicKey(privateKeyOf(at(name))).export({ format: "der", type: "spki" }).subarray(-32));
  const { privateKey } = await keyPair(v.init_static!, null, publicOf("init_static"));
  const one = createEnrolInitiator({ subtle: web(v.init_ephemeral!, publicOf("init_ephemeral")).subtle, prologue: at("init_prologue"),
    servicePublic: at("init_remote_static"), keys: { privateKey, publicKey: hex(publicOf("init_static")) }, psk: hex(v.init_psks[0]!) });
  const two = createEnrolResponder({ prologue: at("resp_prologue"), key: privateKeyOf(at("resp_static")), psk: hex(v.resp_psks[0]!) });
  const [first, second, third, ...rest] = v.messages.map(item => ({ payload: hex(item.payload), bytes: hex(item.ciphertext) }));
  assert.equal(shown(await one.first(first!.payload)), shown(first!.bytes));
  assert.equal(shown(two.first(first!.bytes, first!.payload.length)), shown(first!.payload));
  assert.equal(shown(two.second(privateKeyOf(at("resp_ephemeral")), second!.payload)), shown(second!.bytes));
  assert.equal(shown(await one.second(second!.bytes, second!.payload.length)), shown(second!.payload));
  const last = await one.third(third!.payload);
  assert.equal(shown(last.message), shown(third!.bytes));
  const got = two.third(third!.bytes, third!.payload.length);
  assert.deepEqual([shown(got.payload), shown(got.browserKey)], [shown(third!.payload), publicOf("init_static")]);
  assert.deepEqual([shown(last.hash), shown(got.hash)], [v.handshake_hash, v.handshake_hash]);
  assert.equal(rest.length, 3);
  for (const [i, { payload, bytes }] of rest.entries()) {
    const number = Math.floor(i / 2) + 1;
    if (i % 2) {
      assert.equal(shown(await sealInBrowser(crypto.subtle, last.keys.toService, number, payload)), shown(bytes));
      assert.equal(shown(openFrame(got.keys.toService, number, bytes)!), shown(payload));
    } else {
      assert.equal(shown(sealFrame(got.keys.toBrowser, number, payload)), shown(bytes));
      assert.equal(shown((await openInBrowser(crypto.subtle, last.keys.toBrowser, number, bytes))!), shown(payload));
    }
  }
});

test("both ends give the handshake of the document, its hash and its transport keys", async () => {
  // What the machine puts into a link and what the vectors derive from it are the same.
  const { psk, knock, digest } = fromSecret(hex(enrol.secret));
  assert.deepEqual([psk, knock, digest].map(shown), [enrol.psk, enrol.knock, enrol.knockDigest]);

  const there = await page({ second: true });
  assert.deepEqual(there.out.map(shown), [enrol.messages[0]!.bytes, enrol.messages[2]!.bytes]);
  const here = home({ upTo: 3 });
  assert.equal(shown(here.out[0]!), enrol.messages[1]!.bytes);
  assert.deepEqual(here.arrivals, [{ key: enrol.points.browserStatic, hash: enrol.handshakeHash }]);
  assert.ok(here.end.step());
  const { kind, seen, body } = unsealed(hex(enrol.transport.toBrowser), 1, here.out[1]!);
  assert.deepEqual([kind, seen, body.length], [kinds.welcome, 0, 0]);
  await there.give(here.out[1]!);
  assert.deepEqual(there.hashes, [enrol.handshakeHash]);

  // They talk, and only the text of the other arrives.
  here.end.say("enrol_ready");
  assert.ok(here.end.step());
  await there.give(here.out[2]!);
  assert.ok(there.end.say("enrol_key"));
  await there.idle();
  assert.equal(unsealed(hex(enrol.transport.toService), 1, there.out[2]!).body.toString(), "enrol_key");
  here.end.receive(there.out[2]!);
  assert.deepEqual([there.texts, here.texts, there.endings, here.endings], [["enrol_ready"], ["enrol_key"], [], []]);
});

test("a bad message of an enrolment ends the end that gets it, at the check that is named", async () => {
  assert.equal(enrol.mustFail.length, 29);
  const by: Record<string, string> = { H1: "length", H2: "zero", H3: "tag", H4: "unknown" };
  for (const bad of enrol.mustFail) {
    const { serviceEphemeral } = bad;
    const to = bad.message === 2 ? await page()
      : home({ upTo: bad.message === 3 ? 1 : undefined, ...(serviceEphemeral && { ephemeral: () => privateKeyOf(hex(serviceEphemeral)) }) });
    const before = to.out.length;
    to.end.receive(hex(bad.bytes));
    if ("idle" in to) await to.idle();
    // A name and a number, and nothing of what was sent.
    assert.deepEqual(to.endings, [{ by: by[bad.check], check: bad.check }], bad.name);
    assert.deepEqual([to.out.length, to.closes, to.time.pending], [before, 1, 0], `${bad.name}: closed without a word`);
    if ("arrivals" in to) assert.equal(to.arrivals.length, bad.check === "H4" ? 1 : 0, bad.name);
  }
});

test("one changed byte anywhere in a message of an enrolment ends the connection", async () => {
  for (const number of [1, 2, 3] as const) for (let at = 0; at < message(number).length; at++) {
    const bytes = message(number);
    bytes[at]! ^= 0x40;
    const to = number === 2 ? await page() : home({ upTo: number === 3 ? 1 : undefined });
    to.end.receive(bytes);
    if ("idle" in to) await to.idle();
    assert.equal(to.endings.length, 1, `message ${number}, byte ${at}`);
    if ("arrivals" in to) assert.equal(to.arrivals.length, 0);
  }
});

// --- Keys that do not fit ---

test("without the shared key of the link nobody is asked about, at the last tag of message 3", async () => {
  // The browser has another one.
  const stranger = await page({ options: { psk: otherShared }, second: true });
  assert.deepEqual([stranger.out.length, shown(stranger.out[0]!)], [2, enrol.messages[0]!.bytes]);
  // Its name is sealed as with the right one. Only the last 16 bytes differ.
  const [name, tag] = [stranger.out[1]!.slice(0, 48), stranger.out[1]!.slice(48)].map(shown);
  assert.ok(enrol.messages[2]!.bytes.startsWith(name!) && !enrol.messages[2]!.bytes.endsWith(tag!));
  const here = home({ upTo: 1 });
  here.end.receive(stranger.out[1]!);
  assert.deepEqual([here.endings, here.arrivals, here.out.length], [[{ by: "tag", check: "H3" }], [], 1]);
  // The service has another one.
  const other = home({ upTo: 3, options: { psk: otherShared } });
  assert.deepEqual([other.endings, other.arrivals, other.out.length], [[{ by: "tag", check: "H3" }], [], 1]);
  // One bit is enough.
  const near = hex(enrol.psk);
  near[31]! ^= 1;
  assert.deepEqual(home({ upTo: 3, options: { psk: near } }).endings, [{ by: "tag", check: "H3" }]);
});

test("a handshake of one kind gets nowhere at an end of the other", async () => {
  const over = [{ by: "tag", check: "H3" }];
  // To an enrolment, from a channel.
  const here = home();
  here.end.receive(hex(shake.messages[0]!.bytes));
  assert.deepEqual([here.endings, here.out.length, here.arrivals], [over, 0, []]);
  const late = home({ upTo: 1 });
  late.end.receive(hex(shake.messages[2]!.bytes));
  assert.deepEqual([late.endings, late.arrivals], [over, []]);
  const there = await page();
  await there.give(hex(shake.messages[1]!.bytes));
  assert.deepEqual([there.endings, there.out.length], [over, 1], "its key has not left");
  // To a channel, from an enrolment.
  const channel = service({ upTo: "start" });
  channel.end.receive(message(1));
  assert.deepEqual([channel.endings, channel.out.length, channel.arrivals], [over, 0, []]);
  const second = service({ upTo: "second" });
  second.end.receive(message(3));
  assert.deepEqual([second.endings, second.arrivals], [over, []]);
  const tab = await browser({ upTo: "start" });
  await tab.give(message(2));
  assert.deepEqual([tab.endings, tab.out.length], [over, 1]);
});

test("a shared key has 32 bytes and is not empty, and no error tells it", async () => {
  const short = new Uint8Array(31).fill(0x5a), long = new Uint8Array(33).fill(0x5a), empty = new Uint8Array(32);
  const quiet = (error: unknown) => error instanceof TypeError && /shared key/.test(error.message) &&
    !/5a|90/.test(inspect(Object.fromEntries(Object.getOwnPropertyNames(error).filter(name => name !== "stack").map(name => [name, Reflect.get(error, name)]))));
  const here = home();
  const pending = here.time.pending;
  for (const psk of [short, long, empty]) {
    await assert.rejects(page({ options: { psk } }), quiet);
    assert.throws(() => here.open({ psk }), quiet);
  }
  assert.deepEqual([here.time.pending, here.closes], [pending, 0], "nothing began");
  await assert.rejects(page({ options: { servicePublic: hex("aa".repeat(31)) } }), /32 bytes/);
  await assert.rejects(page({ options: { workspace: hex("aa".repeat(31)) } }), /32 bytes/);
  const pair = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]) as CryptoKeyPair;
  await assert.rejects(page({ options: { keys: { ...await pageKeys(), privateKey: pair.privateKey } } }), /extractable/);
});

// --- Order and repeats ---

test("messages of an enrolment that come twice, out of order or after a failure end it or do nothing", async () => {
  const there = await page();
  await there.give(message(2), message(2));
  // The second one is looked at as a frame.
  assert.deepEqual([there.endings, there.out.length], [[{ by: "tag", check: 2 }], 2]);
  for (const [upTo, number, check] of [[undefined, 3, "H1"], [1, 1, "H1"], [3, 3, 2]] as const) {
    const here = home({ upTo });
    here.end.receive(message(number));
    assert.deepEqual(here.endings.map(ending => ending.check), [check]);
  }
  // After a failure the right messages do nothing.
  const here = home();
  here.end.receive(spoiled(message(1)));
  for (const number of [1, 3] as const) here.end.receive(message(number));
  assert.deepEqual([here.endings, here.out.length, here.arrivals, here.closes, here.end.step(), here.end.say("x")],
    [[{ by: "tag", check: "H3" }], 0, [], 1, false, false]);
  const failed = await page();
  await failed.give(spoiled(message(2)), message(2));
  assert.deepEqual([failed.endings, failed.out.length, failed.closes, failed.end.say("x")], [[{ by: "tag", check: "H3" }], 1, 1, null]);
});

test("the handshake code of an enrolment runs once and in order", async () => {
  const order = /once and in order/, prologue = hex(enrol.prologue), psk = hex(enrol.psk);
  const { subtle } = web(enrol.scalars.browserEphemeral, enrol.points.browserEphemeral);
  const one = createEnrolInitiator({ subtle, prologue, servicePublic: hex(enrol.points.serviceStatic), keys: await pageKeys(), psk });
  await assert.rejects(one.third(), order);
  await one.first();
  await assert.rejects(one.first(), order);
  await assert.rejects(one.third(), order);
  await one.second(message(2));
  await assert.rejects(one.second(message(2)), order);
  await one.third();
  await assert.rejects(one.third(), order);
  const fresh = privateKeyOf(hex(enrol.scalars.serviceEphemeral));
  const two = createEnrolResponder({ prologue, key: privateKeyOf(hex(enrol.scalars.serviceStatic)), psk });
  assert.throws(() => two.third(message(3)), order);
  two.first(message(1));
  assert.throws(() => two.first(message(1)), order);
  assert.throws(() => two.third(message(3)), order);
  two.second(fresh);
  assert.throws(() => two.second(fresh), order);
  two.third(message(3));
  assert.throws(() => two.third(message(3)), order);
});

test("a recorded enrolment does not work again, because the service has a fresh key", () => {
  const fresh = home({ ephemeral: () => generateKeyPairSync("x25519").privateKey, upTo: 3 });
  assert.deepEqual([fresh.endings, fresh.out.length, fresh.arrivals], [[{ by: "tag", check: "H3" }], 1, []]);
});

test("one memory holds the ephemeral keys of channels and of enrolments", () => {
  for (const first of ["enrolment", "channel"] as const) {
    let repeated = 0;
    const here = home({ onRepeatedKey: () => { repeated++; } });
    const channel = here.channel(), idle = here.open()!;
    const [one, two] = first === "enrolment" ? [() => here.end.receive(message(1)), () => channel.receive(hex(shake.messages[0]!.bytes))]
      : [() => channel.receive(hex(shake.messages[0]!.bytes)), () => here.end.receive(message(1))];
    one();
    assert.deepEqual([here.out.length, repeated], [1, 0]);
    two();
    assert.deepEqual([here.out.length, repeated, here.closes, idle.ending, here.open(), here.time.pending],
      [1, 1, 3, { by: "repeatedKey" }, null, 0], `${first} first`);
    assert.deepEqual(here.endings, Array(3).fill({ by: "repeatedKey" }));
  }
  // Both kinds count towards the same 4,096.
  for (const [others, found] of [[rememberedKeys - 1, 1], [rememberedKeys, 0]] as const) {
    const again = privateKeyOf(hex(enrol.scalars.serviceEphemeral));
    let made = 0, repeated = 0;
    const here = home({ upTo: 1, onRepeatedKey: () => { repeated++; },
      ephemeral: () => made++ % (others + 1) ? generateKeyPairSync("x25519").privateKey : again });
    for (let i = 0; i < others + 1; i++) {
      const end = i % 2 ? here.open()! : here.channel();
      end.receive(i % 2 ? message(1) : hex(shake.messages[0]!.bytes));
      end.cut();
    }
    assert.deepEqual([made, repeated], [others + 2, found]);
  }
});

// --- Who comes in, and what may be said ---

test("only the answer accept lets an enrolment in, and it is asked once and in time", async () => {
  const answers: (() => unknown)[] = [() => "refuse", () => true, () => undefined, () => Promise.resolve("accept"),
    () => Promise.reject(Error("later")), () => { throw Error("no list"); }];
  for (const answer of answers) {
    const here = home({ upTo: 3, options: { enrolling: () => answer() as "accept" } });
    assert.deepEqual([here.endings, here.out.length, here.closes], [[{ by: "unknown", check: "H4" }], 1, 1]);
  }
  await new Promise(done => { setImmediate(done); });
  for (const [ms, ends] of [[handshakeMs, 0], [handshakeMs + 1, 1]] as const) {
    const there = await page();
    there.time.set([0, ms]);
    await there.give(message(2));
    assert.deepEqual([there.endings.length, there.out.length], [ends, ends ? 1 : 2]);
    for (const upTo of [undefined, 1] as const) {
      const here = home({ upTo });
      here.time.set([ms, 0]);
      here.end.receive(message(upTo ? 3 : 1));
      assert.deepEqual([here.endings, here.arrivals.length], [ends ? [{ by: "handshakeMs" }] : [], upTo && !ends ? 1 : 0]);
    }
  }
  const extensions = "permessage-deflate";
  assert.deepEqual(home({ options: { extensions } }).endings, [{ by: "extension" }]);
  assert.deepEqual((await page({ options: { extensions } })).endings, [{ by: "extension" }]);
});

test("an enrolment has no door, no goodbye and no large action", () => {
  const here = home({ upTo: 3 });
  assert.deepEqual(["doorStarted", "goodbye"].filter(name => name in here.end), []);
  here.end.step();
  const large = (bytes: number) => {
    const empty = JSON.stringify({ type: "intent", body: "" });
    return JSON.stringify({ type: "intent", body: "x".repeat(bytes - empty.length) });
  };
  const say = (number: number, text: string) => here.end.receive(frame(hex(enrol.transport.toService), number, kinds.last, 1, text));
  say(1, beatText);
  say(2, large(earlyTexts.bodyBytes));
  assert.deepEqual([here.texts.length, here.endings], [1, []]);
  say(3, large(earlyTexts.bodyBytes + 1));
  assert.deepEqual([here.texts.length, here.endings], [1, [{ by: "early", check: 7 }]]);
});

// --- The handshake code alone, without an end that would stop it ---

// Both kinds, because they share the code.
const kindsOf = [["enrolment", enrol, enrol.psk], ["channel", shake, null]] as const;
const gone = /once and in order/, dropped = /was dropped/;
// Web Crypto with the ephemeral key of the vectors. during is called at the start and at the end of each operation.
async function initiatorOf([, of, psk]: typeof kindsOf[number], during: (moment: number, name: string) => void | Promise<void> = () => {}) {
  let moment = 0;
  const subtle = new Proxy(crypto.subtle, { get: (target, name) => async (...args: unknown[]) => {
    await during(moment++, String(name));
    const result = name === "generateKey" ? await keyPair(of.scalars.browserEphemeral, null, of.points.browserEphemeral)
      : await (Reflect.get(target, name) as (...given: unknown[]) => Promise<unknown>).apply(target, args);
    await during(moment++, String(name));
    return result;
  } });
  const { privateKey } = await keyPair(of.scalars.browserStatic, null, of.points.browserStatic);
  const options = { subtle, prologue: hex(of.prologue), servicePublic: hex(of.points.serviceStatic), keys: { privateKey, publicKey: hex(of.points.browserStatic) } };
  const it = psk ? createEnrolInitiator({ ...options, psk: hex(psk) }) : createInitiator(options);
  const calls = [() => it.first(), () => it.second(hex(of.messages[1]!.bytes)), () => it.third()];
  return { it, calls, get moment() { return moment; } };
}

test("a handshake that is dropped gives no result, whatever Web Crypto was at", async () => {
  for (const kind of kindsOf) for (const number of [0, 1, 2]) {
    let count = 1;
    for (let at = 0; at < count; at++) {
      let from = Infinity, stopped = "";
      const made = await initiatorOf(kind, (moment, name) => {
        if (moment !== from + at) return;
        stopped = name;
        made.it.drop();
      });
      for (const before of made.calls.slice(0, number)) await before();
      from = made.moment;
      await assert.rejects(made.calls[number]!(), dropped, `${kind[0]}, call ${number + 1}, moment ${at}`);
      assert.ok(stopped);
      for (const again of made.calls) await assert.rejects(again(), gone);
      // How many moments the call has when nothing stops it.
      if (at === 0) {
        const whole = await initiatorOf(kind);
        for (const before of whole.calls.slice(0, number)) await before();
        const start = whole.moment;
        await whole.calls[number]!();
        count = whole.moment - start;
        assert.ok(count > 10);
      }
    }
  }
});

test("a call out of order is refused before it begins and changes nothing, and one that fails after it began ends the handshake", async () => {
  for (const kind of kindsOf) {
    const [name, of, psk] = kind;
    const { it, calls } = await initiatorOf(kind);
    const sent: string[] = [];
    for (const [now, right] of calls.entries()) {
      for (const [other, wrong] of calls.entries()) if (other !== now) await assert.rejects(wrong(), gone);
      const given = await right();
      if (now !== 1) sent.push(shown(now ? (given as { message: Bytes }).message : given as Bytes));
    }
    assert.deepEqual(sent, [of.messages[0]!.bytes, of.messages[2]!.bytes], name);
    await assert.rejects(it.first(), gone);

    const options = { prologue: hex(of.prologue), key: privateKeyOf(hex(of.scalars.serviceStatic)) };
    const fresh = privateKeyOf(hex(of.scalars.serviceEphemeral));
    const make = () => psk ? createEnrolResponder({ ...options, psk: hex(psk) }) : createResponder(options);
    const home = make();
    const steps = [() => home.first(hex(of.messages[0]!.bytes)), () => shown(home.second(fresh)), () => shown(home.third(hex(of.messages[2]!.bytes)).hash)];
    const got = steps.map((right, now) => {
      for (const [other, wrong] of steps.entries()) if (other !== now) assert.throws(wrong, gone);
      return right();
    });
    assert.deepEqual(got.slice(1), [of.messages[1]!.bytes, of.handshakeHash], name);

    // The same message, bad: now the call has begun.
    const page = await initiatorOf(kind);
    await page.it.first();
    await assert.rejects(page.it.second(spoiled(hex(of.messages[1]!.bytes))), { message: "tag" });
    await assert.rejects(page.calls[2]!(), gone);
    const failed = make();
    assert.throws(() => failed.first(spoiled(hex(of.messages[0]!.bytes))), { message: "tag" });
    assert.throws(() => failed.second(fresh), gone);
  }
});

test("a call that comes while another is at work is refused, however slow that one is, and does not touch it", async () => {
  for (const kind of kindsOf) for (const number of [0, 1, 2]) {
    const [name, of] = kind;
    // The first operation of this call waits, so that a call beside it could overtake it.
    let hold = false, go = () => {};
    const { it, calls } = await initiatorOf(kind, () => {
      if (!hold) return;
      hold = false;
      return new Promise<void>(done => { go = done; });
    });
    for (const before of calls.slice(0, number)) await before();
    hold = true;
    const slow = calls[number]!();
    for (const beside of calls) await assert.rejects(beside(), gone, `${name}, call ${number + 1}`);
    go();
    const given = await slow;
    if (number === 0) assert.equal(shown(given as Bytes), of.messages[0]!.bytes);
    if (number === 2) assert.equal(shown((given as { message: Bytes }).message), of.messages[2]!.bytes);
    // The handshake goes on where it was.
    if (number < 2) await calls[number + 1]!();
    else await assert.rejects(it.third(), gone);

    // The same when the slow one fails: none of them gives anything, and the handshake is over.
    if (number !== 1) continue;
    let late = false;
    const bad = await initiatorOf(kind, () => {
      if (!late) return;
      late = false;
      return new Promise<void>(done => { go = done; });
    });
    await bad.it.first();
    late = true;
    const failing = bad.it.second(spoiled(hex(of.messages[1]!.bytes)));
    await assert.rejects(bad.it.third(), gone);
    go();
    await assert.rejects(failing, { message: "tag" });
    for (const again of bad.calls) await assert.rejects(again(), gone);
  }
});

test("a handshake is over after any call that failed, at both ends", async () => {
  for (const kind of kindsOf) {
    const [name, of, psk] = kind;
    const bytes = (number: 1 | 2 | 3) => hex(of.messages[number - 1]!.bytes);
    const zero = (number: 1 | 2 | 3) => hex(of.mustFail.find(bad => bad.message === number && bad.check === "H2")!.bytes);
    for (const bad of [spoiled(bytes(2)), bytes(2).slice(1), zero(2)]) {
      const { it, calls } = await initiatorOf(kind);
      await it.first();
      await assert.rejects(it.second(bad));
      for (const again of calls) await assert.rejects(again(), gone, name);
    }
    // An error of Web Crypto itself, in each call.
    for (const number of [0, 1, 2]) {
      let broken = false;
      const { calls } = await initiatorOf(kind, () => { if (broken) throw Error("Web Crypto is gone"); });
      for (const before of calls.slice(0, number)) await before();
      broken = true;
      await assert.rejects(calls[number]!());
      broken = false;
      for (const again of calls) await assert.rejects(again(), gone, name);
    }

    const fresh = privateKeyOf(hex(of.scalars.serviceEphemeral));
    const make = () => {
      const options = { prologue: hex(of.prologue), key: privateKeyOf(hex(of.scalars.serviceStatic)) };
      const it = psk ? createEnrolResponder({ ...options, psk: hex(psk) }) : createResponder(options);
      return { it, calls: [() => it.first(bytes(1)), () => it.second(fresh), () => it.third(bytes(3))] };
    };
    for (const number of [1, 3] as const) for (const bad of [spoiled(bytes(number)), bytes(number).slice(1), zero(number)]) {
      const { it, calls } = make();
      for (const before of calls.slice(0, number - 1)) before();
      assert.throws(() => number === 1 ? it.first(bad) : it.third(bad));
      for (const again of calls) assert.throws(again, gone, name);
    }
    const wrong = make();
    wrong.it.first(bytes(1));
    assert.throws(() => wrong.it.second(generateKeyPairSync("ed25519").privateKey));
    for (const again of wrong.calls) assert.throws(again, gone, name);
    // And after drop() between any two calls.
    for (const number of [0, 1, 2, 3]) {
      const { it, calls } = make();
      for (const before of calls.slice(0, number)) before();
      it.drop();
      for (const again of calls) assert.throws(again, gone, name);
    }
  }
});

// Never called: the compiler holds that an enrolment is not taken for a channel.
export function neverCalled(ends: ReturnType<typeof createServiceEnds>, forEnrolment: EnrolEndOptions, enrolment: EnrolEnd, there: PageEnd) {
  // @ts-expect-error It has no arrived().
  ends.open(forEnrolment);
  // @ts-expect-error It has no door.
  const door: ServiceEnd = enrolment;
  // @ts-expect-error It shows no view.
  const view: BrowserEnd = there;
  // @ts-expect-error The shared key is not left out by mistake.
  openEnrolEnd({} as Parameters<typeof openBrowserEnd>[0]);
  return [door, view];
}

// --- Memory ---

// The copies that the two ends make of a shared key while run() is at work.
async function copiesOf(t: TestContext, run: (psk: Bytes) => unknown) {
  const psk = hex(enrol.psk), copies: Uint8Array[] = [];
  psk.slice = (...given) => {
    const copy = Uint8Array.prototype.slice.apply(psk, given) as Bytes;
    copies.push(copy);
    return copy;
  };
  const from = Buffer.from.bind(Buffer) as (...given: unknown[]) => Buffer;
  const mock = t.mock.method(Buffer, "from", (...given: unknown[]) => {
    const copy = from(...given);
    if (given[0] === psk) copies.push(copy);
    return copy;
  });
  try { await run(psk); } finally { mock.mock.restore(); }
  assert.equal(copies.length, 1);
  return { psk, copy: copies[0]! };
}
const empty = (bytes: Uint8Array) => bytes.every(byte => byte === 0);

test("no copy of the shared key is left when the browser's end does not start", async () => {
  const good = await pageKeys(), short = new Uint8Array(31);
  const open = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]) as CryptoKeyPair;
  const signing = await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]) as CryptoKeyPair;
  const right = { keys: good, servicePublic: hex(enrol.points.serviceStatic), prologue: hex(enrol.prologue) };
  for (const wrong of [{ keys: { ...good, privateKey: open.privateKey } }, { keys: { ...good, privateKey: signing.privateKey } },
    { keys: { ...good, publicKey: short } }, { servicePublic: short }]) {
    const psk = hex(enrol.psk), copies: Uint8Array[] = [];
    for (const name of ["slice", "subarray"] as const) psk[name] = (...given) => {
      const copy = Uint8Array.prototype[name].apply(psk, given) as Bytes;
      copies.push(copy);
      return copy;
    };
    assert.throws(() => createEnrolInitiator({ subtle: crypto.subtle, ...right, ...wrong, psk }), TypeError);
    assert.ok(copies.every(empty));
    assert.equal(shown(psk), enrol.psk, "that of the caller is the caller's");
  }
});

test("each end has a copy of the shared key of its own and overwrites it, however the handshake goes", async t => {
  for (const [how, run] of Object.entries<(here: ReturnType<typeof home>) => void>({
    done(here) { here.end.receive(message(1)); here.end.receive(message(3)); assert.equal(here.arrivals.length, 1); },
    cut: here => here.end.cut(), closed: here => here.end.closed(), stop: here => here.ends.stop(),
    "message 1": here => here.end.receive(spoiled(message(1))),
    "message 3"(here) { here.end.receive(message(1)); here.end.receive(spoiled(message(3))); },
    time: here => here.time.pass(handshakeMs + 1)
  })) {
    let here!: ReturnType<typeof home>;
    const { psk, copy } = await copiesOf(t, psk => { here = home({ options: { psk } }); });
    assert.equal(shown(copy), enrol.psk);
    // The caller overwrites its own at once, and the handshake goes on.
    psk.fill(0);
    run(here);
    assert.ok(empty(copy), `service, ${how}`);
  }
  for (const [how, run] of Object.entries<(there: Awaited<ReturnType<typeof page>>) => unknown>({
    async done(there) { await there.give(message(2)); assert.equal(shown(there.out[1]!), enrol.messages[2]!.bytes); },
    leave: there => there.end.leave(), closed: there => there.end.closed(),
    "message 2": there => there.give(spoiled(message(2))), time: there => there.time.pass(handshakeMs + 1)
  })) {
    let there!: Awaited<ReturnType<typeof page>>;
    const { psk, copy } = await copiesOf(t, async psk => { there = await page({ options: { psk } }); });
    assert.equal(shown(copy), enrol.psk);
    psk.fill(0);
    await run(there);
    assert.ok(empty(copy), `browser, ${how}`);
  }
});

// What the page's end held as bytes and must not keep.
function secretsOf({ name, args, result }: Seen): Uint8Array[] {
  if (name === "importKey") return (args[2] as { name?: string }).name === "X25519" ? [] : [args[1] as Uint8Array];
  if (name === "sign") return [args[2] as Uint8Array, new Uint8Array(result as ArrayBuffer)];
  // What goes into the hash has a part that comes from the shared key.
  if (name === "digest") return [args[1] as Uint8Array];
  return name === "deriveBits" ? [new Uint8Array(result as ArrayBuffer)] : [];
}

test("the page's end overwrites its buffers with secrets, also when an enrolment stops at any moment", async () => {
  const kept: Uint8Array[] = [];
  let operations = 0, full = 0;
  await page({ second: true, seen(_page, operation) {
    operations++;
    const found = secretsOf(operation);
    full += found.filter(bytes => !empty(bytes)).length;
    kept.push(...found);
  } });
  assert.ok(full > 40 && operations > 40, "they were seen while they were in use");
  assert.deepEqual(kept.filter(bytes => !empty(bytes)), []);
  for (const how of ["leave", "time", "fault"] as const) for (let at = 0; at < operations; at++) {
    const list: Uint8Array[] = [];
    let sent = -1;
    const there = await page({ second: true, seen({ end, out, time }, operation) {
      // The end never gets the result of an operation that fails.
      const failing = how === "fault" && operation.call === at;
      list.push(...secretsOf(operation).slice(0, failing ? operation.name === "deriveBits" ? 0 : 1 : undefined));
      if (operation.call !== at) return;
      sent = out.length;
      if (how === "leave") end.leave();
      if (how === "time") time.set([0, handshakeMs + 1]);
      if (how === "fault") throw Error("Web Crypto is gone");
    } });
    assert.deepEqual([there.out.length, list.filter(bytes => !empty(bytes)).length, there.endings.length], [sent, 0, 1], `${how} during operation ${at}`);
  }
});
