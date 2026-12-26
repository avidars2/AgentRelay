// #48, step 2. What the vectors do not show about both ends of the sealed channel: order
// of sealing, repeated keys, times, sizes, and how a connection ends. docs/ar11/channel.md
// is the reference. Nothing here starts a program or opens a socket.
import assert from "node:assert/strict";
import { createPublicKey, createSecretKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  ageMs, beatText, byeReasons, earlyTexts, handshakeMs, kinds, largeAgeMs, lastFrame, pauseMs, rememberedKeys, reportMs, sizes
} from "../dashboard/src/live/contracts/channel.js";
import { endedBy, type Ending } from "../dashboard/src/live/contracts/ends.js";
import { openBrowserEnd } from "../dashboard/src/live/remote/channel.js";
import { createInitiator, openFrame as openInBrowser, sealFrame as sealInBrowser } from "../dashboard/src/live/remote/seal.js";
import { createServiceEnds } from "../src/dashboard/remote/channel.js";
import { createResponder, openFrame, privateKeyOf, sealFrame } from "../src/dashboard/remote/seal.js";
import {
  browser, browserKeys, collected, filled, frame, hex, keyPair, reached, service, shake, shown, spoiled, transport, webCrypto, type At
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

test("empty and tiny messages count as the smallest frame, and only 9,216 may wait", async () => {
  // Room for one more of 21 bytes beside 36 full frames, and not for two.
  for (const [size, more, ended] of [[0, 1, false], [0, 2, true], [1, 2, true], [21, 1, false]] as const) {
    const page = await browser();
    for (let i = 0; i < 36; i++) page.end.receive(page.make(last, 0, full));
    for (let i = 0; i < more; i++) page.end.receive(new Uint8Array(size));
    // Not over yet, when it only waits to be opened.
    assert.deepEqual(page.endings, ended ? [{ by: "unopenedBytes" }] : [], `${more} of ${size}`);
  }
  for (const [count, ended] of [[9_216, false], [9_217, true]] as const) for (const size of [0, 21]) {
    const page = await browser();
    for (let i = 0; i < count; i++) page.end.receive(new ArrayBuffer(size));
    assert.deepEqual(page.endings, ended ? [{ by: "unopenedBytes" }] : [], `${count} of ${size}`);
    await page.idle();
    // Opened after all, the first of them is a bad frame.
    if (!ended) assert.deepEqual(page.endings.map(ending => ending.check), [size ? 2 : 1]);
  }
  // Good ones give their place back.
  const page = await browser();
  for (let round = 0; round < 2; round++) await page.give(...Array.from({ length: 5_000 }, () => page.make(last, 0, "x")));
  assert.deepEqual([page.endings, page.texts.length], [[], 10_000]);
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
  // At the service before open() returns, so without a message.
  const home = service({ upTo: "start", options: { extensions } });
  assert.deepEqual([home.endings, home.out.length, home.closes, home.time.pending], [[{ by: "extension" }], 0, 1, 0]);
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

test("before the door has started 32 texts may come, and only an action may be large", () => {
  const { most, bodyBytes } = earlyTexts;
  for (const count of [most, most + 1]) {
    const home = service();
    for (let i = 0; i < count; i++) {
      // Beats are not counted.
      if (i < 5) home.report(1);
      home.say(1, "{}");
    }
    assert.deepEqual([home.texts.length, home.endings], [most, count > most ? [{ by: "early", check: 7 }] : []]);
  }
  const sized = (type: string, bytes: number) => {
    const empty = JSON.stringify({ type, body: "" });
    return JSON.stringify({ type, body: "x".repeat(bytes - empty.length) });
  };
  // The word alone makes no action. It has to be the type of the whole text.
  const body = "x".repeat(bodyBytes);
  const only = [{ type: "prove", kind: "intent", body }, { type: "prove", inner: { type: "intent" }, body }, [{ type: "intent", body }]]
    .map(value => [JSON.stringify(value), false] as const);
  for (const [text, passes] of [...only, [`{"type":"intent","body":"${body}`, false], [`{ "type" : "intent", "body": "${body}" }`, true],
    [sized("prove", bodyBytes), true], [sized("prove", bodyBytes + 1), false], ["x".repeat(bodyBytes + 1), false],
    [sized("intent", bodyBytes + 1), true], [sized("intent", sizes.requestBytes), true]] as const) {
    const home = service();
    home.say(1, text);
    assert.deepEqual([home.texts.length, home.endings], passes ? [1, []] : [0, [{ by: "early", check: 7 }]]);
  }
  const free = service();
  free.end.doorStarted();
  for (let i = 0; i < 2 * most; i++) free.say(1, "x".repeat(bodyBytes + 1));
  assert.deepEqual([free.texts.length, free.endings], [2 * most, []]);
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
    // The clock jumps after the look at the arrival of message 3, so while it is computed.
    // Its browser is then not asked about, because the answer would give it a place.
    const late = service({ upTo: "second" });
    const { clocks } = late.time;
    const { wall } = clocks;
    let looks = 0;
    clocks.wall = () => {
      if (++looks === 2) late.time.set(at(ms));
      return wall();
    };
    late.end.receive(hex(shake.messages[2]!.bytes));
    assert.deepEqual([late.endings, late.arrivals.length], [ends, ends.length ? 0 : 1], `slow message 3, ${clock}, ${ms}`);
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

test("a deadline that passes while a frame is opened or sealed ends the connection", async () => {
  let slow = false;
  const page = await browser({ answer({ time }, { name }) { if (slow && name === "decrypt") time.set([ageMs + 1, ageMs + 1]); } });
  page.time.set([50_000, 50_000]);
  page.end.say("x");
  await page.idle();
  slow = true;
  // It names a new frame, so by its own age it would pass and move the deadline.
  await page.say(last, 1, "a view");
  assert.deepEqual([page.endings, page.texts], [[{ by: "deadline", check: 6 }], []]);

  const sending = await browser({ seal: () => { sending.time.set([ageMs + 1, ageMs + 1]); } });
  sending.end.say("x");
  await sending.idle();
  assert.deepEqual([sending.endings, sending.out.length], [[{ by: "deadline", check: 6 }], 2]);
});

test("the page calls itself neither live nor updating once its bound is over", async () => {
  // Nobody calls look() and no timer has fired.
  const page = await browser();
  page.time.set([ageMs, 0]);
  assert.equal(page.end.page, "live");
  page.time.set([ageMs + 1, 0]);
  assert.deepEqual([page.end.page, page.endings], [null, []]);
  // Nothing is taken over then either.
  assert.equal(page.end.say("too late"), null);
  assert.deepEqual([page.endings, page.joined], [[{ by: "deadline", check: 6 }], []]);
  const large = await browser();
  await large.say(part, 0, full);
  large.time.set([0, ageMs + 1]);
  assert.equal(large.end.page, "updating");
  large.time.set([0, largeAgeMs]);
  assert.equal(large.end.page, "updating");
  large.time.set([0, largeAgeMs + 1]);
  assert.equal(large.end.page, null);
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

test("no key can be taken out of the browser's end", async () => {
  const given = await browserKeys();
  const pair = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]) as CryptoKeyPair;
  await assert.rejects(browser({ options: { keys: { ...given, privateKey: pair.privateKey } } }), /extractable/);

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

  // An error on the way in names no byte of the key. All that hangs on it is looked at, but for the
  // stack: that has the message again and the path of this folder, which may have a 07 of its own.
  const own = (error: object) => Object.fromEntries(Object.getOwnPropertyNames(error)
    .filter(key => key !== "stack").map(key => [key, Reflect.get(error, key) as unknown]));
  assert.throws(() => privateKeyOf(new Uint8Array(31).fill(7)), error => error instanceof TypeError && !/07|7,/.test(inspect(own(error))));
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

// What the browser's end held as bytes and must not keep: what it gave to Web Crypto as a
// key or as the input of an HMAC, and the results that are secret.
type Seen = { name: string; args: unknown[]; result: unknown };
function secretsOf({ name, args, result }: Seen): Uint8Array[] {
  if (name === "importKey") return (args[2] as { name?: string }).name === "X25519" ? [] : [args[1] as Uint8Array];
  if (name === "sign") return [args[2] as Uint8Array, new Uint8Array(result as ArrayBuffer)];
  return name === "deriveBits" ? [new Uint8Array(result as ArrayBuffer)] : [];
}
const stillFull = (list: Uint8Array[]) => list.filter(bytes => bytes.some(byte => byte !== 0)).length;

test("the browser's end overwrites its own buffers with secrets, also when a handshake stops", async () => {
  const kept: Uint8Array[] = [];
  let operations = 0;
  let real = 0;
  await browser({ upTo: "third", answer(_page, operation) {
    operations++;
    const found = secretsOf(operation);
    real += stillFull(found);
    kept.push(...found);
  } });
  assert.ok(real > 25, "they were seen while they were in use");
  assert.equal(stillFull(kept), 0);
  assert.ok(operations > 30);

  const over: Record<string, Ending> = { leave: { by: "own" }, time: { by: "handshakeMs" }, fault: { by: "failed" } };
  for (const how of Object.keys(over)) for (let at = 0; at < operations; at++) {
    const list: Uint8Array[] = [];
    let sent = -1;
    const page = await browser({ upTo: "third", answer({ end, time, out }, operation) {
      // The end never gets the result of an operation that fails.
      const failing = how === "fault" && operation.call === at;
      list.push(...secretsOf(operation).slice(0, failing ? operation.name === "deriveBits" ? 0 : 1 : undefined));
      if (operation.call !== at) return;
      sent = out.length;
      if (how === "leave") end.leave();
      if (how === "time") time.set([0, handshakeMs + 1]);
      if (how === "fault") throw Error("Web Crypto is gone");
    } });
    // Neither message 1 nor message 3 leaves after that.
    assert.deepEqual([page.out.length, stillFull(list)], [sent, 0], `${how} during operation ${at}`);
    if (how !== "fault") assert.deepEqual(page.endings, [over[how]], `${how} during operation ${at}`);
    else assert.equal(page.endings.length, 1);
  }
  const list: Uint8Array[] = [];
  const page = await browser({ upTo: "start", answer: (_page, operation) => { list.push(...secretsOf(operation)); } });
  await page.give(spoiled(hex(shake.messages[1]!.bytes)));
  assert.deepEqual([page.endings, stillFull(list)], [[{ by: "tag", check: "H3" }], 0]);
});

test("an end that is over before it began asks nothing of Web Crypto", async () => {
  for (const [late, extensions, ending] of [[false, "", { by: "own" }], [true, "", { by: "handshakeMs" }], [false, "x", { by: "extension" }]] as const) {
    let operations = 0;
    const { subtle, idle } = webCrypto(undefined, undefined, () => { operations++; });
    let ms = 0;
    let given: Ending | null = null;
    const end = openBrowserEnd({ keys: await browserKeys(), servicePublic: hex(shake.points.serviceStatic), workspace: hex(shake.workspace),
      clocks: { wall: () => ms, steady: () => ms }, timers: { set: () => 0, clear() {} }, socket: { send() {}, close() {} }, extensions,
      onOpen() {}, onText() {}, onEnd(why) { given = why; } }, { subtle });
    if (late) ms = handshakeMs + 1;
    else if (!extensions) end.leave();
    await idle();
    assert.deepEqual([operations, given], [0, ending]);
  }
});

test("the handshake code runs once and in order, with keys of the right kind", async () => {
  const bytes = shake.messages.map(message => hex(message.bytes));
  const prologue = hex(shake.prologue);
  const servicePublic = hex(shake.points.serviceStatic);
  const keys = await browserKeys();
  const { subtle } = webCrypto();
  const make = () => createInitiator({ subtle, prologue, servicePublic, keys });
  const order = /once and in order/;
  const one = make();
  await assert.rejects(one.second(bytes[1]!), order);
  await assert.rejects(one.third(), order);
  await one.first();
  await assert.rejects(one.first(), order);
  await assert.rejects(one.third(), order);
  await one.second(bytes[1]!);
  await assert.rejects(one.second(bytes[1]!), order);
  assert.equal(shown((await one.third()).message), shake.messages[2]!.bytes);
  await assert.rejects(one.third(), order);
  const dropped = make();
  dropped.drop();
  await assert.rejects(dropped.first(), order);

  const key = privateKeyOf(hex(shake.scalars.serviceStatic));
  const fresh = privateKeyOf(hex(shake.scalars.serviceEphemeral));
  const two = createResponder({ prologue, key });
  assert.throws(() => two.second(fresh), order);
  assert.throws(() => two.third(bytes[2]!), order);
  two.first(bytes[0]!);
  assert.throws(() => two.first(bytes[0]!), order);
  assert.throws(() => two.third(bytes[2]!), order);
  two.second(fresh);
  assert.throws(() => two.second(fresh), order);
  assert.equal(shown(two.third(bytes[2]!).hash), shake.handshakeHash);
  assert.throws(() => two.third(bytes[2]!), order);

  const ed = await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]) as CryptoKeyPair;
  const other = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]) as CryptoKeyPair;
  const open = await crypto.subtle.importKey("raw", keys.publicKey, { name: "X25519" }, false, []);
  const der = Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), hex(shake.scalars.browserStatic)]);
  const wrongUse = await crypto.subtle.importKey("pkcs8", der, { name: "X25519" }, false, ["deriveKey"]);
  for (const privateKey of [ed.privateKey, other.privateKey, open, wrongUse]) {
    await assert.rejects(browser({ options: { keys: { ...keys, privateKey } } }), /private X25519 key/);
  }
  const short = new Uint8Array(31);
  await assert.rejects(browser({ options: { keys: { ...keys, publicKey: short } } }), /32 bytes/);
  await assert.rejects(browser({ options: { servicePublic: short } }), /32 bytes/);
  await assert.rejects(browser({ options: { workspace: short } }), /32 bytes/);
  const { clocks, timers } = service().time;
  const ends = (given: { key?: KeyObject; workspace?: Uint8Array }) => () =>
    createServiceEnds({ key, workspace: hex(shake.workspace), clocks, timers, onRepeatedKey() {}, ...given });
  assert.throws(ends({ key: createPublicKey(key) }), /private X25519 key/);
  assert.throws(ends({ key: generateKeyPairSync("ed25519").privateKey }), /private X25519 key/);
  assert.throws(ends({ workspace: short }), /32 bytes/);
});

