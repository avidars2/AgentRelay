import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { approvalId, createActionProvider } from "../src/dashboard/actions/index.js";
import { mirrorsContract } from "../src/dashboard/actions/schema.js";
import { TaskService } from "../src/task-service.js";
import { confirmed, evidence, keys, refused, sessionDouble, task, workspace } from "./ar4-actions-fixture.js";

test("a repeated operation returns its receipt and a reused one is refused", async t => {
  const f = workspace(t);
  const first = confirmed(await f.submit({ kind: "freeze", enabled: true, policyVersion: f.policy() }, "freeze-1"));
  const after = f.stored();
  // Same action with another key order and from a newer view.
  const again = confirmed(await f.submit({ policyVersion: f.policy() - 1, enabled: true, kind: "freeze" }, "freeze-1"));
  assert.deepEqual([again.duplicate, again.summary, again.version], [true, first.summary, f.view.version]);
  refused(await f.submit({ kind: "freeze", enabled: false, policyVersion: f.policy() - 1 }, "freeze-1"), "op_conflict");
  refused(await f.submit({ kind: "create", task: task() }, "freeze-1"), "op_conflict");
  assert.deepEqual([f.stored(), f.view.invalidated], [after, 1]);

  // The receipt is found before any version is checked, also after a restart.
  const resume = { kind: "freeze", enabled: false, policyVersion: f.policy() };
  confirmed(await f.submit(resume, "resume-1"));
  f.operator({ op: "freeze", enabled: true });
  f.restart();
  assert.equal(confirmed(await f.submit(resume, "resume-1")).duplicate, true);
  assert.equal(f.operator({ op: "status" }).frozen, true);
  refused(await f.submit(resume, "resume-2"), "stale");
});

test("a retried task action is applied once and a refused one leaves no receipt", async t => {
  const f = workspace(t);
  const body = { kind: "create", task: task() };
  confirmed(await f.submit(body, "new-1"));
  assert.equal(confirmed(await f.submit(body, "new-1")).duplicate, true);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM task_history").get()?.n, 1);
  const id = String(f.actions.audit(null, 1)[0]!.target);

  const send = { kind: "deliver", taskId: id, taskVersion: 1 };
  confirmed(await f.submit(send, "send-1"));
  f.agent(keys.builder, "accept", id);
  // The task moved on. The lost answer is still repeated, not judged again.
  assert.equal(confirmed(await f.submit(send, "send-1")).duplicate, true);
  assert.equal(f.read(id).phase, "accepted");
  refused(await f.submit(send, "send-2"), "stale");
  assert.equal(f.view.invalidated, 2);

  // After a refusal the same operation may be tried again and succeed.
  f.operator({ op: "freeze", enabled: true });
  const handoff = { kind: "handoff", taskId: id, taskVersion: 3, target: f.spare, evidence };
  refused(await f.submit(handoff, "move-1"), "frozen");
  assert.equal(f.actions.audit(null, 10).length, 2);
  f.operator({ op: "freeze", enabled: false });
  assert.equal(confirmed(await f.submit(handoff, "move-1")).duplicate, false);
  assert.equal(f.read(id).owner, f.spare);
});

