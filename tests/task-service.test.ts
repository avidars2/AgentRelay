import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { join } from "node:path";
import { disposable } from "./helpers.js";
import { TaskService } from "../src/task-service.js";

const issuer = "a".repeat(32);
const builder = "b".repeat(32);
const alternate = "c".repeat(32);
const reviewer = "d".repeat(32);
const evidence = "verified-local-log";
const receipt = { evidence };

function fixture(t: TestContext) {
  const path = join(disposable(t), "tasks.sqlite");
  let db = new DatabaseSync(path);
  let now = 500;
  let service = new TaskService(db, () => now);
  t.after(() => db.close());
  const operator = (input: unknown) => service.operator(input);
  const grant = (fingerprint: string, role = "builder") =>
    String(operator({ op: "grant", fingerprint, role }).session);
  const originId = grant(issuer, "orchestrator");
  const builderId = grant(builder);
  grant(reviewer, "reviewer");
  let counter = 0;

  function call(key: string, op: string, version: number, extra = {}, id = "job") {
    const command = { op, version, id, opId: "op" + ++counter, ...extra };
    return key ? service.request(key, command) : operator(command);
  }

  function create(work: string, extra = {}, id = "job") {
    return service.request(issuer, {
      op: "create", id, work, instruction: "Prepare revision A",
      opId: "new-" + id, ...extra
    });
  }

  function prepare(work = "edit", extra = {}, id = "job") {
    create(work, extra, id);
    call(issuer, "deliver", 1, {}, id);
    call(builder, "accept", 2, {}, id);
  }

  return {
    operator, call, grant, create, prepare, originId, builderId,
    read: (id = "job") => operator({ op: "read", id }),
    request: (key: string, input: unknown) => service.request(key, input),
    advance: () => { now += 2000; },
    restart() {
      db.close();
      db = new DatabaseSync(path);
      service = new TaskService(db, () => now);
      return service.recover();
    }
  };
}

test("only the operator grants authority and freeze survives restart", t => {
  const f = fixture(t);
  f.prepare();
  for (const op of ["approve", "tier", "grant", "revoke", "freeze", "handoff"]) {
    assert.throws(() => f.request(builder, { op }), /invalid/);
  }
  assert.throws(() => f.call(builder, "start", 3, { session: f.builderId }), /invalid/);
  assert.throws(() => f.request(reviewer, { op: "read", id: "job" }), /forbidden/);
  f.operator({ op: "freeze", enabled: true });
  f.restart();
  assert.throws(() => f.call(builder, "start", 3), /frozen/);
  f.operator({ op: "freeze", enabled: false });
  assert.equal(f.call(builder, "start", 3).execute, true);
  f.operator({ op: "freeze", enabled: true });
  assert.equal(f.call(builder, "report", 4, receipt).phase, "verification");
  assert.throws(() => f.call(builder, "verify", 5, receipt), /forbidden/);
  assert.equal(f.call(issuer, "verify", 5, receipt).phase, "completed");
});

test("operator approvals bind to current policy and action", t => {
  const f = fixture(t);
  f.prepare("push");
  assert.throws(() => f.call(builder, "start", 3), /approval_required/);
  f.call("", "approve", 3, receipt);
  f.operator({ op: "tier", session: f.builderId, tier: "A" });
  assert.throws(() => f.call(builder, "start", 4), /approval_required/);
  f.call("", "approve", 4, receipt);
  assert.equal(f.call(builder, "start", 5).execute, true);
});

test("a directed rule narrows trusted grants and A needs assignment approval", t => {
  const f = fixture(t);
  f.operator({ op: "tier", session: f.originId, tier: "A" });
  f.create("push");
  assert.throws(() => f.call(issuer, "deliver", 1), /approval_required/);
  f.call("", "approve", 1, receipt);
  f.call(issuer, "deliver", 2);
  f.call(builder, "accept", 3);
  for (const session of [f.originId, f.builderId]) {
    f.operator({ op: "tier", session, tier: "C" });
  }
  const route = { op: "route", from: "orchestrator", to: "builder" };
  f.operator({ ...route, tier: "B" });
  assert.throws(() => f.call(builder, "start", 4), /approval_required/);
  f.operator({ ...route, tier: null });
  assert.throws(() => f.call(builder, "start", 4), /approval_required/);
  f.call("", "approve", 4, receipt);
  assert.equal(f.call(builder, "start", 5).execute, true);
  f.prepare("push", {}, "later");
  assert.equal(f.call(builder, "start", 3, {}, "later").execute, true);
});

