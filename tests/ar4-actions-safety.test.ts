import assert from "node:assert/strict";
import { test } from "node:test";
import { approvalId } from "../src/dashboard/actions/index.js";
import { confirmed, evidence, keys, refused, task, workspace } from "./ar4-actions-fixture.js";

type Workspace = ReturnType<typeof workspace>;
const setRole = async (f: Workspace, agentId: string, role: string, primary = false) =>
  confirmed(await f.submit({ kind: "role", agentId, role, primary, policyVersion: f.policy() }));
const approve = async (f: Workspace, id: string) =>
  confirmed(await f.act("decide", id, { approvalId: approvalId(id, f.version(id)), approved: true,
    note: evidence, policyVersion: f.policy() }));
const limit = (f: Workspace, from: string, tier: string) =>
  f.operator({ op: "route", from, to: "builder", tier });

test("an origin that changes role leaves its work behind the same limit and cannot send or rewrite it", async t => {
  const f = workspace(t);
  limit(f, "orchestrator", "A");
  const unsent = await f.create();
  const offered = await f.create();
  await approve(f, offered);
  confirmed(await f.act("deliver", offered));
  // The agent wrote this instruction, so only its role stops it below.
  f.request(keys.lead, { op: "create", opId: "own", id: "own", work: "edit", instruction: "Write it" });
  await setRole(f, f.lead, "reviewer");

  assert.deepEqual([f.read(unsent).pending, f.read(offered).pending], ["assignment_approval", "assignment_approval"]);
  const before = f.stored();
  assert.throws(() => f.agent(keys.lead, "deliver", unsent), /not_orchestrator/);
  assert.throws(() => f.agent(keys.lead, "correct", "own", { instruction: "Something else" }), /not_orchestrator/);
  assert.match(refused(await f.act("deliver", unsent), "unavailable").message, /no longer an orchestrator/);
  assert.throws(() => f.agent(keys.builder, "accept", offered), /approval_required/);
  assert.equal(f.stored(), before);

  // Accepted under a new approval, it still asks before the work starts.
  await approve(f, offered);
  f.agent(keys.builder, "accept", offered);
  assert.equal(f.read(offered).pending, "work_approval");
  const waiting = f.stored();
  assert.throws(() => f.agent(keys.builder, "start", offered), /approval_required/);
  assert.equal(f.stored(), waiting);

  // An active session that left the role can still be replaced.
  const second = f.grant(keys.second, "orchestrator");
  confirmed(await f.submit({ kind: "replace", agentId: f.lead, replacementId: second, evidence,
    policyVersion: f.policy(), tasks: [{ taskId: unsent, taskVersion: f.version(unsent) }] }));
  assert.equal(f.read(unsent).origin, second);
  refused(await f.act("deliver", unsent), "approval_required");
  await approve(f, unsent);
  confirmed(await f.act("deliver", unsent));
  assert.equal(f.read(unsent).phase, "delivered");
});

test("an owner that changes role cannot start work that was waiting for approval", async t => {
  const f = workspace(t);
  limit(f, "orchestrator", "A");
  const id = await f.create();
  await approve(f, id);
  confirmed(await f.act("deliver", id));
  f.agent(keys.builder, "accept", id);
  await approve(f, id);
  for (const role of ["reviewer", "orchestrator"]) {
    await setRole(f, f.builder, role);
    assert.equal(f.read(id).pending, "work_approval");
    const before = f.stored();
    assert.throws(() => f.agent(keys.builder, "start", id), /approval_required/);
    assert.equal(f.stored(), before);
  }
  await approve(f, id);
  assert.equal(f.agent(keys.builder, "start", id).execute, true);
  assert.equal(f.read(id).phase, "running");
});

test("a limit on the new role narrows further and never lifts the original one", async t => {
  const f = workspace(t);
  const id = await f.accepted();
  limit(f, "reviewer", "A");
  assert.equal(f.read(id).pending, null);
  await setRole(f, f.lead, "reviewer");
  assert.equal(f.read(id).pending, "work_approval");
  limit(f, "orchestrator", "A");
  limit(f, "reviewer", "C");
  assert.equal(f.read(id).pending, "work_approval");
  assert.throws(() => f.agent(keys.builder, "start", id), /approval_required/);
  assert.equal(f.read(id).phase, "accepted");
});

