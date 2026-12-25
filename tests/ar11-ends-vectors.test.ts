// #48, step 2. Both ends of the sealed channel, the product's code, against every vector
// of step 1 that is about the handshake, the frames and the rules. Nothing here starts a
// program or opens a socket.
import assert from "node:assert/strict";
import { createHash, createPublicKey } from "node:crypto";
import { test } from "node:test";
import { beatText, earlyTexts, kinds, noiseName, sizes } from "../dashboard/src/live/contracts/channel.js";
import type { Said } from "../dashboard/src/live/remote/channel.js";
import { createInitiator, openFrame as openInBrowser, sealFrame as sealInBrowser } from "../dashboard/src/live/remote/seal.js";
import { createResponder, openFrame, privateKeyOf, sealFrame } from "../src/dashboard/remote/seal.js";
import {
  browser, filled, frame, hex, keyPair, sealed, service, shake, shown, spoiled, transport, unsealed, vectors, webCrypto, type At
} from "./ar11-ends-kit.js";

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("the handshake code of both ends gives the published vectors", async () => {
  const { vectors: list } = vectors<{ vectors: ({ source: string; protocol_name: string; handshake_hash?: string;
    messages: { payload: string; ciphertext: string }[] } & Record<string, string>)[] }>("published");
  assert.equal(list.length, 2);
  for (const v of list) {
    assert.equal(v.protocol_name, noiseName);
    const at = (name: string) => hex(v[name]!);
    const publicOf = (name: string) => shown(createPublicKey(privateKeyOf(at(name))).export({ format: "der", type: "spki" }).subarray(-32));
    const { privateKey } = await keyPair(v.init_static!, null, publicOf("init_static"));
    const web = new Proxy(webCrypto(undefined, "").subtle, { get: (target, name) => name === "generateKey"
      ? () => keyPair(v.init_ephemeral!, null, publicOf("init_ephemeral")) : Reflect.get(target, name) });
    const one = createInitiator({ subtle: web, prologue: at("init_prologue"), servicePublic: at("init_remote_static"),
      keys: { privateKey, publicKey: hex(publicOf("init_static")) } });
    const two = createResponder({ prologue: at("resp_prologue"), key: privateKeyOf(at("resp_static")) });
    const [first, second, third, ...rest] = v.messages.map(message => ({ payload: hex(message.payload), bytes: hex(message.ciphertext) }));
    assert.deepEqual(shown(await one.first(first!.payload)), shown(first!.bytes));
    assert.equal(shown(two.first(first!.bytes, first!.payload.length)), shown(first!.payload));
    assert.equal(shown(two.second(privateKeyOf(at("resp_ephemeral")), second!.payload)), shown(second!.bytes));
    assert.equal(shown(await one.second(second!.bytes, second!.payload.length)), shown(second!.payload));
    const last = await one.third(third!.payload);
    assert.equal(shown(last.message), shown(third!.bytes));
    const got = two.third(third!.bytes, third!.payload.length);
    assert.equal(shown(got.payload), shown(third!.payload));
    assert.equal(shown(got.browserKey), publicOf("init_static"));
    assert.equal(shown(last.hash), shown(got.hash));
    if (v.handshake_hash) assert.equal(shown(last.hash), v.handshake_hash);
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
  }
});

test("both ends give the handshake of the document and its hash", async () => {
  const page = await browser();
  assert.deepEqual(page.out.map(shown), [shake.messages[0]!.bytes, shake.messages[2]!.bytes]);
  assert.deepEqual(page.hashes, [shake.handshakeHash]);
  const home = service();
  assert.equal(shown(home.out[0]!), shake.messages[1]!.bytes);
  assert.deepEqual(home.arrivals, [{ key: shake.points.browserStatic, hash: shake.handshakeHash }]);
  assert.deepEqual(home.left().map(({ kind, seen, body }) => [kind, seen, body.length]), [[kinds.welcome, 0, 0]]);
});

test("a bad handshake message ends the end that gets it, at the check that is named", async () => {
  assert.equal(shake.mustFail.length, 23);
  for (const bad of shake.mustFail) {
    const to = bad.message === 2 ? await browser({ upTo: "start" })
      : service({ upTo: bad.message === 1 ? "start" : "second", ephemeral: bad.serviceEphemeral });
    const before = to.out.length;
    to.end.receive(hex(bad.bytes));
    if ("idle" in to) await to.idle();
    assert.deepEqual(to.endings.map(ending => ending.check), [bad.check], bad.name);
    assert.deepEqual([to.out.length, to.closes, to.time.pending], [before, 1, 0], `${bad.name}: closed without a word`);
    if ("arrivals" in to) assert.equal(to.arrivals.length, bad.check === "H4" ? 1 : 0, bad.name);
  }
});

