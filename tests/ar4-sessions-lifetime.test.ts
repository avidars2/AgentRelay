import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { defaultSession, sessionPresets } from "../dashboard/src/contracts.js";
import { createWorkingSessions } from "../src/dashboard/sessions/index.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, live, minute } from "./ar4-sessions-fixture.js";

test("each preset ends exactly after its length and no other length is accepted", async t => {
  const f = await live(t);
  assert.deepEqual([[...sessionPresets], defaultSession], [[30 * minute, 2 * hour, 8 * hour, 24 * hour, 7 * 24 * hour], 2 * hour]);
  for (const durationMs of sessionPresets) {
    const client = await f.peer();
    const id = await f.start(client, "reviewer", { durationMs });
    const { expires } = f.grantOf(id)!;
    assert.equal(expires, f.now + durationMs);
    assert.deepEqual(f.facts(id).session, { expires, paused: false });
    f.advance(durationMs - 1);
    assert.equal((await client.call({ op: "status" })).session, id);
    f.advance(1);
    assert.equal((await client.call({ op: "status" })).error, "unpaired");
    // The stored grant is closed for every clock, and the view keeps the real end.
    assert.deepEqual([f.grantOf(id)!.expires, f.facts(id).session!.expires], [0, expires]);
  }
  const before = f.rows("task_grants");
  const client = await f.peer();
  refused(await f.submit(f.intent(client.fingerprint, "builder", { durationMs: hour })), "invalid");
  // The module refuses too, whoever calls it.
  const { tasks, sessions } = f.service;
  assert.throws(() => tasks.batch(tx => sessions.start(tx,
    { clientId: client.fingerprint, name: "x", role: "builder", tier: "B", durationMs: hour })), { code: "invalid" });
  assert.throws(() => tasks.batch(tx => sessions.extend(tx, String(before[0]!.session), hour)), { code: "invalid" });
  assert.deepEqual(f.rows("task_grants"), before);
  // The operator input of the task service still has the default of two hours.
  assert.equal(f.service.operator({ op: "grant", fingerprint: client.fingerprint, role: "builder" }).expires, f.now + 2 * hour);
});

test("only an explicit extension moves the end, to now plus the length, and keeps everything else", async t => {
  const f = await live(t);
  const { builder, builderId } = await f.pair();
  const before = f.grantOf(builderId)!;
  const policy = f.policy();
  f.advance(hour);
  confirmed(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 8 * hour }));
  assert.deepEqual(f.grantOf(builderId), { ...before, expires: f.now + 8 * hour });
  assert.equal(f.policy(), policy + 1);
  // Shorter is possible, and a decision from an old view is not.
  confirmed(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 30 * minute }));
  assert.equal(f.grantOf(builderId)!.expires, f.now + 30 * minute);
  refused(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 24 * hour, policyVersion: policy }), "stale");
  refused(await f.submit({ kind: "session", agentId: "nobody", confirmed: false, durationMs: 2 * hour }), "unknown_target");

  // Work, reading and a new connection do not renew it.
  const { expires } = f.grantOf(builderId)!;
  f.advance(20 * minute);
  await f.running(builder);
  builder.socket.destroy();
  await builder.closed;
  while (f.facts(builderId).connected) await new Promise(setImmediate);
  assert.deepEqual([f.facts(builderId).state, f.facts(builderId).connected], ["offline", false]);
  const again = await f.peer(builder.identity);
  assert.equal((await again.call({ op: "status" })).expires, expires);
  assert.equal(f.grantOf(builderId)!.expires, expires);
  f.advance(10 * minute);
  assert.equal((await again.call({ op: "status" })).error, "unpaired");
  again.socket.destroy();
  await again.closed;
  while (f.service.sessions.isConnected(again.fingerprint)) await new Promise(setImmediate);
  const late = await f.peer(builder.identity);
  assert.equal((await late.call({ op: "status" })).error, "unpaired");
  assert.deepEqual([f.facts(builderId).session!.expires, f.facts(builderId).state], [expires, "expired"]);
});

