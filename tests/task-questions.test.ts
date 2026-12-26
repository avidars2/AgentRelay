// A question about a task outlives a raise of a tier or a limit (#165). Each way in which
// a waiting task could be let go without an answer is one row here.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { approvalId } from "../src/dashboard/actions/index.js";
import { TaskService } from "../src/task-service.js";
import { confirmed, evidence, keys, refused, sessionDouble, workspace } from "./ar4-actions-fixture.js";
import { studio, taskOf } from "./ar4-state-fixture.js";
import { disposable } from "./helpers.js";

type Tier = "A" | "B" | "C";
const [lead, builder, other, chief] = [keys.lead, keys.builder, keys.spare, keys.second];
const id = "job";

function board(t: TestContext, sender: Tier, taker: Tier) {
  const path = join(disposable(t), "tasks.sqlite");
  let db = new DatabaseSync(path), now = 1_000, service = new TaskService(db, () => now), counter = 0;
  t.after(() => db.close());
  const operator = (input: unknown) => service.operator(input);
  const grant = (fingerprint: string, role: string, tier: Tier) => String(operator({ op: "grant", fingerprint, role, tier }).session);
  const origin = grant(lead, "orchestrator", sender), owner = grant(builder, "builder", taker);
  const read = () => operator({ op: "read", id }) as { pending: string | null; job: Record<string, unknown> };
  const call = (key: string, op: string, extra: object = {}) => {
    const command = { op, id, version: read().job.version, opId: `op-${++counter}`, ...extra };
    return key ? service.request(key, command) : operator(command);
  };
  const make = (work = "push", key = lead) => service.request(key, { op: "create", id, work, instruction: "Publish it", opId: `op-${++counter}` });
  const send = (work?: string) => { make(work); call(lead, "deliver"); };
  return {
    origin, owner, operator, grant, read, call, make, send,
    taken(work?: string) { send(work); call(builder, "accept"); },
    tier: (session: string, tier: Tier) => operator({ op: "tier", session, tier }),
    limit: (tier: Tier | null) => operator({ op: "route", from: "orchestrator", to: "builder", tier }),
    move: (op: "handoff" | "transferOrigin", target: string) => call("", op, { target, evidence }),
    asks(key = builder, op = "start") {
      const { pending, job } = read();
      assert.equal(pending, job.phase === "accepted" ? "work_approval" : "assignment_approval");
      assert.throws(() => call(key, op), /approval_required/);
      assert.equal(read().job.version, job.version, "a refused step writes nothing");
    },
    starts(key = builder) {
      assert.equal(read().pending, null);
      assert.equal(call(key, "start").execute, true);
    },
    // Every working session of this board ends. What is granted after it runs.
    expire() { now += 9 * 3_600_000; },
    history: () => db.prepare("SELECT action, snapshot FROM task_history ORDER BY version").all()
      .map(row => ({ action: String(row.action), snapshot: String(row.snapshot) })),
    restart() {
      db.close();
      db = new DatabaseSync(path);
      service = new TaskService(db, () => now);
      service.recover();
    }
  };
}
type Board = ReturnType<typeof board>;

