// #49, step 3. The waiting room: what may come on a locked page and before the first view,
// how long it lasts, the line that a revoke takes away from the door, and the whole on the
// real service's end of the sealed channel. Also what a remote browser can do to the log.
import { action, factsFrom, freeze, laptopId, phoneId, right, sha256, signInKit, thaw, turn, wrong, type Tab } from "./ar11-remote-sign-in-kit.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { beforeFirstView, earlyTexts } from "../dashboard/src/live/contracts/channel.js";
import type { ServiceEnd } from "../src/dashboard/remote/channel.js";
import type { Page } from "../src/dashboard/remote/browsers.js";
import { refusedFrame } from "../src/dashboard/remote/proofs.js";
import { keep, keptEvents, keptOfOne, type Entry } from "../src/dashboard/remote/records.js";
import { enrolFrame, isLockedStop, mayWait, ownFrame, passes, waitingMs, type Place } from "../src/dashboard/remote/waiting.js";
import { wrap, type Line } from "../src/dashboard/remote/wrapper.js";
import { service, shake } from "./ar11-ends-kit.js";
import { id, minute, type World } from "./ar11-remote-kit.js";

const text = (frame: object) => JSON.stringify(frame);
const signIn = { type: "prove_begin", purpose: "sign_in" };
// A text of exactly so many bytes.
const sized = (frame: object, bytes: number) => {
  const bare = Buffer.byteLength(text({ ...frame, pad: "" }));
  return text({ ...frame, pad: "x".repeat(bytes - bare) });
};

test("one list has the kinds before the first view, and it is the one of the channel", () => {
  const kinds = (place: Place, by?: string) => Object.entries(passes).filter(([, item]) => item.in.includes(place) && (!by || item.by === by)).map(([kind]) => kind);
  assert.deepEqual(kinds("signed_in"), [...beforeFirstView]);
  assert.deepEqual(kinds("signed_in", "door"), ["intent"]);
  assert.deepEqual(kinds("locked"), ["prove_begin", "prove"]);
  // Those of an enrolment pass nowhere else, and nothing else passes there.
  assert.deepEqual([kinds("enrolment"), kinds("enrolment", "enrol")], [["enrol_key", "enrol_proof", "enrol_cancel"], ["enrol_key", "enrol_proof", "enrol_cancel"]]);
  for (const type of ["enrol_key", "enrol_proof", "enrol_cancel"]) {
    assert.deepEqual([mayWait("enrolment", sized({ type }, 8_192)), mayWait("enrolment", sized({ type }, 8_193)), ownFrame(text({ type })), enrolFrame(text({ type }))?.type], [true, false, null, type]);
  }
  for (const type of [...beforeFirstView, "beat", "toString"]) assert.deepEqual([mayWait("enrolment", text({ type, purpose: "sign_in" })), enrolFrame(text({ type }))], [false, null], type);
  assert.deepEqual(earlyTexts, { most: 32, bodyBytes: 8_192 });
});

test("what passes before the first view, for each place and at the limit of the size", () => {
  const table: [string, boolean, boolean][] = [
    [text({ type: "intent", id: 1, body: freeze() }), true, false], [text({ type: "sign_out" }), true, false],
    [text({ type: "revoke_all", epoch: 1 }), true, false], [text(signIn), true, true], [text({ type: "prove", ref: "a" }), true, true],
    [text({ type: "prove_begin", purpose: "action", body: thaw() }), true, false], [text({ type: "prove_begin" }), true, false],
    ...["resync", "history", "beat", "enrol_key", "enrol_proof", "enrol_cancel", "account", "bye", "toString", "__proto__", ""].map(type => [text({ type }), false, false] as [string, boolean, boolean]),
    ...["", "null", "[]", "1", '"prove"', "{", '{"type":["prove"]}', "{}", "\u0000"].map(odd => [odd, false, false] as [string, boolean, boolean])
  ];
  for (const [sent, signedIn, locked] of table) assert.deepEqual([mayWait("signed_in", sent), mayWait("locked", sent)], [signedIn, locked], sent);
  for (const kind of ["revoke_all", "sign_out", "prove_begin", "prove"]) {
    const frame = { type: kind, purpose: "sign_in" };
    for (const place of ["signed_in", "locked"] as const) {
      const passed = place === "signed_in" || kind.startsWith("prove");
      assert.deepEqual([mayWait(place, sized(frame, 8_192)), mayWait(place, sized(frame, 8_193))], [passed, false], kind);
    }
  }
  // The one kind that is answered on a locked page although it does not pass there, whatever else is in it.
  for (const [sent, answered] of [...table.map(([sent]) => [sent, sent.includes("revoke_all")] as const), [text({ type: "revoke_all" }), true], [text({ type: "revoke_all", more: [1], freeze: "yes" }), true],
    [sized({ type: "revoke_all" }, 8_192), true], [sized({ type: "revoke_all" }, 8_193), false], ['{"type":"revoke_all","type":"intent"}', false]] as const) assert.equal(isLockedStop(sent), answered, sent.slice(0, 60));
  // An action is as large as always.
  assert.deepEqual([mayWait("signed_in", sized({ type: "intent" }, 33_000)), mayWait("locked", sized({ type: "intent" }, 33_000))], [true, false]);
});

