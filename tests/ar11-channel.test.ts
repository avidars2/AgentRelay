// #47. A second transport beside the local page: the same view, actions and
// operator sessions over an abstract channel, and no way round a check. The
// channel here is an object in memory. Nothing leaves the process.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ActionOrigin } from "../dashboard/src/live/contracts/service.js";
import {
  limits, paths, type BeatFrame, type ReplyFrame, type ServerFrame
} from "../dashboard/src/live/contracts/wire.js";
import type { DoorOptions } from "../src/dashboard/host/access.js";
import { requestFrameSize, type Channel, type Connection, type Ending } from "../src/dashboard/host/channels.js";
import { defaults, type HostOptions, type OpenHost } from "../src/dashboard/host/index.js";
import type { Session } from "../src/dashboard/host/sessions.js";
import { openLedger } from "../src/dashboard/actions/ledger.js";
import { confirmed, refused, workspace } from "./ar4-actions-fixture.js";
import { assembled } from "./ar4-assembly-fixture.js";
import { call, json, openTab, signIn, start, tab, tokenOf, turn } from "./ar4-host-support.js";

type Frame = ServerFrame | ReplyFrame | BeatFrame;
const freeze = { operationId: "op-1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };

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
const enter = (host: Pick<OpenHost, "launch" | "access">) => host.access.sessions.exchange(tokenOf(host.launch()))!;

async function relayed(t: TestContext, options: { host?: Partial<HostOptions>; door?: DoorOptions } = {}) {
  const service = await start(t, options.host);
  const origins: (ActionOrigin | undefined)[] = [];
  const { submit } = service.actions.provider;
  service.actions.provider.submit = (input, origin) => { origins.push(origin); return submit(input); };
  const host = service.host as OpenHost;
  const door = host.access.door("relay", { requests: true, ...options.door });
  const open = (session: Session) => {
    const made = line();
    assert.ok(made.joined(door.open(made.channel, session)));
    return made;
  };
  return { ...service, host, door, open, origins };
}

test("a second transport gets the snapshot, ordered deltas, one snapshot per pause and the reason of its end", async t => {
  const { host, open, state, time } = await relayed(t);
  const { session } = enter(host);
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

test("a session ends on every transport at once, by sign-out, by expiry and by a stop", async t => {
  const { host, open, state, time } = await relayed(t);
  const page = await signIn(host);
  const session = host.access.sessions.find(page.proof)!;
  const near = await tab(host, page);
  await near.next();
  const far = open(session);
  // The other transport signs the browser out. HTTP and the event socket follow.
  host.access.sessions.end(session);
  assert.deepEqual([kinds(far.frames), far.ended], [["snapshot 1", "bye expired"], ["expired"]]);
  assert.deepEqual(await near.next(), { type: "bye", reason: "expired" });
  assert.equal((await call(host, paths.session, { headers: page.read })).status, 401);
  far.hangUp();

  // The page signs out. The other transport follows.
  const second = await signIn(host);
  const other = open(host.access.sessions.find(second.proof)!);
  await call(host, paths.session, { method: "DELETE", headers: second.write });
  assert.deepEqual(other.ended, ["expired"]);
  other.hangUp();

  // A session that began on the other transport has its deadline without HTTP.
  const third = enter(host);
  const last = open(third.session);
  assert.equal(time.pending, 1);
  time.advance(defaults.sessionMs);
  assert.deepEqual([kinds(last.frames).at(-1), last.ended], ["bye expired", ["expired"]]);
  assert.equal(host.access.sessions.find(third.proof), null);
  last.hangUp();
  assert.equal(time.pending, 0);

  // Its own message is the first to notice when that timer is late.
  const fourth = enter(host);
  const late = open(fourth.session);
  time.jump(defaults.sessionMs);
  late.say({ type: "history", id: 1, query: "" });
  assert.deepEqual([kinds(late.frames), state.queries], [["snapshot 1", "bye expired"], []]);
  late.hangUp();
  const fifth = open(enter(host).session);
  const stopped = host.stop();
  assert.deepEqual(fifth.ended, ["shutdown"]);
  await stopped;
});

test("a request frame gets exactly what the HTTP route answers", async t => {
  const { host, open, actions, state } = await relayed(t);
  const page = await signIn(host);
  const far = open(host.access.sessions.find(page.proof)!);
  actions.answer = async input => ({ status: "denied", code: "stale", message: JSON.stringify(input).slice(0, 40) });
  const pad = (bytes: number) => JSON.stringify({ ...freeze, note: "" }).replace('""}', `"${"x".repeat(bytes - JSON.stringify({ ...freeze, note: "" }).length)}"}`);
  let id = 0;
  const bodies = [JSON.stringify(freeze), "{}", "", "not json", "[]", "null", "7", '"text"', `${JSON.stringify(freeze)} x`,
    pad(limits.intentBytes), pad(limits.intentBytes + 1), `{"a":"${"é".repeat(limits.intentBytes / 2)}"}`];
  const statuses: number[] = [];
  for (const body of bodies) {
    const before = actions.calls.length;
    const route = await call(host, paths.intents, { method: "POST", body, headers: { "content-type": "application/json", ...page.write } });
    const byRoute = actions.calls.slice(before);
    far.say({ type: "intent", id: ++id, body });
    assert.deepEqual(await far.reply(), { type: "reply", id, status: route.status, body: route.json() }, body.slice(0, 40));
    assert.deepEqual(actions.calls.slice(before + byRoute.length), byRoute);
    statuses.push(route.status);
  }
  assert.deepEqual(statuses, [200, 200, 400, 400, 400, 400, 400, 400, 400, 200, 413, 413]);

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

test("the local event socket and a door without requests still carry no action, history or heartbeat", async t => {
  const { host, actions, state } = await start(t);
  const open = (host as OpenHost).access;
  const page = await signIn(host);
  const frames = [{ type: "intent", id: 1, body: JSON.stringify(freeze) }, { type: "history", id: 1, query: "" }, { type: "beat" }];
  const door = open.door("relay");
  for (const frame of frames) {
    const near = await tab(host, page);
    await near.next();
    near.socket.send(JSON.stringify(frame));
    assert.deepEqual(await near.end(), { code: 1008, reason: "" });
    const far = line();
    far.joined(door.open(far.channel, open.sessions.find(page.proof)!));
    far.say(frame);
    assert.deepEqual([far.ended, kinds(far.frames)], [["invalid"], ["snapshot 1"]]);
    far.hangUp();
  }
  assert.deepEqual([actions.calls, state.queries], [[], []]);
});

test("nothing that the other side sends sets the origin or opens a way round the session", async t => {
  const { host, door, open, actions, origins, state } = await relayed(t);
  const page = await signIn(host);
  const { session } = enter(host);
  const id = 1, body = JSON.stringify(freeze);
  // A frame has its own fields and no others.
  for (const frame of [{ type: "intent", id, body, origin: { transport: "local", session: "x" } }, { type: "intent", id, body, transport: "local" },
    { type: "intent", id, body, session: session.id }, { type: "intent", id, body: freeze }, { type: "intent", body },
    { type: "intent", id: "1", body }, { type: "intent", id: -1, body }, { type: "history", id, query: { limit: 8 } },
    { type: "submit", id, body }, freeze, [], null, "nonsense", "x".repeat(requestFrameSize + 1)]) {
    const far = open(session);
    far.say(frame);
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
  assert.deepEqual(origins, [{ transport: "relay", session: session.id }, { transport: "local", session: host.access.sessions.find(page.proof)!.id }]);
  assert.ok(!JSON.stringify(origins).includes(page.proof));
  // Nobody can take the door of another transport.
  assert.throws(() => host.access.door("local"), /already connected/);
  assert.throws(() => host.access.door("relay"), /already connected/);

  // A made-up session, and one that is over, get nothing, also past an open channel.
  const never = line();
  const made = { id: session.id, expires: Number.MAX_SAFE_INTEGER };
  assert.equal(door.open(never.channel, made), null);
  host.access.sessions.end(session);
  assert.equal(door.open(never.channel, session), null);
  far.say({ type: "intent", id, body });
  for (const gone of [made, session]) {
    assert.equal((await door.submit(gone, { value: freeze }, () => {})).status, 401);
    assert.equal(door.history(gone, "").status, 401);
  }
  await turn();
  assert.deepEqual([never.frames, actions.calls.length, state.queries], [[], 2, []]);
});

test("the places of one transport are not those of another", async t => {
  const { host, door, open } = await relayed(t, { host: { bounds: { maxClients: 4, maxSessionClients: 2 } } });
  const page = await signIn(host);
  const [first, second] = [host.access.sessions.find(page.proof)!, enter(host).session];
  const lines = [open(first), open(first)];
  assert.equal(door.open(line().channel, first), null);
  lines.push(open(second), open(second));
  assert.equal(door.full(enter(host).session), true);
  await (await tab(host, page)).next();
  await (await tab(host, page)).next();
  assert.equal(await openTab(host, page.upgrade), 503);
  lines[0]!.hangUp();
  open(first);
});

test("actions in frames are bounded, time out as unknown and leave no timer behind", async t => {
  const { host, open, actions, time } = await relayed(t, { host: { bounds: { maxRunning: 2 } } });
  const { session } = enter(host);
  const far = open(session);
  const idle = time.pending;
  actions.answer = () => new Promise(() => {});
  const ask = (id: number) => far.say({ type: "intent", id, body: JSON.stringify({ ...freeze, operationId: `op-${id}` }) });
  for (const id of [1, 2, 3]) ask(id);
  const busy = await far.reply();
  assert.deepEqual([busy.id, busy.status, "status" in busy.body && busy.body.status, actions.calls.length], [3, 429, "denied", 2]);
  time.advance(defaults.actionMs);
  const late = [await far.reply(), await far.reply()];
  assert.deepEqual(late.map(({ id, status, body }) => [id, status, "status" in body && body.status]), [[1, 504, "unknown"], [2, 504, "unknown"]]);
  assert.equal(time.pending, idle);
  // There is room again. A line that hangs up takes its wait with it.
  ask(4);
  await turn();
  assert.deepEqual([actions.calls.length, time.pending], [3, idle + 1]);
  far.hangUp();
  assert.equal(time.pending, idle);

  // The session ends while the action runs. It happened, but this channel hears nothing more.
  let finish = () => {};
  actions.answer = () => new Promise(done => { finish = () => done({ status: "confirmed", duplicate: false, version: 1, summary: "Done." }); });
  const other = open(session);
  other.say({ type: "intent", id: 5, body: JSON.stringify(freeze) });
  await turn();
  host.access.sessions.end(session);
  finish();
  await turn();
  assert.deepEqual(kinds(other.frames), ["snapshot 1", "bye expired"]);
});

test("a heartbeat finds a dead line, extends no session and is off unless it is asked for", async t => {
  const { host, open, time } = await relayed(t, { door: { heartbeatMs: 1_000 } });
  const { session } = enter(host);
  const page = await tab(host, await signIn(host));
  await page.next();
  const [alive, dead] = [open(session), open(session)];
  for (let i = 0; i < 3; i++) {
    time.advance(1_000);
    alive.say({ type: "beat" });
  }
  assert.deepEqual(kinds(alive.frames), ["snapshot 1", "beat", "beat", "beat"]);
  assert.deepEqual([kinds(dead.frames), dead.ended], [["snapshot 1", "beat"], ["silent"]]);
  dead.hangUp();
  time.jump(defaults.sessionMs);
  time.advance(0);
  assert.deepEqual([kinds(alive.frames).at(-1), alive.ended], ["bye expired", ["expired"]]);
  // The local page heard its goodbye and no beat.
  assert.deepEqual(await page.next(), { type: "bye", reason: "expired" });
});

test("the receipt of the real service names transport and session, and a repeat keeps the first", async t => {
  const app = await assembled(t);
  const door = app.app.access.door("relay", { requests: true });
  const page = await signIn(app.app);
  const { session, proof } = app.app.access.sessions.exchange(tokenOf(app.app.launch()))!;
  const far = line();
  far.joined(door.open(far.channel, session));
  const { version, policyVersion } = app.app.state.snapshot();
  const intent = { ...freeze, expectedVersion: version, policyVersion };
  let id = 0;
  const ask = async (body: object) => {
    far.say({ type: "intent", id: ++id, body: JSON.stringify(body) });
    return (await far.reply()).body as ReturnType<typeof confirmed>;
  };
  assert.equal(confirmed(await ask(intent)).duplicate, false);
  refused(await ask({ ...intent, operationId: "op-2", origin: { transport: "local", session: "x" } }), "invalid");
  // The same action from the other side finds the receipt.
  const again = (await call(app.app, paths.intents, json(intent, page.write))).json();
  assert.equal(confirmed(again).duplicate, true);
  const resume = { ...freeze, operationId: "op-3", enabled: false, policyVersion: app.app.state.snapshot().policyVersion };
  confirmed((await call(app.app, paths.intents, json(resume, page.write))).json());

  const { audit } = app.app.actions;
  assert.deepEqual(audit(null, 5).map(entry => [entry.operationId, entry.actor, entry.origin]), [
    ["op-3", "operator", { transport: "local", session: app.app.access.sessions.find(page.proof)!.id }],
    ["op-1", "operator", { transport: "relay", session: session.id }]
  ]);
  const db = new DatabaseSync(join(app.stateDirectory, "tasks.sqlite"), { readOnly: true });
  const stored = JSON.stringify(db.prepare("SELECT * FROM dash_actions").all());
  db.close();
  for (const secret of [proof, page.proof]) assert.ok(!stored.includes(secret));
  // The page is not told.
  far.say({ type: "history", id: ++id, query: "" });
  const shown = JSON.stringify((await far.reply()).body);
  assert.ok(shown.includes("action-") && !shown.includes(session.id));
});

test("a message keeps its origin too, also when its answer comes after the deadline", async t => {
  let answer = () => {};
  const f = workspace(t, { timeoutMs: 5, messages: { freeze() {}, send: (_: unknown, to: string[]) => new Promise(done => {
    answer = () => done(to.map(agent => ({ agent, state: "queued" as const, reason: null })));
  }) } });
  const origin = { transport: "relay", session: "s-1" } as const;
  const message = { operationId: "late", expectedVersion: 1, kind: "message", to: { kind: "agent", id: f.builder }, text: "Hello",
    taskId: null, replyTo: null, ackRequested: false };
  assert.equal((await f.actions.submit(message, origin)).status, "unknown");
  answer();
  await turn();
  assert.deepEqual(f.actions.audit(null, 1).map(entry => [entry.operationId, entry.origin]), [["late", origin]]);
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
