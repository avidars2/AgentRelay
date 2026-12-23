import assert from "node:assert/strict";
import { test } from "node:test";
import { eventsProtocol, limits, paths, proofHeader, protocolVersion, type ServerFrame } from "../dashboard/src/live/contracts/wire.js";
import { defaults } from "../src/dashboard/host/index.js";
import { call, json, openTab, raw, signIn, start, tab, tabWhenFree, turn, until, type Tab } from "./ar4-host-support.js";

const freeze = { operationId: "op-1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };
const versions = (frames: ServerFrame[]) => frames.map(frame =>
  frame.type === "snapshot" ? `snapshot ${frame.view.version}`
    : frame.type === "delta" ? `delta ${frame.delta.from}>${frame.delta.to}` : `bye ${frame.reason}`);
// Stops the test client from reading, as a stalled browser tab would.
const stall = (client: Tab) => (client.socket as unknown as { _socket: { pause(): void; resume(): void } })._socket;

test("an upgrade needs a session, this Origin and this Host", async t => {
  const { host, time } = await start(t);
  const session = await signIn(host);
  const good = session.upgrade;
  const offer = (list: string) => ({ origin: host.origin, "sec-websocket-protocol": list });
  const { origin: _, ...noOrigin } = good;
  const refused: [number, Record<string, string>, string?][] = [
    [401, { origin: host.origin }],
    [401, offer(eventsProtocol)],
    [401, offer(session.proof)],
    [401, offer(`${eventsProtocol}, ${"A".repeat(43)}`)],
    [401, offer(`${session.proof}, ${eventsProtocol}`)],
    [401, offer(`${eventsProtocol}, ${session.proof}, more`)],
    [401, offer(`other, ${session.proof}`)],
    // The proof counts nowhere else on an upgrade.
    [401, { origin: host.origin, [proofHeader]: session.proof }],
    [401, { origin: host.origin, cookie: `agentrelay-${host.port}=${session.proof}` }],
    [401, { origin: host.origin, authorization: `Bearer ${session.proof}` }],
    [403, noOrigin],
    [403, { ...good, origin: `http://127.0.0.1:${host.port + 1}` }],
    [403, { ...good, origin: `http://localhost:${host.port}` }],
    [403, { ...good, origin: "null" }],
    [403, { ...noOrigin, "sec-fetch-site": "same-origin" }],
    [421, { ...good, host: `localhost:${host.port}` }],
    [421, { ...good, host: "evil.test" }],
    [404, good, `${paths.events}?session=1`],
    [404, good, "/"],
    [404, good, paths.intents]
  ];
  for (const [status, headers, path] of refused) {
    assert.equal(await openTab(host, headers, path), status, JSON.stringify([headers, path]));
  }
  const plain = await call(host, paths.events, { headers: session.read });
  assert.equal(plain.status, 426);

  // Origin decides. Browsers do not agree on how they label a socket.
  const open = await openTab(host, { ...good, "sec-fetch-site": "cross-site" });
  assert.equal(typeof open === "object" && (await open.next()).type, "snapshot");
  // The answer names the protocol and never repeats the proof.
  const answer = await raw(host, `GET ${paths.events} HTTP/1.1\r\nHost: 127.0.0.1:${host.port}\r\nOrigin: ${host.origin}\r\n` +
    "Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
    `Sec-WebSocket-Protocol: ${eventsProtocol}, ${session.proof}\r\n\r\n`, true);
  assert.match(answer, /^HTTP\/1\.1 101 /);
  assert.match(answer, new RegExp(`\r\nSec-WebSocket-Protocol: ${eventsProtocol}\r\n`));
  assert.ok(!answer.includes(session.proof));
  time.advance(defaults.sessionMs);
  assert.equal(await openTab(host, good), 401);
  const next = await signIn(host);
  await call(host, paths.session, { method: "DELETE", headers: next.write });
  assert.equal(await openTab(host, next.upgrade), 401);
});

test("a tab gets one snapshot and then every delta in order", async t => {
  const { host, state, time } = await start(t);
  const session = await signIn(host);
  state.change({ name: "Before the tab" });
  const open = await tab(host, session);
  const first = await open.next();
  assert.equal(first.type, "snapshot");
  assert.deepEqual(first.type === "snapshot" && [first.protocol, first.now, first.view.version, first.view.name],
    [protocolVersion, time.clock(), 2, "Before the tab"]);
  time.advance(250);
  state.change({ frozen: true });
  state.change({ name: "Later" });
  state.change({ frozen: false, policyVersion: 2 });
  const deltas = [await open.next(), await open.next(), await open.next()];
  assert.deepEqual(versions(open.frames), ["snapshot 2", "delta 2>3", "delta 3>4", "delta 4>5"]);
  assert.deepEqual(deltas[0], {
    type: "delta", now: time.clock(),
    delta: { from: 2, to: 3, set: { version: 3, frozen: true }, upsert: {}, remove: {}, order: {} }
  });
});

test("resync brings a fresh snapshot and nothing else is accepted", async t => {
  const { host, state, actions } = await start(t);
  const session = await signIn(host);
  const open = await tab(host, session);
  await open.next();
  state.change({ name: "Changed" });
  open.socket.send(JSON.stringify({ type: "resync" }));
  await open.next();
  const fresh = await open.next();
  assert.deepEqual(versions(open.frames), ["snapshot 1", "delta 1>2", "snapshot 2"]);
  assert.equal(fresh.type === "snapshot" && fresh.view.name, "Changed");
  state.change({ name: "Again" });
  assert.equal((await open.next()).type, "delta");

  const refused: [number, string | Buffer][] = [
    [1008, JSON.stringify({ type: "resync", extra: true })],
    [1008, JSON.stringify({ ...freeze, type: "intent" })],
    [1008, JSON.stringify(freeze)],
    [1008, "resync"],
    [1008, "[]"],
    [1003, Buffer.from(JSON.stringify({ type: "resync" }))],
    [1009, JSON.stringify({ type: "resync" }).padEnd(defaults.clientFrameBytes + 1)]
  ];
  for (const [code, frame] of refused) {
    const other = await tab(host, session);
    await other.next();
    other.socket.send(frame);
    assert.equal((await other.end()).code, code, String(frame).slice(0, 40));
    assert.deepEqual(versions(other.frames), ["snapshot 3"]);
  }
  assert.equal(actions.calls.length, 0);
  state.change({ name: "Still here" });
  assert.equal((await open.next()).type, "delta");
});

test("one action reaches three tabs as one delta each", async t => {
  const { host, state, actions } = await start(t);
  const session = await signIn(host);
  const second = await signIn(host);
  const tabs = [await tab(host, session), await tab(host, session), await tab(host, second)];
  for (const open of tabs) await open.next();

  const outcome = await call(host, paths.intents, json(freeze, session.write));
  assert.equal(outcome.json().status, "confirmed");
  // A later commit marks the end. Nothing may sit between the two deltas.
  state.change({ name: "Marker" });
  for (const open of tabs) {
    await open.next();
    await open.next();
    assert.deepEqual(versions(open.frames), ["snapshot 1", "delta 1>2", "delta 2>3"]);
    const delta = open.frames[1]!;
    assert.deepEqual(delta.type === "delta" && delta.delta.set, { version: 2, frozen: true });
  }
  assert.equal(actions.calls.length, 1);
  assert.equal(state.fanOuts, 2);
  assert.equal(state.listeners, 1);
});

test("a slow tab is told so and dropped while the others keep up", async t => {
  const { host, state, time } = await start(t, { bounds: { queueBytes: 65_536 } });
  const session = await signIn(host);
  const slow = await tab(host, session);
  const quick = await tab(host, session);
  await slow.next();
  await quick.next();
  stall(slow).pause();
  const timers = time.pending;
  let sent = 0;
  // Until the stalled tab is dismissed, which starts its close deadline.
  while (time.pending === timers) {
    assert.ok(++sent < 2_000, "the stalled tab was never dismissed");
    state.change({ name: `${sent} `.padEnd(32_768, "x") });
    await quick.next();
  }
  state.change({ name: "After" });
  await quick.next();
  assert.equal(quick.frames.length, sent + 2);

  // Once it reads again it finds an unbroken run of deltas, then the reason.
  stall(slow).resume();
  assert.deepEqual(await slow.end(), { code: 1000, reason: "slow" });
  const got = versions(slow.frames);
  assert.equal(got.at(-1), "bye slow");
  assert.ok(got.length - 2 < sent, "the stalled tab must not receive everything");
  assert.deepEqual(got.slice(0, -1), versions(quick.frames).slice(0, got.length - 1));
  await until(() => time.pending === timers);
});

test("a stalled tab that never reads again is cut off", async t => {
  const { host, state, time } = await start(t, { bounds: { queueBytes: 65_536 } });
  const session = await signIn(host);
  const slow = await tab(host, session);
  await slow.next();
  stall(slow).pause();
  const timers = time.pending;
  for (let sent = 0; time.pending === timers; sent++) {
    assert.ok(sent < 2_000, "the stalled tab was never dismissed");
    state.change({ name: `${sent} `.padEnd(32_768, "x") });
    await turn();
  }
  time.advance(defaults.closeMs);
  stall(slow).resume();
  assert.equal((await slow.end()).code, 1006);
  assert.notEqual(versions(slow.frames).at(-1), "bye slow");
  await until(() => time.pending === timers);
});

test("a session that expires or signs out takes its tabs with it", async t => {
  const { host, state, time } = await start(t);
  const early = await signIn(host);
  time.advance(1_000);
  const late = await signIn(host);
  const [first, second, third] = [await tab(host, early), await tab(host, early), await tab(host, late)];
  for (const open of [first, second, third]) await open.next();

  time.advance(defaults.sessionMs - 1_000);
  for (const open of [first, second]) {
    assert.deepEqual(await open.next(), { type: "bye", reason: "expired" });
    assert.deepEqual(await open.end(), { code: 1000, reason: "expired" });
  }
  state.change({ frozen: true });
  assert.equal((await third.next()).type, "delta");
  assert.deepEqual([versions(first.frames), versions(second.frames)],
    [["snapshot 1", "bye expired"], ["snapshot 1", "bye expired"]]);
  await until(() => time.pending === 1);

  assert.equal((await call(host, paths.session, { method: "DELETE", headers: late.write })).status, 200);
  assert.deepEqual(await third.next(), { type: "bye", reason: "expired" });
  assert.deepEqual(await third.end(), { code: 1000, reason: "expired" });
  await until(() => time.pending === 0);
});

test("tabs are limited and a view larger than one frame is never sent", async t => {
  const { host, state } = await start(t, { bounds: { maxClients: 2 } });
  const session = await signIn(host);
  const [first, second] = [await tab(host, session), await tab(host, session)];
  await first.next();
  await second.next();
  assert.equal(await openTab(host, session.upgrade), 503);
  first.socket.close();
  await first.end();
  const replacement = await tabWhenFree(host, session);
  await replacement.next();

  state.change({ name: "x".repeat(limits.frameBytes) });
  for (const open of [second, replacement]) {
    assert.equal((await open.end()).code, 1011);
    assert.deepEqual(versions(open.frames), ["snapshot 1"]);
  }
  const third = await tabWhenFree(host, session);
  assert.equal((await third.end()).code, 1011);
  assert.deepEqual(third.frames, []);
});

test("a state provider that fails costs the tab and not the host", async t => {
  const { host, state } = await start(t);
  const session = await signIn(host);
  const healthy = await tab(host, session);
  await healthy.next();
  const read = state.provider.snapshot;
  state.provider.snapshot = () => { throw Error("store closed"); };
  const broken = await tab(host, session);
  assert.equal((await broken.end()).code, 1011);
  assert.deepEqual(broken.frames, []);
  healthy.socket.send(JSON.stringify({ type: "resync" }));
  assert.equal((await healthy.end()).code, 1011);

  state.provider.snapshot = read;
  const next = await tab(host, session);
  assert.equal((await next.next()).type, "snapshot");
  assert.equal((await call(host, paths.session, { headers: session.read })).status, 200);
});

test("an open tab hears nothing after expiry even when the timer is late", async t => {
  const { host, state, time } = await start(t);
  const session = await signIn(host);
  const [pushed, asked] = [await tab(host, session), await tab(host, session)];
  await pushed.next();
  await asked.next();
  time.jump(defaults.sessionMs);
  // The timer has not fired. A tab's own message is the first to notice.
  asked.socket.send(JSON.stringify({ type: "resync" }));
  assert.deepEqual(await asked.next(), { type: "bye", reason: "expired" });
  assert.deepEqual(await asked.end(), { code: 1000, reason: "expired" });
  // The other tab said nothing. The next delta notices.
  state.change({ name: "After the end" });
  assert.deepEqual(await pushed.next(), { type: "bye", reason: "expired" });
  assert.deepEqual(await pushed.end(), { code: 1000, reason: "expired" });
  assert.deepEqual([versions(asked.frames), versions(pushed.frames)],
    [["snapshot 1", "bye expired"], ["snapshot 1", "bye expired"]]);
});

test("repeated resyncs share one snapshot per pause", async t => {
  const { host, state, time } = await start(t);
  const session = await signIn(host);
  let built = 0;
  const read = state.provider.snapshot;
  state.provider.snapshot = () => { built++; return read(); };
  const open = await tab(host, session);
  await open.next();
  const ask = async (times: number) => {
    for (let i = 0; i < times; i++) open.socket.send(JSON.stringify({ type: "resync" }));
    // The pong comes back after the service has read everything before it.
    const pong = new Promise(done => open.socket.once("pong", done));
    open.socket.ping();
    await pong;
  };
  await ask(50);
  assert.equal(built, 2);
  assert.equal((await open.next()).type, "snapshot");
  state.change({ name: "Meanwhile" });
  assert.equal((await open.next()).type, "delta");
  time.advance(defaults.resyncMs - 1);
  assert.equal(built, 2);
  time.advance(1);
  assert.equal(built, 3);
  const shared = await open.next();
  assert.equal(shared.type === "snapshot" && shared.view.name, "Meanwhile");
  // Nothing more was asked for, so the next pause ends in silence.
  time.advance(defaults.resyncMs);
  assert.equal(built, 3);
  assert.equal(time.pending, 1);

  // A pause that outlives the session ends in a goodbye.
  await ask(2);
  assert.equal((await open.next()).type, "snapshot");
  time.jump(defaults.sessionMs);
  time.advance(0);
  assert.deepEqual(await open.next(), { type: "bye", reason: "expired" });
  assert.equal(built, 4);
  await open.end();
  await until(() => time.pending === 0);
});

test("one session cannot take the places of the others", async t => {
  const { host } = await start(t, { bounds: { maxClients: 4, maxSessionClients: 2 } });
  const [greedy, other] = [await signIn(host), await signIn(host)];
  for (let i = 0; i < 2; i++) await (await tab(host, greedy)).next();
  assert.equal(await openTab(host, greedy.upgrade), 503);
  for (let i = 0; i < 2; i++) await (await tab(host, other)).next();
  assert.ok(defaults.maxSessionClients * defaults.maxSessions <= defaults.maxClients);
  assert.ok(defaults.maxClients < defaults.maxConnections);
});