test("after the first view a large proof is not parsed, and goes where nobody knows it", t => {
  const parsed: string[] = [], { parse } = JSON;
  t.mock.method(JSON, "parse", (input: string, ...more: []) => { parsed.push(input); return parse(input, ...more) as unknown; });
  const large = sized({ type: "prove", ref: "a", password: right }, 8_193);
  assert.equal(ownFrame(large), null);
  assert.equal(ownFrame(sized({ ref: "a", type: "prove" }, 8_193)), null);
  assert.equal(ownFrame(sized({ type: "intent" }, 8_193)), null);
  assert.deepEqual(parsed, []);
  assert.equal(ownFrame(sized({ type: "prove", ref: "a" }, 8_192))?.type, "prove");
  assert.equal(ownFrame(sized({ type: "prove_begin", purpose: "action" }, 20_000))?.type, "prove_begin");
  // The last of two names counts, as at the door.
  assert.equal(ownFrame('{"type":"prove_begin","type":"prove","password":"' + "x".repeat(9_000) + '"}'), null);
  assert.equal(ownFrame('{"type":"prove","type":"intent"}'), null);
  // Nor on the locked page, where no kind may be large.
  parsed.length = 0;
  assert.deepEqual([mayWait("locked", large), mayWait("locked", sized({ type: "intent" }, 8_193)), parsed], [false, false, []]);
  // Bytes count, and not characters.
  const letters = { type: "prove", ref: "a", password: "\u00e9".repeat(4_100) };
  assert.ok(text(letters).length < 8_192 && Buffer.byteLength(text(letters)) > 8_192);
  assert.deepEqual([ownFrame(text(letters)), mayWait("signed_in", text(letters)), mayWait("locked", text(letters))], [null, false, false]);
});

test("a locked page ends for everything that is not in its row, and reaches no view and no action", async t => {
  const frames = [text({ type: "intent", id: 1, body: freeze() }), text({ type: "history", id: 1, query: "" }), text({ type: "resync" }), text({ type: "sign_out" }),
    text({ type: "prove_begin", purpose: "action", body: thaw() }), "rubbish", sized(signIn, 8_193)];
  for (const sent of frames) for (const asked of [true, false]) {
    const kit = await signInKit(t);
    kit.of.state.signOut(phoneId);
    const page = kit.tab();
    // Also when the owner of the line did not ask early().
    if (asked) page.send(sent);
    else page.page!.onText(sent);
    await turn();
    assert.deepEqual([page.ends, page.types(), page.start, kit.acts.calls, kit.view.queries, kit.begun], [[asked ? "early" : "cut"], ["account"], null, [], [], []], sent.slice(0, 60));
  }
});

