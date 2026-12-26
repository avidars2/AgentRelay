import assert from "node:assert/strict";
import { test } from "node:test";
import { approvalId } from "../src/dashboard/actions/index.js";
import { confirmed, evidence, keys, refused, sessionDouble, task, workspace } from "./ar4-actions-fixture.js";

test("freeze blocks new dispatch and still lets work report, be checked, settled and stopped", async t => {
  const f = workspace(t);
  const reporting = await f.running();
  const waiting = await f.accepted();
  const offered = await f.create();
  confirmed(await f.act("deliver", offered));
  const unsent = await f.create();
  const uncertain = await f.running({ resources: ["laptop"] });
  confirmed(await f.act("interrupt", uncertain));
  const gated = await f.accepted({ work: "deploy" });
  const gate = () => f.act("decide", gated, { approvalId: approvalId(gated, f.version(gated)), approved: true,
    note: evidence, policyVersion: f.policy() });

  // Stopping must work from a view that is out of date.
  const frozen = confirmed(await f.submit({ kind: "freeze", enabled: true, policyVersion: 1 }));
  assert.match(frozen.summary, /Froze/);
  assert.equal(f.operator({ op: "status" }).frozen, true);

  const before = f.stored();
  refused(await f.submit({ kind: "create", task: task() }), "frozen");
  refused(await f.act("deliver", unsent), "frozen");
  refused(await f.act("handoff", waiting, { target: f.spare, evidence }), "frozen");
  refused(await gate(), "frozen");
  assert.throws(() => f.agent(keys.builder, "accept", offered), /frozen/);
  assert.throws(() => f.agent(keys.builder, "start", waiting), /frozen/);
  assert.equal(f.stored(), before);

  // Reporting, verification evidence, reconciliation and decisions that stop work.
  f.agent(keys.builder, "report", reporting, { evidence });
  confirmed(await f.act("verify", reporting, { evidence }));
  confirmed(await f.act("reconcile", uncertain, { outcome: "no_effect", evidence }));
  confirmed(await f.act("decide", gated, { approvalId: approvalId(gated, f.version(gated)), approved: false,
    note: evidence, policyVersion: f.policy() }));
  confirmed(await f.act("cancel", waiting));
  confirmed(await f.act("retire", unsent, { outcome: "superseded", evidence }));
  assert.deepEqual([reporting, uncertain, gated, waiting, unsent].map(id => [f.read(id).phase, f.read(id).hold]),
    [["completed", undefined], ["accepted", undefined], ["accepted", "blocked"], ["cancelled", undefined],
      ["superseded", undefined]]);
  assert.deepEqual(f.read(uncertain).held, []);

  // Resuming is a decision about the current rules, so it can be stale.
  refused(await f.submit({ kind: "freeze", enabled: false, policyVersion: f.policy() - 1 }), "stale");
  assert.equal(f.operator({ op: "status" }).frozen, true);
  confirmed(await f.submit({ kind: "freeze", enabled: false, policyVersion: f.policy() }));
  assert.equal(f.operator({ op: "status" }).frozen, false);
  f.agent(keys.builder, "accept", offered);
});

test("authority changes refuse an old policy version, protective ones never do", async t => {
  const { sessions } = sessionDouble(() => f.db, { laptop: keys.second });
  const f = workspace(t, { sessions });
  const id = await f.accepted();
  const old = f.policy() - 1;
  const stale: object[] = [
    { kind: "freeze", enabled: false },
    { kind: "tier", agentId: f.builder, tier: "A", confirmed: false },
    { kind: "route", from: "orchestrator", to: "builder", tier: "A" },
    { kind: "role", agentId: f.spare, role: "builder", primary: true },
    { kind: "replace", agentId: f.builder, replacementId: f.spare, evidence, tasks: [{ taskId: id, taskVersion: 3 }] },
    { kind: "grant", clientId: "laptop", name: "Laptop", role: "builder", tier: "B", confirmed: false, durationMs: 1_800_000 },
    { kind: "session", agentId: f.builder, confirmed: false, durationMs: 1_800_000 },
    { kind: "pause", agentId: f.builder, paused: false }
  ];
  const before = f.stored();
  for (const body of stale) refused(await f.submit({ ...body, policyVersion: old }), "stale");
  assert.equal(f.stored(), before);

  confirmed(await f.submit({ kind: "pause", agentId: f.builder, paused: true, policyVersion: old }));
  confirmed(await f.submit({ kind: "revoke", agentId: f.builder, policyVersion: old }));
  confirmed(await f.submit({ kind: "freeze", enabled: true, policyVersion: old }));
  assert.deepEqual([f.sessions().some(item => item.session === f.builder), f.operator({ op: "status" }).frozen],
    [false, true]);
});