test("a restart restores end, pause, name and usage and starts nothing again", async t => {
  const f = await live(t);
  const { builder, builderId } = await f.pair();
  const id = await f.running(builder, { resources: ["build-files"] });
  assert.deepEqual(await builder.call({ op: "usage", used: 5, limit: 10, unit: "turns", resetsAt: null }), { recorded: true });
  confirmed(await f.submit({ kind: "pause", agentId: builderId, paused: true }));
  const [grants, extra] = [f.rows("task_grants"), f.rows("dash_sessions")];
  f.advance(90 * minute);
  assert.equal(await f.restart(), 1);
  assert.deepEqual([f.rows("task_grants"), f.rows("dash_sessions")], [grants, extra]);
  assert.deepEqual(f.facts(builderId), {
    name: "The builder", machine: null, connected: false, state: "offline",
    session: { expires: f.grantOf(builderId)!.expires, paused: true },
    usage: { used: 5, limit: 10, unit: "turns", resetsAt: null }
  });

  // The attempt is unknown and keeps its owner and reservation.
  const again = await f.peer(builder.identity);
  assert.deepEqual([f.stored(id).phase, f.stored(id).owner, f.stored(id).starts], ["uncertain", builderId, 1]);
  assert.equal(f.rows("task_reservations").length, 1);
  assert.equal((await f.step(again, "start", id)).error, "paused");
  f.advance(30 * minute);
  assert.equal((await again.call({ op: "status" })).error, "unpaired");
  assert.equal(await f.restart(), 0);
  assert.equal(f.grantOf(builderId)!.expires, 0);
  assert.equal(f.facts(builderId).session!.expires, f.now);
  assert.equal(f.stored(id).starts, 1);
});

test("an ended tier C session returns only when tier C is confirmed again", async t => {
  const f = await live(t);
  const client = await f.peer();
  refused(await f.submit(f.intent(client.fingerprint, "builder", { tier: "C" })), "confirmation_required");
  const id = await f.start(client, "builder", { tier: "C", confirmed: true });
  const extend = (confirmed: boolean) => f.submit({ kind: "session", agentId: id, confirmed, durationMs: 2 * hour });
  f.advance(hour);
  confirmed(await extend(false));
  const { expires } = f.grantOf(id)!;
  f.advance(2 * hour);
  refused(await extend(false), "confirmation_required");
  assert.equal(f.facts(id).session!.expires, expires);
  assert.equal((await client.call({ op: "status" })).error, "unpaired");
  confirmed(await extend(true));
  assert.deepEqual([f.grantOf(id)!.expires, f.grantOf(id)!.tier], [f.now + 2 * hour, "C"]);
  assert.equal((await client.call({ op: "status" })).session, id);
});

test("clients without a session are listed until one starts, and the name is only a label", async t => {
  const f = await live(t);
  const client = await f.peer();
  const { sessions } = f.service;
  const row = { machine: null, fingerprint: client.fingerprint, connectedAt: f.now };
  assert.deepEqual(sessions.waiting(), [{ id: client.fingerprint, ...row }]);
  assert.deepEqual(sessions.connected(), [row]);
  refused(await f.submit(f.intent("0".repeat(32), "builder")), "unknown_target");

  // Since #64 no agent is named like the operator. Any other name may be there twice.
  refused(await f.submit(f.intent(client.fingerprint, "builder", { name: "operator" })), "invalid");
  const id = await f.start(client, "builder", { name: "service" });
  const other = await f.peer();
  const second = await f.start(other, "builder", { name: "service" });
  assert.notEqual(id, second);
  assert.deepEqual([f.facts(id).name, f.facts(second).name], ["service", "service"]);
  assert.deepEqual([sessions.waiting(), sessions.connected().length], [[], 2]);
  refused(await f.submit(f.intent(client.fingerprint, "builder")), "conflict");
  // An ended agent stays an agent. It does not wait as a new client.
  f.advance(2 * hour);
  assert.deepEqual([sessions.waiting(), f.facts(id).state, f.facts(id).connected], [[], "expired", true]);
  assert.deepEqual(f.facts("nobody"), { name: null, machine: null, connected: false, session: null, usage: null, state: "expired" });
});

