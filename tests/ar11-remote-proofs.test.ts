// #49, step 2. Requests, proofs and the one action that a proof lets through. The rule is
// asked by the host's own code. The authenticator is the model of the kit, the slow hash and
// the credential store are simulated.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { inspect } from "node:util";
import type { ProofNote } from "../dashboard/src/live/contracts/service.js";
import { parseIntent } from "../src/dashboard/actions/schema.js";
import { createRequests, type MayAct, type Proof } from "../src/dashboard/host/requests.js";
import type { Session } from "../src/dashboard/host/sessions.js";
import { createProofs, lifeFrom, requestMs, type Begun, type ProofChannel, type ProofResult } from "../src/dashboard/remote/proofs.js";
import { sealHolds } from "../src/dashboard/remote/secrets.js";
import { device, enrol, id, minute, names, ready, addresses, world, type Making, type World } from "./ar11-remote-kit.js";
import { factsFrom, type Working } from "./ar11-remote-sign-in-kit.js";

const right = "seven quiet herons at noon", wrong = "seven quiet herons at dusk";
const [phoneId, laptopId] = [id(1), id(2)];
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();
const policy = { policyVersion: 1 };
let operations = 0;
const action = (body: object) => JSON.stringify({ operationId: `relay:${++operations}`, expectedVersion: 1, ...body });
const thaw = (more: object = {}) => action({ kind: "freeze", enabled: false, ...policy, ...more });
const approve = (taskId = "task-1") => action({ kind: "decide", approvalId: "a1", approved: true, note: "Go on", taskId, taskVersion: 1, ...policy });
const extend = (durationMs: number, confirmed = false) => action({ kind: "session", agentId: "builder", confirmed, durationMs, ...policy });

type Tab = ProofChannel & { session: Session | null; open: boolean };
type Kit = Awaited<ReturnType<typeof kit>>;
// Browser 1 has a passkey and browser 2 the password.
async function kit(t: TestContext, count = 2) {
  const phone = device();
  const of = await ready(t, count, true, { password: right, tries: 0, passkeyOf: number => number === 1 ? phone.row() : device().row() });
  const working = new Map<string, Working>([["builder", { expires: of.clock.now + 60 * minute, tier: "B" }]]);
  const times = { clock: () => of.clock.now, steady: () => of.steady.now };
  const proofs = createProofs({ state: of.state, read: parseIntent, facts: factsFrom(times.clock, working), policy: () => 1, ...times });
  const sessions = new Map<string, Session>();
  const sessionOf = (browser: string) => {
    if (!sessions.has(browser)) sessions.set(browser, { id: browser, transport: "relay", expires: of.clock.now + 30 * 24 * 60 * minute });
    return sessions.get(browser)!;
  };
  let tabs = 0;
  const tab = (browser = phoneId, signedIn = true): Tab => {
    const made: Tab = { browser, handshake: sha256("channel " + ++tabs), session: signedIn ? sessionOf(browser) : null, open: true, isOpen: () => made.open };
    return made;
  };
  const ran: { input: unknown; proven: ProofNote | undefined }[] = [];
  const rule: MayAct = proofs.allows;
  const host = createRequests({ holds: () => true, mayAct: rule, state: null as never, actionMs: 1_000, timers: { set: () => 0, clear() {} },
    actions: { capabilities: () => ({}), async submit(input, origin) { ran.push({ input, proven: origin.proven }); return { status: "confirmed" } as never; } } });
  // What the door does with it. Resolves with the status.
  const act = async (input: unknown, session: Session, given: unknown) =>
    (await host.submit(session, { value: input }, () => {}, given as Proof | null)).status;
  const begin = (on: Tab, body: string | null) => proofs.begin(on, body === null ? { type: "prove_begin", purpose: "sign_in" } : { type: "prove_begin", purpose: "action", body });
  // The challenge as the page computes it, from what it shows. Not with the code of the service.
  const challenge = (on: Tab, begun: Begun, body: string | null) => {
    assert.ok(begun.ok);
    const expires = Buffer.alloc(8);
    expires.writeBigUInt64BE(BigInt(begun.send.expires));
    return sha256(Buffer.concat([Buffer.from("AgentRelay proof 1\0"), on.handshake, Buffer.from(on.browser, "hex"), Buffer.from(begun.send.nonce, "base64url"),
      expires, Buffer.from([body === null ? 1 : 2]), body === null ? Buffer.alloc(32) : sha256(body)]));
  };
  const touch = (on: Tab, begun: Begun, body: string | null, more: Partial<Making> = {}) => {
    assert.ok(begun.ok);
    return { type: "prove", ref: begun.send.ref, passkey: phone.get({ challenge: challenge(on, begun, body), ...more }) };
  };
  const typed = (begun: Begun, text = right) => {
    assert.ok(begun.ok);
    return { type: "prove", ref: begun.send.ref, password: text };
  };
  // The whole way with a password, for a sign-in.
  const password = (text: string, on = tab(laptopId, false)) => proofs.prove(on, typed(begin(on, null), text));
  const proven = async (on: Tab, body: string) => {
    const begun = begin(on, body);
    const result = await proofs.prove(on, on.browser === phoneId ? touch(on, begun, body) : typed(begun));
    assert.ok(result.ok && result.purpose === "action");
    return result;
  };
  const row = (browser: string) => of.state.browser(browser)!;
  const events = () => of.state.log().map(({ event }) => event);
  const refused = (result: Begun | ProofResult, why: string, message = "This action is not allowed from here. This attempt did nothing.") => {
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.why, why);
    // The page gets the sentence of the host and not one word more, but for a move at the machine.
    assert.deepEqual(result.send, { type: "refused", status: 403,
      body: { status: "denied", code: "forbidden", message } });
  };
  return { of, phone, working, proofs, tab, sessionOf, ran, host, act, begin, touch, typed, password, proven, row, events, refused };
}
const pass = (of: World, ms: number, by: "both" | "clock" | "steady" = "both") => {
  if (by !== "steady") of.clock.now += ms;
  if (by !== "clock") of.steady.now += ms;
};
// Whether the seal of a stored row is the right one. The access secret and the pin come from the store.
const sealed = (of: World, browser: string) =>
  sealHolds(of.vault.get(names.pin(browser))!, of.vault.get(names.access(of.state.epoch))!, addresses.page, of.state.browser(browser)!, 1);

