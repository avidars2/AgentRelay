// #48, step 2. What the vectors do not show about both ends of the sealed channel: order
// of sealing, repeated keys, times, sizes, and how a connection ends. docs/ar11/channel.md
// is the reference. Nothing here starts a program or opens a socket.
import assert from "node:assert/strict";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  ageMs, beatText, byeReasons, handshakeMs, kinds, lastFrame, pauseMs, rememberedKeys, reportMs, sizes
} from "../dashboard/src/live/contracts/channel.js";
import { endedBy, type Ending } from "../dashboard/src/live/contracts/ends.js";
import { privateKeyOf, sealFrame } from "../src/dashboard/remote/seal.js";
import {
  browser, browserKeys, filled, frame, hex, keyPair, reached, service, shake, shown, spoiled, transport, webCrypto, type At
} from "./ar11-ends-kit.js";

const { part, last, welcome } = kinds;
const full = "x".repeat(sizes.partBytes);
const bye = (reason: string) => JSON.stringify({ type: "bye", reason });
// One clock moves and the other stands.
const alone: [name: string, at: (ms: number) => At][] = [["wall", ms => [ms, 0]], ["steady", ms => [0, ms]]];

// --- Sealing ---

test("frames leave the browser in the order of their numbers when sealing finishes backwards", async () => {
  let running = 0;
  let most = 0;
  const page = await browser({ seal: async call => {
    most = Math.max(most, ++running);
    // The first call takes the longest.
    for (let wait = 40 - 2 * call; wait > 0; wait--) await new Promise(done => { setImmediate(done); });
    running--;
  } });
  const texts = Array.from({ length: 20 }, (_, i) => `text ${i + 1}`);
  const said = texts.map(text => page.end.say(text)!);
  await page.idle();
  // left() opens them under 1, 2, 3 and so on, and throws at any other order.
  assert.deepEqual(page.left().map(item => item.text), texts);
  assert.deepEqual(said.map(item => item.number), texts.map((_, i) => i + 1));
  assert.equal(most, 1, "one seal at a time");
  assert.deepEqual([page.used.length, new Set(page.used).size], [20, 20], "no pair of key and nonce twice");
});

test("seen is read and the place is taken in one turn, also while a seal is slow", async () => {
  let go = () => {};
  const page = await browser({ seal: call => call ? undefined : new Promise<void>(done => { go = done; }) });
  const first = page.end.say("first")!;
  // Two full frames make a report while the first text is still being sealed.
  page.end.receive(page.make(part, 0, full));
  page.end.receive(page.make(part, 0, full));
  await new Promise(done => { setTimeout(done, 20); });
  const second = page.end.say("second")!;
  assert.deepEqual([first.seen, second.seen, page.out.length], [1, 3, 2]);
  assert.deepEqual(page.joined, [{ text: "first", seen: 1 }, { text: beatText, seen: 3 }, { text: "second", seen: 3 }]);
  go();
  await page.idle();
  assert.deepEqual(page.left(), page.joined.map(({ seen, text }) => ({ seen, text })));
});

test("nothing holds the queue while the operator is asked for a proof", async () => {
  const page = await browser();
  page.end.say("prove_begin");
  // The service cannot name a frame before it left.
  await page.idle();
  await page.say(last, 1, "touch the key");
  page.time.pass(3_000);
  await page.say(last, 1, beatText);
  assert.equal(page.end.say("prove")!.seen, 3);
  await page.idle();
  assert.deepEqual(page.left(), [{ seen: 1, text: "prove_begin" }, { seen: 3, text: beatText }, { seen: 3, text: "prove" }]);
});

test("a seal that fails ends the connection and its number is not used again", async () => {
  const page = await browser({ seal: call => { if (call === 2) throw Error("no memory"); } });
  for (const text of ["one", "two", "three", "four"]) page.end.say(text);
  await page.idle();
  assert.deepEqual([page.endings, page.closes, page.used.length], [[{ by: "seal" }], 1, 3]);
  assert.deepEqual(page.left().map(item => item.text), ["one", "two"]);
  assert.equal(page.end.say("five"), null);

  const used: number[] = [];
  const home = service({ seams: { seal(key, number, plain) {
    used.push(number);
    if (number === 3) throw Error("no memory");
    return sealFrame(key, number, plain);
  } } });
  for (const text of ["one", "two", "three"]) home.end.say(text);
  home.all();
  home.all();
  assert.deepEqual([home.endings, home.closes, used, home.out.length], [[{ by: "seal" }], 1, [1, 2, 3], 3]);
  assert.equal(home.end.say("four"), false);
});

