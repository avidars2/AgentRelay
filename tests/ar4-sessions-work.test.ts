import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createActionProvider, type ActionOptions } from "../src/dashboard/actions/index.js";
import { createWorkingSessions } from "../src/dashboard/sessions/index.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, live } from "./ar4-sessions-fixture.js";

// A builder with a session on another machine that has trust.
async function onLaptop(t: TestContext) {
  const f = await live(t);
  await f.pair();
  f.machine.id = "laptop";
  f.machine.trusted.add("laptop");
  const builder = await f.peer();
  const builderId = await f.start(builder, "builder");
  confirmed(await f.submit({ kind: "role", agentId: builderId, role: "builder", primary: true }));
  return { ...f, get service() { return f.service; }, get now() { return f.now; }, builder, builderId };
}

const pause = (agentId: string, paused: boolean) => ({ kind: "pause", agentId, paused });

test("a paused agent takes no new work but reports, keeps its tasks and stays connected", async t => {
  const f = await live(t);
  const { builder, builderId } = await f.pair();
  const active = await f.running(builder);
  const next = await f.delivered();
  const taken = await f.delivered();
  assert.equal((await f.step(builder, "accept", taken)).phase, "accepted");
  const corrected = await f.delivered();
  await f.step(builder, "accept", corrected);
  confirmed(await f.operate("correct", corrected, { instruction: "Do it differently" }));

  const seen = f.policy();
  confirmed(await f.submit(pause(builderId, true)));
  assert.equal(f.policy(), seen + 1);
  assert.deepEqual([f.facts(builderId).state, f.facts(builderId).session!.paused], ["paused", true]);
  const history = f.rows("task_history").length;
  for (const [op, id] of [["accept", next], ["start", taken], ["acknowledge", corrected]] as const) {
    assert.equal((await f.step(builder, op, id)).error, "paused", op);
  }
  assert.equal(f.rows("task_history").length, history);
  assert.equal((await f.step(builder, "report", active, { evidence: "done" })).phase, "verification");
  assert.deepEqual([f.stored(active).report, f.stored(taken).owner], ["done", builderId]);
  assert.equal((await builder.call({ op: "status" })).session, builderId);

  // Again changes nothing. An extension does not resume, and an old view cannot.
  confirmed(await f.submit(pause(builderId, true)));
  assert.equal(f.policy(), seen + 1);
  confirmed(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 8 * hour }));
  assert.equal((await f.step(builder, "start", taken)).error, "paused");
  refused(await f.submit({ ...pause(builderId, false), policyVersion: seen }), "stale");
  assert.equal(f.facts(builderId).session!.paused, true);
  confirmed(await f.submit(pause(builderId, false)));
  assert.equal((await f.step(builder, "start", taken)).execute, true);
  refused(await f.submit(pause("nobody", true)), "unknown_target");
});

test("an expired agent stays connected and visible, keeps its work and nothing starts twice", async t => {
  const f = await live(t);
  const { builder, builderId } = await f.pair();
  const id = await f.running(builder, { resources: ["build-files"] });
  const start = { op: "start", id, version: 3, opId: "again" };
  const waiting = await f.delivered();
  f.advance(2 * hour);

  const facts = f.facts(builderId);
  assert.deepEqual([facts.state, facts.connected, facts.session!.expires! <= f.now], ["expired", true, true]);
  assert.equal(f.service.sessions.mayTakeWork(builderId), false);
  // The authority ended with the session, for new work and for a replay.
  assert.equal((await f.step(builder, "accept", waiting)).error, "unpaired");
  assert.equal((await builder.call(start)).error, "unpaired");
  assert.equal((await f.step(builder, "report", id, { evidence: "late" })).error, "unpaired");
  assert.equal(builder.socket.destroyed, false);
  assert.deepEqual([f.stored(id).phase, f.stored(id).owner, f.stored(id).starts], ["running", builderId, 1]);

  // Nobody else gets the work while its outcome is open.
  const spare = await f.peer();
  const spareId = await f.start(spare, "builder");
  refused(await f.operate("handoff", id, { target: spareId, evidence: f.evidence }), "conflict");
  assert.equal((await f.step(spare, "start", id)).error, "forbidden");

  // The same agent returns by an explicit decision and reports its old work.
  confirmed(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 2 * hour }));
  assert.equal((await builder.call(start)).error, "stale_version");
  assert.equal((await f.step(builder, "report", id, { evidence: "late" })).phase, "verification");
  assert.deepEqual([f.stored(id).owner, f.stored(id).starts], [builderId, 1]);
});