test("a passkey signs a browser in, and what changed is stored and sealed", async t => {
  const { of, tab, begin, touch, proofs, row } = await kit(t);
  const on = tab(phoneId, false);
  pass(of, 5_000);
  const begun = begin(on, null);
  assert.ok(begun.ok);
  assert.deepEqual({ ...begun.send, ref: "", nonce: "" }, { type: "prove_with", ref: "", nonce: "", expires: of.clock.now + 120_000, method: "passkey", credential: row(phoneId).passkey!.id, minutes: 0 });
  assert.equal(Buffer.from(begun.send.nonce, "base64url").length, 32);
  pass(of, 1_000);
  const before = row(phoneId);
  const result = await proofs.prove(on, touch(on, begun, null, { flags: 0x1d }));
  assert.ok(result.ok && result.purpose === "sign_in");
  assert.deepEqual([result.at, result.holds(), result.send], [of.clock.now, true, { type: "proved", ref: begun.send.ref }]);
  // Nothing else in the row, and nothing that the seal of the pin covers.
  assert.deepEqual(row(phoneId), { ...before, provenAt: of.clock.now, usedAt: of.clock.now, seal: row(phoneId).seal, passkey: { ...before.passkey!, counter: 8, backedUp: true } });
  assert.equal(sealed(of, phoneId), true);
  assert.deepEqual(await of.restart(), { ok: true });
  assert.deepEqual([of.inside().length, of.state.browser(phoneId)!.provenAt], [2, result.at]);
});

test("a proof that ends for another reason than a new rule or task says nothing of a change", async t => {
  const { of, tab, proven, proofs, working, begin, touch, refused } = await kit(t);
  const on = tab(), first = { expires: of.clock.now + 60 * minute, tier: "B" } as const;
  // The agent is gone, so its session is only for the machine. No rule and no task is another one.
  const { action, given, session } = await proven(on, extend(7_200_000));
  working.delete("builder");
  assert.deepEqual([proofs.allows(action, session, given), proofs.why(action, session, given)], [false, null]);
  // The page is gone.
  working.set("builder", first);
  const body = extend(7_200_000), begun = begin(on, body), frame = touch(on, begun, body);
  on.open = false;
  refused(await proofs.prove(on, frame), "over");
});

test("the password signs a browser in and clears its own tries", async t => {
  const { of, password, row, events, refused } = await kit(t);
  refused(await password(wrong), "refused");
  assert.equal(row(laptopId).tries, 1);
  pass(of, 1_000);
  const result = await password(right);
  assert.ok(result.ok && result.purpose === "sign_in");
  assert.deepEqual([row(laptopId).tries, row(laptopId).provenAt, sealed(of, laptopId)], [0, of.clock.now, true]);
  assert.deepEqual(events(), ["wrong_password"]);
  assert.deepEqual(await of.restart(), { ok: true });
  assert.equal(of.inside().length, 2);
});

test("each kind that may pass runs once, with its proof on the receipt", async t => {
  const { of, tab, proven, act, ran } = await kit(t);
  for (const browser of [phoneId, laptopId]) for (const body of [thaw(), approve(), extend(7_200_000), action({ kind: "pause", agentId: "builder", paused: false, ...policy })]) {
    pass(of, 1_000);
    const on = tab(browser), result = await proven(on, body);
    assert.deepEqual(result.action, JSON.parse(body));
    assert.deepEqual(Object.getOwnPropertyDescriptors(result.given), {
      method: { value: browser === phoneId ? "passkey" : "password", writable: false, enumerable: true, configurable: false },
      at: { value: of.clock.now, writable: false, enumerable: true, configurable: false } });
    assert.ok(Object.isFrozen(result.given));
    assert.equal(await act(result.action, result.session, result.given), 200);
    assert.equal(ran.at(-1)!.input, result.action);
    assert.deepEqual(ran.at(-1)!.proven, { method: browser === phoneId ? "passkey" : "password", at: of.clock.now });
    // Used up.
    assert.equal(await act(result.action, result.session, result.given), 403);
  }
  assert.equal(ran.length, 8);
});

test("the sentence for a refusal is the one of the host", async t => {
  const { tab, sessionOf, host, begin } = await kit(t);
  const answer = await host.submit(sessionOf(phoneId), { value: {} }, () => {}, null);
  const refusal = begin(tab(), "{}");
  assert.deepEqual({ type: "refused", ...answer }, refusal.send);
});

test("an action without a proof or with a made-up one does not run", async t => {
  const { tab, sessionOf, proven, act, ran, begin, touch, proofs } = await kit(t);
  const body = thaw(), on = tab();
  const plain = async () => assert.equal(await act(JSON.parse(body), sessionOf(phoneId), null), 403);
  await plain();
  const begun = begin(on, body);
  await plain();
  const real = await proofs.prove(on, touch(on, begun, body));
  assert.ok(real.ok && real.purpose === "action");
  await plain();
  const { given } = real, { method, at } = given;
  const forged = [{ method, at }, Object.freeze({ method, at }), Object.freeze({ ...given }), Object.freeze(JSON.parse(JSON.stringify(given))),
    Object.freeze(Object.create(given, { method: { value: method }, at: { value: at } })), Object.freeze(structuredClone(given)), new Proxy(given, {}),
    undefined, true, 1, "passkey", {}, []];
  for (const other of forged) assert.equal(await act(real.action, real.session, other), 403, inspect(other));
  // Not used up by any of these.
  assert.equal(await act(real.action, real.session, given), 200);
  assert.equal(ran.length, 1);

  // For another session, for an equal action, and for one that was read again. Each question uses it up.
  const other = await proven(tab(), body);
  assert.equal(await act(other.action, sessionOf(laptopId), other.given), 403);
  assert.equal(await act(other.action, other.session, other.given), 403);
  const equal = await proven(tab(), body);
  assert.equal(await act(structuredClone(equal.action), equal.session, equal.given), 403);
  const [first, second] = [await proven(tab(), body), await proven(tab(), body)];
  assert.equal(await act(first.action, first.session, second.given), 403);
  assert.equal(await act({ ...first.session }, first.session, first.given), 403);
  assert.equal(ran.length, 1);
});

