import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { TaskService } from "../src/task-service.js";

test("local edit SQL statement budget, including transaction boundaries", t => {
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

  const service = new TaskService(db);
  const issuer = "a".repeat(32);
  const builder = "b".repeat(32);
  service.operator({ op: "grant", fingerprint: issuer, role: "orchestrator" });
  service.operator({ op: "grant", fingerprint: builder, role: "builder" });
  const totals: number[] = [];
  function measure(actor: string, op: string, fields: object) {
    statements = 0;
    exec.mock.resetCalls();
    service.request(actor, { op, id: "sample", opId: op, ...fields });
    totals.push(statements + exec.mock.callCount());
  }
  measure(issuer, "create", { instruction: "Sample", work: "edit", resources: ["file"] });
  measure(issuer, "deliver", { version: 1 });
  measure(builder, "accept", { version: 2 });
  measure(builder, "start", { version: 3 });
  measure(builder, "start", { version: 3 });
  measure(builder, "report", { version: 4, evidence: "revision" });
  measure(issuer, "verify", { version: 5, evidence: "checked" });
  assert.deepEqual(totals, [11, 16, 17, 15, 4, 9, 10]);
});