test("running work of an expired owner goes through unknown and reconciliation", async t => {
  const f = await live(t);
  const { builder, builderId } = await f.pair();
  const id = await f.running(builder, { resources: ["build-files"] });
  f.advance(2 * hour);
  confirmed(await f.operate("interrupt", id));
  assert.deepEqual([f.stored(id).phase, f.rows("task_reservations").length], ["uncertain", 1]);
  confirmed(await f.operate("reconcile", id, { outcome: "no_effect", evidence: f.evidence }));
  assert.deepEqual([f.stored(id).phase, f.stored(id).owner, f.rows("task_reservations").length], ["accepted", builderId, 0]);
  assert.equal((await f.step(builder, "start", id)).error, "unpaired");
  assert.equal(f.stored(id).starts, 1);
  confirmed(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 2 * hour }));
  const start = { op: "start", id, version: f.stored(id).version, opId: "second" };
  assert.deepEqual([(await builder.call(start)).execute, (await builder.call(start)).execute], [true, false]);
  assert.equal(f.stored(id).starts, 2);
});

test("used-up usage pauses new work until the client reports more, and ownership stays", async t => {
  const f = await live(t);
  const { builder, builderId } = await f.pair();
  const id = await f.running(builder);
  const taken = await f.delivered();
  await f.step(builder, "accept", taken);
  const report = (used: number, limit: number | null) =>
    builder.call({ op: "usage", used, limit, unit: "turns", resetsAt: f.now + hour });
  const [policy, before] = [f.policy(), f.grantOf(builderId)];

  await report(20, 20);
  assert.equal(f.facts(builderId).state, "usage limited");
  assert.equal((await f.step(builder, "start", taken)).error, "paused");
  // A report about old work is always possible, and so is giving it up.
  confirmed(await f.submit({ kind: "session", agentId: builderId, confirmed: false, durationMs: 8 * hour }));
  assert.equal((await f.step(builder, "interrupt", id)).phase, "uncertain");
  assert.deepEqual([f.stored(id).owner, f.stored(taken).owner, f.stored(id).starts], [builderId, builderId, 1]);
  // The reset time alone proves nothing.
  f.advance(2 * hour);
  assert.equal((await f.step(builder, "start", taken)).error, "paused");
  await report(1, 20);
  assert.equal(f.facts(builderId).state, null);
  assert.equal((await f.step(builder, "start", taken)).execute, true);
  // An unknown limit is unknown. It is not a limit that was reached.
  await report(500, null);
  assert.equal(f.facts(builderId).state, null);
  // Usage is a report. Only the extension above changed the authority.
  assert.deepEqual([f.policy(), f.grantOf(builderId)!.tier], [policy + 1, before!.tier]);

  const stored = f.rows("dash_sessions");
  for (const bad of [{ used: -1 }, { used: "1" }, { unit: "x".repeat(25) }, { unit: "a\u0001" }, { session: builderId }]) {
    assert.equal((await builder.call({ op: "usage", used: 1, limit: 2, unit: "turns", resetsAt: null, ...bad })).error, "invalid");
  }
  const stranger = await f.peer();
  assert.equal((await stranger.call({ op: "usage", used: 9, limit: 9, unit: "turns", resetsAt: null })).error, "unpaired");
  assert.deepEqual(f.rows("dash_sessions"), stored);
});

test("revoke ends the session at once and closes its open connection", { timeout: 20_000 }, async t => {
  const f = await live(t);
  const { lead, builder, builderId } = await f.pair();
  const id = await f.running(builder, { resources: ["build-files"] });
  confirmed(await f.submit({ kind: "revoke", agentId: builderId, policyVersion: 1 }));
  // Already gone when the action returns, before the socket reports its close.
  assert.equal(f.service.sessions.isConnected(builder.fingerprint), false);
  await assert.rejects(f.step(builder, "report", id, { evidence: "late" }), /closed/);
  assert.equal(f.grantOf(builderId), undefined);
  assert.deepEqual([f.stored(id).phase, f.stored(id).owner, f.stored(id).starts], ["uncertain", builderId, 1]);
  assert.deepEqual([f.facts(builderId).session, f.facts(builderId).name], [null, "The builder"]);
  assert.equal((await lead.call({ op: "status" })).role, "orchestrator");

  // The program may connect again. It is a client that waits, with nothing.
  const again = await f.peer(builder.identity);
  assert.equal((await f.step(again, "report", id, { evidence: "late" })).error, "unpaired");
  assert.deepEqual(f.service.sessions.waiting().map(item => item.id), [builder.fingerprint]);
  const nextId = await f.start(again, "builder");
  assert.equal((await f.step(again, "report", id, { evidence: "late" })).error, "forbidden");

  // The operator input of the task service closes it too.
  assert.equal(f.service.operator({ op: "revoke", session: nextId }).error, undefined);
  await again.closed;
  assert.equal(f.rows("task_grants").length, 1);
});