test("the kept action cannot be changed after the touch, at any depth", async t => {
  const { tab, proofs, touch, act, ran, of } = await kit(t);
  const body = approve();
  const deep = createProofs({ state: of.state, facts: factsFrom(() => of.clock.now), policy: () => 1, clock: () => of.clock.now, steady: () => of.steady.now,
    read: input => ({ intent: { ...(input as object), inner: { list: [{ a: 1 }] } } as never }) });
  const on = tab();
  const begun = deep.begin(on, { type: "prove_begin", purpose: "action", body });
  const result = await deep.prove(on, touch(on, begun, body));
  assert.ok(result.ok && result.purpose === "action");
  const { inner } = result.action as { inner: { list: { a: number }[] } };
  for (const change of [() => { (result.action as { note: string }).note = "x"; }, () => { inner.list = []; }, () => { inner.list.push({ a: 2 }); }, () => { inner.list[0]!.a = 2; }]) {
    assert.throws(change, TypeError);
  }
  // Another service object knows nothing of it.
  assert.equal(proofs.allows(result.action, result.session, result.given), false);
  assert.equal(await act(result.action, result.session, result.given), 403);
  assert.equal(ran.length, 0);
});

test("what can be refused without a proof is refused before the operator touches", async t => {
  const { of, tab, begin, refused, working, proofs } = await kit(t);
  // Why, the action, and the reason when it is a move at the machine.
  const cases: [string, string, string?][] = [
    ["form", ""], ["form", "null"], ["form", "[]"], ["form", "7"], ["form", "{"], ["form", "{}"], ["form", thaw({ extra: 1 })], ["form", thaw({ policyVersion: 0 })],
    // Half a character, in an action that is right otherwise. As it is, and as an escape.
    ["form", approve().replace("Go on", "Go \uD800 on")], ["form", approve().replace("Go on", "Go \\uD800 on")], ["form", approve().replace("Go on", "Go \\udc00\\ud800 on")],
    ["form", approve("\uDFFF")],
    ["kind", action({ kind: "freeze", enabled: true, ...policy })], ["kind", action({ kind: "pause", agentId: "builder", paused: true, ...policy })],
    ["kind", action({ kind: "decide", approvalId: "a1", approved: false, note: "No", taskId: "t", taskVersion: 1, ...policy })],
    ["kind", action({ kind: "revoke", agentId: "builder", ...policy })], ["kind", action({ kind: "tier", agentId: "builder", tier: "C", confirmed: true, ...policy }), "It decides how much agents may do without asking you."],
    ["kind", action({ kind: "inbox_hold", minutes: 5, ...policy }), "These limits hold agents back while you are away."],
    ["kind", action({ kind: "session", agentId: "nobody", confirmed: true, durationMs: 7_200_000, ...policy }), "This agent has no working session here. A new one starts only there."],
    // Not later than the end that it has, so it is free.
    ["kind", extend(1_800_000)],
    ["kind", thaw().replace("relay:", "local:")], ["kind", thaw().replace("relay:", "")]
  ];
  for (const [why, body, reason] of cases) refused(begin(tab(), body), why, reason && `Only at the machine. ${reason} This attempt did nothing.`);
  // Deeper, and in the name of a field. Nobody reads that action.
  let read = 0;
  const lax = createProofs({ state: of.state, facts: factsFrom(() => of.clock.now), policy: () => 1, clock: () => of.clock.now, steady: () => 1,
    read: () => { read++; return { intent: JSON.parse(thaw()) }; } });
  const ask = (body: string) => lax.begin(tab(), { type: "prove_begin", purpose: "action", body });
  for (const body of ['{"a":["\\ud800"]}', '{"a":{"b":"x\\uDC00"}}', '{"\\ud800":1}', '["\\udfff\\ud800"]']) refused(ask(body), "form");
  // As it is, in a value that JSON.parse drops.
  refused(ask('{"a":"\uD800","a":1}'), "form");
  assert.equal(read, 0);
  assert.equal(ask('{"a":["\\ud83d\\udd12"]}').ok, true);
  // Two halves that belong together are one character, however they are written.
  for (const note of ["\u{1F512}", "\\ud83d\\udd12"]) assert.equal(begin(tab(), approve().replace("Go on", note)).ok, true);
  refused(begin(tab(phoneId, false), thaw()), "not_signed_in");
  // A session that is over is none, also while the channel still names it.
  for (const [left, fine] of [[1, true], [0, false], [-1, false], [Number.NaN, false]] as const) {
    const on = tab();
    on.session = { ...on.session!, expires: of.clock.now + left };
    if (fine) assert.equal(begin(on, thaw()).ok, true); else refused(begin(on, thaw()), "not_signed_in");
  }
  // The session of another browser is none.
  const mixed = tab();
  mixed.session = { ...mixed.session!, id: laptopId };
  refused(begin(mixed, thaw()), "not_signed_in");
  for (const frame of [null, 7, "prove_begin", [], {}, { type: "prove_begin" }, { type: "prove", purpose: "sign_in" }, { type: "prove_begin", purpose: "creation" },
    { type: "prove_begin", purpose: "sign_in", body: thaw() }, { type: "prove_begin", purpose: "action" }, { type: "prove_begin", purpose: "action", body: JSON.parse(thaw()) }]) {
    refused(proofs.begin(tab(), frame), "form");
  }
  working.set("builder", { expires: of.clock.now, tier: "C" });
  refused(begin(tab(), extend(1_800_000)), "unconfirmed");
  assert.equal(begin(tab(), extend(1_800_000, true)).ok, true);
  working.set("builder", { expires: of.clock.now + 1, tier: "C" });
  assert.equal(begin(tab(), extend(1_800_000)).ok, true);
  working.set("builder", { expires: of.clock.now, tier: "B" });
  assert.equal(begin(tab(), extend(1_800_000)).ok, true);
  const failing = createProofs({ state: of.state, read: parseIntent, facts: () => { throw Error("x"); }, policy: () => 1, clock: () => 1, steady: () => 1 });
  refused(failing.begin(tab(), { type: "prove_begin", purpose: "action", body: extend(7_200_000) }), "kind");
  const gone = tab();
  gone.open = false;
  refused(begin(gone, null), "not_now");
  refused(begin(tab(id(9)), null), "not_now");
  of.state.turnOff();
  refused(begin(tab(), null), "not_now");
});