test("a connection is announced, counted once and never changes a session", async t => {
  const f = await live(t);
  const { sessions } = f.service;
  let told = 0;
  const stop = sessions.onChange(() => { told++; });
  sessions.onChange(() => { throw Error("tab closed"); });
  const client = await f.peer();
  assert.equal(told, 1);
  assert.throws(() => sessions.connect({ fingerprint: client.fingerprint, machine: null, end() {} }), /Already/);
  assert.equal(sessions.connected().length, 1);
  // The same key a second time is refused at the socket.
  await assert.rejects(f.peer(client.identity), /closed/);
  assert.deepEqual([sessions.connected().length, f.rows("task_grants").length], [1, 0]);
  stop();
  await f.peer();
  assert.equal(told, 1);

  // A store that fails must not leave a connection behind that nobody can end.
  const lonely = createWorkingSessions({ db: f.service.db, clock: () => 1, trusted: () => true });
  const prepare = t.mock.method(f.service.db, "prepare", () => { throw Error("disk"); });
  assert.throws(() => lonely.connect({ fingerprint: "a".repeat(32), machine: null, end() {} }), /disk/);
  prepare.mock.restore();
  assert.equal(lonely.isConnected("a".repeat(32)), false);
});

test("an end that was seen stays the end when the clock goes back, also after a restart", async t => {
  for (const look of ["request", "facts", "refused action"] as const) {
    const f = await live(t);
    const { leadId } = await f.pair();
    const client = await f.peer();
    const id = await f.start(client, "reviewer", { tier: "C", confirmed: true });
    const { expires } = f.grantOf(id)!;
    const extend = (confirmed: boolean) => f.submit({ kind: "session", agentId: id, confirmed, durationMs: 2 * hour });
    f.advance(2 * hour);
    // Each way to see the end. The first and last only see it in a
    // transaction that is rolled back.
    if (look === "request") assert.equal((await client.call({ op: "status" })).error, "unpaired");
    else if (look === "facts") assert.equal(f.facts(id).state, "expired");
    else refused(await extend(false), "confirmation_required");

    f.advance(-hour);
    for (const again of [client, null]) {
      if (!again) await f.restart();
      const peer = again ?? await f.peer(client.identity);
      assert.equal((await peer.call({ op: "status" })).error, "unpaired", look);
      assert.deepEqual([f.grantOf(id)!.expires, f.facts(id).state], [0, "expired"]);
      // It never looks as if it ends in the future.
      assert.ok(f.facts(id).session!.expires <= f.service.sessions.clock());
      assert.equal(f.service.sessions.mayTakeWork(id), false);
      refused(await extend(false), "confirmation_required");
    }
    f.advance(hour);
    assert.equal(f.facts(id).session!.expires, expires);
    // Others keep their time, and only an explicit decision opens it again.
    assert.ok(f.grantOf(leadId)!.expires > f.now);
    confirmed(await extend(true));
    assert.deepEqual([f.grantOf(id)!.expires, f.facts(id).state], [f.now + 2 * hour, null]);
  }
});

async function tierC(t: TestContext) {
  const f = await live(t);
  const client = await f.peer();
  const id = await f.start(client, "reviewer", { tier: "C", confirmed: true });
  // The service stored nothing about the end, and nobody asks for anything.
  const ended = async (peer = client) => {
    assert.equal((await peer.call({ op: "status" })).error, "unpaired");
    assert.deepEqual([f.grantOf(id)!.expires, f.facts(id).state], [0, "expired"]);
    refused(await f.submit({ kind: "session", agentId: id, confirmed: false, durationMs: 2 * hour }), "confirmation_required");
  };
  return { f, client, id, ended };
}

test("an end that nobody looked at is stored by the timer, whatever the clock shows then", async t => {
  // On time, late, and after the clock went back while the service ran.
  for (const shown of [2 * hour, 5 * hour, -3 * hour]) {
    const { f, client, id, ended } = await tierC(t);
    assert.deepEqual(f.waits.map(wait => wait.ms), [2 * hour]);
    f.advance(shown);
    assert.equal(f.grantOf(id)!.expires > 0, true);
    f.fire();
    // Stored by the timer itself, before anything asks.
    assert.equal(f.grantOf(id)!.expires, 0);
    assert.equal(f.waits.length, 0);
    f.advance(-2 * hour);
    await ended();
    await f.restart();
    await ended(await f.peer(client.identity));
  }
});