test("a key whose session ended is revoked before a new session, on both operator paths", async t => {
  const f = await live(t);
  const { builder, builderId } = await f.pair();
  confirmed(await f.submit({ kind: "session", agentId: f.grants().find(row => row.role === "orchestrator")!.session,
    confirmed: false, durationMs: 24 * hour }));
  for (const again of [
    () => f.start(builder, "builder"),
    async () => String(f.service.operator({ op: "grant", fingerprint: builder.fingerprint, role: "builder" }).session)
  ]) {
    const old = f.grants().find(row => row.fingerprint === builder.fingerprint)!.session;
    const id = await f.running(builder, { resources: ["build-files"] });
    f.advance(2 * hour);
    const next = await again();
    assert.notEqual(next, old);
    assert.deepEqual([f.stored(id).phase, f.stored(id).owner, f.stored(id).starts], ["uncertain", old, 1]);
    assert.equal(f.grantOf(old), undefined);
    // The open connection carries the new session, which owns none of the old work.
    assert.equal((await builder.call({ op: "status" })).session, next);
    assert.equal((await f.step(builder, "start", id)).error, "forbidden");
    confirmed(await f.operate("reconcile", id, { outcome: "stopped", evidence: f.evidence }));
  }
  assert.equal(f.facts(builderId).session, null);
  // A refused grant rolls the revoke back.
  f.advance(2 * hour);
  const stored = [f.rows("task_grants"), f.rows("dash_sessions")];
  assert.equal(f.service.operator({ op: "grant", fingerprint: builder.fingerprint, role: "king" }).error, "invalid");
  assert.deepEqual([f.rows("task_grants"), f.rows("dash_sessions")], stored);
});

test("a revoked device ends every session on that machine, and trust alone starts none", { timeout: 20_000 }, async t => {
  const f = await live(t);
  const { leadId } = await f.pair();
  f.machine.id = "laptop";
  const builder = await f.peer();
  refused(await f.submit(f.intent(builder.fingerprint, "builder")), "unavailable");
  assert.equal(f.service.operator({ op: "grant", fingerprint: builder.fingerprint, role: "builder" }).error, "unavailable");
  f.machine.trusted.add("laptop");
  // Trusted and connected, and still without any authority.
  assert.equal((await builder.call({ op: "status" })).error, "unpaired");
  const builderId = await f.start(builder, "builder");
  confirmed(await f.submit({ kind: "role", agentId: builderId, role: "builder", primary: true }));
  const away = await f.peer();
  const awayId = await f.start(away, "reviewer", { durationMs: 1_800_000 });
  away.socket.destroy();
  await away.closed;
  const id = await f.running(builder);
  f.advance(hour);
  assert.deepEqual([f.facts(builderId).machine, f.facts(awayId).machine, f.facts(awayId).state], ["laptop", "laptop", "offline"]);

  const revoke = { kind: "device", machineId: "laptop", action: "revoke", fingerprint: null };
  const kept = f.grants().filter(row => row.session !== builderId && row.session !== awayId);
  assert.match(confirmed(await f.submit(revoke)).summary, /2 working sessions ended/);
  await builder.closed;
  assert.deepEqual(f.grants(), kept);
  assert.ok(f.grantOf(leadId));
  assert.deepEqual([f.stored(id).phase, f.stored(id).owner], ["uncertain", builderId]);
});

test("an agent whose machine lost its trust takes no work, is not extended, and needs a new session", async t => {
  const f = await onLaptop(t);
  const work = await f.delivered();
  // The trust goes without an operator action, as when an identity changes.
  f.machine.trusted.clear();
  assert.equal((await f.step(f.builder, "accept", work)).error, "paused");
  const before = f.rows("task_grants");
  refused(await f.submit({ kind: "session", agentId: f.builderId, confirmed: false, durationMs: 24 * hour }), "unavailable");
  assert.deepEqual(f.rows("task_grants"), before);

  // Trusting it again ends the old session before the trust returns.
  assert.match(confirmed(await f.device("trust")).summary, /1 working session ended/);
  await f.builder.closed;
  assert.equal(f.grantOf(f.builderId), undefined);
  const again = await f.peer(f.builder.identity);
  assert.equal((await f.step(again, "accept", work)).error, "unpaired");
  const next = await f.start(again, "builder");
  assert.notEqual(next, f.builderId);
  assert.equal((await f.step(again, "accept", work)).phase, "accepted");
});