test("a connection that ends during a seal sends nothing more", async () => {
  let go = () => {};
  const page = await browser({ seal: () => new Promise<void>(done => { go = done; }) });
  page.end.say("one");
  page.end.say("two");
  page.end.leave();
  go();
  await page.idle();
  assert.deepEqual([page.out.length, page.endings, page.used.length, page.time.pending], [2, [{ by: "own" }], 1, 0]);
});

test("each end stops at its last frame", async () => {
  const page = await browser({ upTo: "third", seams: { numbers: { sent: lastFrame - 2, opened: 5, heard: lastFrame - 2 } } });
  for (const text of ["one before", "the last", "one more"]) page.end.say(text);
  await page.idle();
  assert.deepEqual(page.left(lastFrame - 1).map(item => item.text), ["one before", "the last"]);
  assert.deepEqual([page.endings, page.closes, page.used.length], [[{ by: "lastFrame" }], 1, 2]);

  const home = service({ upTo: "third", seams: { numbers: { sent: lastFrame - 2, opened: 5, heard: lastFrame - 2 } } });
  // Three parts, so the last frame falls into the message.
  home.end.say(full + full + "x");
  home.all();
  assert.deepEqual(home.left(lastFrame - 1).map(item => item.kind), [part, part]);
  assert.deepEqual([home.endings, home.closes], [[{ by: "lastFrame" }], 1]);

  // Also when nothing else waits.
  const numbers = { sent: lastFrame - 1, opened: 5, heard: lastFrame - 1 };
  const alonePage = await browser({ upTo: "third", seams: { numbers } });
  const aloneHome = service({ upTo: "third", seams: { numbers } });
  alonePage.end.say("the last");
  aloneHome.end.say("the last");
  aloneHome.all();
  await alonePage.idle();
  for (const kit of [alonePage, aloneHome]) assert.deepEqual([kit.left(lastFrame).length, kit.endings], [1, [{ by: "lastFrame" }]]);
});

test("N5 is looked at when the number is taken and not when the message is handed over", async () => {
  for (const [clock, at] of alone) for (const [ms, passes] of [[pauseMs, true], [pauseMs + 1, false]] as const) {
    let go = () => {};
    let gate: Promise<void> | undefined;
    const page = await browser({ seams: { hold: () => gate } });
    // Only a large message lets the browser live that long without a newer seen.
    await page.say(part, 0, full);
    gate = new Promise(done => { go = done; });
    page.end.say("waits");
    page.time.set(at(ms));
    gate = undefined;
    go();
    await page.idle();
    assert.deepEqual([page.left().map(item => item.text), page.used.length, page.endings],
      passes ? [["waits"], 1, []] : [[], 0, [{ by: "pause", check: "N5" }]], `browser, ${clock}, ${ms}`);

    let seals = 0;
    const home = service({ seams: { seal: (...given) => { seals++; return sealFrame(...given); } } });
    for (let i = 0; i < 5; i++) home.end.say(full);
    home.all();
    assert.equal(seals, 4, "the window is full");
    home.report(4);
    home.time.set(at(ms));
    assert.equal(home.end.step(), passes);
    assert.deepEqual([home.endings, seals], passes ? [[], 5] : [[{ by: "pause", check: "N5" }], 4], `service, ${clock}, ${ms}`);
  }
});

// --- Text, sizes and kinds ---

test("UTF-8 is checked after the parts are joined", async () => {
  const start = Buffer.from(full);
  start[sizes.partBytes - 1] = 0xc3;
  // Each part alone looks the same in both cases: a letter that is cut.
  const good = await browser();
  await good.give(good.make(part, 0, start), good.make(last, 0, Buffer.from([0xa4, 0x78])));
  assert.deepEqual([good.endings, good.texts.length, good.texts[0]!.slice(-3)], [[], 1, "xäx"]);
  const bad = await browser();
  await bad.give(bad.make(part, 0, start), bad.make(last, 0, "xx"));
  assert.deepEqual([bad.endings, bad.texts], [[{ by: "utf8", check: 7 }], []]);
  const cut = await browser();
  await cut.give(cut.make(part, 0, full), cut.make(last, 0, Buffer.from([0x78, 0xc3])));
  assert.deepEqual([cut.endings, cut.texts], [[{ by: "utf8", check: 7 }], []]);
});

