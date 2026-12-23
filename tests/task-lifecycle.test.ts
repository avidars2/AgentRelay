import { test } from "node:test";
import assert from "node:assert/strict";
import { createTask, transition, type Task } from "../src/task-lifecycle.js";

const owner = "mac";
const other = "laptop";
type Command = Parameters<typeof transition>[2];

function step(task: Task, action: Command) {
  return transition(task, task.version, action, task.changedAt + 1);
}

const delivered = step(createTask(1), { kind: "deliver" });
const accepted = step(delivered, { kind: "accept", session: owner });
const start = { kind: "start", session: owner } as const;
const running = step(accepted, start);
const report = { kind: "report", session: owner } as const;
const acknowledge = { kind: "acknowledge", session: owner } as const;
const noEffect = { kind: "reconcile", outcome: "no_effect" } as const;
const observed = { kind: "reconcile", outcome: "effect_observed" } as const;

test("delivery is not ownership and a second session cannot start or finish", () => {
  assert.equal(delivered.owner, null);
  assert.throws(() => step(delivered, start), /not_owner/);
  assert.throws(() => step(accepted, { kind: "accept", session: other }));
  assert.throws(() => step(accepted, { ...start, session: other }), /not_owner/);
  assert.throws(() => step(running, { ...report, session: other }), /not_owner/);
  assert.throws(() => step(running, start), /invalid_transition/);
  assert.throws(() => step(running, { kind: "verify" }));
  const pending = step(running, report);
  assert.equal(pending.phase, "verification");
  const completed = step(pending, { kind: "verify" });
  assert.equal(completed.phase, "completed");
  assert.throws(() => step(completed, { kind: "cancel" }), /terminal/);
});

test("correction to the merged revision invalidates pending delivery", () => {
  const updated = step(delivered, { kind: "correct" });
  assert.equal(updated.revision, 2);
  assert.equal(updated.owner, null);
  const accept = { kind: "accept", session: other } as const;
  assert.throws(() => step(updated, accept), /invalid_transition/);
  const newDelivery = step(updated, { kind: "deliver" });
  assert.throws(() => transition(newDelivery, delivered.version, accept, 10), /stale/);
  assert.equal(step(step(newDelivery, accept), { ...start, session: other }).activeRevision, 2);
});

test("corrections preserve the owner and require acknowledgment of the latest version", () => {
  const first = step(accepted, { kind: "correct" });
  const latest = step(first, { kind: "correct" });
  assert.throws(() => transition(latest, first.version, acknowledge, 20), /stale/);
  assert.throws(() => step(latest, { ...acknowledge, session: other }), /not_owner/);
  assert.throws(() => step(latest, start));
  const resumed = step(step(latest, acknowledge), start);
  assert.equal(resumed.activeRevision, 3);
  assert.equal(resumed.owner, owner);
});

test("late correction keeps the previous build reserved until reconciled", () => {
  const updated = step(running, { kind: "correct" });
  assert.equal(updated.activeRevision, 1);
  assert.equal(updated.revision, 2);
  assert.throws(() => step(updated, report));
  assert.throws(() => step(updated, acknowledge));
  assert.throws(() => step(updated, observed));
  const cleared = step(updated, noEffect);
  assert.throws(() => step(cleared, start));
  assert.equal(step(step(cleared, acknowledge), start).activeRevision, 2);
});

test("silence does not release ownership or permit a second execution", () => {
  const uncertain = transition(running, running.version, { kind: "interrupt" }, 999999);
  assert.equal(uncertain.owner, owner);
  assert.equal(uncertain.phase, "uncertain");
  assert.throws(() => step(uncertain, start));
  assert.throws(() => step(uncertain, { kind: "accept", session: other }));
  const recovered = step(uncertain, observed);
  assert.equal(recovered.phase, "verification");
  assert.throws(() => step(recovered, start));
  assert.equal(step(uncertain, noEffect).phase, "accepted");
});

test("cancel before execution is final and cancel during a build waits for evidence", () => {
  assert.equal(step(accepted, { kind: "cancel" }).phase, "cancelled");
  const stopping = step(running, { kind: "cancel" });
  assert.equal(stopping.phase, "cancelling");
  assert.equal(stopping.activeRevision, 1);
  assert.throws(() => step(stopping, start));
  assert.throws(() => step(stopping, { kind: "correct" }));
  assert.throws(() => step(stopping, observed));
  const cancelled = step(stopping, noEffect);
  assert.equal(cancelled.activeRevision, null);
  assert.throws(() => step(cancelled, start), /terminal/);
});