test("an action of 16,384 bytes may ask for a proof, one byte more is not even parsed", async t => {
  const { of, tab, refused } = await kit(t);
  let read = 0;
  const proofs = createProofs({ state: of.state, facts: factsFrom(() => of.clock.now), policy: () => 1, clock: () => of.clock.now, steady: () => of.steady.now,
    read: input => { read++; return parseIntent(input); } });
  // Filled up with spaces.
  const sized = (bytes: number) => { const body = thaw(); return body + " ".repeat(bytes - Buffer.byteLength(body)); };
  const ask = (body: string) => proofs.begin(tab(), { type: "prove_begin", purpose: "action", body });
  assert.equal(Buffer.byteLength(sized(16_384)), 16_384);
  assert.equal(ask(sized(16_384)).ok, true);
  assert.equal(read, 1);
  refused(ask(sized(16_385)), "too_large");
  // Two bytes for each letter, so characters are not what is counted.
  refused(ask(JSON.stringify("\u00e9".repeat(8_192))), "too_large");
  refused(ask("{".repeat(16_385)), "too_large");
  assert.equal(read, 1);
});

test("a request lives 120,000 ms, by each clock, up to the start of the action", async t => {
  assert.equal(requestMs, 120_000);
  for (const by of ["both", "clock", "steady"] as const) for (const browser of [phoneId, laptopId]) for (const [ms, fine] of [[120_000, true], [120_001, false]] as const) {
    const label = `${by} ${browser === phoneId ? "passkey" : "password"} ${ms}`;
    // Late with the answer.
    const late = await kit(t);
    const on = late.tab(browser), body = thaw();
    const answer = (begun: Begun, on: Tab, body: string | null) => browser === phoneId ? late.touch(on, begun, body) : late.typed(begun);
    const begun = late.begin(on, body);
    pass(late.of, ms, by);
    const result = await late.proofs.prove(on, answer(begun, on, body));
    assert.equal(result.ok, fine, label);
    if (!result.ok) late.refused(result, "over");
    // A password that comes too late is no try and is not hashed.
    assert.deepEqual([late.of.hashes.count, late.row(browser).tries], [fine && browser === laptopId ? 1 : 0, 0], label);
    // In time with the answer, late with the action.
    const tab = late.tab(browser), next = late.begin(tab, body);
    const done = await late.proofs.prove(tab, answer(next, tab, body));
    assert.ok(done.ok && done.purpose === "action");
    pass(late.of, ms, by);
    assert.equal(await late.act(done.action, done.session, done.given), fine ? 200 : 403, label);
    assert.equal(late.ran.length, fine ? 1 : 0, label);
    // And a sign-in.
    const locked = late.tab(browser, false), asked = late.begin(locked, null);
    const signed = await late.proofs.prove(locked, answer(asked, locked, null));
    assert.ok(signed.ok && signed.purpose === "sign_in");
    pass(late.of, ms, by);
    assert.equal(signed.holds(), fine, label);
  }
});

test("a hash that ends too late starts nothing, and a clock that is set back adds no time", async t => {
  for (const [ms, fine] of [[120_000, true], [120_001, false]] as const) {
    const { of, tab, begin, typed, proofs, refused, row, events } = await kit(t);
    const on = tab(laptopId), before = row(laptopId).provenAt, { arrived, release } = of.holdHash();
    const running = proofs.prove(on, typed(begin(on, thaw())));
    await arrived;
    of.steady.now += ms;
    of.clock.now -= minute;
    release();
    const result = await running;
    assert.equal(result.ok, fine);
    if (fine) continue;
    refused(result, "changed");
    // It was right, so it costs no try.
    assert.deepEqual([row(laptopId).provenAt, row(laptopId).tries, events()], [before, 0, []]);
  }
  const broken = { wall: 5 }, life = lifeFrom({ clock: () => broken.wall, steady: () => 5 });
  assert.equal(life.fresh(), true);
  broken.wall = Number.NaN;
  assert.equal(life.fresh(), false);
});