test("a signed-in page that waits for its view may act, prove and sign out, and nothing of the view leaves", async t => {
  const kit = await signInKit(t), page = kit.tab();
  page.send({ type: "intent", id: 1, body: action({ kind: "freeze", enabled: true, note: "x".repeat(16_000) }) });
  await turn();
  assert.equal(page.last("reply")!.status, 403);
  await kit.prove(page, thaw());
  assert.equal(page.last("outcome")!.status, 200);
  page.send({ type: "revoke_all", epoch: 1 });
  assert.equal(kit.revokes.length, 1);
  assert.equal(page.types().some(type => type === "snapshot" || type === "delta"), false);
  for (const sent of [{ type: "resync" }, { type: "history", id: 1, query: "" }, { type: "enrol_key" }]) {
    const other = kit.tab();
    other.send(sent);
    assert.deepEqual(other.ends, ["early"]);
  }
  // With its view the page may do what the door allows, and our kinds still come here.
  page.view();
  page.send({ type: "history", id: 2, query: "" });
  assert.equal(page.last("reply")!.id, 2);
  page.send(sized({ type: "prove", ref: "a", password: right }, 8_193));
  assert.deepEqual(page.ends, ["finish"]);
});

test("a locked page lasts ten minutes by each clock, and then it says idle", async t => {
  assert.equal(waitingMs, 600_000);
  const locked = async () => {
    const kit = await signInKit(t);
    kit.of.state.signOut(phoneId);
    return { kit, page: kit.tab() };
  };
  const { kit, page } = await locked();
  kit.pass(9 * minute);
  kit.ask(page);
  kit.pass(minute);
  assert.deepEqual(page.ends, []);
  kit.pass(1);
  assert.deepEqual([page.ends, kit.waiting.size], [["idle"], 0]);
  // Only one of the clocks went on, and no timer fired.
  for (const clock of ["clock", "steady"] as const) for (const [ms, ends] of [[waitingMs, []], [waitingMs + 1, ["idle"]]] as const) {
    const { kit, page } = await locked();
    kit.of[clock].now += ms;
    kit.ask(page);
    assert.deepEqual([page.ends, page.last("prove_with") !== undefined], [ends, !ends.length], clock);
  }
  // A timer that comes too early looks again soon, and not after another ten minutes.
  const early = await locked();
  const [, first] = [...early.kit.waiting][0]!;
  first.run();
  assert.deepEqual([early.page.ends, [...early.kit.waiting.values()].some(({ due }) => due === early.kit.of.steady.now + 1_000)], [[], true]);
  // A password that is still hashed at the end signs nobody in.
  const last = await signInKit(t);
  last.of.state.signOut(laptopId);
  const typed = last.tab(2);
  last.pass(waitingMs - 10);
  last.ask(typed);
  const { arrived, release } = last.of.holdHash();
  typed.send(last.answer(typed, null));
  await arrived;
  last.pass(11);
  release();
  await turn();
  assert.deepEqual([typed.ends, last.begun, last.row(2).provenAt], [["idle"], [], 0]);
});

test("each connection has a request of its own", async t => {
  const kit = await signInKit(t);
  kit.of.state.signOut(phoneId);
  const [page, other] = [kit.tab(), kit.tab()];
  kit.ask(page);
  const sent = kit.answer(page, null);
  other.send(sent);
  await turn();
  assert.deepEqual([other.types(), kit.begun], [["account", "refused"], []]);
  // It was not used up there. A new one on the other line does not take it either.
  kit.ask(other);
  page.send(sent);
  await turn();
  assert.equal(page.last("account")!.state, "signed_in");
  kit.of.state.signOut(phoneId);
  // Whoever made the hash may use its bytes again.
  const bytes = sha256("again"), copy = Buffer.from(bytes), last = kit.tab(1, { handshake: bytes });
  bytes.fill(0);
  last.handshake = copy;
  await kit.prove(last);
  assert.equal(last.last("account")!.state, "signed_in");
});