test("tier C needs confirmation and a tier change ends earlier approvals", async t => {
  const f = workspace(t);
  const id = await f.accepted({ work: "push" });
  confirmed(await f.act("decide", id, { approvalId: approvalId(id, 3), approved: true, note: evidence,
    policyVersion: f.policy() }));
  const tierOf = (session: string) => f.sessions().find(item => item.session === session)?.tier;
  const change = (extra: object) => f.submit({ kind: "tier", agentId: f.builder, tier: "C", confirmed: false,
    policyVersion: f.policy(), ...extra });

  const before = f.stored();
  refused(await change({}), "confirmation_required");
  refused(await change({ agentId: "nobody", confirmed: true }), "unknown_target");
  assert.equal(f.stored(), before);

  const policy = f.policy();
  confirmed(await change({ tier: "A" }));
  assert.deepEqual([tierOf(f.builder), f.policy()], ["A", policy + 1]);
  assert.throws(() => f.agent(keys.builder, "start", id), /approval_required/);
  confirmed(await change({ confirmed: true }));
  assert.equal(tierOf(f.builder), "C");
});

test("a directed route narrows trusted sessions until it is removed", async t => {
  const f = workspace(t);
  const id = await f.accepted();
  const route = (tier: string | null) => f.submit({ kind: "route", from: "orchestrator", to: "builder", tier,
    policyVersion: f.policy() });
  assert.match(confirmed(await route("A")).summary, /tier A/);
  assert.deepEqual(f.db.prepare("SELECT * FROM task_routes").all().map(row => ({ ...row })),
    [{ sender: "orchestrator", recipient: "builder", tier: "A" }]);
  assert.throws(() => f.agent(keys.builder, "start", id), /approval_required/);
  confirmed(await route(null));
  assert.deepEqual(f.db.prepare("SELECT * FROM task_routes").all(), []);
  // Removing nothing must not end the approvals that others wait on.
  const before = f.stored();
  refused(await route(null), "invalid");
  assert.equal(f.stored(), before);
  // The question that the limit asked stays. A task sent after it was removed has none.
  assert.throws(() => f.agent(keys.builder, "start", id), /approval_required/);
  confirmed(await f.act("decide", id, { approvalId: approvalId(id, f.version(id)), approved: true, note: evidence, policyVersion: f.policy() }));
  assert.equal(f.agent(keys.builder, "start", id).execute, true);
  assert.equal(f.agent(keys.builder, "start", await f.accepted()).execute, true);
});

test("a role change moves pending work to the new primary and never accepted work or tier C", async t => {
  const f = workspace(t);
  const owned = await f.accepted();
  const offered = await f.create();
  confirmed(await f.act("deliver", offered));
  const role = (agentId: string, name: string, primary: boolean) =>
    f.submit({ kind: "role", agentId, role: name, primary, policyVersion: f.policy() });
  const session = (id: string) => f.sessions().find(item => item.session === id);

  confirmed(await role(f.spare, "builder", true));
  assert.deepEqual([session(f.spare)?.primary, session(f.builder)?.primary], [true, false]);
  assert.throws(() => f.agent(keys.builder, "accept", offered), /forbidden/);
  f.agent(keys.spare, "accept", offered);
  assert.equal(f.agent(keys.builder, "start", owned).execute, true);

  // Another role keeps the accepted task but not the trusted tier.
  f.operator({ op: "tier", session: f.builder, tier: "C" });
  assert.match(confirmed(await role(f.builder, "reviewer", false)).summary, /from C to B/);
  assert.deepEqual(session(f.builder), { session: f.builder, role: "reviewer", tier: "B", primary: false,
    expires: session(f.builder)?.expires });
  f.agent(keys.builder, "report", owned, { evidence });
  assert.equal(f.read(owned).owner, f.builder);

  // Without a primary orchestrator nobody directs new tasks.
  confirmed(await role(f.lead, "orchestrator", false));
  refused(await f.submit({ kind: "create", task: task() }), "unavailable");
  confirmed(await role(f.lead, "orchestrator", true));
  await f.create();

  const before = f.stored();
  refused(await role("nobody", "builder", true), "expired");
  f.advance(7_200_001);
  refused(await role(f.spare, "builder", false), "expired");
  assert.equal(f.stored(), before);
});

