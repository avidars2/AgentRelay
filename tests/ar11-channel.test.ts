// #47. A second transport beside the local page: the same view, actions and
// operator sessions over an abstract channel, and no way round a check. A
// session belongs to one transport. The
// channel here is an object in memory. Nothing leaves the process.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Outcome } from "../dashboard/src/contracts.js";
import type { ActionOrigin, DeviceProvider } from "../dashboard/src/live/contracts/service.js";
import {
  limits, paths, type BeatFrame, type ReplyFrame, type ServerFrame
} from "../dashboard/src/live/contracts/wire.js";
import { createAccess, type DoorOptions, type RelayDoor } from "../src/dashboard/host/access.js";
import { requestFrameSize, type Channel, type Connection, type Ending } from "../src/dashboard/host/channels.js";
import { createHost, defaults, type HostOptions } from "../src/dashboard/host/index.js";
import type { Session } from "../src/dashboard/host/sessions.js";
import { openLedger } from "../src/dashboard/actions/ledger.js";
import { confirmed, refused, workspace } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { actionDouble, call, fakeTime, json, openTab, parked, place, signIn, start, stateDouble, tab, turn } from "./ar4-host-support.js";
import { plainDoor } from "./ar11-remote-plain.js";

type Frame = ServerFrame | ReplyFrame | BeatFrame;
const freeze = { operationId: "relay:1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };

// What a relay would be to the service. waiting is set by the test.
function line() {
  const frames: Frame[] = [];
  const ended: (Ending | "cut")[] = [];
  let connection: Connection | null = null;
  let read = 0;
  const channel = {
    waiting: 0, broken: false as boolean,
    send(text: string) {
      if (this.broken) throw Error("the line is gone");
      frames.push(JSON.parse(text));
    },
    close(why: Ending) { ended.push(why); },
    cut() { ended.push("cut"); }
  } satisfies Channel & { broken: boolean };
  return {
    channel, frames, ended,
    joined(to: Connection | null) { connection = to; return to; },
    say: (frame: unknown) => connection!.receive(typeof frame === "string" ? frame : JSON.stringify(frame)),
    binary: () => connection!.receive(null),
    hangUp: () => connection!.closed(),
    // The reply to a request, however many turns it takes.
    async reply() {
      // Ends by itself, so a reply that never comes fails the test and does not hold the process.
      for (let turns = 0; turns < 2_000; turns++) {
        while (read < frames.length) { const frame = frames[read++]!; if (frame.type === "reply") return frame; }
        await turn();
      }
      throw Error("No reply came");
    }
  };
}
const kinds = (frames: Frame[]) => frames.map(frame => frame.type === "delta" ? `delta ${frame.delta.from}>${frame.delta.to}`
  : frame.type === "snapshot" ? `snapshot ${frame.view.version}` : frame.type === "bye" ? `bye ${frame.reason}` : frame.type);

// A browser that some relay has recognised.
const beginner = (door: RelayDoor, clock: () => number) => () => {
  const session = door.begin({ id: randomUUID(), expires: clock() + defaults.sessionMs });
  assert.ok(session);
  return session;
};

async function relayed(t: TestContext, options: { host?: Partial<HostOptions>; door?: Partial<DoorOptions> } = {}) {
  let take!: (options: DoorOptions) => RelayDoor;
  const service = await start(t, { ...options.host, createRemote: give => { take = give; } });
  const origins: (ActionOrigin | undefined)[] = [];
  const { submit } = service.actions.provider;
  service.actions.provider.submit = (input, origin) => { origins.push(origin); return submit(input, origin); };
  const door = take({ mayAct: () => true, ...plainDoor, history: true, ...options.door });
  const open = (session: Session) => {
    const made = line();
    const connection = made.joined(door.open(made.channel, session));
    assert.ok(connection);
    connection.start();
    return made;
  };
  return { ...service, take, door, open, origins, begin: beginner(door, service.time.clock) };
}

test("a second transport gets the snapshot, ordered deltas, one snapshot per pause and the reason of its end", async t => {
  const { host, open, state, time, begin } = await relayed(t);
  const session = begin();
  const page = await tab(host, await signIn(host));
  await page.next();
  const far = open(session);
  state.change({ name: "One" });
  state.change({ name: "Two" });
  assert.deepEqual([await page.next(), await page.next()], far.frames.slice(1));
  assert.deepEqual(kinds(far.frames), ["snapshot 1", "delta 1>2", "delta 2>3"]);
  assert.equal(state.listeners, 1);

  for (let i = 0; i < 5; i++) far.say({ type: "resync" });
  assert.deepEqual(kinds(far.frames).slice(3), ["snapshot 3"]);
  time.advance(defaults.resyncMs);
  time.advance(defaults.resyncMs);
  assert.deepEqual(kinds(far.frames).slice(3), ["snapshot 3", "snapshot 3"]);

  // Slow: told so, then nothing more, and cut when it does not leave.
  far.channel.waiting = defaults.queueBytes;
  state.change({ name: "Three" });
  state.change({ name: "Four" });
  assert.deepEqual([kinds(far.frames).at(-1), far.frames.length, far.ended], ["bye slow", 6, ["slow"]]);
  time.advance(defaults.closeMs);
  assert.deepEqual(far.ended, ["slow", "cut"]);
  far.hangUp();
  assert.deepEqual([(await page.next()).type, (await page.next()).type], ["delta", "delta"]);

  // Not even one frame that is too large, and a line that fails costs only itself.
  const [large, broken] = [open(session), open(session)];
  broken.channel.broken = true;
  state.change({ name: "Five" });
  assert.deepEqual([broken.ended, large.ended, (await page.next()).type], [["failed"], [], "delta"]);
  state.change({ name: "x".repeat(limits.frameBytes) });
  assert.deepEqual([kinds(large.frames), large.ended], [["snapshot 5", "delta 5>6"], ["failed"]]);
});

test("a session counts on its own transport only and ends there by sign-out, by expiry and by a stop", async t => {
  const { host, door, open, state, time, begin } = await relayed(t);
  const page = await signIn(host);
  const near = await tab(host, page);
  await near.next();
  // As many as the relay may have. One more gets no place and pushes nobody out, also not the page.
  const sessions = Array.from({ length: defaults.relaySessions }, begin);
  assert.equal(door.begin({ id: "one-more", expires: time.clock() + 1_000 }), null);
  assert.deepEqual(sessions.map(session => door.history(session, "").status), sessions.map(() => 200));
  assert.equal((await call(host, paths.session, { headers: page.read })).status, 200);
  state.queries.length = 0;

  const first = sessions.at(-1)!;
  const far = open(first);
  door.end(first);
  assert.deepEqual([kinds(far.frames), far.ended], [["snapshot 1", "bye expired"], ["expired"]]);
  far.hangUp();
  for (const session of sessions) door.end(session);
  assert.equal((await call(host, paths.session, { headers: page.read })).status, 200);
  const other = open(begin());
  await call(host, paths.session, { method: "DELETE", headers: page.write });
  assert.deepEqual(await near.next(), { type: "bye", reason: "expired" });
  assert.deepEqual(other.ended, []);
  other.hangUp();

  // It has its deadline without HTTP.
  const last = open(begin());
  assert.equal(time.pending, 2, "the deadline and the goodbye to the page");
  await near.end();
  time.advance(defaults.sessionMs);
  assert.deepEqual([kinds(last.frames).at(-1), last.ended], ["bye expired", ["expired"]]);
  last.hangUp();
  assert.equal(time.pending, 0);

  // Its own message is the first to notice when that timer is late.
  const [late, stale] = [open(begin()), open(begin())];
  time.jump(defaults.sessionMs);
  stale.say({ type: "resync" });
  assert.deepEqual(kinds(stale.frames), ["snapshot 1", "bye expired"]);
  stale.hangUp();
  late.say({ type: "history", id: 1, query: "" });
  assert.deepEqual([kinds(late.frames), state.queries], [["snapshot 1", "bye expired"], []]);
  late.hangUp();
});

test("the session of one transport gets nothing at the door of another", async () => {
  // The local door of a real host cannot be reached from here, so this one is built by hand.
  const time = fakeTime();
  const state = stateDouble(time.clock);
  const { calls, provider } = actionDouble(state);
  const service = () => createAccess({ state: state.provider, actions: provider, clock: time.clock, steady: time.steady, timers: time.timers, bounds: defaults });
  const access = service();
  const ways = { local: access.local(() => true), relay: access.relay({ mayAct: () => true, ...plainDoor }) };
  const { proof, session: near } = access.exchange(access.mint())!;
  const begin = beginner(ways.relay, time.clock);
  const far = begin();
  assert.equal(access.find(proof), near);
  // The id is random and opens nothing.
  assert.match(near.id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.equal(access.find(near.id), null);
  for (const [door, session] of [[ways.local, far], [ways.relay, near]] as const) {
    assert.equal(door.open(line().channel, session), null);
    assert.equal((await door.submit(session, { value: freeze }, () => {}, null)).status, 401);
    assert.equal(door.history(session, "").status, 401);
    door.end(session);
  }
  assert.deepEqual([calls, state.queries], [[], []]);
  // Neither was signed out by the other door.
  assert.deepEqual([ways.local.history(near, "").status, ways.relay.history(far, "").status], [200, 200]);
  // At its own door each one is named as the sender of its action.
  const origins: ActionOrigin[] = [];
  const { submit } = provider;
  provider.submit = (input, origin) => { origins.push(origin); return submit(input, origin); };
  assert.equal((await ways.local.submit(near, { value: freeze }, () => {}, null)).status, 200);
  assert.equal((await ways.relay.submit(far, { value: freeze }, () => {}, null)).status, 200);
  assert.deepEqual(origins, [{ transport: "local", session: near.id }, { transport: "relay", session: far.id }]);
  calls.length = 0;
  // After a stop every door refuses everything, also what signs in later.
  const link = access.mint();
  access.stop();
  assert.equal(ways.relay.begin({ id: "late", expires: time.clock() + 1_000 }), null);
  assert.deepEqual([access.exchange(link), access.exchange(access.mint())], [null, null]);
  for (const [door, session] of [[ways.local, near], [ways.relay, far]] as const) {
    assert.equal(door.open(line().channel, session), null);
    // The session comes before the body, and the connection of such a request is closed.
    assert.deepEqual(await door.submit(session, { status: 413 }, () => {}, null), { status: 401, body: { error: "session" }, last: true });
    assert.equal((await door.submit(session, { value: freeze }, () => {}, null)).status, 401);
    assert.equal(door.history(session, "").status, 401);
  }
  assert.deepEqual([calls, time.pending], [[], 0]);
  for (const heartbeatMs of [0, -1, 1.5, NaN, Infinity, 2_147_483_648]) {
    const fresh = service();
    assert.throws(() => fresh.relay({ mayAct: () => true, ...plainDoor, heartbeatMs }), /heartbeat/);
    fresh.relay({ mayAct: () => true, ...plainDoor, heartbeatMs: 2_147_483_647 });
  }
  // The door of another transport has no way to sign in or to find a session.
  assert.deepEqual(Object.keys(ways.relay).sort(), ["begin", "end", "full", "history", "open", "renew", "submit"]);
  assert.deepEqual(Object.keys(ways.local).sort(), ["end", "full", "history", "open", "submit"]);
});

test("a stop lets another transport say goodbye and cuts what does not leave", async t => {
  const { host, open, time, begin } = await relayed(t);
  const [polite, stuck] = [open(begin()), open(begin())];
  let over = false;
  const stopped = host.stop().then(() => { over = true; });
  for (let i = 0; i < 20; i++) await turn();
  assert.deepEqual([polite.ended, stuck.ended, over], [["shutdown"], ["shutdown"], false]);
  polite.hangUp();
  time.advance(defaults.closeMs);
  await stopped;
  assert.deepEqual([polite.ended, stuck.ended.slice(0, 2), time.pending], [["shutdown"], ["shutdown", "cut"], 0]);
});

test("a channel that throws or closes at any moment costs only itself and leaves no place or timer", async t => {
  const { host, door, open, state, time, begin } = await relayed(t, { host: { bounds: { relaySessionClients: 2 } }, door: { heartbeatMs: 1_000 } });
  const session = begin();
  const idle = time.pending;
  const fail = () => { throw Error("the line is gone"); };
  const free = (what: string) => {
    assert.equal(time.pending, idle, what);
    const both = [open(session), open(session)];
    for (const made of both) made.hangUp();
  };
  // It closes, and says so at once, while the first snapshot goes out.
  for (const during of ["send", "close", "cut"] as const) {
    const made = line();
    const connection = door.open(made.channel, session)!;
    if (during !== "send") made.channel.send = fail;
    if (during === "cut") made.channel.close = fail;
    made.channel[during] = () => connection.closed();
    connection.start();
    free(`closed during ${during}`);
  }
  // Everything fails, in a delta and in reading how much waits.
  for (const part of ["send", "waiting"] as const) {
    const [bad, good] = [open(session), open(begin())];
    if (part === "send") bad.channel.send = fail;
    else Object.defineProperty(bad.channel, "waiting", { get: fail });
    bad.channel.close = bad.channel.cut = fail;
    state.change({ name: part });
    assert.match(kinds(good.frames).at(-1)!, /^delta/);
    good.hangUp();
    free(`failed in ${part}`);
  }
  // Only the cut at the end of the close deadline fails.
  const stuck = open(session);
  stuck.channel.cut = fail;
  stuck.say("nonsense");
  time.advance(defaults.closeMs);
  free("failed in the last cut");
  // One that fails does not keep an expired session or a stop from the others.
  const [bad, good] = [open(session), open(session)];
  bad.channel.send = bad.channel.close = bad.channel.cut = fail;
  door.end(session);
  assert.deepEqual(good.ended, ["expired"]);
  good.hangUp();
  const next = begin();
  const [worse, last] = [open(next), open(next)];
  worse.channel.send = worse.channel.close = worse.channel.cut = fail;
  const stopped = host.stop();
  assert.deepEqual(last.ended, ["shutdown"]);
  last.hangUp();
  await stopped;
  assert.equal(time.pending, 0);
});

test("a request frame gets exactly what the HTTP route answers", async t => {
  const { host, open, actions, state, time, begin } = await relayed(t);
  const page = await signIn(host);
  const far = open(begin());
  actions.answer = async input => ({ status: "denied", code: "stale", message: JSON.stringify(input).slice(0, 40) });
  const pad = (bytes: number) => JSON.stringify({ ...freeze, note: "" }).replace('""}', `"${"x".repeat(bytes - JSON.stringify({ ...freeze, note: "" }).length)}"}`);
  let id = 0;
  const bodies = [JSON.stringify(freeze), "{}", "", "not json", "[]", "null", "7", '"text"', `${JSON.stringify(freeze)} x`,
    pad(limits.intentBytes), pad(limits.intentBytes + 1), `{"a":"${"é".repeat(limits.intentBytes / 2)}"}`,
    // Full size with every character escaped in the frame, which must still fit into one.
    `{"\\"":"${'\\"'.repeat((limits.intentBytes - 10) / 2)}"}`,
    // As large as a frame may be. The next test but one has those above that.
    "x".repeat(requestFrameSize - 60)];
  const statuses: number[] = [];
  for (const body of bodies) {
    // As long as one more free action of a browser takes to come back.
    time.advance(12_000);
    const before = actions.calls.length;
    const route = await call(host, paths.intents, { method: "POST", body, headers: { "content-type": "application/json", ...page.write } });
    const byRoute = actions.calls.slice(before);
    far.say({ type: "intent", id: ++id, body });
    assert.deepEqual(await far.reply(), { type: "reply", id, status: route.status, body: route.json() }, body.slice(0, 40));
    assert.deepEqual(actions.calls.slice(before + byRoute.length), byRoute);
    statuses.push(route.status);
  }
  assert.deepEqual(statuses, [200, 200, 400, 400, 400, 400, 400, 400, 400, 200, 413, 413, 200, 413]);

  const queries = ["", "search=build+failed&importantOnly=true&limit=8", "limit=50", "limit=51", "limit=0", "limit=8&limit=9", "actor=x",
    "importantOnly=yes", `search=${"x".repeat(201)}`, `search=${"x".repeat(2_100)}`, "cursor=", "taskId=a%20b"];
  const asked: number[] = [];
  for (const query of queries) {
    const before = state.queries.length;
    const route = await call(host, `${paths.history}?${query}`, { headers: page.read });
    const byRoute = state.queries.slice(before);
    far.say({ type: "history", id: ++id, query });
    assert.deepEqual(await far.reply(), { type: "reply", id, status: route.status, body: route.json() }, query.slice(0, 40));
    assert.deepEqual(state.queries.slice(before + byRoute.length), byRoute);
    asked.push(route.status);
  }
  assert.deepEqual(asked, [200, 200, 200, 400, 400, 400, 400, 400, 400, 400, 400, 200]);
  // A cursor that the provider refuses. The answer names no cause.
  state.provider.history = () => { throw Error("SECRET cause"); };
  const route = await call(host, paths.history, { headers: page.read });
  far.say({ type: "history", id: 99, query: "" });
  assert.deepEqual(await far.reply(), { type: "reply", id: 99, status: 500, body: route.json() });
  assert.equal(route.status, 500);
  assert.deepEqual(far.ended, []);
});

test("only a role prompt over HTTP may be larger than other actions, and never one in a frame", async t => {
  const { host, open, actions, begin } = await relayed(t);
  const page = await signIn(host);
  const far = open(begin());
  const sized = (action: object, bytes: number) => {
    const text = JSON.stringify(action);
    return text + " ".repeat(bytes - Buffer.byteLength(text));
  };
  const prompt = { operationId: "relay:2", kind: "role_prompt", prompt: "x" }, reminder = { ...prompt, kind: "role_reminder" };
  const large = { status: "denied", code: "invalid", message: "The action is larger than the service accepts." };
  const sizes = [limits.intentBytes, limits.intentBytes + 1, 2 * limits.intentBytes, limits.rolePromptBytes, limits.rolePromptBytes + 1];
  const answers = async (action: object) => {
    const got: number[] = [];
    for (const bytes of sizes) {
      const before = actions.calls.length;
      const route = await call(host, paths.intents, { method: "POST", body: sized(action, bytes),
        headers: { "content-type": "application/json", ...page.write } });
      if (route.status === 413) assert.deepEqual([route.json(), route.headers.connection], [large, "close"]);
      assert.deepEqual(actions.calls.slice(before), route.status === 200 ? [action] : []);
      got.push(route.status);
    }
    return got;
  };
  assert.deepEqual(await answers(prompt), [200, 200, 200, 200, 413]);
  for (const other of [freeze, reminder]) assert.deepEqual(await answers(other), [200, 413, 413, 413, 413], other.kind);

  const before = actions.calls.length;
  for (const action of [prompt, reminder]) {
    for (const [at, bytes] of sizes.slice(0, 3).entries()) {
      far.say({ type: "intent", id: at, body: sized(action, bytes) });
      const reply = await far.reply();
      assert.deepEqual([reply.id, reply.status], [at, at ? 413 : 200], `${action.kind} ${bytes}`);
      if (at) assert.deepEqual(reply.body, large);
    }
  }
  assert.deepEqual([actions.calls.slice(before), far.ended], [[prompt, reminder], []]);
  // A frame has no room for the largest one at all.
  for (const bytes of sizes.slice(3)) {
    const other = open(begin());
    other.say({ type: "intent", id: 1, body: sized(prompt, bytes) });
    await turn();
    assert.deepEqual([other.ended, other.frames.map(frame => frame.type)], [["invalid"], ["snapshot"]]);
  }
  assert.equal(actions.calls.length, before + 2);
});

test("a session that ends while a large body arrives gets 401, whatever the body is", async t => {
  const { host, actions, time } = await start(t);
  const sized = (kind: string, bytes: number) => JSON.stringify({ kind, prompt: "x".repeat(bytes - JSON.stringify({ kind, prompt: "" }).length) });
  const bodies = [sized("role_prompt", limits.intentBytes + 1), sized("role_prompt", limits.rolePromptBytes), sized("freeze", limits.rolePromptBytes)];
  for (const signsOut of [true, false]) for (const body of bodies) {
    const page = await signIn(host);
    const sent = parked(host, paths.intents, { body, headers: { "content-type": "application/json", ...page.write } });
    // Another request is answered only after the parked one was let in.
    assert.equal((await call(host, paths.session, { headers: page.read })).status, 200);
    if (signsOut) assert.equal((await call(host, paths.session, { method: "DELETE", headers: page.write })).status, 200);
    // The expiry timer is late here, so only the clock can tell.
    else time.jump(defaults.sessionMs);
    sent.finish();
    assert.deepEqual(await sent.reply, { status: 401, body: { error: "session" } }, `${signsOut} ${body.slice(0, 22)} ${body.length}`);
  }
  assert.deepEqual(actions.calls, []);
});

test("the local event socket still carries no action, history or heartbeat, and another door only what it was given", async t => {
  const { host, door, actions, state, begin } = await relayed(t, { door: { history: undefined, mayAct: () => false } });
  const page = await signIn(host);
  const frames = [{ type: "intent", id: 1, body: JSON.stringify(freeze) }, { type: "history", id: 1, query: "" }, { type: "beat" }];
  for (const frame of frames) {
    const near = await tab(host, page);
    await near.next();
    near.socket.send(JSON.stringify(frame));
    assert.deepEqual(await near.end(), { code: 1008, reason: "" });
    const far = line();
    far.joined(door.open(far.channel, begin()))!.start();
    far.say(frame);
    if (frame.type === "intent") assert.equal((await far.reply()).status, 403);
    else assert.deepEqual([far.ended, kinds(far.frames)], [["invalid"], ["snapshot 1"]]);
    far.hangUp();
  }
  assert.deepEqual([actions.calls, state.queries], [[], []]);
});

test("nothing that the other side sends sets the origin or opens a way round the session", async t => {
  const { host, door, take, open, actions, origins, state, begin } = await relayed(t);
  const page = await signIn(host);
  const session = begin();
  const id = 1, body = JSON.stringify(freeze);
  // A frame has its own fields and no others.
  for (const frame of [{ type: "intent", id, body, origin: { transport: "local", session: "x" } }, { type: "intent", id, body, transport: "local" },
    { type: "intent", id, body, session: session.id }, { type: "intent", id, body: freeze }, { type: "intent", body },
    { type: "intent", id: "1", body }, { type: "intent", id: -1, body }, { type: "history", id, query: { limit: 8 } },
    { type: "submit", id, body }, freeze, [], null, "nonsense",
    // Too many characters, and too many bytes in fewer characters.
    { type: "intent", id, body: "x".repeat(requestFrameSize) }, { type: "intent", id, body: "é".repeat(requestFrameSize / 2) }]) {
    const far = open(session);
    far.say(frame);
    // Nothing counts that it says after that.
    far.say({ type: "intent", id, body });
    far.say({ type: "history", id, query: "" });
    await turn();
    assert.deepEqual([far.ended, kinds(far.frames)], [["invalid"], ["snapshot 1"]], JSON.stringify(frame).slice(0, 60));
    far.hangUp();
  }
  const mute = open(session);
  mute.binary();
  assert.deepEqual(mute.ended, ["binary"]);
  mute.hangUp();
  assert.deepEqual([actions.calls, state.queries], [[], []]);

  // What the body claims reaches the schema of the action as it is, beside the true origin.
  const claimed = { ...freeze, origin: { transport: "local", session: "x" }, transport: "local" };
  const far = open(session);
  far.say({ type: "intent", id, body: JSON.stringify(claimed) });
  await far.reply();
  await call(host, paths.intents, json(claimed, { ...page.write, "x-agentrelay-transport": "relay" }));
  assert.deepEqual(actions.calls, [claimed, claimed]);
  // The id of the local session cannot be reached from here. The test of the two doors compares it.
  assert.deepEqual([origins.length, origins[0], origins[1]!.transport], [2, { transport: "relay", session: session.id }, "local"]);
  assert.notEqual(origins[1]!.session, session.id);
  assert.ok(!JSON.stringify(origins).includes(page.proof));
  // Two browsers on one transport keep their own names.
  const second = begin();
  const beside = open(second);
  beside.say({ type: "intent", id, body });
  await beside.reply();
  far.say({ type: "intent", id: 2, body });
  await far.reply();
  assert.deepEqual(origins.slice(2).map(origin => origin!.session), [second.id, session.id]);
  assert.notEqual(second.id, session.id);
  // Nobody can take the door of another transport.
  assert.throws(() => take({ mayAct: () => true, ...plainDoor }), /already connected/);

  // A made-up session, and one that is over, get nothing, also past an open channel.
  const never = line();
  const made = { id: session.id, transport: "relay" as const, expires: Number.MAX_SAFE_INTEGER };
  assert.equal(door.open(never.channel, made), null);
  door.end(session);
  assert.equal(door.open(never.channel, session), null);
  far.say({ type: "intent", id, body });
  for (const gone of [made, session]) {
    assert.equal((await door.submit(gone, { value: freeze }, () => {}, null)).status, 401);
    assert.equal(door.history(gone, "").status, 401);
  }
  await turn();
  assert.deepEqual([never.frames, actions.calls.length, state.queries], [[], 4, []]);
});

test("the places of one transport are not those of another", async t => {
  const { host, door, open, begin } = await relayed(t, { host: { bounds: { maxClients: 4, maxSessionClients: 2, relaySessionClients: 2 } } });
  const page = await signIn(host);
  const [first, second] = [begin(), begin()];
  const lines = [open(first), open(first)];
  assert.equal(door.open(line().channel, first), null);
  lines.push(open(second), open(second));
  assert.equal(door.full(begin()), true);
  await (await tab(host, page)).next();
  await (await tab(host, page)).next();
  assert.equal(await openTab(host, page.upgrade), 503);
  lines[0]!.hangUp();
  open(first);
});

test("actions in frames are bounded, time out as unknown and leave no timer behind", async t => {
  const { door, open, actions, time, begin } = await relayed(t, { host: { bounds: { maxRunning: 2 } } });
  const session = begin();
  const far = open(session);
  const idle = time.pending;
  actions.answer = () => new Promise(() => {});
  // No freeze, which has places of its own.
  const other = { ...freeze, kind: "cancel" };
  const ask = (id: number) => far.say({ type: "intent", id, body: JSON.stringify({ ...other, operationId: `op-${id}` }) });
  for (const id of [1, 2, 3]) ask(id);
  const busy = await far.reply();
  assert.deepEqual([busy.id, busy.status, "status" in busy.body && busy.body.status, actions.calls.length], [3, 429, "denied", 2]);
  time.advance(defaults.actionMs);
  const late = [await far.reply(), await far.reply()];
  assert.deepEqual(late.map(({ id, status, body }) => [id, status, "status" in body && body.status]), [[1, 504, "unknown"], [2, 504, "unknown"]]);
  assert.equal(time.pending, idle);
  // There is room again. A line that hangs up frees none: its actions go on, and all lines share the bound.
  ask(4);
  ask(5);
  await turn();
  assert.deepEqual([actions.calls.length, time.pending], [4, idle + 2]);
  far.hangUp();
  const next = open(begin());
  next.say({ type: "intent", id: 6, body: JSON.stringify(other) });
  assert.deepEqual([(await next.reply()).status, actions.calls.length], [429, 4]);
  time.advance(defaults.actionMs);
  await turn();
  assert.equal(time.pending, idle);
  next.hangUp();

  // The session ends while the action runs. It happened, but this channel hears nothing more.
  let finish = () => {};
  actions.answer = () => new Promise(done => { finish = () => done({ status: "confirmed", duplicate: false, version: 1, summary: "Done." }); });
  const again = open(session);
  again.say({ type: "intent", id: 5, body: JSON.stringify(freeze) });
  await turn();
  door.end(session);
  finish();
  await turn();
  assert.deepEqual(kinds(again.frames), ["snapshot 1", "bye expired"]);

  // The same when only the clock says that it is over. And a reply waits in the queue like any other frame.
  const last = begin();
  const [late2, slow] = [open(last), open(last)];
  slow.channel.waiting = defaults.queueBytes;
  slow.say({ type: "history", id: 6, query: "" });
  assert.deepEqual([kinds(slow.frames), slow.ended], [["snapshot 1", "bye slow"], ["slow"]]);
  late2.say({ type: "intent", id: 7, body: JSON.stringify(freeze) });
  await turn();
  time.jump(defaults.sessionMs);
  finish();
  await turn();
  assert.deepEqual(kinds(late2.frames), ["snapshot 1", "bye expired"]);
});

test("history in frames is bounded for each session, over HTTP it is not", async t => {
  const { host, open, state, time, begin } = await relayed(t, { host: { bounds: { maxHistory: 3 } } });
  const session = begin();
  const [one, two] = [open(session), open(session)];
  const ask = async (far: typeof one) => { far.say({ type: "history", id: 1, query: "" }); return (await far.reply()).status; };
  assert.deepEqual([await ask(one), await ask(two), await ask(one), await ask(two), await ask(one)], [200, 200, 200, 429, 429]);
  assert.equal(state.queries.length, 3);
  assert.equal(await ask(open(begin())), 200);
  const page = await signIn(host);
  for (let i = 0; i < 5; i++) assert.equal((await call(host, paths.history, { headers: page.read })).status, 200);
  time.advance(defaults.historyMs);
  assert.equal(await ask(one), 200);
  assert.deepEqual(one.ended, []);
});

test("a heartbeat finds a dead line, extends no session and is off unless it is asked for", async t => {
  const { host, open, time, begin } = await relayed(t, { door: { heartbeatMs: 1_000 } });
  const session = begin();
  const { expires } = session;
  const page = await tab(host, await signIn(host));
  await page.next();
  const [alive, dead] = [open(session), open(session)];
  for (let i = 0; i < 3; i++) {
    time.advance(1_000);
    alive.say({ type: "beat" });
  }
  assert.deepEqual(kinds(alive.frames), ["snapshot 1", "beat", "beat", "beat"]);
  assert.deepEqual([kinds(dead.frames), dead.ended], [["snapshot 1", "beat", "beat"], ["silent"]]);
  dead.hangUp();
  // A timer that is late finds the answer unread. The next beat still gets one.
  time.jump(10_000);
  time.advance(0);
  time.advance(999);
  alive.say({ type: "beat" });
  time.advance(1);
  assert.deepEqual([kinds(alive.frames).slice(4), alive.ended], [["beat", "beat"], []]);
  // Fourteen seconds of the session are gone. A beat that had added to it would keep it alive here.
  time.jump(defaults.sessionMs - 14_000);
  time.advance(0);
  assert.equal(session.expires, expires);
  assert.deepEqual([kinds(alive.frames).slice(6), alive.ended], [["bye expired"], ["expired"]]);
  // The local page heard its goodbye and no beat.
  assert.deepEqual(await page.next(), { type: "bye", reason: "expired" });
});

test("receipts of the real service name transport and session, and no transport can name the action of another", async t => {
  const { app, stateDirectory, time } = await assembled(t);
  // A second host over the same providers. The assembly itself gives no way to begin such a session.
  let door!: RelayDoor;
  const host = await createHost({ state: app.state, actions: app.actions, clock: time.clock, ...place(t),
    createRemote: take => { door = take({ mayAct: () => true, ...plainDoor, history: true }); } });
  t.after(() => host.stop());
  const page = await signIn(app);
  const session = beginner(door, time.clock)();
  const far = line();
  far.joined(door.open(far.channel, session))!.start();
  const { version, policyVersion } = app.state.snapshot();
  const intent = { ...freeze, expectedVersion: version, policyVersion };
  let id = 0;
  const ask = async (body: object) => {
    far.say({ type: "intent", id: ++id, body: JSON.stringify(body) });
    return (await far.reply()).body as ReturnType<typeof confirmed>;
  };
  const near = async (body: object, by = page) => (await call(app, paths.intents, json(body, by.write))).json();
  assert.equal(confirmed(await ask(intent)).duplicate, false);
  assert.equal(confirmed(await ask(intent)).duplicate, true);
  refused(await ask({ ...intent, operationId: "relay:2", origin: { transport: "local", session: "x" } }), "invalid");
  const resume = { ...freeze, operationId: "op-3", enabled: false, policyVersion: app.state.snapshot().policyVersion };
  assert.equal(confirmed(await near(resume)).duplicate, false);
  // As before, a repeat from another sign-in at this computer finds the receipt.
  assert.equal(confirmed(await near(resume, await signIn(app))).duplicate, true);
  // Across transports the answer is the same whether the action exists or not.
  const refusal = { status: "denied", code: "invalid", message: "This action is not valid. Check “operationId”." };
  for (const operationId of ["op-3", "op-unused"]) assert.deepEqual(await ask({ ...resume, operationId }), refusal);
  for (const operationId of ["relay:1", "relay:unused"]) assert.deepEqual(await near({ ...intent, operationId }), refusal);

  const entries = app.actions.audit(null, 5);
  assert.deepEqual(entries.map(entry => [entry.operationId, entry.actor, entry.origin?.transport]),
    [["op-3", "operator", "local"], ["relay:1", "operator", "relay"]]);
  assert.equal(entries[1]!.origin!.session, session.id);
  const db = new DatabaseSync(join(stateDirectory, "tasks.sqlite"), { readOnly: true });
  const stored = JSON.stringify(db.prepare("SELECT * FROM dash_actions").all());
  db.close();
  assert.ok(!stored.includes(page.proof));
  // The page is told neither the session nor the operation.
  far.say({ type: "history", id: ++id, query: "" });
  const shown = JSON.stringify((await far.reply()).body);
  assert.ok(shown.includes("action-") && !shown.includes(session.id) && !shown.includes("relay:1"));
});

test("an action that still runs is hidden from another transport, and its places are its own", async t => {
  const sent: string[] = [];
  const f = workspace(t, { messages: { freeze() {}, send: (_: unknown, __: string[], ...rest: unknown[]) => {
    sent.push(JSON.stringify(rest));
    return new Promise(() => {});
  } } });
  const [near, far] = [{ transport: "local", session: "s-1" }, { transport: "relay", session: "s-2" }] as const;
  const message = (operationId: string) => ({ operationId, expectedVersion: 1, kind: "message", to: { kind: "agent", id: f.builder },
    text: "Hello", taskId: null, replyTo: null, ackRequested: false });
  const pending = (answer: Promise<unknown>) => Promise.race([answer, turn().then(() => "pending")]);
  for (let i = 0; i < 32; i++) void f.actions.submit(message(`relay:${i}`), far);
  refused(await f.actions.submit(message("relay:32"), far), "failed");
  assert.equal(await pending(f.actions.submit(message("one"), near)), "pending");
  assert.equal(sent.length, 33);
  refused(await f.actions.submit(message("one"), far), "invalid");
  refused(await f.actions.submit(message("relay:1"), near), "invalid");
  refused(await f.actions.submit(message("relay:1")), "invalid");
  assert.equal(await pending(f.actions.submit(message("one"), { transport: "local", session: "s-3" })), "pending");
  assert.equal(sent.length, 33);
});

test("the receipt names who asked first when a repeat brings the answer, also for a machine", async t => {
  let answer: () => Promise<Outcome> = () => new Promise(() => {});
  const f = workspace(t, { timeoutMs: 5, devices: { act: () => answer(), capability: () => ({ available: true }) } as unknown as DeviceProvider });
  const machine = { operationId: "m-1", expectedVersion: 1, kind: "device", action: "trust", machineId: "laptop", fingerprint: null };
  // Only transport and session are kept, whatever else the caller has at hand.
  const first = { transport: "local", session: "s-1", proof: "SECRET" } as const;
  assert.equal((await f.actions.submit(machine, first)).status, "unknown");
  answer = async () => { throw Error("not now"); };
  assert.equal((await f.actions.submit(machine, { transport: "local", session: "s-2" })).status, "unknown");
  answer = async () => ({ status: "confirmed", duplicate: false, version: 1, summary: "Done." });
  confirmed(await f.actions.submit(machine, { transport: "local", session: "s-3" }));
  confirmed(await f.actions.submit({ ...machine, operationId: "m-2" }, { transport: "local", session: "s-3" }));
  const [other, entry] = f.actions.audit(null, 2);
  assert.deepEqual([entry!.origin, other!.origin], [{ transport: "local", session: "s-1" }, { transport: "local", session: "s-3" }]);
  assert.ok(!("origin" in entry!.detail));
});

test("a message keeps its origin too, also when its answer comes after the deadline", async t => {
  let answer = () => {};
  const f = workspace(t, { timeoutMs: 5, messages: { freeze() {}, send: (_: unknown, to: string[]) => new Promise(done => {
    answer = () => done(to.map(agent => ({ agent, state: "queued" as const, reason: null })));
  }) } });
  const origin = { transport: "relay", session: "s-1" } as const;
  const message = { operationId: "relay:late", expectedVersion: 1, kind: "message", to: { kind: "agent", id: f.builder }, text: "Hello",
    taskId: null, replyTo: null, ackRequested: false };
  assert.equal((await f.actions.submit(message, origin)).status, "unknown");
  answer();
  await turn();
  assert.deepEqual(f.actions.audit(null, 1).map(entry => [entry.operationId, entry.origin]), [["relay:late", origin]]);
});

test("receipts of an earlier version open, and that version can use a store of this one", async t => {
  const f = workspace(t);
  // The statement of the version before #47.
  const earlier = (operation: string) => f.db.prepare(`INSERT INTO dash_actions
    (operation, request, at, actor, kind, target, detail, summary) VALUES (?,?,?,?,?,?,?,?)`)
    .run(operation, "digest", 1, "operator", "freeze", null, JSON.stringify({ expectedVersion: 1, enabled: true, result: {} }), "Froze.");
  earlier("old-1");
  const body = { operationId: "new-1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: f.policy() };
  confirmed(await f.actions.submit(body, { transport: "local", session: "s-1" }));
  confirmed(await f.submit({ kind: "freeze", enabled: false, policyVersion: f.policy() }, "none-1"));
  f.restart();
  earlier("old-2");
  assert.deepEqual(f.actions.audit(null, 5).map(entry => [entry.operationId, entry.origin]),
    [["old-2", null], ["none-1", null], ["new-1", { transport: "local", session: "s-1" }], ["old-1", null]]);
  assert.equal(confirmed(await f.actions.submit(body)).duplicate, true);
  // The table is the one of the earlier version, column by column. Its reader takes detail as JSON
  // and looks only at fields that it knows.
  const columns = f.db.prepare("SELECT name FROM pragma_table_info('dash_actions')").all().map(row => row.name);
  assert.deepEqual(columns, ["seq", "operation", "request", "at", "actor", "kind", "target", "detail", "summary"]);
  const detail = JSON.parse(String(f.db.prepare("SELECT detail FROM dash_actions WHERE operation='new-1'").get()!.detail));
  assert.equal(detail.enabled, true);
  // Without an origin the stored text is the one of before.
  assert.ok(!String(f.db.prepare("SELECT detail FROM dash_actions WHERE operation='none-1'").get()!.detail).includes("origin"));
  assert.ok(openLedger(f.db).page(null, 5).length === 4);
});