test("only an approval may come without evidence, and never with a blank one", t => {
  const f = fixture(t);
  f.prepare("push");
  assert.throws(() => f.call("", "approve", 3, { evidence: " " }), /invalid/);
  assert.throws(() => f.call(builder, "approve", 3), /invalid/);
  assert.equal(f.call("", "approve", 3).phase, "accepted");
  assert.equal(f.call(builder, "start", 4).execute, true);
  f.call(builder, "report", 5, receipt);
  // Exactly this code. A command in the wrong state has another one.
  for (const op of ["verify", "block", "supersede"]) assert.throws(() => f.call("", op, 6), /^Error: invalid$/, op);

  // Each of these works as soon as it has evidence.
  const spare = f.grant(alternate), director = f.grant("e".repeat(32), "orchestrator");
  for (const [id, op, extra] of [["given", "handoff", { target: spare }], ["passed", "transferOrigin", { target: director }], ["settled", "reconcile", { outcome: "no_effect" }]] as const) {
    f.prepare("edit", {}, id);
    if (op === "reconcile") f.call(builder, "start", 3, {}, id);
    const { version } = f.read(id).job as { version: number };
    if (op === "reconcile") f.call("", "interrupt", version, {}, id);
    const at = version + Number(op === "reconcile");
    for (const none of [{}, { evidence: " " }]) assert.throws(() => f.call("", op, at, { ...extra, ...none }, id), /^Error: invalid$/, op);
    assert.equal((f.read(id).job as { version: number }).version, at);
    assert.equal(f.call("", op, at, { ...extra, ...receipt }, id).version, at + 1);
  }
});

test("merged revision requires a fresh owner acknowledgment and conflict resolution", t => {
  const f = fixture(t);
  f.prepare("build", { resources: ["laptop"] });
  f.call(issuer, "correct", 3, { instruction: "Use merge B containing A" });
  f.call(issuer, "correct", 3, { instruction: "Use merge C" });
  assert.throws(() => f.call(builder, "acknowledge", 5), /held/);
  f.call("", "correct", 5, { instruction: "Use merge B containing A" });
  f.call("", "resolve", 6, receipt);
  assert.throws(() => f.call(issuer, "correct", 7, { instruction: "A" }), /operator_priority/);
  assert.throws(() => f.call(builder, "start", 7), /invalid_transition/);
  f.call(builder, "acknowledge", 7);
  assert.equal(f.call(builder, "start", 8).revision, 3);
  assert.equal(f.call(builder, "report", 9, receipt).phase, "verification");
  assert.throws(() => f.call("", "verify", 10, receipt), /forbidden/);
  assert.equal(f.call(issuer, "verify", 10, receipt).phase, "completed");
});

test("restart, partial outcome and cancellation hold shared resources until evidence", t => {
  const f = fixture(t);
  f.prepare("build", { resources: ["laptop", "assets"] });
  f.prepare("build", { resources: ["laptop", "art"] }, "second");
  f.call(builder, "start", 3);
  assert.equal(f.restart(), 1);
  assert.equal(f.restart(), 0);
  f.call("", "reconcile", 5, { outcome: "partial", evidence });
  assert.throws(() => f.call("", "fail", 6, receipt), /reconciliation_required/);
  f.call(issuer, "cancel", 6);
  assert.throws(() => f.call(builder, "start", 3, {}, "second"), /resource_busy/);
  assert.deepEqual(f.read("second").held, []);
  assert.deepEqual(f.read().held, ["assets", "laptop"]);
  f.call("", "reconcile", 7, { outcome: "stopped", evidence });
  assert.deepEqual(f.read().held, []);
  assert.equal(f.call(builder, "start", 3, {}, "second").execute, true);
});