test("replacement moves only the listed unchanged tasks, all or nothing, without promotion", async t => {
  const f = workspace(t);
  const one = await f.accepted();
  const two = await f.accepted();
  const kept = await f.accepted();
  const busy = await f.running({ resources: ["laptop"] });
  const unowned = await f.create();
  f.operator({ op: "tier", session: f.builder, tier: "C" });
  const seen = (taskId: string, taskVersion = f.version(taskId)) => ({ taskId, taskVersion });
  const replace = (tasks: object[], extra: object = {}) => f.submit({
    kind: "replace", agentId: f.builder, replacementId: f.spare, evidence, policyVersion: f.policy(), tasks, ...extra
  });

  const before = f.stored();
  // The second task changed in another window after the first was read.
  refused(await replace([seen(one), seen(two, 2)]), "stale");
  assert.match(refused(await replace([seen(one), seen(busy)]), "conflict").message, new RegExp(busy));
  refused(await replace([seen(one), seen(unowned)]), "forbidden");
  refused(await replace([seen(one), seen("missing", 1)]), "unknown_target");
  refused(await replace([seen(one)], { replacementId: f.reviewer }), "forbidden");
  refused(await replace([seen(one)], { replacementId: f.builder }), "invalid");
  refused(await replace([seen(one)], { replacementId: "nobody" }), "expired");
  refused(await replace([], { agentId: f.spare, replacementId: f.builder }), "invalid");
  assert.equal(f.stored(), before);
  f.operator({ op: "freeze", enabled: true });
  const frozen = f.stored();
  refused(await replace([seen(one), seen(two)]), "frozen");
  assert.equal(f.stored(), frozen);
  f.operator({ op: "freeze", enabled: false });
  assert.equal(f.view.invalidated, 9);

  const policy = f.policy();
  const done = confirmed(await replace([seen(one), seen(two)]));
  assert.match(done.summary, /2 tasks and is now primary builder\. It keeps tier B/);
  assert.deepEqual([one, two, kept, busy].map(id => [f.read(id).owner, f.read(id).phase]),
    [[f.spare, "correction"], [f.spare, "correction"], [f.builder, "accepted"], [f.builder, "running"]]);
  const sessions = f.sessions();
  assert.deepEqual([f.spare, f.builder].map(id => {
    const item = sessions.find(entry => entry.session === id)!;
    return [item.primary, item.tier];
  }), [[true, "B"], [false, "C"]]);
  assert.equal(f.policy(), policy + 1);
  // The new owner has to take each task on. Nothing starts by itself.
  assert.throws(() => f.agent(keys.spare, "start", one), /invalid_transition/);
  f.agent(keys.spare, "acknowledge", one);
  assert.equal(f.agent(keys.spare, "start", one).execute, true);
});

test("a revoked orchestrator is replaced with its tasks and its role", async t => {
  const f = workspace(t);
  const id = await f.accepted();
  const unsent = await f.create();
  const second = f.grant(keys.second, "orchestrator");
  confirmed(await f.submit({ kind: "revoke", agentId: f.lead, policyVersion: f.policy() }));
  refused(await f.act("deliver", unsent), "expired");
  refused(await f.submit({ kind: "create", task: task() }), "unavailable");

  const policy = f.policy();
  const done = confirmed(await f.submit({ kind: "replace", agentId: f.lead, replacementId: second, evidence,
    policyVersion: policy, tasks: [id, unsent].map(taskId => ({ taskId, taskVersion: f.version(taskId) })) }));
  assert.match(done.summary, /primary orchestrator/);
  assert.deepEqual([f.read(id).origin, f.read(unsent).origin, f.read(id).owner], [second, second, f.builder]);
  assert.equal(f.sessions().find(item => item.session === second)?.primary, true);
  confirmed(await f.act("deliver", unsent));
  assert.equal(f.read(await f.create()).origin, second);
});