test("a browser holds 2.25 MiB of unopened frames and not a byte more", async () => {
  const rest = sizes.unopenedBytes - 36 * sizes.serviceFrame;
  for (const [more, ended] of [[0, []], [1, [{ by: "unopenedBytes" }]]] as const) {
    const page = await browser();
    // All in one turn, so none can be opened between. Twice, because opening frees the room.
    for (let round = 0; round < (more ? 1 : 2); round++) {
      const frames = Array.from({ length: 36 }, () => page.make(last, 0, full));
      await page.give(...frames, page.make(last, 0, filled(rest + more)));
      assert.deepEqual(page.endings, ended);
    }
    assert.equal(page.texts.length, more ? 0 : 74);
  }
});

test("a message that is not binary, or an agreed extension, ends the connection at any time", async () => {
  for (const upTo of ["start", "third", "welcome"] as const) {
    for (const data of ["{\"type\":\"beat\"}", "", null, { size: 21 }]) {
      const page = await browser({ upTo });
      const sent = page.out.length;
      await page.give(data);
      assert.deepEqual([page.endings, page.closes, page.out.length], [[{ by: "text" }], 1, sent]);
    }
    const home = service({ upTo });
    const sent = home.out.length;
    home.end.receive("{\"type\":\"beat\"}");
    assert.deepEqual([home.endings, home.closes, home.out.length], [[{ by: "text" }], 1, sent]);
  }
  const extensions = "permessage-deflate";
  const page = await browser({ upTo: "start", options: { extensions } });
  assert.deepEqual([page.endings, page.out.length, page.closes], [[{ by: "extension" }], 0, 1]);
  const home = service({ upTo: "second", options: { extensions } });
  assert.deepEqual([home.endings, home.out.length, home.closes], [[{ by: "extension" }], 0, 1]);
});

test("no end takes a text that it may not send, and a mark at the start arrives unchanged", async () => {
  const page = await browser();
  const home = service();
  for (const text of ["", "\uFEFF{}", "x".repeat(sizes.requestBytes + 1)]) assert.throws(() => page.end.say(text), RangeError);
  for (const text of ["", "\uFEFF{}", "x".repeat(sizes.messageBytes + 1)]) assert.throws(() => home.end.say(text), RangeError);
  await page.say(last, 0, "\uFEFF{}");
  home.say(1, "\uFEFF{}");
  assert.deepEqual([page.texts, home.texts, page.endings, home.endings], [["\uFEFF{}"], ["\uFEFF{}"], [], []]);
  assert.ok(page.end.say("x".repeat(sizes.requestBytes)));
  assert.ok(home.end.say("x".repeat(sizes.messageBytes)));
});

test("before the door has started only a beat and what early() allows get through", () => {
  const home = service({ options: { early: undefined } });
  home.report(1);
  assert.deepEqual([home.endings, home.texts], [[], []]);
  // The same JSON in another spelling is no beat.
  home.say(1, '{"type": "beat"}');
  assert.deepEqual([home.endings, home.texts], [[{ by: "early", check: 7 }], []]);
  const asked: [string, number][] = [];
  const other = service({ options: { early: (text, bytes) => { asked.push([text, bytes]); return text === "ä"; } } });
  other.say(1, "ä");
  other.end.doorStarted();
  other.say(1, "anything");
  other.report(1);
  assert.deepEqual([other.texts, asked, other.endings], [["ä", "anything", beatText], [["ä", 2]], []]);
});