test("overdue tasks stay owned and replacement requires a controlled handoff", t => {
  const f = fixture(t);
  f.prepare("edit", { timeoutMs: 1000 });
  f.advance();
  const target = f.grant(alternate);
  assert.match(JSON.stringify(f.operator({ op: "list" })), /"overdue":true/);
  f.operator({ op: "revoke", session: f.builderId });
  assert.throws(() => f.call(builder, "start", 3), /unpaired/);
  assert.throws(() => f.call(alternate, "start", 3), /forbidden/);
  f.call("", "handoff", 3, { target, evidence });
  assert.throws(() => f.call(alternate, "start", 4), /invalid_transition/);
  f.call(alternate, "acknowledge", 4);
  assert.equal(f.call(alternate, "start", 5).execute, true);
  assert.throws(() => f.call("", "handoff", 6, { target, evidence }));
});

test("prerequisites require verification and independent work requires another reviewer", t => {
  const f = fixture(t);
  f.prepare("security");
  f.prepare("edit", { requires: ["job"] }, "next");
  const startNext = () => f.call(builder, "start", 3, {}, "next");
  assert.throws(startNext, /prerequisite/);
  f.call(builder, "start", 3);
  f.call(builder, "report", 4, receipt);
  assert.throws(startNext, /prerequisite/);
  for (const actor of ["", issuer, builder]) {
    assert.throws(() => f.call(actor, "verify", 5, receipt), /forbidden/);
  }
  f.call(reviewer, "verify", 5, receipt);
  assert.equal(startNext().execute, true);
});

test("a lost start response cannot reauthorize execution after restart", t => {
  const f = fixture(t);
  f.prepare();
  const start = () => f.call(builder, "start", 3, { opId: "stable" });
  assert.equal(start().execute, true);
  f.restart();
  assert.equal(start().execute, false);
  assert.equal(start().duplicate, true);
  assert.throws(() => f.call(builder, "start", 5), /invalid_transition/);
  f.call("", "reconcile", 5, { outcome: "effect_observed", evidence });
  f.call(issuer, "verify", 6, receipt);
  assert.equal(start().execute, false);
});

test("a new primary receives pending work but cannot take a claim", t => {
  const f = fixture(t);
  f.prepare();
  f.create("edit", {}, "other");
  f.call(issuer, "deliver", 1, {}, "other");
  const session = f.grant(alternate);
  assert.throws(() => f.call(alternate, "accept", 2, {}, "other"), /forbidden/);
  f.operator({ op: "primary", session });
  assert.throws(() => f.call(builder, "accept", 2, {}, "other"), /forbidden/);
  assert.equal(f.call(alternate, "accept", 2, {}, "other").phase, "accepted");
  assert.throws(() => f.call(alternate, "start", 3), /forbidden/);
  assert.equal(f.call(builder, "start", 3).execute, true);
});

test("re-enrolling a builder as reviewer cannot authorize self-review", t => {
  const f = fixture(t);
  f.prepare("security");
  f.call(builder, "start", 3);
  f.call(builder, "report", 4, receipt);
  f.operator({ op: "revoke", session: f.builderId });
  f.grant(builder, "reviewer");
  assert.throws(() => f.call(builder, "verify", 5, receipt), /forbidden/);
  assert.equal(f.call(reviewer, "verify", 5, receipt).phase, "completed");
});

test("three active attempts consume capacity even through restart", t => {
  const f = fixture(t);
  for (const id of ["one", "two", "three", "four"]) f.prepare("edit", {}, id);
  for (const id of ["one", "two", "three"]) f.call(builder, "start", 3, {}, id);
  assert.equal(f.restart(), 3);
  assert.throws(() => f.call(builder, "start", 3, {}, "four"), /capacity/);
  f.call("", "reconcile", 5, { outcome: "no_effect", evidence }, "one");
  assert.equal(f.call(builder, "start", 3, {}, "four").execute, true);
});