test("an answer counts once, on its own connection and for its own action", async t => {
  const { of, tab, begin, touch, typed, proofs, refused, ran } = await kit(t);
  const [first, second] = [tab(), tab()], body = approve();
  const begun = begin(first, body), answer = touch(first, begun, body);
  // Another connection of the same browser, without and with a request of its own.
  refused(await proofs.prove(second, answer), "form");
  const own = begin(second, body);
  assert.ok(own.ok);
  refused(await proofs.prove(second, { ...answer, ref: own.send.ref }), "refused");
  assert.equal((await proofs.prove(first, answer)).ok, true);
  refused(await proofs.prove(first, answer), "form");
  // For another task, kind, purpose, or with one byte more.
  for (const shown of [approve("task-2"), thaw(), body + " ", null]) {
    const on = tab();
    refused(await proofs.prove(on, touch(on, begin(on, body), shown)), "refused");
  }
  const locked = tab(phoneId, false);
  refused(await proofs.prove(locked, touch(locked, begin(locked, null), body)), "refused");
  // A new request replaces the old one, also when it is refused itself.
  const on = tab(), old = begin(on, body), stale = touch(on, old, body);
  begin(on, body);
  refused(await proofs.prove(on, stale), "form");
  const again = begin(on, body);
  refused(begin(on, "{}"), "form");
  refused(await proofs.prove(on, touch(on, again, body)), "form");
  // A failed answer uses the request up, whatever was wrong with it.
  for (const spoil of [(item: object) => ({ ...item, more: 1 }), (item: object) => ({ ...item, ref: "x" }), () => null, (item: object) => ({ ...item, password: right }),
    (item: object) => ({ ...item, type: "proof" })]) {
    const next = begin(on, body), good = touch(on, next, body);
    refused(await proofs.prove(on, spoil(good)), "form");
    refused(await proofs.prove(on, good), "form");
  }
  // A passkey that is not the one of this browser, and a password from a passkey browser.
  const other = begin(on, body);
  assert.ok(other.ok);
  refused(await proofs.prove(on, { type: "prove", ref: other.send.ref, passkey: device().get({ challenge: Buffer.alloc(32) }) }), "refused");
  const before = of.dump();
  refused(await proofs.prove(on, typed(begin(on, body))), "refused");
  const laptop = tab(laptopId);
  refused(await proofs.prove(laptop, touch(laptop, begin(laptop, body), body)), "refused");
  assert.deepEqual([of.dump(), of.hashes.count], [before, 0], "not compared, not counted");
  assert.equal(ran.length, 0);
});

test("the state asks again by itself whether a passkey may prove anything", async t => {
  const { of, phone, tab, begin, refused } = await kit(t);
  const challenge = Buffer.alloc(32, 5), before = of.dump();
  const prove = (browser = phoneId, still: () => unknown = () => true) => of.state.provePasskey(browser, phone.get({ challenge }), challenge, still as () => boolean);
  const no = (why: string) => ({ ok: false, why });
  assert.deepEqual([prove(laptopId), prove(id(9)), prove(phoneId, () => false), prove(phoneId, () => 1)], [no("refused"), no("changed"), no("changed"), no("changed")]);
  assert.equal(of.dump(), before);
  assert.equal(prove().ok, true);
  of.state.turnOff();
  assert.deepEqual(prove(), no("changed"));
  // An address that no passkey can belong to. Only the database can have one.
  of.db.exec("UPDATE dash_remote_self SET page='https://127.0.0.1'");
  await of.restart();
  assert.deepEqual(prove(), no("changed"), "the seals cover the address");
  refused(begin(tab(), null), "not_now");
});

test("a counter that went back is refused, kept and shown at the machine", async t => {
  const { of, tab, begin, touch, proofs, refused, row, events } = await kit(t);
  const on = tab(), body = thaw();
  assert.equal((await proofs.prove(on, touch(on, begin(on, body), body, { counter: 20 }))).ok, true);
  pass(of, 1_000);
  const before = row(phoneId);
  for (const counter of [20, 19, 0]) refused(await proofs.prove(on, touch(on, begin(on, body), body, { counter })), "refused");
  assert.deepEqual(row(phoneId), before);
  // Once, however often the copy comes. Or it could push everything else out of the log.
  assert.deepEqual(events(), ["counter_went_back"]);
  for (let count = 0; count < 250; count++) refused(await proofs.prove(on, touch(on, begin(on, body), body, { counter: 20 })), "refused");
  assert.deepEqual(events(), ["counter_went_back"]);
  // Any other flaw writes nothing.
  const dump = of.dump();
  refused(await proofs.prove(on, touch(on, begin(on, body), body, { counter: 3, flags: 0x09 })), "refused");
  assert.equal(of.dump(), dump);
  assert.equal((await proofs.prove(on, touch(on, begin(on, body), body, { counter: 21 }))).ok, true);
  // After a good proof it is news again.
  for (let count = 0; count < 2; count++) refused(await proofs.prove(on, touch(on, begin(on, body), body, { counter: 5 })), "refused");
  assert.deepEqual(events(), ["counter_went_back", "counter_went_back"]);
  // A good one that was not saved is none.
  of.failing.add("database");
  refused(await proofs.prove(on, touch(on, begin(on, body), body, { counter: 22 })), "database");
  of.failing.clear();
  refused(await proofs.prove(on, touch(on, begin(on, body), body, { counter: 5 })), "refused");
  assert.equal(events().length, 2);
});

type Event = "revoke" | "lock" | "turnOff" | "remove" | "signOut" | "setPassword" | "removePassword" | "startOver" | "stop" | "close";
async function happen({ of }: Kit, on: Tab, what: Event) {
  if (what === "close") on.open = false;
  else if (what === "remove" || what === "signOut") await of.state[what](on.browser);
  else if (what === "setPassword") assert.deepEqual(await of.state.setPassword("another quiet morning"), { ok: true });
  else await of.state[what]();
}
const events: Event[] = ["revoke", "lock", "turnOff", "remove", "signOut", "setPassword", "removePassword", "startOver", "stop", "close"];