// Sender and builder at the start, what happens, and who then does what.
const rows: Record<string, [Tier, Tier, (f: Board) => void, string?, string?]> = {
  "the builder is raised": ["C", "B", f => { f.taken(); f.asks(); f.tier(f.owner, "C"); }],
  "the sender is raised": ["B", "C", f => { f.taken(); f.asks(); f.tier(f.origin, "C"); }],
  "a merge, and the builder is raised": ["C", "B", f => { f.taken("merge"); f.tier(f.owner, "C"); }],
  "the limit is raised": ["C", "C", f => { f.limit("B"); f.taken(); f.asks(); f.limit("C"); }],
  "the limit is removed": ["C", "C", f => { f.limit("B"); f.taken(); f.asks(); f.limit(null); }],
  "lowered, sent, raised": ["C", "C", f => { f.tier(f.owner, "B"); f.taken(); f.tier(f.owner, "C"); }],
  "sent at B, lowered, raised, restarted": ["C", "B", f => { f.taken(); f.tier(f.owner, "A"); f.tier(f.owner, "C"); f.restart(); }],
  "handed to a builder at C": ["C", "B", f => { f.taken(); f.move("handoff", f.grant(other, "builder", "C")); f.call(other, "acknowledge"); }, other],
  "the sender is replaced by one at C": ["B", "C", f => { f.taken(); f.move("transferOrigin", f.grant(chief, "orchestrator", "C")); }],
  "a new session at C, then a handoff": ["C", "B", f => {
    f.taken();
    f.operator({ op: "revoke", session: f.owner });
    f.move("handoff", f.grant(builder, "builder", "C"));
    f.call(builder, "acknowledge");
  }],
  "raised between the send and the acceptance": ["C", "B", f => { f.send(); f.tier(f.owner, "C"); f.call(builder, "accept"); }],
  "another primary builder at C accepts": ["C", "B", f => {
    f.send();
    f.operator({ op: "primary", session: f.grant(other, "builder", "C") });
    f.call(other, "accept");
  }, other],
  "sent while no builder has access": ["C", "C", f => {
    f.operator({ op: "revoke", session: f.owner });
    f.send();
    f.operator({ op: "primary", session: f.grant(builder, "builder", "C") });
    f.call(builder, "accept");
  }],
  "sent after the session of the builder ended, and a new one at C": ["C", "C", f => {
    f.expire();
    const next = f.grant(chief, "orchestrator", "C");
    f.make("push", chief);
    f.call(chief, "deliver");
    assert.equal(f.read().pending, null);
    f.grant(builder, "builder", "C");
    f.call(builder, "accept");
    assert.ok(next);
  }],
  "an edit sent after the session of a builder at A ended": ["C", "A", f => {
    f.expire();
    f.grant(chief, "orchestrator", "C");
    f.make("edit", chief);
    f.call(chief, "deliver");
    f.grant(builder, "builder", "C");
    f.call(builder, "accept");
  }],
  "an edit sent at A while no builder is known": ["A", "C", f => {
    f.operator({ op: "revoke", session: f.owner });
    f.make("edit");
    f.call("", "approve", { evidence });
    f.call(lead, "deliver");
    f.tier(f.origin, "C");
    f.grant(builder, "builder", "C");
    f.call("", "approve", { evidence });
    f.call(builder, "accept");
  }],
  "an edit sent at A": ["C", "A", f => { f.taken("edit"); f.asks(); f.tier(f.owner, "C"); }],
  "rejected, raised, resolved": ["C", "B", f => { f.taken(); f.call("", "block", { evidence }); f.tier(f.owner, "C"); f.call("", "resolve", { evidence }); }],
  "corrected after the raise": ["C", "B", f => { f.taken(); f.tier(f.owner, "C"); f.call(lead, "correct", { instruction: "Again" }); f.call(builder, "acknowledge"); }],
  "approved, then raised": ["C", "B", f => { f.taken(); f.call("", "approve", { evidence }); f.tier(f.owner, "C"); }],
  "an assignment made at A": ["A", "C", f => { f.make(); f.asks(lead, "deliver"); f.tier(f.origin, "C"); }, lead, "deliver"],

  // The question opened only after the task was made or sent, by a lower tier.
  "made at C, the sender lowered and raised": ["C", "C", f => { f.make(); f.tier(f.origin, "A"); f.asks(lead, "deliver"); f.tier(f.origin, "C"); }, lead, "deliver"],
  "sent at C, the sender lowered and raised": ["C", "C", f => { f.send(); f.tier(f.origin, "A"); f.asks(builder, "accept"); f.tier(f.origin, "C"); }, builder, "accept"],
  "made at C, moved to a sender at A who is raised": ["C", "C", f => {
    f.make();
    const next = f.grant(chief, "orchestrator", "A");
    f.move("transferOrigin", next);
    f.asks(chief, "deliver");
    f.tier(next, "C");
  }, chief, "deliver"],
  "accepted at C, the builder lowered and raised": ["C", "C", f => { f.taken(); f.tier(f.owner, "B"); f.asks(); f.tier(f.owner, "C"); }],
  "accepted at C, a limit set and removed": ["C", "C", f => { f.taken(); f.limit("B"); f.asks(); f.limit(null); }],
  "accepted at C, lowered, handed to a builder at C": ["C", "C", f => {
    const next = f.grant(other, "builder", "C");
    f.taken();
    f.tier(f.owner, "B");
    f.asks();
    f.move("handoff", next);
    f.call(other, "acknowledge");
  }, other],
  "accepted at C, the sender lowered and then replaced by one at C": ["C", "C", f => {
    const next = f.grant(chief, "orchestrator", "C");
    f.taken();
    f.tier(f.origin, "B");
    f.asks();
    f.move("transferOrigin", next);
  }],

  "accepted at C, lowered, corrected, raised": ["C", "C", f => {
    f.taken();
    f.tier(f.owner, "B");
    f.call(lead, "correct", { instruction: "Again" });
    f.tier(f.owner, "C");
    f.call(builder, "acknowledge");
  }],
  "accepted at C, lowered, a conflict resolved, raised": ["C", "C", f => {
    f.taken();
    f.tier(f.owner, "B");
    f.call(builder, "conflict", { evidence });
    f.tier(f.owner, "C");
    f.call("", "resolve", { evidence });
  }],
  "sent at B, corrected, the question of the assignment kept, sent again at C": ["C", "B", f => {
    f.send();
    f.call(lead, "correct", { instruction: "Again" });
    f.tier(f.owner, "C");
    f.tier(f.origin, "A");
    f.tier(f.origin, "C");
    assert.deepEqual(f.read().job.under, { assign: "A", work: "B" });
    f.call("", "approve", { evidence });
    f.call(lead, "deliver");
    f.call(builder, "accept");
  }],
  "accepted at C, lowered, raised, restarted": ["C", "C", f => { f.taken(); f.tier(f.owner, "B"); f.tier(f.owner, "C"); f.restart(); }],
  "accepted at C, lowered, the sender revoked and replaced": ["C", "C", f => {
    f.taken();
    f.tier(f.origin, "B");
    f.operator({ op: "revoke", session: f.origin });
    f.move("transferOrigin", f.grant(chief, "orchestrator", "C"));
  }],

  // The question is hidden for a while and open all the same.
  "the sender was lowered, both sessions ended, and both chats got new ones at C": ["C", "C", f => {
    f.taken();
    f.tier(f.origin, "B");
    f.expire();
    f.move("transferOrigin", f.grant(lead, "orchestrator", "C"));
    f.move("handoff", f.grant(builder, "builder", "C"));
    f.call(builder, "acknowledge");
  }],
  "the session ended, lowered, raised, a new one and a handoff": ["C", "C", f => {
    f.taken();
    f.expire();
    f.tier(f.owner, "B");
    f.tier(f.owner, "C");
    f.move("transferOrigin", f.grant(chief, "orchestrator", "C"));
    f.move("handoff", f.grant(builder, "builder", "C"));
    f.call(builder, "acknowledge");
  }],
  "sent under a limit that goes while a correction waits": ["C", "C", f => {
    f.limit("B");
    f.taken();
    f.call(lead, "correct", { instruction: "Again" });
    f.limit(null);
    f.call(builder, "acknowledge");
  }],
  "a limit for the role that the builder had for a while": ["B", "B", f => {
    f.operator({ op: "route", from: "orchestrator", to: "reviewer", tier: "A" });
    f.taken("edit");
    f.operator({ op: "role", session: f.owner, role: "reviewer", primary: true });
    f.asks();
    f.operator({ op: "role", session: f.owner, role: "builder", primary: true });
  }],
  "lowered, rejected, raised, resolved": ["C", "C", f => {
    f.taken();
    f.tier(f.owner, "B");
    f.call("", "block", { evidence });
    f.tier(f.owner, "C");
    f.call("", "resolve", { evidence });
  }],
  "lowered, revoked, a new session at C": ["C", "C", f => {
    f.taken();
    f.tier(f.owner, "B");
    f.operator({ op: "revoke", session: f.owner });
    f.move("handoff", f.grant(builder, "builder", "C"));
    f.call(builder, "acknowledge");
  }],
  "the sender lowered, moved to a reviewer, back and raised": ["C", "C", f => {
    f.make();
    f.tier(f.origin, "A");
    f.operator({ op: "role", session: f.origin, role: "reviewer", primary: true });
    f.operator({ op: "role", session: f.origin, role: "orchestrator", primary: true });
    f.tier(f.origin, "C");
  }, lead, "deliver"]
};
for (const [name, [sender, taker, run, key, op]] of Object.entries(rows)) {
  test(`a waiting task still asks: ${name}`, t => {
    const f = board(t, sender, taker);
    run(f);
    f.asks(key, op);
    // One answer is enough for this step.
    f.call("", "approve", { evidence });
    f.call(key ?? builder, op ?? "start");
  });
}

