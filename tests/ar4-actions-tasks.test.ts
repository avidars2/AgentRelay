import assert from "node:assert/strict";
import { test } from "node:test";
import { approvalId } from "../src/dashboard/actions/index.js";
import { confirmed, evidence, keys, refused, task, workspace } from "./ar4-actions-fixture.js";

test("a created task is stored with its origin, labels and operator provenance", async t => {
  const f = workspace(t);
  const id = await f.create({ title: "  Package the build  ", work: "build", resources: ["laptop"],
    repository: "game", milestone: "M2", priority: 1 });
  const job = f.read(id);
  assert.deepEqual([job.phase, job.origin, job.actor, job.action, job.instructionAuthority],
    ["created", f.lead, "operator", "create", "operator"]);
  assert.deepEqual([job.title, job.repository, job.milestone, job.priority, job.resources],
    ["Package the build", "game", "M2", 1, ["laptop"]]);
  assert.deepEqual([f.view.invalidated, f.view.version], [1, 2]);
  // The origin cannot overrule an instruction that the operator wrote.
  assert.throws(() => f.agent(keys.lead, "correct", id, { instruction: "Something else" }), /operator_priority/);
});

test("deliver and verify move a task exactly as each outcome says", async t => {
  const f = workspace(t);
  const id = await f.create();
  const sent = confirmed(await f.act("deliver", id));
  assert.deepEqual([sent.duplicate, sent.version, f.read(id).phase], [false, f.view.version, "delivered"]);
  refused(await f.act("deliver", id), "unavailable");
  f.agent(keys.builder, "accept", id);
  f.agent(keys.builder, "start", id);
  refused(await f.act("verify", id, { evidence }), "unavailable");
  f.agent(keys.builder, "report", id, { evidence });
  confirmed(await f.act("verify", id, { evidence }));
  const job = f.read(id);
  assert.deepEqual([job.phase, job.actor, job.action, job.evidence], ["completed", "operator", "verify", evidence]);
  refused(await f.act("cancel", id), "terminal");

  // Only what was confirmed is on record, with the versions that were stored.
  const trail = f.actions.audit(null, 10);
  assert.deepEqual(trail.map(entry => [entry.kind, entry.target, entry.actor]),
    [["verify", id, "operator"], ["deliver", id, "operator"], ["create", id, "operator"]]);
  assert.deepEqual(trail[0]!.detail.result, { taskVersion: 6, revision: 1, phase: "completed", hold: null });
  assert.equal(f.view.invalidated, 3);
});

test("create is refused without resources, prerequisites, a primary orchestrator or room", async t => {
  const f = workspace(t);
  const attempt = async (extra: object, code: Parameters<typeof refused>[1]) => {
    const before = f.stored();
    refused(await f.submit({ kind: "create", task: task(extra) }), code);
    assert.equal(f.stored(), before);
  };
  await attempt({ work: "build" }, "invalid");
  await attempt({ requires: ["missing"] }, "unknown_target");

  // A prerequisite that another orchestrator directs.
  const other = await f.create();
  const second = f.grant(keys.second, "orchestrator");
  f.operator({ op: "transferOrigin", opId: "move", id: other, version: 1, target: second, evidence });
  await attempt({ requires: [other] }, "prerequisite");

  f.operator({ op: "freeze", enabled: true });
  await attempt({}, "frozen");
  f.operator({ op: "freeze", enabled: false });
  f.operator({ op: "revoke", session: f.lead });
  await attempt({}, "unavailable");
  assert.equal(f.view.invalidated, 1);
});

