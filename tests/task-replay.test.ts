import { test } from "node:test";
import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { TaskService } from "../src/task-service.js";

test("lost receipts, expiry and fresh grants cannot repeat a start", async (t) => {
  const db = new DatabaseSync(":memory:");
  let now = 1000;
  const clock = () => now;
  const service = new TaskService(db, clock);

  t.after(() => db.close());

  const orchestratorFp = "a".repeat(32);
  const builderFp = "b".repeat(32);

  service.operator({
    op: "grant",
    fingerprint: orchestratorFp,
    role: "orchestrator",
    ttlMs: 1000,
  });

  const builderGrant = service.operator({
    op: "grant",
    fingerprint: builderFp,
    role: "builder",
    ttlMs: 1000,
  });
  const builderSession = builderGrant.session as string;

  const createRes = service.request(orchestratorFp, {
    op: "create",
    id: "job",
    opId: "new",
    instruction: "demo",
    work: "edit",
  });
  assert.equal(createRes.phase, "created");

  const deliverRes = service.request(orchestratorFp, {
    op: "deliver",
    id: "job",
    opId: "send",
    version: 1,
  });
  assert.equal(deliverRes.phase, "delivered");

  const acceptRes = service.request(builderFp, {
    op: "accept",
    id: "job",
    opId: "accept",
    version: 2,
  });
  assert.equal(acceptRes.phase, "accepted");

  const startRes = service.request(builderFp, {
    op: "start",
    id: "job",
    opId: "start",
    version: 3,
  });
  assert.equal(startRes.execute, true);
  assert.equal(startRes.duplicate, false);

  const duplicateStartRes = service.request(builderFp, {
    op: "start",
    id: "job",
    opId: "start",
    version: 3,
  });
  assert.equal(duplicateStartRes.execute, false);
  assert.equal(duplicateStartRes.duplicate, true);

  assert.throws(
    () =>
      service.request(builderFp, {
        op: "cancel",
        id: "job",
        opId: "start",
        version: 3,
      }),
    /op_conflict/
  );

  now = 2001;

  assert.throws(
    () =>
      service.request(builderFp, {
        op: "start",
        id: "job",
        opId: "start",
        version: 3,
      }),
    /unpaired/
  );

  const freshBuilderGrant = service.operator({
    op: "grant",
    fingerprint: builderFp,
    role: "builder",
    ttlMs: 1000,
  });
  assert.notEqual(freshBuilderGrant.session, builderSession);

  assert.throws(
    () =>
      service.request(builderFp, {
        op: "report",
        id: "job",
        opId: "report",
        version: 4,
        evidence: "proof",
      }),
    /forbidden/
  );
});
