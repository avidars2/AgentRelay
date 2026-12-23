import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message, TaskView, WorkspaceView } from "../dashboard/src/contracts.js";
import { limits } from "../dashboard/src/live/contracts/wire.js";
import { fit, viewBytes } from "../src/dashboard/state/fit.js";
import { keys, message, start, world } from "./ar4-state-fixture.js";

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const wide = (count: number) => "界".repeat(count);

const row = (id: string, phase: TaskView["phase"], changedAt: number) =>
  ({ id, phase, changedAt, instruction: wide(40) }) as TaskView;
const view = (tasks: TaskView[], messages: Message[]) => ({
  id: "w", version: 1, tasks, messages, omitted: { tasks: 4, messages: 6 }
}) as WorkspaceView;

test("a view over the byte budget loses its oldest closed tasks, then its oldest messages", () => {
  const full = view([
    row("open-old", "accepted", 1), row("closed-new", "completed", 9), row("closed-old", "failed", 2),
    row("open-new", "running", 8), row("closed-mid", "cancelled", 5)
  ], [message("m-new", 7, wide(40)), message("m-old", 3, wide(40)), message("m-mid", 5, wide(40))]);
  const shown = (budget: number) => {
    const fitted = fit(full, budget);
    return [fitted.tasks.map(task => task.id).join(), fitted.messages.map(item => item.id).join(),
      fitted.omitted.tasks, fitted.omitted.messages];
  };
  const size = bytes(full);
  // A row and the comma that joins it to the next one.
  const cost = (...rows: unknown[]) => rows.reduce<number>((sum, item) => sum + bytes(item) + 1, 0);
  const [, closedNew, closedOld, , closedMid] = full.tasks;
  // Within the budget the same view comes back.
  assert.equal(fit(full, size), full);
  assert.deepEqual(shown(size - 1), ["open-old,closed-new,open-new,closed-mid", "m-new,m-old,m-mid", 5, 6]);
  assert.deepEqual(shown(size - cost(closedOld) - 1), ["open-old,closed-new,open-new", "m-new,m-old,m-mid", 6, 6]);
  const allClosed = cost(closedOld, closedMid, closedNew);
  assert.deepEqual(shown(size - allClosed), ["open-old,open-new", "m-new,m-old,m-mid", 7, 6]);
  assert.deepEqual(shown(size - allClosed - 1), ["open-old,open-new", "m-new,m-mid", 7, 7]);
  // Open tasks stay, even when they alone are too much.
  assert.deepEqual(shown(10), ["open-old,open-new", "", 7, 9]);
  // Whenever leaving rows out is enough, the result is within the budget.
  const least = bytes(fit(full, 10));
  for (let budget = size; budget >= least; budget -= 7) {
    assert.ok(bytes(fit(full, budget)) <= budget, `budget ${budget}`);
  }
  assert.equal(full.tasks.length, 5);
});

test("full-length multi-byte text at the row limits still fits one frame", t => {
  const s = world(t);
  s.grant(keys.issuer, "orchestrator");
  const text = wide(240);
  for (let index = 0; index < limits.closedTasks + limits.openTasks; index++) {
    s.advance(10);
    const id = "task" + index;
    s.create(id, "edit", { instruction: text });
    if (index < limits.closedTasks) {
      s.act("", "fail", id, 1, { evidence: text });
      continue;
    }
    // An open task with a full instruction, a full note and a full alternative.
    s.act(keys.issuer, "block", id, 1, { evidence: text });
    s.act("", "resolve", id, 2, { evidence: text });
    s.act(keys.issuer, "correct", id, 3, { instruction: wide(239) + "一" });
    s.act(keys.issuer, "correct", id, 3, { instruction: wide(239) + "二" });
  }
  const frame = () => bytes({ type: "snapshot", protocol: 1, now: s.clock(), view: s.state.snapshot() });
  const say = (count: number, length: number) => {
    s.messages.rows = Array.from({ length: count }, (_, index) => ({
      ...message("m" + index, start + index, wide(length)),
      deliveries: [{ agent: "builder", state: "queued" as const, reason: wide(60) }]
    }));
    s.messages.changed();
    return s.state.snapshot();
  };
  const closed = () => s.state.snapshot().tasks.filter(task => task.phase === "failed").map(task => task.id);
  const open = () => s.state.snapshot().tasks.filter(task => task.hold === "conflict").length;
  const names = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => "task" + (from + index));
  const everything = [limits.closedTasks, limits.openTasks, { tasks: 0, messages: 0 }];

  // The tasks alone fit, with every row.
  assert.deepEqual([closed().length, open(), s.state.snapshot().omitted], everything);
  const tasksOnly = frame();

  // A hundred messages of full length would pass one frame by far.
  let view = say(limits.messages, 1_600);
  const unfitted = tasksOnly + bytes(s.messages.rows) - 2;
  assert.ok(unfitted > limits.frameBytes, `${unfitted} bytes fit anyway`);
  assert.ok(frame() <= limits.frameBytes, `${frame()} bytes`);
  assert.ok(bytes(view) <= viewBytes);
  // Every closed task left first, then the oldest messages. No open task left.
  assert.deepEqual([closed(), open()], [[], limits.openTasks]);
  const left = limits.messages - view.messages.length;
  assert.ok(left > 0 && left < limits.messages, `${left} messages left out`);
  assert.deepEqual(view.messages.map(item => item.id), names(left, limits.messages).map(id => id.replace("task", "m")));
  assert.deepEqual(view.omitted, { tasks: limits.closedTasks, messages: left });

  // With less text only the oldest closed tasks leave. Every message stays.
  view = say(limits.messages, 1_250);
  assert.ok(frame() <= limits.frameBytes, `${frame()} bytes`);
  const kept = closed();
  assert.ok(kept.length > 0 && kept.length < limits.closedTasks, `${kept.length} closed tasks kept`);
  assert.deepEqual(kept, names(limits.closedTasks - kept.length, limits.closedTasks));
  assert.deepEqual([open(), view.messages.length, view.omitted],
    [limits.openTasks, limits.messages, { tasks: limits.closedTasks - kept.length, messages: 0 }]);

  // Short messages bring every row back.
  say(3, 10);
  assert.deepEqual([closed().length, open(), s.state.snapshot().omitted], everything);
  t.diagnostic(`tasks only ${tasksOnly} bytes, unfitted ${unfitted} bytes, ${left} messages and ` +
    `${limits.closedTasks - kept.length} closed tasks left out in turn`);
});