test("a revoke can keep the line that asked for it: the door has let it go once, and the others hear the reason", async t => {
  for (const viewed of [true, false]) {
    const kit = await signInKit(t);
    const [asking, other] = [kit.tab(1, { stuck: true }), kit.tab()];
    if (viewed) { asking.view(); other.view(); }
    const frame = { type: "revoke_all", epoch: kit.of.state.epoch, id: "a", freeze: true };
    asking.send(frame);
    const [asked] = kit.revokes;
    assert.deepEqual([asked!.browser, asked!.frame], [phoneId, frame]);
    asked!.say({ type: "noted" });
    const loose = asked!.loosen();
    kit.of.state.revoke();
    assert.deepEqual([asking.ends, other.ends, asking.last("noted")], [[], ["revoked"], { type: "noted" }]);
    // Nothing of the door and nothing of the page counts on it now.
    const before = asking.frames.length;
    kit.view.change({ frozen: true });
    asking.page!.onText(text({ type: "revoke_all" }));
    asked!.say({ type: "late" });
    assert.deepEqual([asking.frames.length, kit.revokes.length], [before, 1]);
    // No place stays taken at the door.
    let drained = false;
    void kit.access.drained().then(() => { drained = true; });
    await turn();
    assert.equal(drained, true);
    kit.pass(8_000);
    loose.say({ type: "revoked", saved: true });
    loose.goodbye("revoked");
    loose.goodbye("off");
    loose.say({ type: "late" });
    assert.deepEqual([asking.frames.at(-1), asking.ends], [{ type: "revoked", saved: true }, ["revoked"]]);
    // A second one takes nothing.
    asked!.loosen().goodbye("off");
    kit.pass(4_000);
    assert.deepEqual([asking.ends, kit.waiting.size], [["revoked", "cut"], 0]);
  }
  // Nobody ends it.
  const kit = await signInKit(t), page = kit.tab();
  page.send({ type: "revoke_all" });
  const loose = kit.revokes[0]!.loosen();
  kit.pass(11_999);
  assert.deepEqual(page.ends, []);
  kit.pass(1);
  assert.deepEqual(page.ends, ["cut"]);
  loose.say({ type: "late" });
  // Whatever throws over there ends this page and nothing else.
  const failing = await signInKit(t, { more: { revokeAll() { throw Error("SECRET"); } } }), [first, second] = [failing.tab(), failing.tab()];
  first.send({ type: "revoke_all" });
  assert.deepEqual([first.ends, second.ends], [["cut"], []]);
  // A line that breaks under the last answer.
  const broken = await signInKit(t), last = broken.tab();
  last.send({ type: "revoke_all" });
  const answer = broken.revokes[0]!.loosen();
  last.breaks = true;
  answer.say({ type: "revoked" });
  assert.deepEqual(last.ends, ["cut"]);
});

test("the wrapper tells the door of an end once, and gives the page one goodbye", () => {
  const told: string[] = [];
  let start = () => {};
  const line: Line = { waiting: 7, send: sent => { told.push(sent); }, goodbye: why => { told.push("bye " + why); }, finish() { told.push("finish"); },
    cut() { told.push("cut"); }, firstView(run) { start = run; } };
  const make = () => {
    told.length = 0;
    const wrapped = wrap(line, why => { told.push("end " + why); });
    wrapped.joined({ start() { told.push("start"); }, receive(text) { told.push("got " + text); }, closed() { told.push("closed"); } });
    return wrapped;
  };
  const one = make();
  start();
  assert.equal(one.channel.waiting, 7);
  one.channel.send("a");
  for (const reason of ["expired", "shutdown", "slow"]) one.channel.send(text({ type: "bye", reason }));
  one.channel.close("expired");
  assert.equal(one.receive("b"), true);
  one.closed();
  one.closed();
  one.channel.send("c");
  one.channel.close("slow");
  one.channel.cut();
  start();
  assert.equal(one.receive("d"), false);
  assert.deepEqual(told, ["start", "a", "end expired", "got b", "closed"]);
  // After a goodbye the door may still cut the line, and says nothing on it.
  const two = make();
  two.mute();
  start();
  two.channel.send("a");
  two.channel.close("silent");
  two.channel.cut();
  assert.deepEqual(told, ["cut"]);
});