test("a raise keeps the questions of many tasks, and touches no other", t => {
  const s = studio(t);
  for (const session of [s.origin, s.builder]) s.operator({ op: "tier", session, tier: "C" });
  const waiting = Array.from({ length: 30 }, (_, at) => `push-${at}`);
  for (const name of waiting) s.accepted(name, "push");
  s.accepted("edit", "edit");
  const seen = () => { s.state.invalidate(); return new Map(s.state.snapshot().tasks.map(task => [task.id, [task.version, task.pending]])); };
  s.operator({ op: "tier", session: s.builder, tier: "B" });
  const asked = seen();
  // None of these can end a question.
  s.grant(keys.second, "builder", { tier: "C" });
  s.operator({ op: "route", from: "orchestrator", to: "reviewer", tier: "C" });
  s.operator({ op: "route", from: "orchestrator", to: "builder", tier: "B" });
  s.operator({ op: "tier", session: s.reviewer, tier: "C" });
  s.operator({ op: "role", session: s.reviewer, role: "reviewer", primary: false });
  assert.deepEqual(seen(), asked);
  s.operator({ op: "route", from: "orchestrator", to: "builder", tier: null });
  assert.deepEqual(seen(), asked);
  s.operator({ op: "tier", session: s.builder, tier: "C" });
  const after = seen();
  for (const name of waiting) assert.deepEqual(after.get(name), [4, "work_approval"]);
  assert.deepEqual(after.get("edit"), [3, null]);
});