test("revoking an agent marks only its running work as unknown and keeps its reservation", async t => {
  const f = workspace(t);
  const id = await f.running({ work: "build", resources: ["laptop"] });
  const blocked = await f.running({ resources: ["assets"] });
  f.agent(keys.builder, "block", blocked, { evidence });
  const idle = await f.accepted();
  const reported = await f.running();
  f.agent(keys.builder, "report", reported, { evidence });
  const untouched = [idle, reported].map(name => f.version(name));

  const done = confirmed(await f.submit({ kind: "revoke", agentId: f.builder, policyVersion: 1 }));
  assert.match(done.summary, /2 running tasks is unknown/);
  assert.deepEqual([id, blocked].map(name => [f.read(name).phase, f.read(name).hold, f.read(name).owner,
    f.read(name).actor, f.read(name).action, f.read(name).evidence, f.read(name).held]), [
    ["uncertain", undefined, f.builder, "operator", "interrupt", undefined, ["laptop"]],
    ["uncertain", "blocked", f.builder, "operator", "interrupt", undefined, ["assets"]]]);
  assert.deepEqual([idle, reported].map(name => f.version(name)), untouched);
  assert.deepEqual(f.actions.audit(null, 1)[0]!.detail.result, { policyVersion: f.policy(), interrupted: 2 });

  // Nothing restarts it: not the same key again, not a new owner, not a retry.
  const again = f.grant(keys.builder, "builder");
  const before = f.stored();
  assert.throws(() => f.agent(keys.builder, "start", id), /forbidden/);
  assert.throws(() => f.agent(keys.builder, "report", id, { evidence }), /forbidden/);
  refused(await f.act("handoff", id, { target: again, evidence }), "conflict");
  refused(await f.act("retire", id, { outcome: "failed", evidence }), "conflict");
  assert.equal(f.stored(), before);
  confirmed(await f.act("reconcile", id, { outcome: "no_effect", evidence }));
  assert.deepEqual([f.read(id).phase, f.read(id).held], ["accepted", []]);
  confirmed(await f.act("handoff", id, { target: again, evidence }));
});

test("a revoke that cannot be recorded interrupts nothing and keeps the grant", async t => {
  const f = workspace(t);
  const id = await f.running();
  f.db.exec("CREATE TRIGGER fault BEFORE INSERT ON dash_actions BEGIN SELECT RAISE(ABORT, 'disk'); END");
  const before = f.stored();
  const revoke = { kind: "revoke", agentId: f.builder, policyVersion: 1 };
  refused(await f.submit(revoke, "revoke-1"), "failed");
  assert.deepEqual([f.stored(), f.view.invalidated], [before, 2]);
  f.db.exec("DROP TRIGGER fault");
  assert.equal(confirmed(await f.submit(revoke, "revoke-1")).duplicate, false);
  assert.equal(f.read(id).phase, "uncertain");
});

test("an ended session keeps its running work until it is revoked, which settles it before a new one starts", async t => {
  const f = workspace(t);
  const id = await f.running({ resources: ["laptop"] });
  const idle = await f.accepted();
  f.advance(7_200_001);
  // Expiry alone is not a loss: an extension would let the owner report.
  assert.equal(f.read(id).phase, "running");
  confirmed(await f.submit({ kind: "revoke", agentId: f.builder, policyVersion: 1 }));
  f.grant(keys.builder, "builder");
  assert.deepEqual([f.read(id).phase, f.read(id).owner, f.read(id).held, f.read(idle).phase],
    ["uncertain", f.builder, ["laptop"], "accepted"]);
});