test("nobody can create a task at the open task limit, and a closed one makes room", async t => {
  const f = workspace(t);
  for (let index = 0; index < 200; index++) {
    f.request(keys.lead, { op: "create", opId: `new-${index}`, id: `job-${index}`,
      work: "documentation", instruction: "Write it down" });
  }
  const extra = { op: "create", opId: "extra", id: "extra", work: "documentation", instruction: "Write it down" };
  const before = f.stored();
  refused(await f.submit({ kind: "create", task: task() }), "capacity");
  assert.throws(() => f.request(keys.lead, extra), /capacity/);
  // A retry of a create that was stored is still answered from its receipt.
  assert.equal(f.request(keys.lead, { ...extra, opId: "new-0", id: "job-0" }).duplicate, true);
  assert.equal(f.stored(), before);
  confirmed(await f.act("cancel", "job-0"));
  assert.equal(f.request(keys.lead, extra).phase, "created");
  refused(await f.submit({ kind: "create", task: task() }), "capacity");
  confirmed(await f.act("cancel", "job-1"));
  assert.equal(f.read(await f.create()).phase, "created");
});

test("the assignment of a task is approved without a note as well, and the answer has the same receipt", async t => {
  const f = workspace(t);
  f.operator({ op: "route", from: "orchestrator", to: "builder", tier: "A" });
  const id = await f.create({ work: "deploy" });
  const intent = { kind: "decide", taskId: id, taskVersion: 1, approvalId: approvalId(id, 1), approved: true, policyVersion: f.policy(), operationId: "plain", expectedVersion: 1 };
  assert.match(confirmed(await f.submit(intent)).summary, /^Approved the assignment\./);
  const task = f.read(id);
  assert.deepEqual([task.assignmentApproved, task.action, "evidence" in task], [f.policy(), "approve", false]);
  const before = f.stored();
  assert.equal(confirmed(await f.submit(intent)).duplicate, true);
  refused(await f.submit({ ...intent, note: "Another request" }), "op_conflict");
  assert.equal(f.stored(), before);
  confirmed(await f.act("deliver", id));
});

test("an old decision without a note is refused as old, and nothing is stored", async t => {
  const f = workspace(t);
  f.operator({ op: "route", from: "orchestrator", to: "builder", tier: "A" });
  const id = await f.create({ work: "deploy" });
  const old = { approvalId: approvalId(id, 1), taskVersion: 1, approved: false, policyVersion: f.policy() };
  confirmed(await f.act("correct", id, { instruction: "Use another change" }));
  const now = { ...old, approvalId: approvalId(id, 2), taskVersion: 2 };
  const before = f.stored();
  refused(await f.act("decide", id, old), "stale");
  refused(await f.act("decide", id, { ...now, policyVersion: f.policy() - 1 }), "stale");
  refused(await f.act("decide", id, { ...now, approvalId: approvalId(id, 1) }), "unknown_target");
  // Only the note is missing here.
  refused(await f.act("decide", id, now), "invalid");
  assert.equal(f.stored(), before);
});