test("of several faults in a frame the first check decides, at both ends", async () => {
  const wrong = Buffer.from([0xff]);
  // Two frames sent at 0 and one at 50,000. The second was named, and now it is 60,001.
  const now = ageMs + 1;
  const home = () => {
    const kit = service();
    kit.end.say("a");
    kit.time.set([50_000, 50_000]);
    kit.end.say("b");
    kit.all();
    return kit;
  };
  type Fault = [by: string, check: number, heard: number, make: (key: Uint8Array, number: number) => Uint8Array];
  const toService: Fault[] = [
    ["size", 1, 0, (key, number) => spoiled(frame(key, number, part, 9, filled(sizes.browserFrame + 1)))],
    ["tag", 2, 0, (key, number) => spoiled(frame(key, number, part, 9, wrong))],
    ["kind", 3, 0, (key, number) => frame(key, number, part, 9, wrong)],
    ["seen", 4, 3, (key, number) => frame(key, number, last, 0, wrong)],
    ["seen", 5, 0, (key, number) => frame(key, number, last, 0, wrong)],
    ["age", 6, 0, (key, number) => frame(key, number, last, 1, wrong)],
    ["utf8", 7, 0, (key, number) => frame(key, number, last, 3, wrong)]
  ];
  for (const [by, check, heard, make] of toService) {
    const kit = home();
    if (heard) kit.say(heard, "x");
    kit.time.set([now, now]);
    kit.end.receive(make(transport.service, heard ? 2 : 1));
    assert.deepEqual(kit.endings, [{ by, check }], `service, check ${check}`);
  }
  const toBrowser: Fault[] = [
    ["deadline", 6, 1, (key, number) => spoiled(frame(key, number, 3, 9, full + "x"))],
    ["size", 1, 2, (key, number) => spoiled(frame(key, number, 3, 9, full + "x"))],
    ["tag", 2, 2, (key, number) => spoiled(frame(key, number, 3, 9, wrong))],
    ["kind", 3, 2, (key, number) => frame(key, number, 3, 9, wrong)],
    ["seen", 4, 2, (key, number) => frame(key, number, last, 1, wrong)],
    ["age", 6, 2, (key, number) => frame(key, number, last, 3, wrong)],
    ["utf8", 7, 2, (key, number) => frame(key, number, last, 2, wrong)]
  ];
  for (const [by, check, heard, make] of toBrowser) {
    const page = await browser();
    page.end.say("a");
    await page.idle();
    page.time.set([50_000, 50_000]);
    page.end.say("b");
    await page.idle();
    await page.say(last, heard, "x");
    // Frame 3 leaves while the wall clock stands an hour behind, so it is the one that is old.
    page.time.set([-3_600_000, 50_000]);
    page.end.say("c");
    await page.idle();
    page.time.set([now, now]);
    page.end.receive(make(transport.browser, 3));
    await page.idle();
    assert.deepEqual(page.endings, [{ by, check }], `browser, ${by}`);
  }
});

// --- Times ---

test("the handshake has 10,000 ms at each end, by either clock", async () => {
  const over: Ending[] = [{ by: "handshakeMs" }];
  for (const [clock, at] of alone) for (const [ms, ends] of [[handshakeMs, []], [handshakeMs + 1, over]] as const) {
    const page = await browser({ upTo: "start" });
    page.time.set(at(ms));
    await page.give(hex(shake.messages[1]!.bytes));
    assert.deepEqual([page.endings, page.out.length], [ends, ends.length ? 1 : 2], `browser, ${clock}, ${ms}`);
    for (const upTo of ["start", "second"] as const) {
      const home = service({ upTo });
      home.time.set(at(ms));
      home.end.receive(hex(shake.messages[upTo === "start" ? 0 : 2]!.bytes));
      assert.deepEqual([home.endings, home.arrivals.length], [ends, upTo === "second" && !ends.length ? 1 : 0], `service, ${clock}, ${ms}`);
    }
    // The time that the check of the browser itself takes counts too.
    const slow = service({ upTo: "second", options: { arrived() { slow.time.set(at(ms)); return "accept"; } } });
    slow.end.receive(hex(shake.messages[2]!.bytes));
    assert.deepEqual([slow.endings, slow.end.step()], [ends, !ends.length], `slow answer, ${clock}, ${ms}`);
  }
  // Without another message a timer ends it, and after the handshake it is gone.
  const page = await browser({ upTo: "start" });
  const home = service({ upTo: "second" });
  for (const kit of [page, home]) {
    kit.time.pass(handshakeMs);
    assert.deepEqual(kit.endings, []);
    kit.time.pass(1);
    assert.deepEqual([kit.endings, kit.closes, kit.time.pending], [over, 1, 0]);
  }
  assert.equal(service().time.pending, 0);
});

