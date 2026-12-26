// #48 and #49, step 0. What the host gives to a transport that does not exist yet:
// who may act, proofs, sessions whose end is set and moved, and limits for each transport.
// Everything runs in memory or on loopback. Nothing here is a relay.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import type { ActionOrigin } from "../dashboard/src/live/contracts/service.js";
import { paths, type ServerFrame } from "../dashboard/src/live/contracts/wire.js";
import { createAccess, longestWait, oneWait, type DoorOptions, type RelayDoor } from "../src/dashboard/host/access.js";
import type { Channel, Connection } from "../src/dashboard/host/channels.js";
import { assemble, type AssemblyOptions } from "../src/dashboard/assembly.js";
import { atThisComputer, createHost, defaults } from "../src/dashboard/host/index.js";
import type { MayAct, Proof } from "../src/dashboard/host/requests.js";
import type { Session } from "../src/dashboard/host/sessions.js";
import { confirmed, workspace } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { actionDouble, call, fakeTime, json, openTab, place, signIn, start, stateDouble, tab, turn } from "./ar4-host-support.js";
import { plainDoor } from "./ar11-remote-plain.js";

const hour = 3_600_000;
const day = 24 * hour;
const freeze = { operationId: "relay:1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };
const nobodyLeaves = () => {};

// Both doors of one service, built by hand.
function service(options: Partial<DoorOptions> = {}, atHome: MayAct = () => true) {
  const time = fakeTime();
  const state = stateDouble(time.clock);
  const { calls, provider } = actionDouble(state);
  const origins: ActionOrigin[] = [];
  const { submit } = provider;
  provider.submit = (input, origin) => { origins.push(origin); return submit(input, origin); };
  const access = createAccess({ state: state.provider, actions: provider, clock: time.clock, steady: time.steady, timers: time.timers, bounds: defaults });
  const local = access.local(atHome);
  const relay = access.relay({ mayAct: () => true, ...plainDoor, history: true, ...options });
  const begin = (id: string, ms = hour) => {
    const session = relay.begin({ id, expires: time.clock() + ms });
    assert.ok(session, id);
    return session;
  };
  return { time, state, calls, provider, origins, access, local, relay, begin, signIn: () => access.exchange(access.mint())!.session };
}

type Seen = ServerFrame | { type: "beat" } | { type: "reply"; id: number; status: number; body: Record<string, unknown> };
function connect(door: RelayDoor, session: Session, first = true) {
  const frames: Seen[] = [], ended: string[] = [];
  const channel: Channel = { waiting: 0, send: text => { frames.push(JSON.parse(text)); }, close: why => { ended.push(why); }, cut() { ended.push("cut"); } };
  const connection: Connection | null = door.open(channel, session);
  assert.ok(connection);
  if (first) connection.start();
  return { frames, ended, connection, async ask(frame: object) {
    const before = frames.length;
    connection.receive(JSON.stringify(frame));
    for (let i = 0; i < 20 && frames.length === before; i++) await turn();
    return frames.slice(before).find(frame => frame.type === "reply");
  } };
}

test("an action runs only when mayAct answers exactly true, and a refusal costs neither the channel nor the history", async () => {
  const answers: [string, unknown][] = [
    ["false", () => false], ["nothing", () => {}], ["null", () => null], ["1", () => 1], ["text", () => "true"], ["an object", () => ({ ok: true })],
    ["a promise of true", async () => true], ["a promise that fails", async () => { throw Error("later"); }],
    ["a boxed true", () => Object(true)], ["a throw", () => { throw Error("SECRET cause"); }], ["no function", undefined], ["true itself", true]
  ];
  for (const [what, mayAct] of answers) {
    const { relay, begin, calls, state, time } = service({ mayAct: mayAct as MayAct });
    const session = begin("phone");
    const far = connect(relay, session);
    const idle = time.pending;
    const refusal = { status: 403, body: { status: "denied", code: "forbidden", message: "This action is not allowed from here. This attempt did nothing." } };
    assert.deepEqual(await far.ask({ type: "intent", id: 1, body: JSON.stringify(freeze) }), { type: "reply", id: 1, ...refusal }, what);
    assert.deepEqual(await relay.submit(session, { value: freeze }, nobodyLeaves, null), refusal, what);
    assert.deepEqual([calls, time.pending, far.ended], [[], idle, []], what);
    assert.equal((await far.ask({ type: "history", id: 2, query: "" }))?.type, "reply", what);
    assert.equal(state.queries.length, 1, what);
  }
  const { relay, begin, calls } = service();
  assert.equal((await relay.submit(begin("phone"), { value: freeze }, nobodyLeaves, null)).status, 200);
  assert.equal(calls.length, 1);
});

test("mayAct gets the very action that runs, its session and no proof from a frame, and nothing waits after it", async () => {
  const asked: unknown[][] = [], order: string[] = [];
  const { relay, begin, provider, time } = service({ mayAct: (...given) => {
    asked.push(given);
    order.push(`asked with ${time.pending} timers`);
    queueMicrotask(() => order.push("whatever waited"));
    return true;
  } });
  let ran: unknown;
  provider.submit = async input => { ran = input; order.push(`ran with ${time.pending} timers`); return { status: "confirmed", duplicate: false, version: 1, summary: "Done." }; };
  const session = begin("phone");
  const far = connect(relay, session);
  // What the text claims about a proof stays text.
  const body = JSON.stringify({ ...freeze, proof: { method: "passkey", at: 1 } });
  assert.equal((await far.ask({ type: "intent", id: 1, body }))?.type, "reply");
  assert.deepEqual(order, ["asked with 2 timers", "ran with 2 timers", "whatever waited"]);
  assert.equal(asked[0]![0], ran);
  assert.equal(asked[0]![1], session);
  assert.deepEqual([asked[0]!.length, asked[0]![2]], [3, null]);
  // It is not asked for what is no action, or for a session that is over.
  await relay.submit(session, { status: 413 }, nobodyLeaves, null);
  await relay.submit(session, { value: [] }, nobodyLeaves, null);
  relay.end(session);
  await relay.submit(session, { value: freeze }, nobodyLeaves, null);
  assert.equal(asked.length, 1);
  // A frame has no field for a proof.
  const other = connect(relay, begin("laptop"));
  await other.ask({ type: "intent", id: 1, body, proof: {} });
  assert.deepEqual([other.ended, asked.length], [["invalid"], 1]);
});

test("a revoke or a sign-out right after an action was sent still stops it", async () => {
  // The answer of mayAct belongs to the moment in which the action starts.
  let revoked = false;
  const { relay, begin, calls } = service({ mayAct: () => !revoked });
  const session = begin("phone");
  const sent = relay.submit(session, { value: freeze }, nobodyLeaves, null);
  revoked = true;
  assert.equal((await sent).status, 403);
  revoked = false;
  const late = relay.submit(session, { value: freeze }, nobodyLeaves, null);
  relay.end(session);
  assert.equal((await late).status, 401);
  assert.deepEqual(calls, []);
});

test("before the first view an action runs and is answered, with every check, and nothing else passes", async t => {
  let allowed = true;
  const { relay, local, begin, signIn, calls, state, time } = service({ heartbeatMs: 1_000, mayAct: () => allowed });
  const session = begin("phone");
  const idle = time.pending;
  const far = connect(relay, session, false);
  for (const other of [{ type: "resync" }, { type: "beat" }, { type: "history", id: 1, query: "" }, { type: "intent", id: 1 }]) await far.ask(other);
  far.connection.receive("nonsense");
  far.connection.receive("x".repeat(500_000));
  far.connection.receive(null);
  assert.deepEqual([far.frames, far.ended, calls, state.queries, time.pending], [[], [], [], [], idle]);
  const intent = (id: number) => ({ type: "intent", id, body: JSON.stringify(freeze) });
  assert.equal((await far.ask(intent(2)) as { status: number }).status, 200);
  allowed = false;
  assert.equal((await far.ask(intent(3)) as { status: number }).status, 403);
  assert.equal(calls.length, 1);
  // Neither the view nor a delta of that action went out before the start.
  assert.deepEqual(far.frames.map(frame => frame.type), ["reply", "reply"]);
  far.connection.start();
  assert.deepEqual([far.frames[2]!.type, state.version, "view" in far.frames[2]! && far.frames[2].view.version], ["snapshot", 2, 2]);
  // A session that is over acts no more.
  allowed = true;
  const late = connect(relay, session, false);
  time.jump(hour);
  await late.ask(intent(5));
  assert.deepEqual([calls.length, late.frames.map(frame => frame.type), late.ended], [1, ["bye"], ["expired"]]);
  // The event socket of the local page carries no action, at no time.
  const near = connect(local as RelayDoor, signIn(), false);
  const parse = t.mock.method(JSON, "parse");
  near.connection.receive(JSON.stringify(intent(6)));
  // Dropped unread.
  assert.equal(parse.mock.callCount(), 0);
  parse.mock.restore();
  await turn();
  assert.deepEqual([near.frames, near.ended, calls.length], [[], [], 1]);
});

test("a session that is over ends its waiting channel at the first frame, unread, and takes no place of an action", async () => {
  const { relay, begin, calls, time } = service();
  const over = begin("over"), other = begin("other", 2 * hour);
  const busy = connect(relay, over, false), idle = connect(relay, over, false), live = connect(relay, other);
  time.jump(hour);
  const intent = { type: "intent", id: 1, body: JSON.stringify(freeze) };
  // All in one turn, before any answer can free a place.
  for (let i = 0; i < defaults.maxRunning; i++) busy.connection.receive(JSON.stringify(intent));
  idle.connection.receive("nonsense");
  for (const far of [busy, idle]) assert.deepEqual([far.frames, far.ended], [[{ type: "bye", reason: "expired" }], ["expired"]]);
  assert.equal((await live.ask(intent) as { status: number }).status, 200);
  assert.equal(calls.length, 1);
});

test("a channel that left before its first view hears nothing of its action, which goes on", async () => {
  for (const leave of ["closed", "signed out", "stopped"] as const) {
    const { access, relay, begin, provider } = service();
    let finish = () => {}, finished = false;
    provider.submit = () => new Promise(done => { finish = () => { finished = true; done({ status: "confirmed", duplicate: false, version: 1, summary: "Done." }); }; });
    const session = begin("phone");
    const far = connect(relay, session, false);
    far.connection.receive(JSON.stringify({ type: "intent", id: 1, body: JSON.stringify(freeze) }));
    await turn();
    if (leave === "closed") far.connection.closed();
    else if (leave === "signed out") relay.end(session);
    else access.stop();
    finish();
    await turn();
    assert.deepEqual([finished, far.frames.map(frame => frame.type)], [true, leave === "closed" ? [] : ["bye"]], leave);
    if (leave === "closed") assert.equal(relay.history(session, "").status, 200);
  }
  // Dismissed for its full queue, while the session goes on.
  const { relay, begin, provider } = service();
  const finish: (() => void)[] = [];
  provider.submit = () => new Promise(done => finish.push(() => done({ status: "confirmed", duplicate: false, version: 1, summary: "Done." })));
  const frames: string[] = [];
  const channel = { waiting: 0, send(text: string) { frames.push(JSON.parse(text).type); }, close() {}, cut() {} };
  const session = begin("phone");
  const connection = relay.open(channel, session)!;
  for (const id of [1, 2]) connection.receive(JSON.stringify({ type: "intent", id, body: JSON.stringify(freeze) }));
  await turn();
  channel.waiting = defaults.queueBytes;
  finish[0]!();
  await turn();
  channel.waiting = 0;
  finish[1]!();
  await turn();
  assert.deepEqual([frames, relay.history(session, "").status], [["bye"], 200]);
});

test("an action provider that throws at once leaves the outcome unknown and no timer", async () => {
  const { relay, begin, provider, time } = service();
  const session = begin("phone");
  const idle = time.pending;
  provider.submit = () => { throw Error("SECRET cause"); };
  const answer = await relay.submit(session, { value: freeze }, nobodyLeaves, null);
  await turn();
  assert.deepEqual([answer.status, "status" in answer.body && answer.body.status, time.pending], [500, "unknown", idle]);
});

test("the local door acts because its function says yes", async () => {
  const yes = service({ mayAct: () => false });
  assert.equal((await yes.local.submit(yes.signIn(), { value: freeze }, nobodyLeaves, null)).status, 200);
  assert.deepEqual(yes.origins.map(origin => Object.keys(origin)), [["transport", "session"]]);
  for (const mayAct of [() => false, null]) {
    const no = service({}, mayAct as unknown as MayAct);
    assert.equal((await no.local.submit(no.signIn(), { value: freeze }, nobodyLeaves, null)).status, 403);
    assert.deepEqual(no.calls, []);
  }
});

test("the rule of this computer allows without a proof only, and the host uses it for an action over HTTP", async t => {
  const proof = Object.freeze({ method: "passkey", at: 5 }) as unknown as Proof;
  const session = { id: "s", transport: "local", expires: 1 } as const;
  assert.deepEqual([null, proof, undefined as never, false as never].map(given => atThisComputer(freeze, session, given)), [true, false, false, false]);
  const { host, actions } = await start(t);
  const page = await signIn(host);
  const reply = await call(host, paths.intents, json(freeze, page.write));
  assert.deepEqual([reply.status, reply.json().status, actions.calls], [200, "confirmed", [freeze]]);
});

test("what is no frozen proof with a known method and a time is refused before mayAct sees it", async () => {
  let asked = 0;
  const { relay, begin, calls, origins } = service({ mayAct: () => { asked++; return true; } });
  const session = begin("phone");
  const good = { method: "passkey", at: 5 };
  let reads = 0;
  const tries: [string, unknown][] = [
    ["nothing", undefined], ["false", false], ["a text", "passkey"], ["a function", Object.freeze(Object.assign(() => {}, good))],
    ["not frozen", { ...good }], ["from JSON", JSON.parse(JSON.stringify(good))], ["empty", Object.freeze({})],
    ["inherited", Object.freeze(Object.create(Object.freeze(good)))],
    ["a getter", Object.freeze({ method: "passkey", get at() { return ++reads; } })],
    ["a getter that throws", Object.freeze({ get method() { throw Error("SECRET cause"); }, at: 5 })],
    ["another method", Object.freeze({ method: "word", at: 5 })], ["a list as method", Object.freeze({ method: ["passkey"], at: 5 })],
    ["no number", Object.freeze({ method: "passkey", at: "5" })],
    ["NaN", Object.freeze({ method: "passkey", at: NaN })], ["Infinity", Object.freeze({ method: "passkey", at: Infinity })],
    ["a proxy that throws", new Proxy({}, { isExtensible() { throw Error("SECRET cause"); } })]
  ];
  for (const [what, proof] of tries) {
    assert.equal((await relay.submit(session, { value: freeze }, nobodyLeaves, proof as Proof)).status, 403, what);
    assert.deepEqual([asked, calls, reads], [0, [], 0], what);
  }
  await relay.submit(session, { value: freeze }, nobodyLeaves, Object.freeze({ method: "password", at: 6 }) as unknown as Proof);
  assert.deepEqual([asked, origins[0]!.proven, Object.isFrozen(origins[0]!.proven)], [1, { method: "password", at: 6 }, true]);
});

test("a proof reaches mayAct as the object it is, and its two fields go into the origin", async () => {
  // Only a cast makes one here. In the product proofs.ts has the only one.
  const real = Object.freeze({ method: "passkey", at: 5, secret: "SECRET" }) as unknown as Proof;
  const given: unknown[] = [];
  const { relay, begin, origins } = service({ mayAct: (_, __, proof) => { given.push(proof); return proof === real; } });
  const session = begin("phone");
  const act = async (proof: Proof | null) => (await relay.submit(session, { value: freeze }, nobodyLeaves, proof)).status;
  assert.deepEqual([await act(real), await act(Object.freeze({ ...real })), await act(null)], [200, 403, 403]);
  assert.equal(given[0], real);
  assert.deepEqual([given.length, origins], [3, [{ transport: "relay", session: "phone", proven: { method: "passkey", at: 5 } }]]);
});

test("the receipt keeps the note about the proof, by its two fields, also after a restart", async t => {
  const f = workspace(t);
  const proven = { method: "password", at: 7, secret: "SECRET" } as const;
  const act = (operationId: string, enabled: boolean, origin: ActionOrigin) =>
    f.actions.submit({ ...freeze, operationId, enabled, policyVersion: f.policy() }, origin);
  confirmed(await act("relay:1", true, { transport: "relay", session: "phone", proven }));
  confirmed(await act("relay:2", false, { transport: "relay", session: "phone" }));
  f.restart();
  assert.deepEqual(f.actions.audit(null, 2).map(entry => entry.origin),
    [{ transport: "relay", session: "phone" }, { transport: "relay", session: "phone", proven: { method: "password", at: 7 } }]);
  assert.ok(!JSON.stringify(f.db.prepare("SELECT * FROM dash_actions").all()).includes("SECRET"));
});

test("begin refuses an id in use, an end that makes no sense and a ninth session, and pushes nobody out", () => {
  const { relay, begin, signIn, time, access } = service();
  const now = time.clock();
  for (const expires of [now, now - 1, 0, -1, NaN, Infinity, -Infinity, now + 31 * day + 1, Number.MAX_SAFE_INTEGER, String(now + hour) as never]) {
    assert.equal(relay.begin({ id: "phone", expires }), null, String(expires));
  }
  for (const id of ["", "a b", "a\n", "é", "x".repeat(101), 12 as never, null as never, undefined as never, ["phone"] as never]) assert.equal(relay.begin({ id, expires: now + hour }), null, id);
  assert.equal(time.pending, 0);
  const phone = relay.begin({ id: "phone", expires: now + 31 * day })!;
  assert.deepEqual(phone, { id: "phone", transport: "relay", expires: now + 31 * day });
  // Receipts name a session by its id, so a local one keeps its id for itself too.
  for (const { id } of [phone, signIn()]) assert.equal(relay.begin({ id, expires: now + hour }), null);
  const others = Array.from({ length: defaults.relaySessions - 1 }, (_, i) => begin(`browser-${i}`));
  assert.equal(relay.begin({ id: "ninth", expires: now + hour }), null);
  for (const session of [phone, ...others]) assert.equal(relay.history(session, "").status, 200);
  // Nor does the local page, however often somebody signs in there.
  for (let i = 0; i < defaults.maxSessions + 2; i++) signIn();
  for (const session of [phone, ...others]) assert.equal(relay.history(session, "").status, 200);
  // An id and a place are free again after the end, also when the timer is late.
  relay.end(phone);
  begin("phone", 2 * hour);
  time.jump(hour);
  begin("browser-0");
  assert.equal(relay.history(others[0]!, "").status, 401);
  access.stop();
  assert.equal(relay.begin({ id: "late", expires: time.clock() + hour }), null);
});

test("renew moves the end of the session that its open channels hold, and never that of one that is over", () => {
  const { relay, begin, signIn, time, access } = service();
  const session = begin("phone");
  const far = connect(relay, session);
  time.advance(hour / 2);
  const until = time.clock() + 2 * hour;
  assert.equal(relay.renew(session, until), true);
  assert.equal(session.expires, until);
  time.advance(2 * hour - 1);
  assert.deepEqual([far.ended, relay.history(session, "").status], [[], 200]);
  for (const expires of [time.clock(), time.clock() - 1, NaN, Infinity, time.clock() + 31 * day + 1]) assert.equal(relay.renew(session, expires), false);
  assert.equal(session.expires, until);
  time.advance(1);
  assert.deepEqual([far.ended, time.pending], [["expired"], 1]);
  far.connection.closed();
  const next = () => time.clock() + hour;
  assert.equal(relay.renew(session, next()), false);
  // An end that moves closer has its timer too.
  const shorter = begin("shorter", 2 * hour);
  const line = connect(relay, shorter);
  assert.equal(relay.renew(shorter, time.clock() + 1_000), true);
  time.advance(1_000);
  assert.deepEqual(line.ended, ["expired"]);
  line.connection.closed();
  // Over by the clock while its timer is late.
  const late = begin("late");
  time.jump(hour);
  assert.equal(relay.renew(late, next()), false);
  time.advance(0);
  // One that was ended, a copy, one of the local page, and any after a stop.
  const gone = begin("gone"), running = begin("running"), near = signIn();
  relay.end(gone);
  const { expires } = near;
  for (const other of [gone, { ...running }, near]) assert.equal(relay.renew(other, next()), false);
  assert.equal(near.expires, expires);
  access.stop();
  assert.deepEqual([relay.renew(running, next()), time.pending], [false, 0]);
});

test("a clock that is set back does not lengthen the eight hours of the local page", async t => {
  const { host, time } = await start(t);
  const page = await signIn(host);
  const open = await tab(host, page);
  await open.next();
  time.advance(4 * hour);
  time.set(-10 * day);
  time.advance(4 * hour - 1);
  assert.equal((await call(host, paths.session, { headers: page.read })).status, 200);
  // The timer is late: every request looks for itself.
  time.jump(1);
  assert.equal((await call(host, paths.session, { headers: page.read })).status, 401);
  assert.equal(await openTab(host, page.upgrade), 401);
  time.advance(0);
  assert.deepEqual(await open.next(), { type: "bye", reason: "expired" });
  assert.equal((await open.end()).code, 1000);
});

test("the end by the steady clock holds for the relay too, at the start and after a renewal, and a clock set forward still ends early", () => {
  const { relay, begin, time } = service();
  const session = begin("phone");
  const far = connect(relay, session);
  time.set(-40 * day);
  assert.equal(relay.renew(session, time.clock() + 2 * hour), true);
  time.set(-40 * day);
  time.jump(2 * hour - 1);
  assert.equal(relay.history(session, "").status, 200);
  time.jump(1);
  assert.equal(relay.history(session, "").status, 401);
  far.connection.receive(JSON.stringify({ type: "resync" }));
  assert.deepEqual([far.ended, far.frames.map(frame => frame.type)], [["expired"], ["snapshot", "bye"]]);
  const other = begin("laptop", 30 * day);
  time.set(30 * day);
  assert.equal(relay.history(other, "").status, 401);
});

test("a clock that is set back lengthens neither a new session of the relay nor a launch link", () => {
  const { access, relay, begin, time } = service();
  const session = begin("phone");
  const first = access.mint();
  time.set(-10 * day);
  time.jump(defaults.launchMs - 1);
  assert.ok(access.exchange(first));
  const second = access.mint();
  time.set(-10 * day);
  time.jump(defaults.launchMs);
  assert.equal(access.exchange(second), null);
  // It still ends by the clock on the wall.
  const third = access.mint();
  time.set(defaults.launchMs);
  assert.equal(access.exchange(third), null);
  time.jump(hour - 2 * defaults.launchMs);
  assert.equal(relay.history(session, "").status, 200);
  time.jump(1);
  assert.equal(relay.history(session, "").status, 401);
});

test("the timer follows the steady clock, also when it is set anew after the clock was set back", () => {
  const { relay, begin, time } = service();
  const far = connect(relay, begin("phone"));
  time.set(-9 * hour);
  begin("laptop", 5 * hour);
  time.advance(hour - 1);
  assert.deepEqual(far.ended, []);
  time.advance(1);
  assert.deepEqual([far.frames.at(-1), far.ended], [{ type: "bye", reason: "expired" }, ["expired"]]);
});

test("one timer waits in parts for an end that is further away than a timer can wait", () => {
  assert.deepEqual([-1, 0, 0.2, longestWait, longestWait + 1, 30 * day].map(oneWait), [0, 0, 1, longestWait, longestWait, longestWait]);
  const { relay, begin, time } = service();
  // The clock of the tests refuses what Node would turn into 1 ms.
  const session = begin("phone", 30 * day);
  const far = connect(relay, session);
  time.advance(longestWait);
  assert.deepEqual([time.pending, relay.history(session, "").status], [1, 200]);
  time.advance(30 * day - longestWait - 1);
  assert.deepEqual([time.pending, far.ended], [1, []]);
  time.advance(1);
  assert.deepEqual(far.ended, ["expired"]);
});

test("the relay has places of its own: four tabs for a session, and all of them full take none from the local page", async t => {
  let door!: RelayDoor;
  const { host, time } = await start(t, { createRemote: take => { door = take({ mayAct: () => false, ...plainDoor }); } });
  const page = await signIn(host);
  const expires = time.clock() + hour;
  assert.ok(defaults.relaySessions * defaults.relaySessionClients <= defaults.maxClients);
  for (let i = 0; i < defaults.relaySessions; i++) {
    const session = door.begin({ id: `browser-${i}`, expires })!;
    for (let tabs = 0; tabs < 4; tabs++) {
      assert.equal(door.full(session), false, `${i} ${tabs}`);
      connect(door, session);
    }
    assert.equal(door.full(session), true);
    assert.equal(door.open({ waiting: 0, send() {}, close() {}, cut() {} }, session), null);
  }
  for (let tabs = 0; tabs < defaults.maxSessionClients; tabs++) assert.equal((await (await tab(host, page)).next()).type, "snapshot");
  assert.equal(await openTab(host, page.upgrade), 503);
});

test("a remote transport that cannot be created ends the start and leaves no lock or listener", async t => {
  const time = fakeTime();
  const state = stateDouble(time.clock);
  const options = { state: state.provider, actions: actionDouble(state).provider, clock: time.clock, steady: time.steady, timers: time.timers, ...place(t) };
  await assert.rejects(createHost({ ...options, createRemote: take => {
    take({ mayAct: () => false, ...plainDoor }).begin({ id: "phone", expires: time.clock() + hour });
    throw Error("no relay");
  } }), /no relay/);
  assert.deepEqual([state.listeners, time.pending], [0, 0]);
  await (await createHost(options)).stop();
});

test("the page at this computer has no share of running actions: 8 of one session run at once", async t => {
  const { host, actions } = await start(t);
  const page = await signIn(host);
  const answers: (() => void)[] = [];
  actions.answer = () => new Promise(done => { answers.push(() => done({ status: "confirmed", duplicate: false, version: 1, summary: "Done." })); });
  const sent = Array.from({ length: 8 }, (_, i) => call(host, paths.intents, json({ ...freeze, kind: "cancel", operationId: `op-${i}` }, page.write)));
  for (let i = 0; i < 500 && answers.length < 8; i++) await new Promise(done => setTimeout(done, 10));
  assert.equal(answers.length, 8);
  for (const answer of answers) answer();
  assert.deepEqual((await Promise.all(sent)).map(({ status }) => status), Array(8).fill(200));
});

// Reads the sources, because a program that does not do something looks like one that failed to.
test("only proofs.ts makes a proof, and only the assembly creates a remote transport, which takes the door it is given", async t => {
  const root = resolve(import.meta.dirname, "../..");
  // Every kind of file that TypeScript or Node would load.
  const files = ["src", join("dashboard", "src")].flatMap(folder => readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
    .filter(file => /\.[cm]?[jt]sx?$/.test(file)).map(file => join(folder, file)));
  // Every place that says it, by file.
  const places = (what: RegExp) => files.flatMap(file => (readFileSync(join(root, file), "utf8").match(what) ?? []).map(() => file)).sort();
  const host = (...names: string[]) => names.map(name => join("src", "dashboard", "host", `${name}.ts`));
  assert.ok(files.length > 50);
  // Who names these at all, however the line is written. A file that joins such a list needs a review.
  const naming = (what: RegExp) => [...new Set(places(what))];
  assert.deepEqual(naming(/\bcreateAccess\b/g), host("access", "api", "index"));
  const [assembly, remote] = [join("src", "dashboard", "assembly.ts"), join("src", "dashboard", "remote", "index.ts")];
  // The sign-in of #49 is given the door. Its rule is the one of proofs.ts, and nothing calls it yet.
  const signIn = join("src", "dashboard", "remote", "browsers.ts");
  assert.deepEqual(naming(/\bRelayDoor\b/g), [...host("access", "index"), signIn, remote]);
  assert.deepEqual(naming(/\bmayAct\b/gi), [...host("access", "index", "requests"), signIn]);
  assert.deepEqual(readFileSync(join(root, signIn), "utf8").match(/.*\bmayAct\b.*/gi),
    ["  const door = options.takeDoor({ mayAct: proofs.allows, why: proofs.why, sent: options.shown.sent, history: true, heartbeatMs: beatMs });"]);
  const proofs = join("src", "dashboard", "remote", "proofs.ts");
  assert.deepEqual(naming(/\bProof\b/g), [...host("access", "requests"), proofs]);
  // What stands for an action that an earlier proof covers is made there too, and in one place.
  assert.deepEqual(naming(/\bCovering\b/g), [...host("access", "requests"), proofs]);
  assert.deepEqual(places(/\bas\s+(unknown\s+as\s+)?Covering\b|<Covering>/g), [proofs]);
  // The note is what the receipt keeps of one. A file that wrote one by hand would name it.
  assert.deepEqual(naming(/\bProofNote\b/g), [join("dashboard", "src", "live", "contracts", "service.ts"), ...host("requests"), proofs, join("src", "dashboard", "remote", "window.ts")]);
  // The type can only be had by a cast, and there is one.
  assert.deepEqual(places(/\bas\s+(unknown\s+as\s+)?Proof\b|<Proof>/g), [proofs]);
  // One place takes the door of the relay, for a createRemote that only the assembly passes. The
  // text service has a function of the same name, and remote access an option.
  assert.deepEqual(places(/(?<!\boptions)\.relay\b/g).filter(file => file !== join("src", "dashboard", "text", "chats.ts")), host("index"));
  assert.deepEqual(places(/\boptions\.relay\b/g), [remote]);
  assert.deepEqual(naming(/\bcreateRemote\b/g), [assembly, ...host("index"), remote]);
  // The assembly loads the folder in one place, only when it is told to, and names its types in another.
  assert.deepEqual(naming(/["'`][^"'`\n]*\/remote\/[^"'`\n]*["'`]/g).filter(file => file.startsWith("src") && file !== remote), [assembly]);
  const code = readFileSync(join(root, assembly), "utf8");
  assert.deepEqual(code.match(/.*\.\/remote\/.*/g)!.map(line => line.trim()), ['import type { Joined, JoinEvent, JoinSeams, Remote, RemoteOptions } from "./remote/index.js";',
    'const { joinRemote } = await import("./remote/index.js");', 'const { createRemote } = await import("./remote/index.js");']);
  assert.match(code, /if \(options\.remote\) \{\n[^}]*const \{ createRemote \} = await import\(/);
  assert.match(code, /if \(options\.remoteAccess\) \{\n\s*const \{ joinRemote \} = await import\(/);
  // "Revoke all" says that all is frozen only when the messages followed it whole. isFrozen() of them is in ar4-messages.test.ts.
  assert.match(code, /frozen: \(\) => isFrozen\(\) && messages\.isFrozen\(\)/);
  // The freeze of a computer that is not linked, or that has said nothing about it, is not known. The rule then asks for more.
  assert.deepEqual(code.match(/.*\bfrozenAt\b.*/g), ["          frozenAt: machine => machine === self ? false : devices.list().find(row => row.id === machine)?.connected ? channel?.isFrozen(machine) ?? null : null,"]);
  // The host has one rule, the one of this computer: its import and its type.
  assert.deepEqual(places(/\bmayAct\b/gi).filter(file => file === host("index")[0]), host("index", "index"));
  // As a rule of the relay it would allow every action without a proof.
  assert.deepEqual(naming(/\batThisComputer\b/g), host("index"));
  const { app } = await assembled(t);
  assert.ok(!("access" in app));
});

test("in the service only role.ts and proofs.ts read the rule for a remote browser, and only proofs.ts asks it", () => {
  const root = resolve(import.meta.dirname, "../..");
  const remote = join("src", "dashboard", "remote"), proofs = join(remote, "proofs.ts"), role = join(remote, "role.ts");
  const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter(file => /\.[cm]?[jt]sx?$/.test(file)).map(file => join("src", file));
  assert.ok(files.length > 50);
  const text = (file: string) => readFileSync(join(root, file), "utf8");
  const naming = (what: RegExp) => files.filter(file => what.test(text(file))).sort();
  // However it is imported. The host only takes the list of sentences that may leave.
  const requests = join("src", "dashboard", "host", "requests.ts"), signIn = join(remote, "browsers.ts");
  assert.deepEqual(naming(/\/remote-role\b/), [requests, proofs, role]);
  assert.deepEqual(text(requests).match(/.*(remote-role|\bisRefusal\b).*/g), ['import { isRefusal } from "../../../dashboard/src/shared/remote-role.js";',
    "      return isRefusal(said) ? notAllowed(said) : notAllowed();"]);
  assert.deepEqual(naming(/\bisRefusal\b/), [requests]);
  assert.deepEqual(naming(/\b(remoteNeeds|moveOf|ruleOf)\b/), [proofs]);
  // No other shared file hands the rule on under its own name. The service could take it from there.
  // The view of a remote browser reads the table for the page and hands nothing of it on.
  const shared = readdirSync(join(root, "dashboard", "src"), { recursive: true, encoding: "utf8" })
    .filter(file => /^(shared|live)[\\/]/.test(file) && /\.tsx?$/.test(file)).map(file => join("dashboard", "src", file));
  assert.ok(shared.length > 20);
  assert.deepEqual(shared.filter(file => /\bremote-role\b|\b(remoteNeeds|moveOf)\b/.test(text(file))), ["from-afar.ts", "remote-role.ts", "remote-view.ts"].map(name => join("dashboard", "src", "shared", name)));
  // from-afar.ts labels the buttons of the page. The service must not take its answer from there, by
  // no way: it is followed through every file that the service imports, whatever name it gets there.
  assert.deepEqual(naming(/\bfrom-afar\b|\bmayFromAfar\b/), []);
  const reached = new Set(files);
  for (const file of reached) for (const [, way] of text(file).matchAll(/(?:\bfrom|\bimport\s*\(?)\s*["'`](\.[^"'`]*)["'`]/g)) {
    const to = join(dirname(file), way!), found = [to, `${to}.ts`, `${to}.tsx`, to.replace(/js$/, "ts"), to.replace(/jsx?$/, "tsx")]
      .find(name => /\.[cm]?[jt]sx?$/.test(name) && existsSync(join(root, name)));
    if (found) reached.add(found);
  }
  assert.ok(reached.has(join("dashboard", "src", "shared", "remote-role.ts")));
  assert.ok(!reached.has(join("dashboard", "src", "shared", "from-afar.ts")), "The service reaches the labels of the page");
  const remoteView = text(join("dashboard", "src", "shared", "remote-view.ts"));
  assert.deepEqual(remoteView.match(/.*(remote-role|\bmoveOf\b).*/g), ['import { machineOnly, remoteNeeds, type Move } from "./remote-role.js";',
    "// The moves of each kind. A test compares it with moveOf()."]);
  assert.doesNotMatch(remoteView, /export (\*|\{)|export const \w+ = remoteNeeds/);
  // role.ts gives it facts and takes a type from it.
  assert.deepEqual(text(role).match(/.*remote-role.*/g), ['import type { Facts } from "../../../dashboard/src/shared/remote-role.js";']);
  // One place asks, and what is not known there is only for the machine.
  assert.deepEqual(text(proofs).match(/.*\b(remoteNeeds|moveOf|ruleOf)\b.*/g), [
    'import { changedMeanwhile, remoteProofNeeded, remoteRefusalOf, ruleOf, type Facts, type Move, type Need } from "../../../dashboard/src/shared/remote-role.js";',
    '    try { return ruleOf(intent, facts()); } catch { return { move: null, need: "machine", covered: false }; }']);
  // Only proofs.ts gives a reason, for why(). The facts of a view decide nothing here.
  assert.deepEqual(naming(/\b(whyMachine|machineOnly|remoteRefusalOf|remoteProofNeeded|changedMeanwhile)\b/), [proofs]);
  assert.deepEqual(naming(/\bfactsOfView\b/), []);
  // The host asks why in one place, after the no of mayAct.
  const host = text(requests);
  assert.deepEqual(host.match(/.*\bwhy\(.*/g), ["      const said: unknown = why && holds(session) ? why(input, session, proof) : null;"]);
  assert.deepEqual(host.match(/.*\brefusal\(.*/g), ["  function refusal(input: object, session: Session, proof: Proof | Covering | null): Answer {", "        if (!origin) return refusal(input, session, proof);"]);
  assert.match(host, /const origin = allow\(input, session, proof\);\n        if \(!origin\) return refusal\(input, session, proof\);\n        const outcome = await actions\.submit\(input, origin\);/);
  // The two sets of remote-view.ts are named in one place, which chooses between them. The one door
  // of the relay gets that choice, and the facts of the rule ask the same one.
  const shown = join(remote, "shown.ts");
  assert.deepEqual(naming(/\/remote-view\.js"/).filter(file => file !== join("src", "dashboard", "actions", "index.ts")), [shown]);
  assert.deepEqual(naming(/\b(plainSent|stricterSent)\b/), [shown]);
  assert.deepEqual(text(shown).match(/.*\b(plainSent|stricterSent)\b.*/g), ['import { plainSent, stricterSent } from "../../../dashboard/src/shared/remote-view.js";',
    "  const now = () => position.stricter ? stricterSent : plainSent;"]);
  assert.deepEqual(naming(/\bshown\.sent\b/), [signIn, role]);
  assert.deepEqual(text(signIn).match(/.*\bshown\.sent\b.*/g), ["  const door = options.takeDoor({ mayAct: proofs.allows, why: proofs.why, sent: options.shown.sent, history: true, heartbeatMs: beatMs });"]);
  assert.deepEqual(text(role).match(/.*\bshown\.sent\b.*/g), ["  const seen = () => shown.sent.view(view());"]);
  // One place joins the parts, and it makes one of each for all of them.
  const join_ = join(remote, "join.ts");
  assert.deepEqual(naming(/\bcreateShown\b/), [join_, shown]);
  for (const [name, made] of [["createShown", 1], ["createMinutes", 1], ["createRoleFacts", 1], ["createBrowsers", 1], ["createLocalRemote", 1], ["createEnrolments", 1], ["createRevoke", 1], ["new RemoteState", 1]] as const) {
    assert.deepEqual(files.flatMap(file => text(file).match(new RegExp(`(?<!function )\\b${name}\\(`, "g"))?.map(() => file) ?? []), Array(made).fill(join_), name);
  }
  // Nothing else creates the facts, and nothing but proofs.allows is the rule of the relay's door.
  assert.deepEqual(naming(/\bcreateRoleFacts\b/), [join_, role]);
  assert.deepEqual(files.flatMap(file => text(file).match(/\bmayAct: .*allows.*/g) ?? []), ["mayAct: proofs.allows, why: proofs.why, sent: options.shown.sent, history: true, heartbeatMs: beatMs });"]);
  assert.deepEqual(naming(/\bproofs\.allows\b/), [join(remote, "browsers.ts")]);
});

test("the assembled service does not pass createRemote on", async t => {
  const time = fakeTime();
  const { assets, stateDirectory } = place(t);
  let called = 0;
  const createRemote = () => { called++; };
  // No pairing and no Codex program: no credential store, and nothing that it could start.
  const app = await assemble({ assets, stateDirectory, name: "Studio", machine: { name: "Studio desk", platform: "macOS" },
    clock: time.clock, timers: time.timers, createRemote } as AssemblyOptions);
  const stopped = app.stop();
  time.advance(5_000);
  await stopped;
  assert.equal(called, 0);
  // The host itself would call it.
  await start(t, { createRemote });
  assert.equal(called, 1);
});