type Pieces = [string, number][];
type Sealed = { sealedBytes: number; sealedSha256: string; sealed?: string };
const frames = vectors<{
  messages: { name: string; to: "service" | "browser"; seen: number; bytes: number; pieces: Pieces;
    frames: ({ number: number; kind: number; bodyBytes: number } & Sealed)[] }[];
  frames: ({ name: string; to: "service" | "browser"; number: number; lastSeen: number; sentByReceiver: number; check: number | null;
    inside?: { header: string; pieces: Pieces } } & Sealed)[];
}>("frames");
const joined = (pieces: Pieces) => pieces.map(([text, times]) => text.repeat(times)).join("");

test("both ends seal and open the frames of the document", async () => {
  assert.equal(frames.messages.length, 9);
  for (const message of frames.messages) {
    const text = joined(message.pieces);
    const { number } = message.frames[0]!;
    // The end that sends it, at this place of its connection.
    let sent: Uint8Array[];
    const sending = { sent: number - 1, opened: message.seen, heard: number - 1 };
    if (message.to === "browser") {
      const home = service({ upTo: "third", seams: { numbers: sending } });
      if (text) assert.ok(home.end.say(text));
      for (const _ of message.frames) {
        // A full window waits for a report. The parts keep the seen of their message.
        if (!home.end.step()) {
          home.report(number - 1 + home.out.length - 1);
          assert.ok(home.end.step(), message.name);
        }
      }
      assert.equal(home.end.step(), false);
      sent = home.out.slice(1);
    } else {
      const page = await browser({ seams: { numbers: sending } });
      page.end.say(text);
      await page.idle();
      sent = page.out.slice(2);
    }
    assert.deepEqual(sent.map(bytes => [bytes.length, sha256(bytes)]),
      message.frames.map(item => [item.sealedBytes, item.sealedSha256]), message.name);
    for (const [i, item] of message.frames.entries()) if (item.sealed !== undefined) assert.equal(shown(sent[i]!), item.sealed);

    // The end that gets it.
    const getting = { sent: message.seen, opened: number - 1, heard: message.seen };
    if (message.to === "browser") {
      const page = await browser({ upTo: "third", seams: { numbers: getting } });
      await page.give(...sent);
      assert.deepEqual([page.texts, page.hashes.length], [text && !text.includes('"bye"') ? [text] : [], text ? 0 : 1], message.name);
      assert.deepEqual(page.endings, text.includes('"bye"') ? [{ by: "bye", reason: JSON.parse(text).reason }] : []);
    } else {
      const home = service({ upTo: "third", seams: { numbers: getting } });
      home.end.doorStarted();
      for (const bytes of sent) home.end.receive(bytes);
      assert.deepEqual([home.texts, home.endings], [[text], []], message.name);
    }
  }
});

test("a bad frame ends the end that gets it, at the check that is named", async () => {
  assert.equal(frames.frames.length, 34);
  for (const bad of frames.frames) {
    const bytes = bad.sealed !== undefined ? hex(bad.sealed)
      : sealed(transport[bad.to], bad.number, Buffer.concat([hex(bad.inside!.header), Buffer.from(joined(bad.inside!.pieces))]));
    assert.deepEqual([bytes.length, sha256(bytes)], [bad.sealedBytes, bad.sealedSha256], bad.name);
    const numbers = { sent: bad.sentByReceiver, opened: bad.number - 1, heard: bad.lastSeen };
    const to = bad.to === "browser" ? await browser({ upTo: "third", seams: { numbers } }) : service({ upTo: "third", seams: { numbers } });
    // The largest body is no action, so it may only come once the door has started.
    if ("ends" in to) to.end.doorStarted();
    const before = to.out.length;
    to.end.receive(bytes);
    if ("idle" in to) await to.idle();
    assert.deepEqual(to.endings.map(ending => ending.check), bad.check === null ? [] : [bad.check], bad.name);
    if (bad.check === null) assert.equal(to.texts.length, 1, bad.name);
    else assert.deepEqual([to.texts, to.out.length, to.closes], [[], before, 1], `${bad.name}: closed without a word`);
  }
});

type Rule = { at: At; do: string; times?: number; sealed?: number; kind?: number; seen?: number; tag?: false; beat?: true;
  name?: string; then: Record<string, unknown> };
const rules = vectors<Record<"browser" | "service", { name: string; events: Rule[] }[]>>("rules");
function made(to: "browser" | "service", number: number, event: Rule) {
  // Before the door has started only an action may have a large body.
  const action = '{"type":"intent","body":""}';
  const body = event.beat ? beatText : event.sealed! > sizes.smallestFrame + earlyTexts.bodyBytes && to === "service"
    ? action.slice(0, -2) + "x".repeat(event.sealed! - sizes.smallestFrame - action.length) + action.slice(-2) : filled(event.sealed!);
  // Too short for a header.
  const bytes = event.sealed! < sizes.smallestFrame ? sealed(transport[to], number, Buffer.alloc(event.sealed! - 16))
    : frame(transport[to], number, event.kind!, event.seen!, body);
  assert.equal(bytes.length, event.sealed);
  return event.tag === false ? spoiled(bytes) : bytes;
}
const refused = (ending: { check?: unknown; by: string }) => ({ end: ending.check, by: ending.by });