test("an agent on the task socket cannot change roles, batch commands or create for the operator", async t => {
  const f = workspace(t);
  const second = f.grant(keys.second, "orchestrator");
  const create = { op: "create", opId: "one", id: "one", work: "edit", instruction: "Write it" };
  const before = f.stored();
  for (const key of [keys.lead, keys.builder, keys.reviewer]) {
    for (const input of [
      { op: "role", session: f.builder, role: "orchestrator", primary: true },
      { op: "primary", session: second }, { op: "revoke", session: f.lead },
      { op: "batch", commands: [{ op: "freeze", enabled: true }] }, [{ op: "status" }, { op: "freeze", enabled: true }],
      // Fields that only the operator console decides.
      { ...create, instructionAuthority: "operator" }, { ...create, actor: "operator" }, { ...create, origin: second }
    ]) assert.throws(() => f.request(key, input), /invalid/);
  }
  // Only the primary orchestrator creates. Others do not borrow its session.
  for (const key of [keys.builder, keys.reviewer, keys.second]) {
    assert.throws(() => f.request(key, create), /forbidden/);
  }
  assert.equal(f.stored(), before);

  f.request(keys.lead, { ...create, title: "Label", repository: "game", milestone: null, priority: 2 });
  const job = f.read("one");
  assert.deepEqual([job.origin, job.actor, job.instructionAuthority, job.title, job.priority],
    [f.lead, f.lead, undefined, "Label", 2]);
});

test("a fault while the audit record is written undoes the whole intent, which can then be retried", async t => {
  const f = workspace(t);
  const one = await f.accepted();
  const two = await f.accepted();
  f.db.exec("CREATE TRIGGER fault BEFORE INSERT ON dash_actions BEGIN SELECT RAISE(ABORT, 'disk'); END");
  const seen = [one, two].map(taskId => ({ taskId, taskVersion: 3 }));
  const bodies = [
    { kind: "create", task: task() },
    { kind: "freeze", enabled: true, policyVersion: f.policy() },
    { kind: "role", agentId: f.builder, role: "reviewer", primary: true, policyVersion: f.policy() },
    { kind: "replace", agentId: f.builder, replacementId: f.spare, evidence, policyVersion: f.policy(), tasks: seen }
  ];
  const before = f.stored();
  const rebuilt = f.view.invalidated;
  for (const [index, body] of bodies.entries()) {
    refused(await f.submit(body, `fault-${index}`), "failed");
    assert.deepEqual([f.stored(), f.view.invalidated, f.db.isTransaction], [before, rebuilt, false]);
  }
  f.db.exec("DROP TRIGGER fault");
  assert.equal(confirmed(await f.submit(bodies[3]!, "fault-3")).duplicate, false);
  assert.deepEqual([f.read(one).owner, f.read(two).owner], [f.spare, f.spare]);
});

test("the same action sent twice at once has one effect", async t => {
  const f = workspace(t);
  const body = { kind: "create", task: task() };
  const [one, two, other] = await Promise.all([f.submit(body, "twin"), f.submit(body, "twin"),
    f.submit({ kind: "create", task: task({ title: "Another" }) }, "twin")]);
  assert.deepEqual([confirmed(one!).duplicate, confirmed(two!).duplicate], [false, true]);
  refused(other!, "op_conflict");
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM task_history").get()?.n, 1);
  assert.equal(f.view.invalidated, 1);
});

test("a freeze lets the operator interrupt and correct running work but nothing restarts", async t => {
  const f = workspace(t);
  const id = await f.running();
  confirmed(await f.submit({ kind: "freeze", enabled: true, policyVersion: 1 }));
  confirmed(await f.act("interrupt", id));
  confirmed(await f.act("reconcile", id, { outcome: "no_effect", evidence }));
  assert.equal(f.read(id).phase, "accepted");
  assert.throws(() => f.agent(keys.builder, "start", id), /frozen/);
  confirmed(await f.act("correct", id, { instruction: "Use merge B" }));
  assert.deepEqual([f.read(id).phase, f.read(id).revision], ["correction", 2]);
  assert.throws(() => f.agent(keys.builder, "acknowledge", id), /frozen/);
  assert.equal(f.read(id).phase, "correction");
});