test("waits 6, 7 and 9: what happens before the answer or before the action wins", async t => {
  for (const what of events) for (const browser of [phoneId, laptopId]) {
    const label = `${what} ${browser === phoneId ? "passkey" : "password"}`;
    // Between the request and the answer.
    const early = await kit(t), on = early.tab(browser), body = thaw();
    const begun = early.begin(on, body);
    const answer = browser === phoneId ? early.touch(on, begun, body) : early.typed(begun);
    await happen(early, on, what);
    const provenAt = early.row(browser)?.provenAt;
    pass(early.of, 1);
    early.refused(await early.proofs.prove(on, answer), "over");
    assert.equal(early.row(browser)?.provenAt, provenAt, label);
    // Between the answer and the action, also in the very turn after it was handed over.
    for (const handed of [false, true]) {
      const late = await kit(t), tab = late.tab(browser), done = await late.proven(tab, body);
      const running = handed ? late.act(done.action, done.session, done.given) : null;
      // A new password changes nothing before its hash and its entry are made, and an action
      // that was handed over runs before that. Everything else counts in its first turn.
      const first = handed && what === "setPassword" ? 200 : 403;
      const happening = happen(late, tab, what);
      if (running) assert.equal(await running, first, label);
      await happening;
      if (!running) {
        assert.equal(await late.act(done.action, done.session, done.given), 403, label);
        assert.equal(late.proofs.allows(done.action, done.session, done.given), false, label);
      }
      assert.equal(late.ran.length, first === 200 ? 1 : 0, label);
    }
  }
});

test("wait 6: what happens while a password waits in the line or is hashed wins, and only the try stays", async t => {
  for (const what of events.filter(name => name !== "setPassword")) for (const text of [right, wrong]) {
    const kitted = await kit(t, 4), { of, tab, begin, typed, proofs, refused, row, events: log } = kitted;
    const [on, second] = [tab(laptopId), tab(laptopId)];
    const { arrived, release } = of.holdHash();
    const running = proofs.prove(on, typed(begin(on, thaw()), text));
    refused(await proofs.prove(second, typed(begin(second, thaw()), text)), "busy");
    const waiting = of.state.provePassword(id(4), text, () => second.open);
    await arrived;
    assert.equal(row(laptopId).tries, 1, "counted and saved before the hash");
    assert.equal(of.db.prepare("SELECT tries FROM dash_remote_browsers WHERE id=?").get(laptopId)!.tries, 1);
    pass(of, 1);
    second.open = what !== "close";
    await happen(kitted, on, what);
    // What the store still does after a revoke is not the point here.
    await of.idle();
    const after = row(laptopId), logged = log();
    release();
    refused(await running, "changed");
    // Of another browser, so what happened to this one alone does not touch it.
    const alone = what === "remove" || what === "signOut";
    if (alone) assert.equal((await waiting).ok, text === right, what);
    else assert.deepEqual(await waiting, { ok: false, why: "changed" });
    assert.equal(of.hashes.count, alone ? 2 : 1, "what waited is not hashed");
    if (what !== "stop") await of.idle();
    // A right one gives its try back. A wrong one stays counted, where there is still a count.
    const tries = after ? Math.max(0, after.tries - (text === right ? 1 : 0)) : 0;
    if (what !== "stop") assert.deepEqual(row(laptopId), after && { ...after, tries }, what);
    assert.equal(tries, text === wrong && !["remove", "removePassword", "startOver"].includes(what) ? 1 : what === "stop" ? tries : 0, what);
    const more = what === "stop" || text === right ? [] : Array(alone ? 2 : 1).fill("wrong_password");
    assert.deepEqual(log(), [...logged, ...more], what);
  }
});

test("a revoke in any turn after the last answer still wins", async t => {
  const before = new Set<string>(), after = new Set<string>();
  for (const browser of [phoneId, laptopId]) for (let turns = 0; turns < 12; turns++) {
    const { of, tab, begin, touch, typed, proofs, act, ran } = await kit(t);
    const on = tab(browser), body = thaw(), begun = begin(on, body);
    const running = proofs.prove(on, browser === phoneId ? touch(on, begun, body) : typed(begun));
    let revoked = false;
    const other = (async () => { for (let turn = 0; turn < turns; turn++) await null; of.state.revoke(); revoked = true; })();
    const done = await running;
    if (done.ok && done.purpose === "action") {
      const lost = revoked;
      (lost ? before : after).add(browser);
      const acted = act(done.action, done.session, done.given);
      await other;
      // What the caller holds already is worth nothing after a revoke.
      if (lost) assert.equal(await acted, 403, `${browser} ${turns}`);
      assert.equal(ran.length, await acted === 200 ? 1 : 0);
    }
    await other;
    of.db.close();
  }
  // Both ways really occurred, for each of the two.
  assert.deepEqual([before, after].map(seen => [...seen].sort()), [[phoneId, laptopId], [phoneId, laptopId]]);
});

test("a browser that was let back in needs a proof of its own time", async t => {
  const { of, tab, begin, touch, proofs, refused } = await kit(t);
  const on = tab(), body = thaw(), begun = begin(on, body), answer = touch(on, begun, body);
  of.state.revoke();
  await of.idle();
  assert.deepEqual(await of.state.letBackIn([phoneId]), { ok: true });
  refused(await proofs.prove(on, answer), "over");
  assert.equal((await proofs.prove(on, touch(on, begin(on, body), body))).ok, true);
});