test("a device revoke that stops half way has already ended the sessions", { timeout: 20_000 }, async t => {
  for (const moment of ["before", "after"] as const) {
    const f = await onLaptop(t);
    const id = await f.running(f.builder, { resources: ["build-files"] });
    let finish = () => {};
    f.machine[moment] = () => new Promise(resolve => { finish = resolve; });
    // The provider does not answer in time.
    assert.equal((await f.device("revoke")).status, "unknown");
    const ended = () => assert.deepEqual([f.grantOf(f.builderId), f.stored(id).phase, f.stored(id).owner,
      f.stored(id).starts, f.rows("task_reservations").length], [undefined, "uncertain", f.builderId, 1, 1]);
    ended();
    await f.builder.closed;
    // Nothing starts there while the provider is still at work.
    const early = await f.peer(f.builder.identity);
    refused(await f.submit(f.intent(early.fingerprint, "builder")), "unavailable");

    // The process ends here. Neither the restart nor new trust brings it back.
    await f.restart();
    f.machine[moment] = async () => {};
    ended();
    f.service.sessions.endUntrusted(f.service.tasks);
    confirmed(await f.device("trust"));
    const again = await f.peer(f.builder.identity);
    assert.equal((await again.call({ op: "status" })).error, "unpaired");
    ended();
    finish();
  }
});

test("a restart ends what is left on machines without trust and nothing else", async t => {
  const f = await onLaptop(t);
  const id = await f.running(f.builder);
  await f.restart();
  assert.equal(f.service.sessions.endUntrusted(f.service.tasks), 0);
  assert.ok(f.grantOf(f.builderId));
  f.machine.trusted.clear();
  await f.restart();
  const kept = f.grants().filter(row => row.session !== f.builderId);
  assert.equal(f.service.sessions.endUntrusted(f.service.tasks), 1);
  assert.deepEqual([f.grants(), f.stored(id).phase], [kept, "uncertain"]);
  assert.equal(f.service.sessions.endUntrusted(f.service.tasks), 0);
});

test("a refused device action says what ended, and this computer keeps its sessions", async t => {
  const f = await onLaptop(t);
  f.machine.trusted.add("host");
  f.machine.id = "host";
  const local = await f.peer();
  const localId = await f.start(local, "reviewer");
  refused(await f.device("revoke", "host"), "forbidden");
  assert.ok(f.grantOf(localId));
  // Asking for trust that exists changes nothing.
  f.machine.refuses = true;
  refused(await f.device("trust"), "forbidden");
  assert.ok(f.grantOf(f.builderId));
  assert.match(refused(await f.device("revoke"), "forbidden").message, /1 working session ended/);
  assert.equal(f.grantOf(f.builderId), undefined);
});

test("a key that connects from another machine ends with either machine", async t => {
  const f = await onLaptop(t);
  f.builder.socket.destroy();
  await f.builder.closed;
  while (f.service.sessions.isConnected(f.builder.fingerprint)) await new Promise(setImmediate);
  f.machine.id = "desktop";
  await f.peer(f.builder.identity);
  // Both must have trust. The first one alone is not enough.
  assert.equal(f.service.sessions.mayTakeWork(f.builderId), false);
  f.machine.trusted.add("desktop");
  assert.equal(f.service.sessions.mayTakeWork(f.builderId), true);
  f.machine.trusted.delete("laptop");
  assert.equal(f.service.sessions.mayTakeWork(f.builderId), false);
  confirmed(await f.device("revoke", "desktop"));
  assert.equal(f.grantOf(f.builderId), undefined);
});