test("the browser's timer reports after 10 seconds and ends after 60 without a newer seen", async () => {
  const page = await browser();
  page.time.pass(reportMs - 1);
  await page.idle();
  assert.equal(page.left().length, 0);
  page.time.pass(1);
  await page.idle();
  assert.deepEqual(page.left(), [{ seen: 1, text: beatText }]);
  page.time.pass(ageMs - reportMs);
  assert.deepEqual([page.endings, page.end.page], [[], "live"]);
  page.time.pass(1);
  assert.deepEqual([page.endings, page.closes, page.end.page, page.time.pending], [[{ by: "deadline", check: 6 }], 1, null, 0]);

  // A connection whose welcome never comes has the same deadline.
  const silent = await browser({ upTo: "third" });
  silent.time.pass(ageMs);
  assert.deepEqual([silent.endings, silent.end.say("too early")], [[], null]);
  silent.time.pass(1);
  assert.deepEqual(silent.endings, [{ by: "deadline", check: 6 }]);

  // The longer bound ends by itself 60 seconds after the last part.
  const large = await browser();
  await large.say(part, 0, full);
  large.time.pass(5_000);
  await large.say(last, 0, "x");
  large.time.pass(ageMs - 1);
  assert.deepEqual([large.endings, large.end.page], [[], "updating"]);
  large.time.pass(1);
  assert.deepEqual(large.endings, [{ by: "deadline", check: 6 }]);
});

test("a clock that is set forward ends a connection, and one that is set back saves none", async () => {
  const hour = 3_600_000;
  const jumps: [string, At, boolean][] = [
    ["wall forward", [hour, 0], true], ["steady forward", [0, hour], true],
    ["wall back", [-hour, 0], false], ["steady back", [0, -hour], false],
    ["wall back while the other runs", [-hour, ageMs + 1], true], ["steady back while the other runs", [ageMs + 1, -hour], true],
    ["wall without a number", [NaN, 0], true], ["steady without a number", [0, NaN], true]
  ];
  for (const [name, at, ends] of jumps) {
    const page = await browser();
    page.time.set(at);
    page.end.look();
    await page.idle();
    assert.deepEqual(page.endings, ends ? [{ by: "deadline", check: 6 }] : [], `browser, ${name}`);
    const home = service();
    home.time.set(at);
    home.say(1, "x");
    assert.deepEqual([home.endings, home.texts], ends ? [[{ by: "age", check: 6 }], []] : [[], ["x"]], `service, ${name}`);
    const sending = service();
    sending.time.set(at);
    sending.end.say("x");
    assert.equal(sending.end.step(), !ends, `pause, ${name}`);
  }
});

test("a longer bound that was over does not come back with a clock", async () => {
  const page = await browser();
  // The wall clock is set back 5 seconds between the sending and the large message.
  page.time.set([5_000, 0]);
  page.end.say("x");
  await page.idle();
  page.time.set([0, 1_000]);
  await page.say(part, 1, full);
  await page.say(last, 1, "x");
  // By the wall clock the 60 seconds after the last part are over. Then it is put right.
  page.time.set([ageMs, 1_000]);
  page.end.look();
  await page.idle();
  assert.deepEqual([page.endings, page.end.page], [[], "live"]);
  page.time.set([1_000, ageMs + 500]);
  page.end.look();
  assert.deepEqual(page.endings, [{ by: "deadline", check: 6 }]);
});

test("only the clocks that were given are read", async t => {
  const never = () => { throw Error("the real time was read"); };
  t.mock.method(Date, "now", never);
  t.mock.method(performance, "now", never);
  const page = await browser();
  page.end.say("x");
  await page.idle();
  const home = service();
  home.say(1, "x");
  assert.deepEqual([page.endings, home.endings, page.left().length, home.texts], [[], [], 1, ["x"]]);
});

// --- Keys ---

test("an ephemeral key that comes again ends remote access", () => {
  let repeated = 0;
  const home = service({ onRepeatedKey: () => { repeated++; } });
  const other = home.open()!;
  const untouched = home.open()!;
  const sent = home.out.length;
  other.receive(hex(shake.messages[0]!.bytes));
  assert.deepEqual(home.endings, Array(3).fill({ by: "repeatedKey" }));
  assert.deepEqual([home.closes, home.out.length, repeated, home.open(), untouched.ending, home.time.pending],
    [3, sent, 1, null, { by: "repeatedKey" }, 0]);

  // What it prevents: with the same key a recorded connection works a second time.
  const recorded = [hex(shake.messages[0]!.bytes), hex(shake.messages[2]!.bytes)];
  const again = service({ upTo: "start" });
  for (const bytes of recorded) again.end.receive(bytes);
  again.end.step();
  again.say(1, "an old action");
  assert.deepEqual(again.texts, ["an old action"]);
  // With a fresh one it does not get past message 3.
  const fresh = service({ upTo: "start", seams: { ephemeral: undefined } });
  for (const bytes of recorded) fresh.end.receive(bytes);
  assert.deepEqual([fresh.endings, fresh.out.length, fresh.arrivals], [[{ by: "tag", check: "H3" }], 1, []]);
});