test("the browser's end follows the sequences for window, reports, beats and delay", async () => {
  assert.equal(rules.browser.length, 53);
  for (const { name, events } of rules.browser) {
    let gate: Promise<void> | undefined;
    let go = () => {};
    const page = await browser({ upTo: "third", seams: { hold: () => gate } });
    const waiting = new Map<string, Said>();
    let number = 0;
    for (const [i, event] of events.entries()) {
      const what = `${name}, event ${i + 1}`;
      const [texts, joins, left] = [page.texts.length, page.joined.length, page.left().length];
      page.time.set(event.at);
      // A timer or the waking tab. For the other events the end looks by itself.
      if (event.do === "time") page.end.look();
      const out: Record<string, unknown> = {};
      for (let round = 0; round < (event.times ?? 1); round++) {
        if (event.do === "frame") page.end.receive(made("browser", ++number, event));
        if (event.do === "say") {
          const said = page.end.say(event.name!);
          if (said) {
            waiting.set(event.name!, said);
            out.seen = said.seen;
          }
        }
        if (event.do === "drop") assert.ok(waiting.get(event.name!)!.drop(), what);
        if (event.do === "hold") gate = new Promise(done => { go = done; });
        if (event.do === "release") {
          gate = undefined;
          go();
        }
      }
      await page.idle();
      if (event.then.end !== undefined) {
        assert.deepEqual(page.endings.map(refused), [event.then], what);
        assert.equal(i, events.length - 1);
        assert.equal(page.out.length, 2 + left, `${what}: closed without a word`);
        break;
      }
      const own = page.joined.slice(joins);
      if (event.do === "say") own.shift();
      if (page.texts.length > texts) out.message = page.texts.at(-1)!.length;
      if (event.beat) {
        out.answer = own.shift()!.seen;
        out.message = beatText.length;
      }
      assert.ok(own.every(item => item.text === beatText), what);
      if (own.length) out.reports = own.map(item => item.seen);
      const gone = page.left().slice(left).map(item => item.seen);
      if (event.do === "release") out.left = gone;
      else if (!gate) assert.deepEqual(gone, page.joined.slice(joins).map(item => item.seen), what);
      else assert.deepEqual(gone, [], what);
      assert.deepEqual({ page: page.end.page, ...out }, event.then, what);
      assert.deepEqual(page.endings, [], what);
    }
  }
});

test("the service's end follows the sequences for window, reports, beats and delay", () => {
  assert.equal(rules.service.length, 34);
  // A frame that must wait is not kept in the vectors, but the queue of the product keeps
  // it. So each event is looked at in a connection of its own, without the ones that waited.
  function play(events: Rule[]) {
    const home = service({ upTo: "third" });
    let number = 0;
    let welcomed = false;
    let result: Record<string, unknown> = {};
    for (const event of events) {
      assert.deepEqual(home.endings, []);
      home.time.set(event.at);
      for (let round = 0; round < (event.times ?? 1); round++) {
        if (event.do === "door") home.end.doorStarted();
        if (event.do === "send") {
          if (welcomed) assert.ok(home.end.say(filled(event.sealed!)));
          welcomed = true;
          const left = home.end.step();
          if (left) assert.equal(home.out.at(-1)!.length, event.sealed);
          result = left ? { sent: true } : { wait: true };
        } else {
          if (event.do === "frame") home.end.receive(made("service", ++number, event));
          result = { pass: true };
        }
      }
    }
    home.left();
    return home.endings.length ? refused(home.endings[0]!) : result;
  }
  for (const { name, events } of rules.service) {
    const kept: Rule[] = [];
    for (const [i, event] of events.entries()) {
      assert.deepEqual(play([...kept, event]), event.then, `${name}, event ${i + 1}`);
      if (!event.then.wait) kept.push(event);
    }
  }
});

test("each end opens what the other seals, up to the largest message", async () => {
  const page = await browser({ upTo: "start" });
  const home = service({ upTo: "start" });
  let [toHome, toPage] = [0, 0];
  const texts = ["{}", "ä€𝄞".repeat(20_000), "x".repeat(sizes.messageBytes)];
  for (let round = 0; round < 60; round++) {
    while (toHome < page.out.length) home.end.receive(page.out[toHome++]!);
    home.all();
    while (toPage < home.out.length) page.end.receive(home.out[toPage++]);
    await page.idle();
    if (round === 3) for (const text of texts) assert.ok(home.end.say(text));
    if (round === 4) assert.ok(page.end.say("{\"type\":\"resync\"}"));
  }
  assert.deepEqual([page.endings, home.endings], [[], []]);
  assert.ok(page.texts.length === 3 && page.texts.every((text, i) => text === texts[i]));
  assert.deepEqual(home.texts, ["{\"type\":\"resync\"}"]);
  assert.equal(home.end.waiting, 0);
  unsealed(transport.service, 1, page.out[2]!);
});