test("approval prompts follow directed policy and transferred origin", t => {
  const f = fixture(t);
  f.operator({ op: "route", from: "orchestrator", to: "builder", tier: "A" });
  f.create("deploy");
  assert.equal(f.read().pending, "assignment_approval");
  assert.throws(() => f.call(issuer, "deliver", 1), /approval_required/);
  f.call("", "approve", 1, receipt);
  f.call(issuer, "deliver", 2);
  f.call(builder, "accept", 3);
  assert.equal(f.read().pending, "work_approval");
  f.call("", "approve", 4, receipt);
  f.operator({ op: "revoke", session: f.originId });
  assert.equal(f.read().pending, "inactive_grant");
  const target = f.grant(alternate, "orchestrator");
  f.call("", "transferOrigin", 5, { target, evidence });
  assert.throws(() => f.call(builder, "start", 6), /approval_required/);
  f.call("", "approve", 6, receipt);
  f.call(builder, "start", 7);
  f.call(builder, "report", 8, receipt);
  assert.equal(f.read().pending, "human_check");
  assert.throws(() => f.call(alternate, "verify", 9, receipt), /forbidden/);
  assert.equal(f.call("", "verify", 9, receipt).phase, "completed");
});

test("paging unseen tasks never returns a hidden task name", t => {
  const f = fixture(t);
  for (let i = 0; i < 9; i++) f.create("documentation", {}, "hidden" + i);
  const page = f.request(reviewer, { op: "list" });
  assert.deepEqual(page.tasks, []);
  assert.equal(typeof page.after, "number");
  assert.equal(f.request(reviewer, { op: "list", after: page.after }).after, null);
});

test("a former origin cannot review its own security change after transfer", t => {
  const f = fixture(t);
  f.prepare("security");
  f.call(builder, "start", 3);
  f.call(builder, "report", 4, receipt);
  const target = f.grant(alternate, "orchestrator");
  f.call("", "transferOrigin", 5, { target, evidence });
  f.operator({ op: "revoke", session: f.originId });
  f.grant(issuer, "reviewer");
  assert.throws(() => f.call(issuer, "verify", 6, receipt), /forbidden/);
  assert.equal(f.call(reviewer, "verify", 6, receipt).phase, "completed");
});

test("a blocked build and a late correction retain the original lock", t => {
  const f = fixture(t);
  f.prepare("build", { resources: ["package"] });
  f.call(builder, "start", 3);
  f.call(builder, "block", 4, receipt);
  f.call(issuer, "correct", 5, { instruction: "Package the merged change" });
  f.call("", "resolve", 6, receipt);
  assert.equal(f.restart(), 0);
  assert.deepEqual(f.read().held, ["package"]);
  assert.throws(() => f.call(builder, "acknowledge", 7), /invalid_transition/);
  f.call("", "reconcile", 7, { outcome: "no_effect", evidence });
  f.call(builder, "acknowledge", 8);
  assert.equal(f.call(builder, "start", 9).revision, 2);
  const history = f.operator({ op: "read", id: "job", version: 4 });
  assert.match(JSON.stringify(history.job), /Prepare revision A/);
});

test("approval cannot enable unconfigured paid or upload profiles", t => {
  const f = fixture(t);
  for (const id of ["spend", "upload"]) {
    f.prepare(id, {}, id);
    f.call("", "approve", 3, receipt, id);
    assert.throws(() => f.call(builder, "start", 4, {}, id), /profile_required/);
  }
});

test("partial reconciliation cannot silently clear a separate conflict", t => {
  const f = fixture(t);
  f.prepare("build", { resources: ["machine"] });
  f.call(builder, "start", 3);
  f.call(builder, "conflict", 4, receipt);
  f.call("", "reconcile", 5, { outcome: "partial", evidence });
  f.restart();
  f.call("", "reconcile", 6, { outcome: "no_effect", evidence });
  assert.throws(() => f.call(builder, "start", 7), /held/);
  f.call("", "resolve", 7, receipt);
  assert.equal(f.call(builder, "start", 8).execute, true);
});