test("the service remembers its last 4,096 ephemeral keys", () => {
  for (const [others, found] of [[rememberedKeys - 1, true], [rememberedKeys, false]] as const) {
    const first = privateKeyOf(hex(shake.scalars.serviceEphemeral));
    let made = 0;
    let repeated = false;
    const make = (): KeyObject => made++ % (others + 1) ? generateKeyPairSync("x25519").privateKey : first;
    const home = service({ upTo: "start", seams: { ephemeral: make }, onRepeatedKey: () => { repeated = true; } });
    home.end.cut();
    for (let i = 0; i < others + 2; i++) {
      const end = home.open()!;
      end.receive(hex(shake.messages[0]!.bytes));
      end.cut();
    }
    assert.equal(made, others + 2);
    assert.equal(repeated, found);
  }
});

test("each connection makes its own ephemeral key, and only when it is needed", async () => {
  let made = 0;
  const home = service({ upTo: "start", seams: { ephemeral: () => { made++; return generateKeyPairSync("x25519").privateKey; } } });
  assert.equal(made, 0);
  home.end.receive(spoiled(hex(shake.messages[0]!.bytes)));
  assert.equal(made, 0, "not for a message that fails");
  home.open()!.receive(hex(shake.messages[0]!.bytes));
  assert.equal(made, 1);
  const { subtle } = webCrypto(undefined, "");
  const pages = [await browser({ upTo: "start", seams: { subtle } }), await browser({ upTo: "start", seams: { subtle } })];
  while (pages.some(page => !page.out.length)) await new Promise(done => { setImmediate(done); });
  assert.notEqual(shown(pages[0]!.out[0]!), shown(pages[1]!.out[0]!));
});

test("no key can be taken out of the browser's end, and none shows in an end or an error", async () => {
  const given = await browserKeys();
  const pair = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]) as CryptoKeyPair;
  await assert.rejects(browser({ options: { keys: { ...given, privateKey: pair.privateKey } } }), TypeError);

  const { subtle } = webCrypto(undefined, "");
  const kept: boolean[] = [];
  const watched = new Proxy(subtle, { get: (target, name) => (...args: unknown[]) => {
    if (name === "importKey") kept.push(args[3] as boolean);
    if (name === "generateKey") kept.push(args[1] as boolean);
    return (Reflect.get(target, name) as (...given: unknown[]) => unknown)(...args);
  } });
  const seen = await browser({ upTo: "start", seams: { subtle: new Proxy(watched, { get: (target, name) =>
    name === "generateKey" ? (...args: unknown[]) => { kept.push(args[1] as boolean); return keyPair(shake.scalars.browserEphemeral, "browserEphemeral"); }
      : Reflect.get(target, name) }) } });
  while (!seen.out.length) await new Promise(done => { setImmediate(done); });
  seen.end.receive(hex(shake.messages[1]!.bytes));
  while (seen.out.length < 2) await new Promise(done => { setImmediate(done); });
  assert.ok(kept.length > 10 && kept.every(extractable => extractable === false));

  const page = await browser();
  const home = service();
  const secrets = [...Object.values(shake.scalars), shake.transport.toService, shake.transport.toBrowser];
  await page.give(spoiled(page.make(last, 0, "the view")));
  home.end.receive(spoiled(frame(transport.service, 1, last, 1, "an action")));
  const text = inspect([page.end, home.end, home.ends, page.endings, home.endings], { depth: 20, showHidden: true, maxArrayLength: null });
  for (const secret of secrets) for (const form of ["hex", "base64", "base64url"] as const) {
    assert.ok(!text.replaceAll(" ", "").includes(Buffer.from(secret, "hex").toString(form)));
  }
  assert.doesNotMatch(text, /the view|an action/);
  assert.deepEqual([page.endings, home.endings], [[{ by: "tag", check: 2 }], [{ by: "tag", check: 2 }]]);
  assert.throws(() => privateKeyOf(new Uint8Array(31).fill(7)), error => error instanceof TypeError && !/07|7,/.test(inspect(error)));
});