test("invalid and oversized input is refused before anything is read or stored", async t => {
  const f = workspace(t);
  const id = await f.create();
  const header = { operationId: "op-x", expectedVersion: 1 };
  const freeze = { ...header, kind: "freeze", enabled: true, policyVersion: 1 };
  const create = (extra: object) => ({ ...header, kind: "create", task: task(extra) });
  const long = (size: number) => "x".repeat(size);
  const many = (size: number) => Array.from({ length: size }, (_, index) => `item-${index}`);
  const inputs: unknown[] = [
    null, undefined, 42, "freeze", [], {}, { kind: "freeze" }, { ...header, kind: "shell", command: "ls" },
    // An actor or identity is never read from the input.
    { ...freeze, actor: "operator" }, { ...freeze, session: f.lead }, { ...freeze, identity: { role: "operator" } },
    { ...freeze, operationId: "" }, { ...freeze, operationId: long(101) }, { ...freeze, operationId: "two words" },
    { ...freeze, operationId: 7 }, { ...freeze, expectedVersion: -1 }, { ...freeze, expectedVersion: 1.5 },
    { ...freeze, policyVersion: 0 }, { ...freeze, policyVersion: "1" }, { ...freeze, enabled: "yes" },
    create({ instruction: long(241) }), create({ instruction: "   " }), create({ title: long(121) }),
    create({ title: "" }), create({ work: "anything" }), create({ priority: 4 }), create({ repository: long(81) }),
    create({ resources: many(9) }), create({ resources: ["same", "same"] }), create({ resources: ["Bad Name"] }),
    create({ requires: ["../other"] }), create({ requires: many(9) }), create({ owner: f.builder }),
    { ...header, kind: "create", task: task(), taskId: "chosen" },
    { ...header, kind: "deliver", taskId: "../etc", taskVersion: 1 },
    { ...header, kind: "deliver", taskId: id, taskVersion: 0 },
    { ...header, kind: "deliver", taskId: id, taskVersion: 2 ** 60 },
    { ...header, kind: "correct", taskId: id, taskVersion: 1, instruction: long(241) },
    { ...header, kind: "verify", taskId: id, taskVersion: 1 },
    { ...header, kind: "reconcile", taskId: id, taskVersion: 1, evidence, outcome: "retry" },
    { ...header, kind: "retire", taskId: id, taskVersion: 1, evidence, outcome: "completed" },
    { ...header, kind: "handoff", taskId: id, taskVersion: 1, evidence, target: "A B" },
    { ...header, kind: "decide", taskId: id, taskVersion: 1, policyVersion: 1, approved: true, approvalId: "gate-x-1", note: long(241) },
    { ...header, kind: "tier", agentId: f.builder, tier: "D", confirmed: true, policyVersion: 1 },
    { ...header, kind: "role", agentId: f.builder, role: "operator", primary: true, policyVersion: 1 },
    { ...header, kind: "route", from: "builder", to: "anyone", tier: null, policyVersion: 1 },
    { ...header, kind: "session", agentId: f.builder, confirmed: false, durationMs: 604_800_001, policyVersion: 1 },
    { ...header, kind: "grant", clientId: "laptop", name: "Laptop", role: "builder", tier: "B", confirmed: false,
      durationMs: 604_800_001, policyVersion: 1 },
    { ...header, kind: "grant", clientId: "laptop", name: long(41), role: "builder", tier: "B", confirmed: false,
      durationMs: 7_200_000, policyVersion: 1 },
    { ...header, kind: "replace", agentId: f.builder, replacementId: f.spare, evidence, policyVersion: 1,
      tasks: many(51).map(taskId => ({ taskId, taskVersion: 1 })) },
    { ...header, kind: "replace", agentId: f.builder, replacementId: f.spare, evidence, policyVersion: 1,
      tasks: [{ taskId: id, taskVersion: 1 }, { taskId: id, taskVersion: 1 }] },
    { ...header, kind: "message", to: { kind: "group", ids: many(17) }, text: "Hello", taskId: null,
      replyTo: null, ackRequested: false },
    { ...header, kind: "message", to: { kind: "group", ids: [] }, text: "Hello", taskId: null,
      replyTo: null, ackRequested: false },
    { ...header, kind: "message", to: { kind: "agent", id: f.builder }, text: long(1601), taskId: null,
      replyTo: null, ackRequested: false },
    { ...header, kind: "device", machineId: "laptop", action: "wipe", fingerprint: null }
  ];
  const before = f.stored();
  for (const input of inputs) {
    const denial = refused(await f.actions.submit(input), "invalid");
    assert.ok(denial.message.length < 120 && !denial.message.includes("xxxx"), denial.message);
  }
  assert.deepEqual([f.stored(), f.view.invalidated], [before, 1]);
  assert.equal(mirrorsContract, true);
});