test("a proof that is not saved did not happen", async t => {
  for (const commit of ["database", "before"] as const) {
    const { of, tab, begin, touch, proofs, refused, row, password } = await kit(t);
    pass(of, 1_000);
    const before = row(phoneId), on = tab();
    if (commit === "database") of.failing.add("database"); else of.commitFails = "before";
    refused(await proofs.prove(on, touch(on, begin(on, thaw()), JSON.stringify({}))), "refused");
    const body = thaw();
    refused(await proofs.prove(on, touch(on, begin(on, body), body)), "database");
    assert.deepEqual(row(phoneId), before);
    // The try counts in memory, and nothing is hashed.
    refused(await password(right), "database");
    assert.deepEqual([row(laptopId).tries, of.hashes.count], [1, 0]);
    of.failing.clear();
    of.commitFails = null;
    assert.equal((await password(right)).ok, true);
    assert.equal(row(laptopId).tries, 0);
  }
  // The count is saved and the good answer is not.
  const { of, tab, begin, typed, proofs, refused, row } = await kit(t);
  const on = tab(laptopId), before = row(laptopId), { arrived, release } = of.holdHash();
  const running = proofs.prove(on, typed(begin(on, thaw())));
  await arrived;
  of.failing.add("database");
  release();
  refused(await running, "database");
  // It was right, so its try is given back, and the next write saves that.
  assert.deepEqual(row(laptopId), before);
  assert.equal(of.db.prepare("SELECT tries FROM dash_remote_browsers WHERE id=?").get(laptopId)!.tries, 1);
});

test("a later end is compared at the moment of the action", async t => {
  const { of, tab, proven, act, working, ran } = await kit(t);
  const body = extend(7_200_000);
  const changes: [Working | null, number][] = [[{ expires: of.clock.now + 7_200_000, tier: "B" }, 403], [{ expires: of.clock.now + 7_199_999, tier: "B" }, 200], [null, 403],
    [{ expires: of.clock.now, tier: "C" }, 403]];
  for (const [now, status] of changes) {
    working.set("builder", { expires: of.clock.now + 1, tier: "B" });
    const done = await proven(tab(), body);
    if (now) working.set("builder", now); else working.delete("builder");
    assert.equal(await act(done.action, done.session, done.given), status);
  }
  assert.equal(ran.length, 1);
});

test("one connection has one password in the line, and one hash runs at a time", async t => {
  const { of, tab, begin, typed, proofs, refused } = await kit(t);
  const { arrived, release } = of.holdHash();
  const on = tab(laptopId), others = [tab(laptopId), tab(laptopId), tab(laptopId)];
  const running = proofs.prove(on, typed(begin(on, null)));
  // Other connections of the same browser have no place of their own.
  for (const item of others) refused(await proofs.prove(item, typed(begin(item, null))), "busy");
  await arrived;
  for (let more = 0; more < 5; more++) refused(begin(on, null), "busy");
  refused(await proofs.prove(on, typed({ ok: true, send: { ref: "x" } } as Begun)), "form");
  assert.equal(of.hashes.count, 1);
  release();
  assert.equal((await running).ok, true);
  for (const item of others) assert.equal((await proofs.prove(item, typed(begin(item, null)))).ok, true);
  assert.deepEqual([of.hashes.count, of.hashes.most], [4, 1]);
  assert.equal(begin(on, null).ok, true);
});

test("no secret, password, challenge or key shows in an answer, the state, the database or an error", async t => {
  const { of, tab, begin, touch, typed, proofs, phone } = await kit(t);
  const on = tab(), laptop = tab(laptopId), body = thaw(), begun = begin(on, body), answer = touch(on, begun, body);
  const said: unknown[] = [proofs, of.state, await proofs.prove(on, answer), await proofs.prove(laptop, typed(begin(laptop, body))),
    await proofs.prove(laptop, typed(begin(laptop, body), wrong)), begin(on, body), await proofs.prove(on, answer)];
  of.hashes.fails = true;
  said.push(await proofs.prove(laptop, typed(begin(laptop, body))));
  const challenge = JSON.parse(Buffer.from(answer.passkey.clientData, "base64url").toString()).challenge as string;
  assert.equal(challenge.length, 43);
  const text = said.map(item => inspect(item, { depth: 9, showHidden: true })).join("\n");
  const stored = of.dump() + fs.readdirSync(of.home).map(file => fs.readFileSync(join(of.home, file), "latin1")).join("\n");
  assert.equal(phone.id.length > 10 && answer.passkey.signature.length > 60, true);
  for (const hidden of [right, wrong, answer.passkey.signature, challenge, Buffer.from(challenge, "base64url").toString("hex"), ...of.seen]) {
    assert.equal(text.includes(hidden), false);
    assert.equal(stored.includes(hidden), false);
  }
});