test("revoked and expired sessions lose authority and keep their tasks", async t => {
  const f = workspace(t);
  const id = await f.accepted();
  const unsent = await f.create();
  const revoked = confirmed(await f.submit({ kind: "revoke", agentId: f.builder, policyVersion: f.policy() }));
  assert.match(revoked.summary, /stay assigned/);
  assert.throws(() => f.agent(keys.builder, "start", id), /unpaired/);
  assert.equal(f.read(id).owner, f.builder);
  const before = f.stored();
  refused(await f.submit({ kind: "revoke", agentId: f.builder, policyVersion: f.policy() }), "unknown_target");
  refused(await f.submit({ kind: "tier", agentId: f.builder, tier: "A", confirmed: false,
    policyVersion: f.policy() }), "unknown_target");
  refused(await f.act("handoff", id, { target: f.builder, evidence }), "expired");
  assert.equal(f.stored(), before);
  confirmed(await f.act("handoff", id, { target: f.spare, evidence }));

  // An ended working session cannot be given work, direct it or change role.
  f.advance(7_200_001);
  const expired = f.stored();
  refused(await f.act("deliver", unsent), "expired");
  refused(await f.act("handoff", id, { target: f.spare, evidence }), "expired");
  refused(await f.submit({ kind: "create", task: task() }), "unavailable");
  refused(await f.submit({ kind: "replace", agentId: f.lead, replacementId: f.spare, evidence,
    policyVersion: f.policy(), tasks: [] }), "expired");
  assert.equal(f.read(unsent).pending, "inactive_grant");
  refused(await f.act("decide", unsent, { approvalId: approvalId(unsent, 1), approved: true, note: evidence,
    policyVersion: f.policy() }), "unknown_target");
  assert.equal(f.stored(), expired);
  assert.equal(f.read(id).owner, f.spare);
});

test("session controls stay unavailable until a working-session service is connected", async t => {
  const f = workspace(t);
  const { grant, pause, session, revoke } = f.actions.capabilities();
  for (const item of [grant, pause, session]) {
    assert.equal(item?.available, false);
    assert.match(item && !item.available ? item.reason : "", /not connected/);
  }
  assert.deepEqual(revoke, { available: true });
  const before = f.stored();
  for (const body of [
    { kind: "grant", clientId: "laptop", name: "Laptop", role: "builder", tier: "B", confirmed: false, durationMs: 7_200_000 },
    { kind: "pause", agentId: f.builder, paused: true },
    { kind: "session", agentId: f.builder, confirmed: false, durationMs: 7_200_000 }
  ]) {
    assert.match(refused(await f.submit({ ...body, policyVersion: f.policy() }), "unavailable").message, /not connected/);
  }
  assert.equal(f.stored(), before);
});

test("an ended tier C session returns only when tier C is confirmed again", async t => {
  const { sessions, control } = sessionDouble(() => f.db, {});
  const f = workspace(t, { sessions });
  f.operator({ op: "tier", session: f.builder, tier: "C" });
  const id = await f.accepted();
  const extend = (agentId: string, again: boolean) => f.submit({ kind: "session", agentId, confirmed: again,
    durationMs: 7_200_000, policyVersion: f.policy() });
  const stored = (session: string) => ({ ...f.db.prepare("SELECT tier, expires FROM task_grants WHERE session=?").get(session) });

  // An active session keeps the authority that was confirmed for it.
  confirmed(await extend(f.builder, false));
  assert.deepEqual(stored(f.builder), { tier: "C", expires: 7_201_000 });
  // It ends exactly at its end time, not one moment later.
  f.advance(7_200_000);
  const before = f.stored();
  assert.match(refused(await extend(f.builder, false), "confirmation_required").message, /few questions/);
  control.fault = "higher tier";
  refused(await extend(f.spare, false), "failed");
  assert.equal(f.stored(), before);
  control.fault = null;
  confirmed(await extend(f.spare, false));
  confirmed(await extend(f.builder, true));
  assert.deepEqual([stored(f.spare), stored(f.builder)],
    [{ tier: "B", expires: 14_401_000 }, { tier: "C", expires: 14_401_000 }]);
  assert.equal(f.actions.audit(null, 1)[0]!.detail.confirmed, true);
  assert.equal(f.read(id).owner, f.builder);
});