test("no frame is sealed or opened under a number that does not exist", async () => {
  const raw = new Uint8Array(32).fill(1);
  const forBrowser = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  const forService = createSecretKey(raw);
  const plain = new Uint8Array(5);
  for (const number of [0, -1, 1.5, NaN, Infinity, lastFrame + 1, 2 ** 32 + 1]) {
    await assert.rejects(sealInBrowser(crypto.subtle, forBrowser, number, plain), RangeError);
    await assert.rejects(openInBrowser(crypto.subtle, forBrowser, number, new Uint8Array(21)), RangeError);
    assert.throws(() => sealFrame(forService, number, plain), RangeError);
    assert.throws(() => openFrame(forService, number, new Uint8Array(21)), RangeError);
  }
  for (const number of [1, lastFrame]) {
    const bytes = await sealInBrowser(crypto.subtle, forBrowser, number, plain);
    assert.deepEqual([shown(sealFrame(forService, number, plain)), shown(openFrame(forService, number, bytes)!)], [shown(bytes), shown(plain)]);
  }
  // No room for a tag.
  for (const length of [0, 1, 15]) {
    assert.equal(openFrame(forService, 1, new Uint8Array(length)), null);
    assert.equal(await openInBrowser(crypto.subtle, forBrowser, 1, new Uint8Array(length)), null);
  }
});