test("the audit record names who, what and which versions, and never the text", async t => {
  const { sessions } = sessionDouble(() => f.db, { laptop: keys.second });
  const messages = { freeze() {}, send: async (_: unknown, to: string[]) =>
    to.map(agent => ({ agent, state: "queued" as const, reason: null })) };
  const f = workspace(t, { sessions, messages });
  const id = await f.accepted({ title: "SECRET title", instruction: "SECRET instruction", work: "push",
    repository: "SECRET repository", milestone: "SECRET milestone" });
  confirmed(await f.act("decide", id, { approvalId: approvalId(id, 3), approved: true, note: "SECRET note",
    policyVersion: f.policy() }));
  confirmed(await f.act("correct", id, { instruction: "SECRET correction" }));
  confirmed(await f.act("handoff", id, { target: f.spare, evidence: "SECRET evidence" }));
  confirmed(await f.submit({ kind: "grant", clientId: "laptop", name: "SECRET name", role: "reviewer", tier: "B",
    confirmed: false, durationMs: 7_200_000, policyVersion: f.policy() }));
  confirmed(await f.submit({ kind: "message", to: { kind: "role", role: "builder" }, text: "SECRET message",
    taskId: id, replyTo: null, ackRequested: true }));

  const rows = JSON.stringify(f.db.prepare("SELECT * FROM dash_actions ORDER BY seq").all());
  assert.doesNotMatch(rows, /SECRET/);
  const trail = f.actions.audit(null, 50);
  assert.deepEqual(trail.map(entry => entry.kind),
    ["message", "grant", "handoff", "correct", "decide", "deliver", "create"]);
  assert.ok(trail.every(entry => entry.actor === "operator" && entry.at === 1_000));
  const handoff = trail[2]!;
  assert.deepEqual([handoff.target, handoff.detail.target, handoff.detail.taskVersion, handoff.detail.result],
    [id, f.spare, 5, { taskVersion: 6, revision: 2, phase: "correction", hold: null }]);
  assert.deepEqual(trail[0]!.detail.result, { deliveries: [{ agent: f.builder, state: "queued" }] });
  // Pages are bounded and go back in time.
  assert.deepEqual(f.actions.audit(trail[5]!.seq, 500).map(entry => entry.kind), ["create"]);
});

test("a listener that fails after the commit cannot turn a stored action into a failure", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.isOpen && db.close());
  const tasks = new TaskService(db, () => 1_000);
  const actions = createActionProvider({ db, tasks,
    invalidate() { throw Error("no listeners"); }, viewVersion() { throw Error("no view"); } });
  const freeze = { operationId: "one", expectedVersion: 7, kind: "freeze", enabled: true, policyVersion: 1 };
  assert.deepEqual(await actions.submit(freeze), { status: "confirmed", duplicate: false, version: 7,
    summary: "Froze all new work. Running tasks can still report." });
  assert.equal(tasks.operator({ op: "status" }).frozen, true);

  // A store that stops working is reported, never thrown.
  db.close();
  const outcome = await actions.submit({ ...freeze, operationId: "two" });
  assert.equal(outcome.status, "unknown");
});

test("a batch undoes every command when a later step throws and its console then stops", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const tasks = new TaskService(db, () => 1_000);
  type Console = Parameters<Parameters<TaskService["batch"]>[0]>[0];
  let kept: Console | undefined;
  assert.throws(() => tasks.batch(tx => {
    kept = tx;
    tx.run({ op: "freeze", enabled: true });
    tx.run({ op: "route", from: "orchestrator", to: "builder", tier: "A" });
    throw Error("later step");
  }), /later step/);
  assert.deepEqual(tasks.operator({ op: "status" }), { sessions: [], frozen: false, version: 1 });
  assert.equal(db.isTransaction, false);
  assert.throws(() => kept?.run({ op: "freeze", enabled: true }), /Batch closed/);
  assert.throws(() => kept?.policy(), /Batch closed/);
  assert.equal(tasks.operator({ op: "status" }).frozen, false);
});