test("a started or extended session holds exactly the authority that was confirmed", async t => {
  const { sessions, control } = sessionDouble(() => f.db, { laptop: keys.second });
  const f = workspace(t, { sessions });
  const id = await f.accepted();
  const grant = (extra: object = {}) => f.submit({ kind: "grant", clientId: "laptop", name: "Laptop", role: "builder",
    tier: "C", confirmed: true, durationMs: 1_800_000, policyVersion: f.policy(), ...extra });

  const before = f.stored();
  refused(await grant({ confirmed: false }), "confirmation_required");
  refused(await grant({ clientId: "desktop" }), "unknown_target");
  // A step fails after the service already made the grant: all of it is undone.
  control.fault = "crash";
  refused(await grant(), "failed");
  control.fault = "higher tier";
  refused(await grant({ tier: "B", confirmed: false }), "failed");
  assert.equal(f.stored(), before);
  assert.equal(f.view.invalidated, 2);

  control.fault = null;
  confirmed(await grant());
  const started = f.sessions().find(item => ![f.lead, f.builder, f.spare, f.reviewer].includes(item.session))!;
  assert.deepEqual([started.role, started.tier, started.primary, started.expires],
    ["builder", "C", false, 1_000 + 1_800_000]);
  assert.equal(f.actions.audit(null, 1)[0]!.target, started.session);

  // Expiry stops new work. An explicit extension keeps the agent and its task.
  f.advance(7_200_001);
  assert.throws(() => f.agent(keys.builder, "start", id), /unpaired/);
  const extend = () => f.submit({ kind: "session", agentId: f.builder, confirmed: false,
    durationMs: 28_800_000, policyVersion: f.policy() });
  control.fault = "too long";
  const expired = f.stored();
  refused(await extend(), "failed");
  refused(await f.submit({ kind: "session", agentId: "nobody", confirmed: false, durationMs: 1_800_000,
    policyVersion: f.policy() }), "unknown_target");
  assert.equal(f.stored(), expired);
  control.fault = null;
  confirmed(await extend());
  assert.equal(f.sessions().find(item => item.session === f.builder)?.expires, 1_000 + 7_200_001 + 28_800_000);
  assert.equal(f.read(id).owner, f.builder);

  confirmed(await f.submit({ kind: "pause", agentId: f.builder, paused: true, policyVersion: f.policy() }));
  assert.equal(control.paused.has(f.builder), true);
  confirmed(await f.submit({ kind: "pause", agentId: f.builder, paused: false, policyVersion: f.policy() }));
  assert.equal(control.paused.has(f.builder), false);
});

test("a paused agent takes no new work, still reports, and a pause without effect is not confirmed", async t => {
  const { sessions, control } = sessionDouble(() => f.db, {});
  const f = workspace(t, { sessions });
  const reporting = await f.running();
  const waiting = await f.accepted();
  const changed = await f.accepted();
  confirmed(await f.act("correct", changed, { instruction: "Use merge B" }));
  const offered = await f.create();
  confirmed(await f.act("deliver", offered));
  const pause = (paused: boolean) => f.submit({ kind: "pause", agentId: f.builder, paused, policyVersion: f.policy() });

  control.fault = "ignores pause";
  const before = f.stored();
  refused(await pause(true), "failed");
  assert.equal(f.stored(), before);
  control.fault = null;
  confirmed(await pause(true));
  const paused = f.stored();
  assert.throws(() => f.agent(keys.builder, "accept", offered), /paused/);
  assert.throws(() => f.agent(keys.builder, "start", waiting), /paused/);
  assert.throws(() => f.agent(keys.builder, "acknowledge", changed), /paused/);
  assert.equal(f.stored(), paused);
  f.agent(keys.builder, "report", reporting, { evidence });
  assert.equal(f.read(reporting).phase, "verification");
  confirmed(await pause(false));
  assert.equal(f.agent(keys.builder, "start", waiting).execute, true);
});