test("handshake messages that come twice or out of order end the connection", async () => {
  const [one, two, three] = shake.messages.map(message => hex(message.bytes));
  const page = await browser({ upTo: "start" });
  await page.give(two, two);
  // The second one is looked at as a frame.
  assert.deepEqual([page.endings, page.out.length], [[{ by: "tag", check: 2 }], 2]);
  for (const [upTo, message, check] of [["start", three, "H1"], ["second", one, "H1"], ["third", three, 2]] as const) {
    const home = service({ upTo });
    home.end.receive(message!);
    assert.deepEqual(home.endings.map(ending => ending.check), [check]);
  }
});

// --- Memory ---

test("an end that is over holds no key, no content and no place", async () => {
  const refs: WeakRef<object>[] = [];
  const page = await browser({ answer(_page, { name, args, result }) {
    if (name === "importKey" && args[2] === "AES-GCM") refs.push(new WeakRef(result as object));
    // Frames alone. A part of a message that is not complete stays until then.
    if (name === "decrypt" && !(args[0] as AesGcmParams).additionalData) refs.push(new WeakRef(result as object));
  } });
  await page.say(part, 0, full);
  await collected();
  const held = () => refs.filter(ref => ref.deref()).length;
  assert.equal(held(), 3, "two keys and one part");
  page.end.leave();
  await collected();
  assert.deepEqual([held(), page.end.ending], [0, { by: "own" }]);

  const { ends, time } = service();
  const used: WeakRef<KeyObject>[] = [];
  const connections: WeakRef<object>[] = [];
  const home = service({ seams: { seal: (key, ...rest) => { used.push(new WeakRef(key)); return sealFrame(key, ...rest); } } });
  await collected();
  assert.ok(used[0]!.deref());
  home.end.cut();
  await collected();
  assert.equal(used[0]!.deref(), undefined);
  // The owner forgets them, and so must the service.
  (() => {
    for (let i = 0; i < 20; i++) {
      const connection = { socket: { send() {}, close() {} }, extensions: "", arrived: () => "refuse" as const, onText() {}, onReady() {}, onEnd() {} };
      connections.push(new WeakRef(connection));
      ends.open(connection)!.closed();
    }
  })();
  await collected();
  assert.deepEqual([connections.filter(ref => ref.deref()).length, time.pending], [0, 0]);
});