test("a paused orchestrator hands out no new work but may correct, verify and stop it", async t => {
  const f = await live(t);
  const { lead, builder, leadId } = await f.pair();
  const active = await f.running(builder);
  const create = { op: "create", id: "mine", opId: "new", work: "edit", instruction: "Write it" };
  assert.equal((await lead.call(create)).phase, "created");
  confirmed(await f.submit(pause(leadId, true)));
  assert.equal(f.service.sessions.mayStartWork(leadId), false);
  const stored = f.rows("task_history").length;
  assert.equal((await lead.call({ ...create, id: "other", opId: "other" })).error, "paused");
  assert.equal((await f.step(lead, "deliver", "mine")).error, "paused");
  assert.equal(f.rows("task_history").length, stored);
  // A lost answer can still be asked for again.
  assert.equal((await lead.call(create)).duplicate, true);
  assert.equal((await f.step(builder, "report", active, { evidence: "done" })).phase, "verification");
  assert.equal((await f.step(lead, "verify", active, { evidence: "checked" })).phase, "completed");
  assert.equal((await f.step(lead, "correct", "mine", { instruction: "Write less" })).phase, "created");
  confirmed(await f.submit(pause(leadId, false)));
  assert.equal((await f.step(lead, "deliver", "mine")).phase, "delivered");
  f.advance(24 * hour);
  assert.equal((await lead.call({ ...create, id: "late", opId: "late" })).error, "unpaired");
});

test("usage is taken from active sessions only and a repeated report is not announced", async t => {
  const f = await live(t);
  const { builder } = await f.pair();
  let told = 0;
  f.service.sessions.onChange(() => { told++; });
  const report = { op: "usage", used: 1, limit: null, unit: "turns", resetsAt: null };
  for (const used of [1, 1, 2, 2]) assert.deepEqual(await builder.call({ ...report, used }), { recorded: true });
  assert.equal(told, 2);
  f.advance(2 * hour);
  const stored = f.facts(f.grants().find(row => row.role === "builder")!.session).usage;
  assert.equal((await builder.call({ ...report, used: 9 })).error, "unpaired");
  assert.equal(stored!.used, 2);
  assert.ok(!f.rows("dash_sessions").some(row => row.used === 9));
});

test("one connection that cannot close does not keep another revoked one open", async t => {
  const f = await live(t);
  const { sessions, tasks } = f.service;
  const closed: string[] = [];
  const ids = ["a", "b"].map(letter => {
    const fingerprint = letter.repeat(32);
    sessions.connect({ fingerprint, machine: null, end() { closed.push(letter); throw Error("stuck"); } });
    return tasks.batch(tx => sessions.start(tx, { clientId: fingerprint, name: letter, role: "builder", tier: "B", durationMs: 2 * hour }));
  });
  sessions.dropRevoked();
  tasks.batch(tx => { for (const session of ids) tx.run({ op: "revoke", session }); });
  sessions.dropRevoked();
  assert.deepEqual([closed, sessions.connected()], [["a", "b"], []]);
});

test("a device provider without the guard is refused and nothing works on another machine", async t => {
  const f = await live(t);
  const { db, tasks, sessions } = f.service;
  const build = (devices: ActionOptions["devices"], own = sessions) =>
    createActionProvider({ db, tasks, sessions: own, devices, viewVersion: () => 1, invalidate() {} });
  assert.throws(() => build(f.devices), /guardDevices/);
  // A copy or the guard of another workspace does not pass either.
  const guard = sessions.guardDevices(tasks, f.devices);
  assert.throws(() => build({ ...guard }), /guardDevices/);
  const other = createWorkingSessions({ db, clock: () => f.now, trusted: () => true });
  assert.throws(() => build(guard, other), /guardDevices/);
  assert.ok(build(guard));
  assert.ok(build(undefined));

  // Without any guard, trust in a machine counts for nothing.
  other.connect({ fingerprint: "a".repeat(32), machine: "laptop", end() {} });
  const start = () => tasks.batch(tx => other.start(tx,
    { clientId: "a".repeat(32), name: "x", role: "builder", tier: "B", durationMs: 2 * hour }));
  assert.throws(start, { code: "unavailable" });
  other.guardDevices(tasks, f.devices);
  assert.ok(start());
  other.close();
});

test("the task service itself enforces the session rules for every channel", async t => {
  const f = await live(t);
  const { lead, leadId } = await f.pair();
  const { tasks } = f.service;
  confirmed(await f.submit(pause(leadId, true)));
  const create = { op: "create", id: "mine", opId: "new", work: "edit", instruction: "Write it" };
  assert.throws(() => tasks.request(lead.fingerprint, create), /paused/);
  const client = await f.peer();
  const grant = { op: "grant", fingerprint: client.fingerprint, role: "builder" };
  assert.throws(() => tasks.operator({ ...grant, tier: "C", ttlMs: 604_800_001 }), /^Error: invalid$/);
  assert.throws(() => tasks.operator({ ...grant, fingerprint: "0".repeat(32) }), /not_connected/);
  assert.deepEqual([f.rows("task_history"), f.rows("task_grants").length], [[], 2]);
});