test("one changed byte anywhere in a handshake message ends the connection", async () => {
  for (const [i, message] of shake.messages.entries()) for (let at = 0; at < message.bytes.length / 2; at++) {
    const bytes = hex(message.bytes);
    bytes[at]! ^= 0x40;
    const to = i === 1 ? await browser({ upTo: "start" }) : service({ upTo: i ? "second" : "start" });
    to.end.receive(bytes);
    if ("idle" in to) await to.idle();
    assert.equal(to.endings.length, 1, `message ${i + 1}, byte ${at}`);
    if ("arrivals" in to) assert.equal(to.arrivals.length, 0);
  }
});

// --- Beginning and ending ---

test("only the answer accept lets a browser in, and the welcome is always first", async () => {
  const failing = Promise.reject(Error("later"));
  const answers: (() => unknown)[] = [() => "refuse", () => true, () => undefined, () => Promise.resolve("accept"), () => failing,
    () => { throw Error("no list"); }];
  for (const answer of answers) {
    const home = service({ options: { arrived: () => answer() as "accept" } });
    assert.deepEqual([home.endings, home.out.length, home.closes, home.ready], [[{ by: "unknown", check: "H4" }], 1, 1, 0]);
  }
  await new Promise(done => { setImmediate(done); });

  const home = service({ upTo: "second", options: { arrived() {
    assert.equal(home.end.say("account"), true);
    assert.equal(home.end.step(), false);
    return "accept";
  } } });
  assert.equal(home.end.say("too early"), false);
  home.end.receive(hex(shake.messages[2]!.bytes));
  assert.equal(home.ready, 1);
  home.all();
  assert.deepEqual(home.left().map(item => [item.kind, item.seen, item.body.toString()]), [[welcome, 0, ""], [last, 0, "account"]]);
});

test("the owner of the line is told when a frame can leave", () => {
  const home = service();
  const before = home.ready;
  for (let i = 0; i < 5; i++) home.end.say(full);
  home.all();
  assert.deepEqual([home.out.length, home.end.waiting, home.ready], [5, 2 * sizes.partBytes, before + 5]);
  home.say(1, "an action");
  assert.equal(home.ready, before + 6);
  home.say(1, "another");
  assert.equal(home.ready, before + 6, "nothing new was reported");
  home.report(4);
  home.all();
  assert.deepEqual([home.ready, home.end.waiting, home.end.opened, home.endings], [before + 7, 0, 3, []]);
});

test("a message can be taken back until it is sealed", async () => {
  let go = () => {};
  const page = await browser({ seal: call => call ? undefined : new Promise<void>(done => { go = done; }) });
  const [first, second, third] = ["first", "second", "third"].map(text => page.end.say(text)!);
  assert.deepEqual([first!.drop(), second!.drop(), second!.drop(), second!.number], [false, true, false, null]);
  go();
  await page.idle();
  assert.deepEqual([page.left().map(item => item.text), first!.number, third!.number], [["first", "third"], 1, 2]);
  await page.say(last, 1, "x");
  assert.equal(page.end.heard, 1);
});

test("a goodbye leaves sealed after everything before it, and the browser knows its reason", async () => {
  for (const reason of byeReasons) {
    const home = service();
    home.end.say("before");
    home.end.goodbye(reason);
    assert.equal(home.end.say("after"), false);
    home.all();
    assert.deepEqual(home.left().map(item => item.body.toString()), ["", "before", bye(reason)]);
    assert.deepEqual([home.endings, home.closes], [[{ by: "bye", reason }], 1]);
    const page = await browser();
    await page.say(last, 0, bye(reason));
    assert.deepEqual([page.endings, page.texts, page.out.length], [[{ by: "bye", reason }], [], 2]);
  }
  // A socket that closes is no goodbye.
  const page = await browser();
  page.end.closed();
  const home = service();
  home.end.closed();
  for (const kit of [page, home]) assert.deepEqual([kit.endings, kit.closes], [[{ by: "closed" }], 0]);
  // Before the welcome there is nothing to seal it with.
  const early = service({ upTo: "second" });
  early.end.goodbye("shutdown");
  assert.deepEqual([early.endings, early.out.length], [[{ by: "bye", reason: "shutdown" }], 1]);
  const done = service();
  done.end.say("before");
  done.end.finish();
  done.all();
  assert.deepEqual([done.endings, done.out.length], [[{ by: "own" }], 3]);
  const stopped = service();
  stopped.ends.stop();
  assert.deepEqual([stopped.endings, stopped.open()], [[{ by: "own" }], null]);
});