test("a start or a cancel with the version from before a raise is refused, and the task asks", t => {
  const f = board(t, "C", "C");
  f.taken();
  f.tier(f.owner, "B");
  const { version } = f.read().job;
  f.tier(f.owner, "C");
  for (const [key, op] of [[builder, "start"], [lead, "cancel"]] as const) assert.throws(() => f.call(key, op, { version }), /stale_version/);
  f.asks();
});

test("each step takes in the tiers of its moment", t => {
  const f = board(t, "C", "C");
  f.send();
  assert.deepEqual(f.read().job.under, { assign: "C", work: "C" });
  f.tier(f.owner, "B");
  f.call(builder, "accept");
  assert.deepEqual(f.read().job.under, { assign: "C", work: "B" });
});

test("a push that asked at B shows tier A after A applied to it", t => {
  const s = studio(t);
  s.accepted("first", "push");
  s.operator({ op: "tier", session: s.builder, tier: "A" });
  for (const session of [s.origin, s.builder]) s.operator({ op: "tier", session, tier: "C" });
  assert.deepEqual(s.state.snapshot().approvals.map(item => [item.taskId, item.tier]), [["first", "A"]]);
});

test("a task asks once for each start, also after nothing happened and after a correction", t => {
  const f = board(t, "C", "C");
  f.taken();
  f.tier(f.owner, "B");
  f.call("", "approve", { evidence });
  f.starts();
  // Nothing changed in between.
  f.call(builder, "interrupt");
  f.call("", "reconcile", { outcome: "no_effect", evidence });
  f.asks();
  f.call("", "approve", { evidence });
  f.starts();
  // The answer was for that start, so the raise lets no later one go.
  f.tier(f.owner, "C");
  f.call(builder, "interrupt");
  f.call("", "reconcile", { outcome: "no_effect", evidence });
  f.asks();
  f.call("", "approve", { evidence });
  f.starts();
  f.call(builder, "report", { evidence });
  f.call(lead, "correct", { instruction: "Once more" });
  f.call("", "reconcile", { outcome: "no_effect", evidence });
  f.call(builder, "acknowledge");
  f.asks();
});