test("decide approves each kind of gate and a rejection holds the task", async t => {
  const f = workspace(t);
  f.operator({ op: "route", from: "orchestrator", to: "builder", tier: "A" });
  const id = await f.create({ work: "deploy" });
  const decide = (extra: object = {}) => f.act("decide", id, {
    approvalId: approvalId(id, f.version(id)), approved: true, note: evidence, policyVersion: f.policy(), ...extra
  });
  assert.equal(f.read(id).pending, "assignment_approval");
  refused(await f.act("deliver", id), "approval_required");

  const before = f.stored();
  refused(await decide({ approvalId: "gate-other-1" }), "unknown_target");
  refused(await decide({ policyVersion: f.policy() - 1 }), "stale");
  refused(await decide({ taskVersion: 9, approvalId: approvalId(id, 9) }), "stale");
  refused(await f.submit({ kind: "decide", taskId: "missing", taskVersion: 1, approvalId: "gate-missing-1",
    approved: true, note: evidence, policyVersion: f.policy() }), "unknown_target");
  assert.equal(f.stored(), before);

  assert.match(confirmed(await decide()).summary, /assignment/);
  assert.equal(f.read(id).assignmentApproved, f.policy());
  // Nothing waits any more, so the same approval cannot be given twice.
  refused(await decide(), "unknown_target");
  confirmed(await f.act("deliver", id));
  f.agent(keys.builder, "accept", id);
  assert.equal(f.read(id).pending, "work_approval");

  // Rejecting stops work and holds the task. Resolving asks again.
  assert.match(confirmed(await decide({ approved: false })).summary, /Rejected/);
  assert.deepEqual([f.read(id).hold, f.read(id).pending, f.read(id).action], ["blocked", null, "block"]);
  assert.throws(() => f.agent(keys.builder, "start", id), /held/);
  refused(await decide(), "unknown_target");
  confirmed(await f.act("resolve", id, { evidence }));
  assert.equal(f.read(id).pending, "work_approval");
  assert.throws(() => f.agent(keys.builder, "start", id), /approval_required/);

  assert.match(confirmed(await decide()).summary, /work/);
  assert.equal(f.read(id).approval, f.policy());
  f.agent(keys.builder, "start", id);
  f.agent(keys.builder, "report", id, { evidence });
  assert.equal(f.read(id).pending, "human_check");
  assert.match(confirmed(await decide()).summary, /done/);
  assert.deepEqual([f.read(id).phase, f.read(id).action, f.read(id).actor], ["completed", "verify", "operator"]);
  refused(await decide(), "terminal");
});

test("crossed corrections go on hold and resolve needs a hold", async t => {
  const f = workspace(t);
  const id = await f.accepted({ work: "build", resources: ["laptop"] });
  const seen = f.version(id);
  assert.match(confirmed(await f.act("correct", id, { instruction: "Use merge B" })).summary, /Changed/);
  assert.deepEqual([f.read(id).revision, f.read(id).phase, f.read(id).instruction], [2, "correction", "Use merge B"]);

  // A second window still shows the old version and sends another text.
  const crossed = await f.submit({ kind: "correct", taskId: id, taskVersion: seen, instruction: "Use merge C" });
  assert.match(confirmed(crossed).summary, /two different instructions/);
  assert.deepEqual([f.read(id).hold, f.read(id).alternative, f.read(id).instruction],
    ["conflict", "Use merge C", "Use merge B"]);
  const before = f.stored();
  refused(await f.submit({ kind: "correct", taskId: id, taskVersion: seen, instruction: "Use merge D" }), "stale");
  assert.throws(() => f.agent(keys.builder, "acknowledge", id), /held/);
  assert.equal(f.stored(), before);

  confirmed(await f.act("resolve", id, { evidence }));
  assert.equal(f.read(id).hold, undefined);
  refused(await f.act("resolve", id, { evidence }), "unavailable");
});

test("an uncertain attempt keeps its reservation until the operator settles it", async t => {
  const f = workspace(t);
  const id = await f.running({ work: "build", resources: ["laptop"] });
  const denied = async (kind: string, extra: object, code: Parameters<typeof refused>[1]) => {
    const before = f.stored();
    refused(await f.act(kind, id, extra), code);
    assert.equal(f.stored(), before);
  };
  await denied("handoff", { target: f.spare, evidence }, "conflict");
  await denied("retire", { outcome: "failed", evidence }, "conflict");
  await denied("reconcile", { outcome: "stopped", evidence }, "conflict");
  await denied("reconcile", { outcome: "no_effect", evidence }, "unavailable");

  assert.match(confirmed(await f.act("interrupt", id)).summary, /unknown/);
  assert.deepEqual([f.read(id).phase, f.read(id).held], ["uncertain", ["laptop"]]);
  await denied("interrupt", {}, "unavailable");
  confirmed(await f.act("reconcile", id, { outcome: "partial", evidence }));
  assert.deepEqual([f.read(id).hold, f.read(id).held], ["partial", ["laptop"]]);
  await denied("resolve", { evidence }, "held");
  await denied("verify", { evidence }, "held");

  confirmed(await f.act("reconcile", id, { outcome: "no_effect", evidence }));
  assert.deepEqual([f.read(id).phase, f.read(id).activeRevision, f.read(id).hold, f.read(id).held],
    ["accepted", null, undefined, []]);
  await denied("reconcile", { outcome: "no_effect", evidence }, "unavailable");

  await denied("handoff", { target: f.builder, evidence }, "invalid");
  await denied("handoff", { target: f.reviewer, evidence }, "forbidden");
  await denied("handoff", { target: f.lead, evidence }, "forbidden");
  await denied("handoff", { target: "nobody", evidence }, "expired");
  assert.match(confirmed(await f.act("handoff", id, { target: f.spare, evidence })).summary, /take it on/);
  assert.deepEqual([f.read(id).owner, f.read(id).phase], [f.spare, "correction"]);
  assert.throws(() => f.agent(keys.spare, "start", id), /invalid_transition/);

  confirmed(await f.act("retire", id, { outcome: "superseded", evidence }));
  assert.equal(f.read(id).phase, "superseded");
  await denied("retire", { outcome: "failed", evidence }, "terminal");
});