test("the timer follows grants, extensions and long waits, and there is only one", async t => {
  const f = await live(t);
  const { leadId, builderId } = await f.pair();
  assert.deepEqual(f.waits.map(wait => wait.ms), [2 * hour]);
  confirmed(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 30 * minute }));
  assert.deepEqual(f.waits.map(wait => wait.ms), [30 * minute]);
  f.advance(30 * minute);
  f.fire();
  assert.deepEqual([f.grantOf(builderId)!.expires, f.waits.map(wait => wait.ms)], [0, [23.5 * hour]]);
  confirmed(await f.submit({ kind: "revoke", agentId: leadId }));
  f.advance(24 * hour);
  f.fire();
  assert.deepEqual([f.waits, f.rows("task_grants").length], [[], 1]);
});

test("an orderly stop stores the ends, and a session that ran on does not gain time", async t => {
  const { f, client, id, ended } = await tierC(t);
  f.advance(2 * hour);
  // Nothing looks. The service only stops, and the clock is wrong when it starts.
  await f.service.close();
  f.advance(-2 * hour);
  await f.restart(false);
  await ended(await f.peer(client.identity));

  // Half of the time is used. Going back does not give it again.
  confirmed(await f.submit({ kind: "session", agentId: id, confirmed: true, durationMs: 2 * hour }));
  f.advance(hour);
  await f.restart();
  f.advance(-hour);
  await f.restart();
  assert.deepEqual(f.waits.map(wait => wait.ms), [hour]);
  const again = await f.peer(client.identity);
  assert.equal((await again.call({ op: "status" })).session, id);
  f.advance(hour);
  assert.equal((await again.call({ op: "status" })).error, "unpaired");
});

test("the stored time is written at most once a minute and never goes back", async t => {
  const f = await live(t);
  const { clock } = f.service.sessions;
  const start = f.mark();
  assert.equal(start, f.now);
  f.advance(minute - 1);
  clock();
  assert.equal(f.mark(), start);
  f.advance(1);
  clock();
  assert.equal(f.mark(), start + minute);
  // Set back twice while running. The time of the sessions still goes on.
  f.advance(-hour);
  assert.equal(clock(), start + minute);
  f.advance(30 * minute);
  assert.equal(clock(), start + 31 * minute);
  f.advance(-hour);
  assert.equal(clock(), start + 31 * minute);
  assert.equal(f.mark(), start + 31 * minute);
  // Once the computer is right again, both agree.
  f.advance(3 * hour);
  assert.equal(clock(), f.now);
  await f.restart();
  const mark = f.mark();
  assert.equal(mark, f.now);
  f.advance(-5 * hour);
  await f.restart();
  assert.deepEqual([f.mark(), f.service.sessions.clock()], [mark, mark]);
  // A later time in the store is never written over.
  f.service.db.exec(`UPDATE dash_clock SET seen=${mark + hour}`);
  f.advance(5 * hour + minute);
  f.service.sessions.clock();
  assert.equal(f.mark(), mark + hour);
});

test("an end that could not be stored stays in memory and is written later", async t => {
  const { f, id, ended } = await tierC(t);
  f.service.db.exec("CREATE TRIGGER full BEFORE UPDATE ON task_grants BEGIN SELECT RAISE(ABORT, 'disk'); END");
  f.advance(2 * hour);
  f.fire();
  assert.ok(f.grantOf(id)!.expires > 0);
  assert.deepEqual(f.waits.map(wait => wait.ms), [minute]);
  f.advance(-2 * hour);
  assert.equal(f.facts(id).state, "expired");
  f.service.db.exec("DROP TRIGGER full");
  f.fire();
  assert.equal(f.grantOf(id)!.expires, 0);
  await ended();
});

const week = 604_800_000;