test("the times of frames that were named are forgotten", async () => {
  const heap = async () => { await collected(); return process.memoryUsage().heapUsed; };
  const count = 20_000;
  const page = await browser({ seams: { joined() {} } });
  for (let i = 0; i < count; i++) page.end.say("x");
  await page.idle();
  const before = await heap();
  await page.say(last, count, "x");
  assert.ok(before - await heap() > count * 50, "the browser lets go of them");
  assert.deepEqual([page.endings, page.end.heard], [[], count]);

  const home = service({ options: { socket: { send() {}, close() {} } } });
  let seen = 1;
  const round = () => {
    for (let i = 0; i < 1_000; i++) home.end.say("x");
    home.all();
    seen += 1_000;
    home.end.doorStarted();
    home.say(seen, "x");
  };
  round();
  const start = await heap();
  for (let i = 0; i < 20; i++) round();
  assert.ok(await heap() - start < count * 50, "the service keeps none");
  assert.deepEqual(home.endings, []);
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
  // Also when the socket closes before the browser has opened it, and with more than one frame before it.
  const late = await browser();
  late.end.receive(late.make(last, 0, "before").buffer);
  late.end.receive(late.make(last, 0, bye("tabs")).buffer);
  late.end.closed();
  // What comes after the close, and a second close, change nothing.
  late.end.receive(spoiled(late.make(last, 0, "after")).buffer);
  late.end.closed();
  assert.deepEqual([late.endings, late.end.say("x")], [[], null]);
  await late.idle();
  assert.deepEqual([late.texts, late.endings, late.closes, late.out.length], [["before"], [{ by: "bye", reason: "tabs" }], 0, 2]);
  // Neither the answer to a beat nor a frame that is being sealed leaves after the close.
  let go = () => {};
  const busy = await browser({ seal: () => new Promise<void>(done => { go = done; }) });
  busy.end.say("sealing");
  busy.end.say("waits");
  busy.end.receive(busy.make(last, 0, beatText).buffer);
  busy.end.receive(busy.make(last, 0, bye("busy")).buffer);
  busy.end.closed();
  go();
  await busy.idle();
  assert.deepEqual([busy.endings, busy.out.length], [[{ by: "bye", reason: "busy" }], 2]);
  // Nor does the third message of a handshake.
  const shaking = await browser({ upTo: "start" });
  shaking.end.receive(hex(shake.messages[1]!.bytes).buffer);
  shaking.end.closed();
  await shaking.idle();
  assert.deepEqual([shaking.endings, shaking.out.length], [[{ by: "closed" }], 1]);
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

test("no text of the browser is delivered after goodbye() or finish(), and its reports still count", () => {
  for (const close of ["goodbye", "finish"] as const) for (const door of [true, false]) {
    let asked = 0;
    const home = service({ options: { early: () => { asked++; return true; } } });
    if (door) home.end.doorStarted();
    for (let i = 0; i < 5; i++) home.end.say(full);
    home.all();
    if (close === "goodbye") home.end.goodbye("revoked");
    else home.end.finish();
    for (let i = 0; i < 5; i++) home.say(1, "an action");
    assert.deepEqual([home.texts, asked, home.endings, home.end.opened], [[], 0, [], 5]);
    // The owner of the line hears that there is room again. Nothing else would send the rest.
    const { ready } = home;
    home.report(4);
    assert.equal(home.ready, ready + 1);
    home.all();
    assert.deepEqual([home.endings, home.end.waiting], [[close === "goodbye" ? { by: "bye", reason: "revoked" } : { by: "own" }], 0]);
  }
  // early() itself decides to close, and allows the text all the same.
  for (const close of ["goodbye", "finish"] as const) {
    const home = service({ options: { early() {
      if (close === "goodbye") home.end.goodbye("revoked");
      else home.end.finish();
      return true;
    } } });
    home.end.say("before");
    home.say(1, "an action");
    assert.deepEqual([home.texts, home.endings], [[], []], close);
    home.all();
    assert.deepEqual([home.texts, home.endings], [[], [close === "goodbye" ? { by: "bye", reason: "revoked" } : { by: "own" }]], close);
  }
  // The first reason stays.
  const home = service();
  home.end.goodbye("revoked");
  home.end.goodbye("idle");
  home.end.finish();
  home.all();
  assert.deepEqual([home.endings, home.out.length], [[{ by: "bye", reason: "revoked" }], 3]);
});

test("a goodbye that is the last frame ends as a goodbye at both ends", async () => {
  const home = service({ upTo: "third", seams: { numbers: { sent: lastFrame - 1, opened: 5, heard: lastFrame - 1 } } });
  home.end.goodbye("off");
  home.all();
  const page = await browser({ upTo: "third", seams: { numbers: { sent: 5, opened: lastFrame - 1, heard: 5 } } });
  await page.give(home.out[1]);
  for (const kit of [home, page]) assert.deepEqual([kit.endings, kit.closes], [[{ by: "bye", reason: "off" }], 1]);
});

test("a callback may end the connection, and nothing goes on after it", async () => {
  const cutThenAccept = service({ upTo: "second", options: { arrived() { cutThenAccept.end.cut(); return "accept"; } } });
  cutThenAccept.end.receive(hex(shake.messages[2]!.bytes));
  assert.deepEqual([cutThenAccept.endings, cutThenAccept.closes, cutThenAccept.end.step(), cutThenAccept.end.say("x"), cutThenAccept.ready],
    [[{ by: "own" }], 1, false, false, 0]);
  const cutThenAllow = service({ options: { early() { cutThenAllow.end.cut(); return true; } } });
  cutThenAllow.say(1, "x");
  assert.deepEqual([cutThenAllow.texts, cutThenAllow.endings], [[], [{ by: "own" }]]);
  const saysThenRefuses = service({ upTo: "second", options: { arrived() { saysThenRefuses.end.say("account"); return "refuse"; } } });
  saysThenRefuses.end.receive(hex(shake.messages[2]!.bytes));
  assert.deepEqual([saysThenRefuses.endings, saysThenRefuses.end.step(), saysThenRefuses.out.length], [[{ by: "unknown", check: "H4" }], false, 1]);

  const opening = await browser({ upTo: "third", options: { onOpen() { opening.end.say("at once"); } } });
  await opening.say(welcome, 0);
  assert.deepEqual(opening.left(), [{ seen: 1, text: "at once" }]);
  const leaving = await browser({ options: { onText(text) { leaving.texts.push(text); leaving.end.leave(); } } });
  await leaving.give(leaving.make(last, 0, "one"), leaving.make(last, 0, "two"));
  assert.deepEqual([leaving.texts, leaving.endings, leaving.out.length], [["one"], [{ by: "own" }], 2]);
  // Bytes that lie in a larger buffer.
  const inside = (bytes: Uint8Array) => new Uint8Array([9, 9, 9, ...bytes, 9]).subarray(3, 3 + bytes.length);
  const [page, home] = [await browser(), service()];
  await page.give(inside(page.make(last, 0, "x")));
  home.end.receive(inside(home.make(1, "x")));
  assert.deepEqual([page.texts, home.texts], [["x"], ["x"]]);
});

test("an end is wholly over before onEnd is called, and what that throws goes nowhere", async () => {
  const seen: unknown[] = [];
  const gone = () => { throw Error("the owner failed"); };
  const page = await browser({ options: { onEnd() {
    seen.push([page.end.ending?.by, page.end.say("x"), page.end.page, page.closes, page.time.pending]);
    page.end.leave();
    gone();
  } } });
  const home = service({ options: { onEnd() {
    seen.push([home.end.ending?.by, home.end.say("x"), home.end.waiting, home.closes, home.time.pending]);
    home.end.cut();
    gone();
  } } });
  home.end.say("waits");
  await page.give(spoiled(page.make(last, 0, "x")));
  home.end.receive(spoiled(home.make(1, "x")));
  assert.deepEqual(seen, [["tag", null, null, 1, 0], ["tag", false, 0, 1, 0]]);
  // Out of a timer, out of the other calls, and for the others after a repeated key.
  const waiting = service({ upTo: "second", options: { onEnd: gone } });
  waiting.time.pass(handshakeMs + 1);
  assert.deepEqual(waiting.end.ending, { by: "handshakeMs" });
  const late = await browser({ options: { onEnd: gone } });
  late.time.pass(ageMs + 1);
  assert.deepEqual(late.end.ending, { by: "deadline", check: 6 });
  const first = service({ options: { onEnd: gone } });
  const others = [first.open()!, first.open()!];
  others[1]!.receive(hex(shake.messages[0]!.bytes));
  assert.deepEqual([first.end, ...others].map(end => end.ending), Array(3).fill({ by: "repeatedKey" }));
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
  // onReady in each place where it is called: at the welcome, by say(), by goodbye() and by a report.
  const ready = [service({ upTo: "third", options: { onReady: gone } })];
  for (const act of [(home: typeof taking) => { home.end.say("x"); }, (home: typeof taking) => { home.end.goodbye("off"); },
    (home: typeof taking) => { home.report(2); }]) {
    let broken = false;
    const home = service({ options: { onReady() { if (broken) gone(); } } });
    home.end.say("x");
    home.end.step();
    home.end.say("waits");
    broken = true;
    act(home);
    ready.push(home);
  }
  for (const kit of [reading, taking, ...ready]) assert.deepEqual([kit.endings, kit.closes], [[{ by: "failed" }], 1]);
  // An error in early() is a no.
  const asking = service({ options: { early: text => JSON.parse(text) } });
  asking.say(1, "{");
  assert.deepEqual(asking.endings, [{ by: "early", check: 7 }]);
});

test("every reason in the shared list was brought about by some test here", () => {
  // Those of the sizes and rules come in the vectors too.
  const others = new Set(["length", "zero", "messageBytes", "beats"]);
  assert.deepEqual(endedBy.filter(by => !reached.has(by) && !others.has(by)), []);
});

// --- Where the code may be used ---

// Every module that a source names, in any quotes: import, from, import() and require().
const named = (code: string) => [...code.matchAll(/(?<![.\w])(?:import|from|require)\s*\(?\s*(["'`])([^"'`]+)\1/g)].map(match => match[2]!);
const resolved = (file: string, name: string) => name.startsWith(".") ? join(dirname(file), name).replace(/(\.[jt]s)?$/, ".ts") : name;
// What a source of an end does that it may not. Comments may speak of anything.
function forbidden(file: string, source: string, allowed: string[]) {
  const code = source.replace(/\/\*[^]*?\*\/|\/\/.*/g, "");
  const words = /\b(?:Date|performance|set(?:Timeout|Interval|Immediate)|console|process|fetch|WebSocket|XMLHttpRequest|EventSource|localStorage|sessionStorage|indexedDB|navigator|globalThis|require|eval)\b|Math\.random|\bimport\s*\(/g;
  return [...named(code).map(name => resolved(file, name)).filter(name => !allowed.includes(name)), ...(code.match(words) ?? [])];
}

test("the two ends import nothing else of the product, and only the link of the service and the live source of a remote page import one", () => {
  const browserEnd = ["seal.ts", "channel.ts"].map(name => join("dashboard", "src", "live", "remote", name));
  const serviceEnd = ["seal.ts", "channel.ts"].map(name => join("src", "dashboard", "remote", name));
  // The files that join the service's end to the relay and to the host.
  const link = ["index.ts", "link.ts"].map(name => join("src", "dashboard", "remote", name));
  const shared = ["channel.ts", "ends.ts"].map(name => join("dashboard", "src", "live", "contracts", name));
  // What joins the browser's end to a WebSocket and to the record of the browser.
  const pageSource = ["source.ts", "keys.ts", "enrol.ts"].map(name => join("dashboard", "src", "live", "remote", name));
  const files = ["src", join("dashboard", "src")].flatMap(folder => readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter(file => /\.[cm]?[jt]sx?$/.test(file)).map(file => join(folder, file)));
  assert.ok(files.length > 100);
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const own = browserEnd.includes(file) ? browserEnd : serviceEnd.includes(file) ? serviceEnd : [];
    const allowed = [...own, ...shared, ...(own === serviceEnd ? ["node:crypto"] : [])];
    if (own.length) assert.deepEqual(forbidden(file, source, allowed), [], file);
    else if (!/remote.*\.test\.ts$/.test(file)) {
      const others = pageSource.includes(file) ? serviceEnd : link.includes(file) ? browserEnd : [...browserEnd, ...serviceEnd];
      assert.deepEqual(named(source).map(name => resolved(file, name)).filter(name => others.includes(name)), [], file);
      assert.doesNotMatch(source, /BrowserSeams|ServiceSeams/, file);
    }
  }
  // It sees each way to write one.
  for (const line of ['await import("crypto");', "import x from 'crypto';", 'import "ws";', "import { x } from `ws`;", 'require("node:fs");',
    'export * from "../host/gate.js";', "import('./channel.js');", 'await fetch("/x");', "new WebSocket(address);", "localStorage.x = 1;", "indexedDB.open(name);", "Date.now();"]) {
    assert.notDeepEqual(forbidden(browserEnd[0]!, line, [...browserEnd, ...shared]), [], line);
  }
  assert.deepEqual(forbidden(browserEnd[0]!, '// fetch\nimport { a } from "./channel.js";', browserEnd), []);
});