test("what an earlier tier asked frees nothing, and work that never asked goes on without a question", t => {
  for (const [work, tier] of [["push", "B"], ["merge", "A"], ["edit", "A"]] as const) {
    const f = board(t, "C", "C");
    f.taken(work);
    f.tier(f.owner, tier);
    f.tier(f.owner, "C");
    f.asks();
  }
  for (const work of ["push", "merge", "edit"]) {
    const f = board(t, "C", "C");
    f.taken(work);
    f.starts();
  }
  const edit = board(t, "C", "B");
  edit.taken("edit");
  edit.starts();
  for (const work of ["deploy", "destructive"]) {
    const f = board(t, "C", "C");
    f.taken(work);
    f.asks();
    f.tier(f.owner, "B");
    f.tier(f.owner, "C");
    f.asks();
  }
  for (const work of ["upload", "spend"]) {
    const f = board(t, "C", "B");
    f.taken(work);
    f.tier(f.owner, "C");
    f.call("", "approve", { evidence });
    assert.equal(f.read().pending, "profile_required");
    assert.throws(() => f.call(builder, "start"), /profile_required/);
  }
});

test("a kept question is a new version of the task, written once, and older ones stay as they were", t => {
  const f = board(t, "C", "C");
  f.taken();
  f.tier(f.owner, "B");
  const before = f.history();
  assert.deepEqual(before.map(row => row.action), ["create", "deliver", "accept"]);
  f.tier(f.owner, "C");
  const after = f.history();
  assert.deepEqual(after.slice(0, 3), before);
  assert.deepEqual(after.slice(3).map(row => row.action), ["keep"]);
  assert.deepEqual(f.read().job.under, { assign: "C", work: "B" });
  assert.equal(f.read().job.actor, "operator");
  // Nothing new to keep, so nothing is written.
  f.tier(f.owner, "B");
  f.tier(f.owner, "C");
  assert.equal(f.history().length, 4);
  // A refused change keeps nothing either.
  f.limit("A");
  assert.throws(() => f.operator({ op: "tier", session: "nobody".padEnd(36, "0"), tier: "C" }), /unknown_grant/);
  assert.equal(f.history().length, 4);
  f.asks();
});

test("no agent sets or reads another value into it, and only a send takes an unsent task as such", t => {
  const f = board(t, "C", "C");
  assert.throws(() => f.operator({ op: "create", id, work: "push", instruction: "x", opId: "own", under: { assign: "C", work: "C" } }), /invalid/);
  f.make();
  assert.deepEqual(f.read().job.under, { assign: "C", work: null });
  assert.throws(() => f.call(lead, "deliver", { under: { assign: "C", work: "C" } }), /invalid/);
  f.call(lead, "deliver");
  assert.deepEqual(f.read().job.under, { assign: "C", work: "C" });
});

// A version without this rule copies the field and does not set it.
test("a task that was sent without the rule counts as sent at tier B", t => {
  for (const [under, after] of [[undefined, { assign: "C", work: "B" }], [{ assign: "B", work: null }, { assign: "B", work: "B" }]] as const) {
    const path = join(disposable(t), "tasks.sqlite");
    const db = new DatabaseSync(path);
    t.after(() => db.close());
    const service = new TaskService(db, () => 1_000);
    service.operator({ op: "grant", fingerprint: lead, role: "orchestrator", tier: "C" });
    service.operator({ op: "grant", fingerprint: builder, role: "builder", tier: "C" });
    service.request(lead, { op: "create", id, work: "push", instruction: "x", opId: "a" });
    service.request(lead, { op: "deliver", id, version: 1, opId: "b" });
    const { job } = service.operator({ op: "read", id }) as { job: object };
    db.prepare("UPDATE task_history SET snapshot=? WHERE version=2").run(JSON.stringify({ ...job, under }));
    service.request(builder, { op: "accept", id, version: 2, opId: "c" });
    const read = service.operator({ op: "read", id }) as { pending: string; job: { under: object } };
    assert.deepEqual([read.pending, read.job.under], ["work_approval", after]);
  }
});

