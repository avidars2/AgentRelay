import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { approvalId, createActionProvider } from "../src/dashboard/actions/index.js";
import { TaskService } from "../src/task-service.js";

// Counted like tests/task-cost.test.ts: every statement that runs, with
// BEGIN and COMMIT. The same four sessions and one open task each time.
test("SQL statements per operator action, including receipt, audit and transaction", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const exec = t.mock.method(db, "exec");
  let statements = 0;
  const prepare = db.prepare.bind(db);
  t.mock.method(db, "prepare", (sql: string) => {
    const statement = prepare(sql);
    for (const method of ["get", "all", "run"] as const) {
      const original = statement[method].bind(statement);
      t.mock.method(statement, method, (...args: string[]) => {
        statements++;
        return original(...args);
      });
    }
    return statement;
  });

  const tasks = new TaskService(db, () => 1_000);
  let rebuilt = 0;
  const actions = createActionProvider({ db, tasks, invalidate: () => { rebuilt++; }, viewVersion: () => rebuilt });
  const grant = (letter: string, role: string, tier = "B") =>
    String(tasks.operator({ op: "grant", fingerprint: letter.repeat(32), role, tier }).session);
  grant("a", "orchestrator", "A");
  const builder = grant("b", "builder");
  const spare = grant("c", "builder");
  grant("d", "reviewer");
  const policy = () => Number(tasks.operator({ op: "status" }).version);

  const totals: Record<string, number> = {};
  let counter = 0;
  async function measure(name: string, body: object, operationId = `op-${++counter}`) {
    const intent = { operationId, expectedVersion: 1, ...body };
    statements = 0;
    exec.mock.resetCalls();
    const outcome = await actions.submit(intent);
    assert.equal(outcome.status, "confirmed", JSON.stringify(outcome));
    totals[name] = statements + exec.mock.callCount();
    return operationId;
  }

  await measure("create", { kind: "create", task: { title: "Sample", instruction: "Sample", work: "edit",
    repository: null, milestone: null, priority: null, requires: [], resources: ["file"] } });
  const id = String(actions.audit(null, 1)[0]!.target);
  await measure("decide", { kind: "decide", taskId: id, taskVersion: 1, approvalId: approvalId(id, 1),
    approved: true, note: "checked", policyVersion: policy() });
  await measure("deliver", { kind: "deliver", taskId: id, taskVersion: 2 });
  await measure("tier", { kind: "tier", agentId: builder, tier: "A", confirmed: false, policyVersion: policy() });
  await measure("primary", { kind: "role", agentId: spare, role: "builder", primary: true, policyVersion: policy() });
  const frozen = { kind: "freeze", enabled: true, policyVersion: policy() };
  const operationId = await measure("freeze on", frozen);
  await measure("replay", frozen, operationId);
  await measure("freeze off", { kind: "freeze", enabled: false, policyVersion: policy() });

  await measure("revoke", { kind: "revoke", agentId: builder, policyVersion: 1 });

  // The task service alone needs 5 for freeze, 9 for tier or primary and 11 for
  // create. A change of tiers looks for the questions that stay open: the tasks,
  // then who sent and has each, then one insert for each question that would have ended. An action adds its receipt lookup, one row that is both receipt
  // and audit record, and a policy check where staleness applies. Primary
  // also reads who held the role. Revoke looks
  // for running work once, then needs three statements for each such task. Decide reads the task first to find its gate.
  assert.deepEqual(totals, {
    create: 13, decide: 17, deliver: 17, tier: 12, primary: 13, "freeze on": 8, replay: 1, "freeze off": 8, revoke: 11
  });
  assert.equal(rebuilt, 8);
});