test("a page that does not read ends as slow, and a line that breaks ends", async t => {
  const kit = await signInKit(t), [page, other] = [kit.tab(), kit.tab()];
  page.waiting = 2 * 1_048_576;
  kit.ask(page);
  assert.equal(page.last("prove_with") !== undefined, true);
  page.waiting++;
  kit.ask(page);
  assert.deepEqual(page.ends, ["slow"]);
  other.breaks = true;
  kit.ask(other);
  assert.deepEqual(other.ends, ["cut"]);
  // What the door ends by itself is told as the door has it, and a silent page is told nothing.
  const late = kit.tab();
  late.view();
  kit.pass(60_000);
  assert.deepEqual(late.ends, ["finish"]);
});

// The real end of the sealed channel. This file is only the browser and the wire.
async function sealed(t: Parameters<typeof signInKit>[0], signedIn: boolean, before = 0) {
  const kit = await signInKit(t, { key: number => number === 1 ? shake.points.browserStatic : "02".repeat(32) });
  if (!signedIn) kit.of.state.signOut(phoneId);
  // Pages that are there already.
  for (let i = 0; i < before; i++) assert.deepEqual(kit.tab(1, { key: Buffer.from(shake.points.browserStatic, "hex") }).ends, []);
  let page: Page | null = null, end!: ServiceEnd, start: (() => void) | null = null;
  const wire = service({ upTo: "second", options: {
    arrived(key, handshake) {
      const line: Line = { get waiting() { return end.waiting; }, send: text => { end.say(text); }, goodbye: end.goodbye, finish: end.finish, cut: end.cut,
        firstView(run) { start = () => { end.doorStarted(); run(); }; } };
      page = kit.browsers.arrived(line, { browser: phoneId, key, handshake });
      return page ? "accept" : "refuse";
    },
    early: text => page!.early(text), onText: text => { page!.onText(text); }, onEnd: () => { page?.closed(); }
  } });
  end = wire.end;
  end.receive(Buffer.from(shake.messages[2]!.bytes, "hex"));
  wire.all();
  const texts = () => wire.left().map(({ body }) => body.toString()).filter(Boolean).map(body => JSON.parse(body) as { type: string; [field: string]: any });
  return { kit, wire, end, texts, view() { start!(); wire.all(); }, async say(frame: object | string) {
    wire.say(1, typeof frame === "string" ? frame : text(frame));
    for (let i = 0; i < 4; i++) await turn();
    wire.all();
  } };
}

test("on the real channel the greeting comes first, and a locked page signs in and gets its view", async t => {
  const { kit, texts, say, view, end, wire } = await sealed(t, false);
  assert.deepEqual([wire.left()[0]!.kind, wire.left()[0]!.body.length, texts().map(({ type }) => type)], [2, 0, ["account"]]);
  await say(signIn);
  const page = { browser: phoneId, handshake: Buffer.from(shake.handshakeHash, "hex"), last: () => texts().at(-1) } as unknown as Tab;
  await say(kit.answer(page, null));
  assert.deepEqual(texts().map(({ type }) => type), ["account", "prove_with", "proved", "account"]);
  view();
  assert.equal(texts().at(-1)!.type, "snapshot");
  kit.of.state.revoke();
  wire.all();
  assert.deepEqual([texts().at(-1), end.ending], [{ type: "bye", reason: "revoked" }, { by: "bye", reason: "revoked" }]);
  assert.equal(texts().filter(({ type }) => type === "bye").length, 1);
});

test("on the real channel the size, the number and the kinds hold before the first view", async t => {
  for (const signedIn of [true, false]) {
    const large = await sealed(t, signedIn);
    await large.say(sized({ type: "prove", ref: "a" }, 8_192));
    assert.deepEqual([large.end.ending, large.texts().at(-1)!.type], [null, "refused"]);
    await large.say(sized({ type: "prove", ref: "a" }, 8_193));
    assert.equal(large.end.ending!.by, "early");
    const many = await sealed(t, signedIn);
    for (let i = 0; i < 32; i++) await many.say(signIn);
    assert.equal(many.end.ending, null);
    await many.say(signIn);
    assert.equal(many.end.ending!.by, "early");
    const plain = await sealed(t, signedIn);
    // Freezing is free for a signed-in browser. A locked page has no door.
    const body = freeze();
    await plain.say({ type: "intent", id: 1, body });
    assert.deepEqual([plain.end.ending?.by, plain.texts().at(-1)!.type, plain.kit.acts.calls],
      signedIn ? [undefined, "reply", [JSON.parse(body)]] : ["early", "account", []]);
  }
  // A goodbye in the turn of the arrival goes after the welcome.
  for (const signedIn of [true, false]) {
    const { wire, texts, end, kit } = await sealed(t, signedIn, 4);
    assert.deepEqual([wire.left()[0]!.kind, wire.left()[0]!.body.length, texts().map(({ type, reason }) => reason ?? type)], [2, 0, ["account", "tabs"]]);
    assert.deepEqual([end.ending, kit.begun.length], [{ by: "bye", reason: "tabs" }, signedIn ? 1 : 0]);
  }
});