test("in the dashboard a raise says that waiting tasks still ask, and an approval after it starts the work", async t => {
  const f = workspace(t);
  const [first, second] = [await f.accepted({ work: "push" }), await f.accepted({ work: "push" })];
  const set = (agentId: string, tier: string) => f.submit({ kind: "tier", agentId, tier, confirmed: true, policyVersion: f.policy() });
  const limit = (tier: string | null) => f.submit({ kind: "route", from: "orchestrator", to: "builder", tier, policyVersion: f.policy() });
  const still = "A task that waits for your approval, or needed it when it was sent, still asks.";
  assert.equal(confirmed(await set(f.lead, "C")).summary, `The agent now works at tier C. ${still} Earlier approvals must be given again.`);
  confirmed(await set(f.builder, "C"));
  assert.equal(confirmed(await set(f.builder, "B")).summary, "The agent now works at tier B. Earlier approvals must be given again.");
  confirmed(await set(f.builder, "C"));
  assert.equal(confirmed(await limit("B")).summary, "The role communication limit from orchestrator to builder is tier B now.");
  assert.equal(confirmed(await limit("C")).summary, `The role communication limit from orchestrator to builder is tier C now. ${still}`);
  assert.equal(confirmed(await limit("C")).summary, "The role communication limit from orchestrator to builder is tier C now.");
  // A limit of tier C holds nothing back, so taking it away raises nothing.
  assert.equal(confirmed(await limit(null)).summary, "There is no role communication limit from orchestrator to builder now.");
  confirmed(await limit("B"));
  assert.equal(confirmed(await limit(null)).summary, `There is no role communication limit from orchestrator to builder now. ${still}`);

  assert.throws(() => f.agent(keys.builder, "start", first), /approval_required/);
  confirmed(await f.act("decide", first, { approvalId: approvalId(first, f.version(first)), approved: true, note: evidence, policyVersion: f.policy() }));
  assert.equal(f.agent(keys.builder, "start", first).execute, true);

  // The builder is replaced by one at tier C. Its task moves and still asks.
  confirmed(await set(f.spare, "C"));
  confirmed(await f.submit({ kind: "replace", agentId: f.builder, replacementId: f.spare, evidence,
    tasks: [{ taskId: second, taskVersion: f.version(second) }], policyVersion: f.policy() }));
  f.agent(keys.spare, "acknowledge", second);
  assert.equal(f.read(second).pending, "work_approval");
  assert.throws(() => f.agent(keys.spare, "start", second), /approval_required/);
  // A new task follows the new tiers.
  const fresh = await f.create({ work: "push" });
  confirmed(await f.act("deliver", fresh));
  f.agent(keys.spare, "accept", fresh);
  assert.equal(f.agent(keys.spare, "start", fresh).execute, true);
});

test("in the dashboard a push sent after the builder's working session ended asks the next one at tier C", async t => {
  const { sessions } = sessionDouble(() => f.db, { again: keys.builder });
  const f = workspace(t, { sessions });
  const act = async (body: object) => confirmed(await f.submit({ ...body, policyVersion: f.policy() }));
  for (const agentId of [f.lead, f.builder]) await act({ kind: "tier", agentId, tier: "C", confirmed: true });
  f.advance(7_000_000);
  await act({ kind: "session", agentId: f.lead, durationMs: 7_200_000, confirmed: false });
  f.advance(300_000);
  const id = await f.create({ work: "push" });
  confirmed(await f.act("deliver", id));
  await act({ kind: "grant", clientId: "again", name: "Again", role: "builder", tier: "C", confirmed: true, durationMs: 7_200_000 });
  f.agent(keys.builder, "accept", id);
  assert.equal(f.read(id).pending, "work_approval");
  assert.throws(() => f.agent(keys.builder, "start", id), /approval_required/);
  confirmed(await f.act("decide", id, { approvalId: approvalId(id, f.version(id)), approved: true, note: evidence, policyVersion: f.policy() }));
  assert.equal(f.agent(keys.builder, "start", id).execute, true);
});