test("only proofs.ts makes the object that the door gets", () => {
  const folder = "src/dashboard/remote";
  const makes = fs.readdirSync(folder).filter(file => /\bProof\b/.test(fs.readFileSync(join(folder, file), "utf8")));
  assert.deepEqual(makes, ["proofs.ts"]);
  const text = fs.readFileSync(join(folder, "proofs.ts"), "utf8");
  assert.equal(text.match(/made\.set\(/g)!.length, 1);
  assert.equal(text.match(/Object\.freeze\(\{ \.\.\.note/g)!.length, 1);
  // The other kind has its own place, list and type.
  assert.equal(text.match(/covers\.set\(/g)!.length, 1);
  assert.equal(text.match(/\bcovering: true\b/g)!.length, 1);
  assert.equal(text.match(/\bas Covering\b/g)!.length, 1);
  assert.equal(text.match(/\bas Proof\b/g)!.length, 1);
});

test("a request and its proof do not outlive the session of their channel, or a change of it", async t => {
  type Change = [string, (on: Tab, of: World) => void];
  const changes: Change[] = [["ended", on => { on.session = null; }], ["another one", on => { on.session = { ...on.session! }; }],
    ["over by the clock", (on, of) => { (on.session as { expires: number }).expires = of.clock.now; }],
    ["cannot be asked", on => Object.defineProperty(on, "session", { get() { throw Error("x"); } })]];
  for (const [label, change] of changes) for (const browser of [phoneId, laptopId]) for (const body of [thaw(), null]) {
    const { of, tab, begin, touch, typed, proofs, refused, row, host, ran } = await kit(t);
    const own = () => { const on = tab(browser); on.session = { ...on.session! }; return on; };
    const answer = (on: Tab, begun: Begun) => browser === phoneId ? touch(on, begun, body) : typed(begun);
    // Between the request and the answer.
    const early = own(), asked = begin(early, body), before = row(browser), sent = answer(early, asked);
    change(early, of);
    refused(await proofs.prove(early, sent), "over");
    assert.deepEqual([row(browser), of.hashes.count], [before, 0], label);
    // During the hash.
    if (browser === laptopId) {
      const on = own(), { arrived, release } = of.holdHash(), running = proofs.prove(on, typed(begin(on, body)));
      await arrived;
      change(on, of);
      release();
      refused(await running, "changed");
      assert.deepEqual(row(browser), before, label);
    }
    // Between the proof and what it was for.
    const late = own(), done = await proofs.prove(late, answer(late, begin(late, body)));
    assert.ok(done.ok);
    const { session } = late;
    change(late, of);
    if (done.purpose === "sign_in") assert.equal(done.holds(), false, label);
    else assert.equal((await host.submit(session!, { value: done.action }, () => {}, done.given)).status, 403, label);
    assert.equal(ran.length, 0);
  }
  // A locked page that got a session meanwhile.
  const { tab, begin, touch, proofs, refused, sessionOf } = await kit(t);
  const on = tab(phoneId, false), sent = touch(on, begin(on, null), null);
  on.session = sessionOf(phoneId);
  refused(await proofs.prove(on, sent), "over");
});

test("a proof that is stored is answered as one, also when its time runs out in that turn", async t => {
  const { of, tab, begin, typed, touch, row } = await kit(t);
  for (const browser of [phoneId, laptopId]) {
    // The clock passes the end as soon as the proof is stored.
    const steady = () => of.state.browser(browser)!.provenAt === of.clock.now ? 200_000 : 0;
    const proofs = createProofs({ state: of.state, read: parseIntent, facts: factsFrom(() => of.clock.now), policy: () => 1, clock: () => of.clock.now, steady });
    pass(of, 1_000);
    const on = tab(browser), body = thaw(), begun = proofs.begin(on, { type: "prove_begin", purpose: "action", body });
    const done = await proofs.prove(on, browser === phoneId ? touch(on, begun, body) : typed(begun));
    assert.deepEqual([done.ok, row(browser).provenAt], [true, of.clock.now]);
    // The action still looks at its own time.
    assert.ok(done.ok && done.purpose === "action");
    assert.equal(proofs.allows(done.action, done.session, done.given), false);
  }
  assert.equal(begin(tab(), thaw()).ok, true);
});

test("whatever throws while the door asks is a no, and uses the proof up", async t => {
  const { of, tab, touch, ran, working } = await kit(t);
  let broken: "facts" | "clock" | null = null;
  const proofs = createProofs({ state: of.state, read: parseIntent, steady: () => of.steady.now,
    facts: () => { if (broken === "facts") throw Error("x"); return factsFrom(() => of.clock.now, working)(); }, policy: () => 1,
    clock: () => { if (broken === "clock") throw Error("x"); return of.clock.now; } });
  for (const what of ["facts", "clock"] as const) {
    const on = tab(), body = extend(7_200_000);
    const done = await proofs.prove(on, touch(on, proofs.begin(on, { type: "prove_begin", purpose: "action", body }), body));
    assert.ok(done.ok && done.purpose === "action");
    broken = what;
    assert.equal(proofs.allows(done.action, done.session, done.given), false, what);
    broken = null;
    assert.equal(proofs.allows(done.action, done.session, done.given), false, what);
  }
  assert.equal(ran.length, 0);
});

test("each request has a nonce, a name and a challenge of its own", async t => {
  const { tab, begin, touch, proofs, refused } = await kit(t);
  const on = tab(), body = thaw(), seen = { nonce: new Set<string>(), ref: new Set<string>() };
  for (let count = 0; count < 20; count++) {
    const begun = begin(on, body);
    assert.ok(begun.ok);
    seen.nonce.add(begun.send.nonce);
    seen.ref.add(begun.send.ref);
  }
  assert.deepEqual([seen.nonce.size, seen.ref.size], [20, 20]);
  // Same connection, action and time: an answer for the first is none for the second.
  const first = touch(on, begin(on, body), body), second = begin(on, body);
  assert.ok(second.ok);
  refused(await proofs.prove(on, { ...first, ref: second.send.ref }), "refused");
});

test("an answer of a passkey with a field that nobody knows is refused", async t => {
  const { of, tab, begin, touch, proofs, refused } = await kit(t);
  const on = tab(), before = of.dump();
  for (const more of [{ key: "x" }, { algorithm: -7 }, { type: "public-key" }, { __proto: 1 }]) {
    const answer = touch(on, begin(on, null), null);
    refused(await proofs.prove(on, { ...answer, passkey: { ...answer.passkey, ...more } }), "form");
  }
  assert.equal(of.dump(), before);
  assert.equal((await proofs.prove(on, touch(on, begin(on, null), null))).ok, true);
});

test("a page at localhost proves something only where a test asks for it", async t => {
  const phone = device(), challenge = Buffer.alloc(32, 5), page = "http://localhost:4180";
  const answer = () => phone.get({ challenge, origin: page, party: "localhost" });
  for (const localPage of [undefined, false, true]) {
    const of = world(t);
    if (!localPage) assert.deepEqual(await of.open(undefined, { localPage }).setUp({ ...addresses, page }), { ok: false, why: "address" });
    assert.deepEqual(await of.open(undefined, { localPage: true }).setUp({ ...addresses, page }), { ok: true });
    of.abandon();
    enrol(of, 1, () => phone.row());
    assert.deepEqual(await of.open(undefined, { localPage }).turnOn(), { ok: true });
    const result = of.state.provePasskey(phoneId, answer(), challenge, () => true);
    assert.deepEqual(result.ok ? "ok" : result.why, localPage ? "ok" : "refused", String(localPage));
  }
});