test("on the real channel a locked page gets the fixed refusal for a revoke, counts it among its 32 texts and still signs in", async t => {
  const stop = (freeze: unknown) => text({ type: "revoke_all", request: "a".repeat(32), epoch: 1, freeze });
  const flood = await sealed(t, false), { kit } = flood, laptop = kit.tab(2), before = kit.of.dump();
  laptop.view();
  for (let i = 0; i < 32; i++) await flood.say(stop(i % 3 ? i % 2 === 0 : "odd"));
  assert.deepEqual([flood.end.ending, flood.texts().slice(1)], [null, Array.from({ length: 32 }, () => refusedFrame)]);
  await flood.say(stop(true));
  assert.deepEqual([flood.end.ending!.by, flood.texts().length, kit.revokes, kit.acts.calls, kit.of.dump() === before], ["early", 33, [], [], true]);
  assert.deepEqual([laptop.ends, kit.running(2), kit.of.state.open], [[], true, true]);
  // The size counts first.
  const large = await sealed(t, false);
  await large.say(sized({ type: "revoke_all" }, 8_192));
  assert.deepEqual([large.end.ending, large.texts().at(-1)], [null, refusedFrame]);
  await large.say(sized({ type: "revoke_all" }, 8_193));
  assert.deepEqual([large.end.ending!.by, large.texts().length], ["early", 2]);
  // An end of access is still told there.
  const told = await signInKit(t);
  told.of.state.signOut(phoneId);
  const hears = told.tab();
  told.of.state.revoke();
  assert.deepEqual(hears.ends, ["revoked"]);
  // It takes no request for a proof away, and the operator signs in on the same connection.
  const one = await sealed(t, false);
  await one.say(signIn);
  const asked = one.texts().at(-1)!;
  await one.say(stop(false));
  const page = { browser: phoneId, handshake: Buffer.from(shake.handshakeHash, "hex"), last: () => asked } as unknown as Tab;
  await one.say(one.kit.answer(page, null));
  assert.deepEqual(one.texts().map(({ type }) => type), ["account", "prove_with", "refused", "proved", "account"]);
  await one.say(stop(false));
  assert.equal(one.kit.revokes.length, 1);
  // Refusals keep no locked page for longer than its ten minutes.
  const late = await signInKit(t);
  late.of.state.signOut(phoneId);
  const waits = late.tab();
  for (let i = 0; i < 9; i++) { late.pass(minute); waits.send(stop(true)); }
  assert.deepEqual(waits.ends, []);
  late.pass(minute + 1);
  assert.deepEqual([waits.ends, late.waiting.size], [["idle"], 0]);
});