test("cancel stops at once without an attempt and waits for the outcome with one", async t => {
  const f = workspace(t);
  const idle = await f.create();
  assert.match(confirmed(await f.act("cancel", idle)).summary, /^Cancelled/);
  assert.equal(f.read(idle).phase, "cancelled");
  refused(await f.act("handoff", await f.create(), { target: f.spare, evidence }), "unavailable");

  const id = await f.running({ resources: ["assets"] });
  assert.match(confirmed(await f.act("cancel", id)).summary, /Settle its outcome/);
  assert.deepEqual([f.read(id).phase, f.read(id).held], ["cancelling", ["assets"]]);
  refused(await f.act("cancel", id), "unavailable");
  refused(await f.act("correct", id, { instruction: "Too late" }), "unavailable");
  confirmed(await f.act("reconcile", id, { outcome: "stopped", evidence }));
  assert.deepEqual([f.read(id).phase, f.read(id).held], ["cancelled", []]);
});

test("a found result still needs the check that its kind of work requires", async t => {
  const f = workspace(t);
  const id = await f.running({ work: "build", resources: ["laptop"] });
  confirmed(await f.act("interrupt", id));
  refused(await f.act("reconcile", id, { outcome: "effect_observed", evidence: " " }), "invalid");
  confirmed(await f.act("reconcile", id, { outcome: "effect_observed", evidence }));
  assert.deepEqual([f.read(id).phase, f.read(id).report], ["verification", evidence]);
  // A build is checked by the agent that assigned it, not by the operator.
  assert.match(refused(await f.act("verify", id, { evidence }), "forbidden").message, /assigned/);
  f.agent(keys.lead, "verify", id, { evidence });
  assert.deepEqual([f.read(id).phase, f.read(id).held], ["completed", []]);
});

test("every task action refuses a version that the operator did not see", async t => {
  const f = workspace(t);
  const id = await f.accepted();
  const bodies: Record<string, object> = {
    deliver: {}, correct: { instruction: "Other" }, cancel: {}, interrupt: {}, verify: { evidence },
    resolve: { evidence }, reconcile: { outcome: "partial", evidence }, handoff: { target: f.spare, evidence },
    retire: { outcome: "failed", evidence },
    decide: { approvalId: approvalId(id, 2), approved: true, note: evidence, policyVersion: f.policy() }
  };
  const before = f.stored();
  for (const [kind, body] of Object.entries(bodies)) {
    refused(await f.submit({ kind, taskId: id, taskVersion: 2, ...body }), "stale");
    refused(await f.submit({ kind, taskId: id, taskVersion: 4, ...body }), "stale");
    refused(await f.submit({ kind, taskId: "missing", taskVersion: 1, ...body }), "unknown_target");
  }
  assert.equal(f.stored(), before);
  assert.equal(f.view.invalidated, 2);
});