test("operator input grants every tier for up to 7 days and for no moment more", async t => {
  const f = await live(t);
  const { operator } = f.service;
  const grant = async (tier: string, ttlMs: number) => {
    const { fingerprint } = await f.peer();
    return operator({ op: "grant", fingerprint, role: "builder", tier, ttlMs });
  };
  for (const tier of ["A", "B", "C"]) {
    assert.equal((await grant(tier, week)).expires, f.now + week);
    const stored = f.rows("task_grants");
    assert.equal((await grant(tier, week + 1)).error, "invalid");
    assert.deepEqual(f.rows("task_grants"), stored);
  }
  // Raising a session that lasts a week is allowed too, and moves no end.
  const long = f.grants().find(row => row.tier === "B")!.session;
  assert.equal(operator({ op: "tier", session: long, tier: "C" }).error, undefined);
  assert.deepEqual([f.grantOf(String(long))!.tier, f.grantOf(String(long))!.expires], ["C", f.now + week]);
  assert.equal(operator(null).error, "invalid");
});

test("the dashboard starts and extends every tier for up to 7 days, and C only when confirmed", async t => {
  const f = await live(t);
  for (const tier of ["A", "B", "C"]) {
    const client = await f.peer();
    const ask = (more: object) => f.submit(f.intent(client.fingerprint, "builder", { tier, confirmed: tier === "C", ...more }));
    refused(await ask({ durationMs: week + 1 }), "invalid");
    if (tier === "C") refused(await ask({ durationMs: week, confirmed: false }), "confirmation_required");
    assert.equal(f.rows("task_grants").some(row => row.fingerprint === client.fingerprint), false);
    const id = await f.start(client, "builder", { tier, confirmed: tier === "C", durationMs: week });
    assert.equal(f.grantOf(id)!.expires, f.now + week);
    f.advance(hour);
    const extend = (durationMs: number) => f.submit({ kind: "session", agentId: id, confirmed: false, durationMs });
    refused(await extend(week + 1), "invalid");
    assert.equal(f.grantOf(id)!.expires, f.now + week - hour);
    confirmed(await extend(week));
    assert.deepEqual([f.grantOf(id)!.expires, f.grantOf(id)!.tier], [f.now + week, tier]);
  }
});

test("a session of 7 days waits in one timer, survives restarts and does not come back after its end", async t => {
  const f = await live(t);
  const client = await f.peer();
  const id = await f.start(client, "builder", { tier: "C", confirmed: true, durationMs: week });
  const end = f.now + week;
  // One wait without a cut: a timer holds up to 2^31-1 ms.
  assert.deepEqual(f.waits.map(wait => wait.ms), [week]);
  assert.ok(week < 2 ** 31 - 1);
  f.advance(6 * 24 * hour);
  await f.restart();
  assert.deepEqual([f.grantOf(id)!.expires, f.waits.map(wait => wait.ms)], [end, [24 * hour]]);
  // A clock that is set back by days gives none of the used time again.
  f.advance(-5 * 24 * hour);
  await f.restart();
  assert.deepEqual(f.waits.map(wait => wait.ms), [24 * hour]);
  f.advance(24 * hour);
  f.fire();
  assert.deepEqual([f.grantOf(id)!.expires, f.facts(id).session!.expires], [0, end]);
  f.advance(-hour);
  await f.restart();
  assert.equal((await (await f.peer(client.identity)).call({ op: "status" })).error, "unpaired");
  refused(await f.submit({ kind: "session", agentId: id, confirmed: false, durationMs: week }), "confirmation_required");
});

test("the store stays open until every connection has closed", async t => {
  const f = await live(t);
  await f.peer();
  const { sessions, db } = f.service;
  let read: unknown = null;
  sessions.onChange(() => { read = db.prepare("SELECT 1 AS ok").get()?.ok; });
  await f.service.close();
  assert.equal(read, 1);
  await f.restart(false);
});

// The service answers until a megabyte is unread. That takes about a second on
// a fast computer, and 15 to more than 20 seconds on the hosted Mac runner.
test("a client that never reads its answers is disconnected", { timeout: 60_000 }, async t => {
  const f = await live(t);
  const client = await f.peer();
  client.socket.pause();
  const sent = JSON.stringify({ op: "status" }) + "\n";
  client.socket.write(sent.repeat(200_000));
  while (f.service.sessions.isConnected(client.fingerprint)) await new Promise(setImmediate);
  assert.equal(f.service.sessions.connected().length, 0);
});