test("a builder replaced after its tier was lowered leaves an open question open", async t => {
  const f = workspace(t);
  const set = async (agentId: string, tier: string) =>
    confirmed(await f.submit({ kind: "tier", agentId, tier, confirmed: true, policyVersion: f.policy() }));
  for (const agent of [f.lead, f.builder, f.spare]) await set(agent, "C");
  const id = await f.accepted({ work: "push" });
  await set(f.builder, "B");
  const old = approvalId(id, f.version(id));
  await f.submit({ kind: "replace", agentId: f.builder, replacementId: f.spare, evidence,
    tasks: [{ taskId: id, taskVersion: f.version(id) }], policyVersion: f.policy() }).then(confirmed);
  f.agent(keys.spare, "acknowledge", id);
  assert.throws(() => f.agent(keys.spare, "start", id), /approval_required/);
  // The request from before does not answer this one.
  const reply = await f.act("decide", id, { approvalId: old, approved: true, note: evidence, policyVersion: f.policy() });
  refused(reply, "unknown_target");
  assert.throws(() => f.agent(keys.spare, "start", id), /approval_required/);
});

test("the view carries the stored tiers of open tasks, the request shows the stricter one, and the history tells it", t => {
  const s = studio(t);
  s.accepted("first", "push");
  const look = () => { s.state.invalidate(); return s.state.snapshot(); };
  // While the tiers of today ask as well, the stored ones are there already.
  assert.deepEqual(taskOf(look(), "first").under, { assign: "B", work: "B" });
  for (const session of [s.origin, s.builder]) s.operator({ op: "tier", session, tier: "C" });
  s.accepted("second", "deploy");
  s.accepted("third", "push");
  let view = look();
  // Between the same two sessions, and each with its own tier.
  assert.deepEqual(view.approvals.map(item => [item.taskId, item.tier]), [["first", "B"], ["second", "C"]]);
  assert.deepEqual(taskOf(view, "third").under, { assign: "C", work: "C" });
  s.operator({ op: "tier", session: s.builder, tier: "B" });
  s.operator({ op: "tier", session: s.builder, tier: "C" });
  view = look();
  assert.deepEqual([taskOf(view, "third").under, taskOf(view, "third").version, taskOf(view, "third").pending], [{ assign: "C", work: "B" }, 4, "work_approval"]);
  assert.deepEqual(view.approvals.map(item => [item.taskId, item.tier, item.taskVersion]), [["first", "B", 3], ["second", "B", 4], ["third", "B", 4]]);
  const [kept] = s.state.history({ taskId: "third", limit: 1 }).entries;
  assert.deepEqual([kept!.action, kept!.actor, kept!.summary, kept!.evidence],
    ["keep", "operator", "The question about “third” stays open. Its push work still needs your approval before it starts.", null]);
  s.act(lead, "cancel", "third", 4);
  assert.equal(taskOf(look(), "third").under, null);
});

test("the request for a result check shows the stricter tier too, also after a working session ended", t => {
  const s = studio(t);
  const look = () => { s.state.invalidate(); return s.state.snapshot(); };
  s.accepted("site", "deploy");
  for (const session of [s.origin, s.builder]) s.operator({ op: "tier", session, tier: "C" });
  s.act("", "approve", "site", 3, { evidence });
  s.act(builder, "start", "site", 4);
  s.act(builder, "report", "site", 5, { evidence });
  assert.deepEqual(look().approvals.map(item => [item.kind, item.tier]), [["human_check", "B"]]);
  s.advance(8 * 3_600_000);
  const view = look();
  assert.deepEqual(view.agents.map(agent => agent.state === "expired" || agent.state === "offline"), view.agents.map(() => true));
  assert.deepEqual(view.approvals.map(item => [item.kind, item.tier]), [["human_check", "B"]]);
});