test("an end that is over does nothing more", async () => {
  const page = await browser();
  page.end.say("x");
  await page.give(spoiled(page.make(last, 0, "x")), page.make(last, 0, "x"));
  const home = service();
  home.end.say("waits");
  home.end.receive(spoiled(home.make(1, "x")));
  home.say(1, "x");
  home.end.goodbye("off");
  home.end.finish();
  for (const kit of [page, home]) kit.end.closed();
  page.end.look();
  page.end.leave();
  home.end.cut();
  assert.deepEqual([home.end.step(), home.end.waiting, home.end.say("x"), page.end.say("x")], [false, 0, false, null]);
  for (const kit of [page, home]) {
    assert.deepEqual([kit.endings, kit.end.ending, kit.closes, kit.texts, kit.time.pending],
      [[{ by: "tag", check: 2 }], { by: "tag", check: 2 }, 1, [], 0]);
  }
  assert.equal(home.out.length, 2);
});

test("a socket or a receiver that throws ends the connection with a name and no text", async () => {
  const gone = () => { throw Error("secret text"); };
  const page = await browser({ upTo: "start", options: { socket: { send: gone, close: gone } } });
  const home = service({ upTo: "second", options: { socket: { send: gone, close: gone } } });
  assert.deepEqual([page.endings, home.endings], [[{ by: "send" }], [{ by: "send" }]]);
  const reading = await browser({ options: { onText: gone } });
  await reading.say(last, 0, "x");
  const taking = service({ options: { onText: gone } });
  taking.say(1, "x");
  for (const kit of [reading, taking]) assert.deepEqual([kit.endings, kit.closes], [[{ by: "failed" }], 1]);
});

test("every reason in the shared list was brought about by some test here", () => {
  // Those of the sizes and rules come in the vectors too.
  const others = new Set(["length", "zero", "messageBytes", "beats"]);
  assert.deepEqual(endedBy.filter(by => !reached.has(by) && !others.has(by)), []);
});

// --- Where the code may be used ---

test("the two ends import nothing else of the product, and nothing imports them yet", () => {
  const browserEnd = ["seal.ts", "channel.ts"].map(name => join("dashboard", "src", "live", "remote", name));
  const serviceEnd = ["seal.ts", "channel.ts"].map(name => join("src", "dashboard", "remote", name));
  const shared = ["channel.ts", "ends.ts"].map(name => join("dashboard", "src", "live", "contracts", name));
  const files = ["src", join("dashboard", "src")].flatMap(folder => readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter(file => /\.[cm]?[jt]sx?$/.test(file)).map(file => join(folder, file)));
  assert.ok(files.length > 100);
  // Every text in quotes that could be a module, so also one in import() or require().
  const modules = (file: string) => [...readFileSync(file, "utf8").matchAll(/["'`](\.{1,2}\/[^"'`\s]*|node:[^"'`\s]*)["'`]/g)]
    .map(([, name]) => name!.startsWith("node:") ? name! : join(dirname(file), name!).replace(/\.js$/, "").replace(/(\.ts)?$/, ".ts"));
  for (const file of files) {
    const own = browserEnd.includes(file) ? browserEnd : serviceEnd.includes(file) ? serviceEnd : [];
    const used = modules(file);
    if (own.length) {
      const allowed = [...own, ...shared, ...(own === serviceEnd ? ["node:crypto"] : [])];
      assert.deepEqual(used.filter(name => !allowed.includes(name)), [], file);
      const code = readFileSync(file, "utf8");
      assert.doesNotMatch(code, /\bDate\b|\bperformance\b|\bset(Timeout|Interval|Immediate)\b|\bconsole\b|\bprocess\b|Math\.random/, file);
      // Every package import too: only what is named above.
      assert.doesNotMatch(code, /from "(?!\.|node:crypto")/, file);
    } else if (!/remote.*\.test\.ts$/.test(file)) {
      assert.deepEqual(used.filter(name => [...browserEnd, ...serviceEnd].includes(name)), [], file);
      assert.doesNotMatch(readFileSync(file, "utf8"), /BrowserSeams|ServiceSeams/, file);
    }
  }
});