test("a revoke in any turn between the write of a proof and its answer is a change", async t => {
  for (const number of [1, 2]) {
    let refusedTurns = 0;
    for (let turns = 0; ; turns++) {
      const kit = await signInKit(t), { of } = kit;
      of.state.signOut(id(number));
      const { proofs, channel } = await proving(of, id(number));
      const begun = proofs.begin(channel, signIn);
      assert.ok(begun.ok);
      const page = { browser: id(number), handshake: channel.handshake, last: () => begun.send } as unknown as Tab;
      let answered = false;
      const running = proofs.prove(channel, kit.answer(page, null)).then(result => { answered = true; return result; });
      while (!of.state.browser(id(number))!.provenAt) await null;
      for (let i = 0; i < turns; i++) await null;
      if (answered) break;
      of.state.revoke();
      const result = await running;
      if (!result.ok) {
        assert.equal(result.why, "changed");
        refusedTurns++;
      // The answer was on its way. The next look says no.
      } else assert.equal(result.purpose === "sign_in" && result.holds(), false);
    }
    // A passkey is looked at in one turn, so nothing can fall in between.
    assert.ok(number === 1 ? refusedTurns === 0 : refusedTurns >= 2, `${number}: ${refusedTurns}`);
  }
});
async function proving(of: World, browser: string) {
  const { createProofs } = await import("../src/dashboard/remote/proofs.js");
  const { parseIntent } = await import("../src/dashboard/actions/schema.js");
  const proofs = createProofs({ state: of.state, read: parseIntent, facts: factsFrom(() => of.clock.now), policy: () => 1, clock: () => of.clock.now, steady: () => of.steady.now });
  return { proofs, channel: { browser, handshake: sha256("x"), session: null, isOpen: () => true } };
}

test("no remote browser pushes anything out of the log but its own older entries", async t => {
  const kit = await signInKit(t, { count: 4 }), { of } = kit;
  const events = () => of.state.log();
  await of.state.remove(id(3));
  assert.equal((await of.state.provePassword(id(4), wrong, () => true)).ok, false);
  of.state.revoke();
  assert.deepEqual(await of.state.letBackIn([phoneId, laptopId, id(4)]), { ok: true });
  const before = events();
  // Somebody who knows the password, wrong and right in turn.
  for (let i = 0; i < 210; i++) {
    of.clock.now += 1_000;
    assert.equal((await of.state.provePassword(laptopId, wrong, () => true)).ok, false);
    assert.equal((await of.state.provePassword(laptopId, right, () => true)).ok, true);
  }
  assert.deepEqual(events().slice(0, before.length), before);
  // The newest ones, as many as lead to a lock.
  assert.deepEqual(events().slice(before.length).map(({ at, event, browser }) => [at, event, browser]),
    [4, 3, 2, 1, 0].map(i => [of.clock.now - i * 1_000, "wrong_password", laptopId]));
  // The same for what waits while the database fails. A lock keeps its place there too.
  of.failing.add("database");
  of.onLost = () => { throw Error("x"); };
  await of.state.remove(phoneId);
  for (let i = 0; i < 300; i++) of.state.signOut(laptopId);
  of.failing.clear();
  of.onLost = null;
  of.state.signOut(laptopId);
  const log = events();
  assert.deepEqual([log.filter(({ event }) => event === "removed").length, log.filter(({ event, browser }) => event === "session_not_ended" && browser === laptopId).length], [2, 5]);
  assert.deepEqual(log.slice(0, before.length), before);
});

test("the log has places for what the machine did, and others for what came from afar", () => {
  const entry = (event: Entry["event"], browser: string | null, at: number): Entry => ({ at, event, browser });
  const far = Array.from({ length: 100 }, (_, i) => (["wrong_password", "unchecked_password", "counter_went_back", "session_not_ended", "link_used_twice"] as const)
    .flatMap(event => Array.from({ length: 7 }, (_, n) => entry(event, id(i), n)))).flat();
  const here = Array.from({ length: 250 }, (_, i) => entry((["locked", "revoked", "removed", "returned", "enrolled"] as const)[i % 5]!, null, i));
  const kept = keep([...here, ...far]);
  assert.deepEqual(kept.slice(0, keptEvents), here.slice(-keptEvents));
  assert.equal(kept.length, 2 * keptEvents);
  assert.equal(keptOfOne, 5);
  const one = keep(far.slice(0, 7));
  assert.deepEqual(one.map(({ at }) => at), [2, 3, 4, 5, 6]);
  assert.deepEqual(keep(here.slice(0, 3)), here.slice(0, 3));
  // A watcher that always throws names no browser, and pushes nothing out either.
  const failed = Array.from({ length: 300 }, (_, i) => entry("watcher_failed", null, i));
  assert.deepEqual(keep([...here.slice(0, 3), ...failed]), [...here.slice(0, 3), ...failed.slice(-keptOfOne)]);
});
