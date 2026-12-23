import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { hour, live } from "./ar4-sessions-fixture.js";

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
  assert.deepEqual([facts.state, facts.connected, facts.session!.expires <= f.now], ["expired", true, true]);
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

test("an agent on a machine that lost its trust takes no work, even before its session ends", async t => {
  const f = await live(t);
  await f.pair();
  f.machine.id = "laptop";
  f.machine.trusted.add("laptop");
  const builder = await f.peer();
  const id = await f.start(builder, "builder");
  confirmed(await f.submit({ kind: "role", agentId: id, role: "builder", primary: true }));
  const work = await f.delivered();
  f.machine.trusted.clear();
  await f.restart();
  const again = await f.peer(builder.identity);
  assert.equal((await f.step(again, "accept", work)).error, "paused");
  assert.equal(f.stored(work).owner, null);
  f.machine.trusted.add("laptop");
  assert.equal((await f.step(again, "accept", work)).phase, "accepted");
});
