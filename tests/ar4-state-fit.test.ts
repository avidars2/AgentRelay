import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message, TaskView, WorkspaceView } from "../dashboard/src/contracts.js";
import { limits } from "../dashboard/src/live/contracts/wire.js";
import { defaultRolePrompts, rolePromptBounds } from "../dashboard/src/shared/role-prompts.js";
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
  // Whenever leaving rows out is enough, the result is within the budget.
  const least = bytes({ ...full, tasks: full.tasks.filter(task => task.id.startsWith("open")), messages: [],
    omitted: { tasks: 7, messages: 9 } });
  for (let budget = size; budget >= least; budget--) {
    const fitted = fit(full, budget);
    assert.ok(bytes(fitted) <= budget, `budget ${budget}`);
    assert.doesNotMatch(JSON.stringify(fitted), /not shown/);
  }
  assert.deepEqual(shown(least), ["open-old,open-new", "", 7, 9]);
  assert.equal(full.tasks.length, 5);
});

test("the measured size counts, also when omitted gains digits and a last row has no comma", () => {
  const full = { ...view([row("open", "running", 1), row("c1", "failed", 2), row("c2", "failed", 3)],
    [message("m1", 1), message("m2", 2)]), omitted: { tasks: 8, messages: 99 } };
  const least = bytes({ ...full, tasks: full.tasks.slice(0, 1), messages: [], omitted: { tasks: 10, messages: 101 } });
  for (let budget = bytes(full); budget >= least; budget--) {
    assert.ok(bytes(fit(full, budget)) <= budget, `budget ${budget}`);
  }
});

test("text that no row can make room for is cut with a marker, and past that there is no view", () => {
  const long = "\u0001".repeat(300), pair = "😀".repeat(300);
  const open = (id: string, changedAt: number) => ({
    ...row(id, "running", changedAt), title: "Bake", instruction: long, alternative: pair, report: null,
    evidence: "short", repository: null, milestone: null, requires: ["x".repeat(48)], resources: ["y".repeat(48)]
  });
  const full = { ...view([open("one", 1), open("two", 2), row("closed", "failed", 1)], [message("m", 1)]),
    machines: [], clients: [], agents: [], approvals: [] } as WorkspaceView;
  const fitted = fit(full, 5_000);
  assert.ok(bytes(fitted) <= 5_000);
  assert.deepEqual([fitted.tasks.map(task => task.id), fitted.messages, fitted.omitted],
    [["one", "two"], [], { tasks: 5, messages: 7 }]);
  for (const task of fitted.tasks) {
    // What is kept and what the marker counts add up to the whole text.
    for (const [text, whole] of [[task.instruction, long], [task.alternative!, pair]] as const) {
      const [, kept, left] = /^(.*)… \[(\d+) more characters are not shown\]$/su.exec(text)!;
      assert.ok(kept!.length > 0 && whole.startsWith(kept!));
      assert.equal(kept!.length + Number(left), whole.length);
      assert.equal(Buffer.from(kept!).toString(), kept);
    }
    // Short text, ids and unknown values stay as they are.
    assert.deepEqual([task.title, task.evidence, task.report, task.requires, task.resources],
      ["Bake", "short", null, ["x".repeat(48)], ["y".repeat(48)]]);
  }
  assert.equal(full.tasks[0]!.instruction, long);
  assert.throws(() => fit(full, 500), /too large for one view/);
});

test("a view fits one frame at the row limits with text that JSON writes as six bytes", t => {
  for (const unit of ["\u0001", "\ud800"]) {
    const s = world(t);
    s.grant(keys.issuer, "orchestrator");
    const text = unit.repeat(240);
    const name = (index: number) => ("t" + String(index).padStart(3, "0")).padEnd(48, "x");
    const resources = Array.from({ length: 8 }, (_, index) => ("r" + index).padEnd(48, "y"));
    for (let index = 0; index < limits.openTasks; index++) {
      s.advance(10);
      const id = name(index);
      s.create(id, "edit", { instruction: text, resources,
        requires: Array.from({ length: Math.min(8, index) }, (_, before) => name(before)) });
      s.act(keys.issuer, "block", id, 1, { evidence: text });
      s.act("", "resolve", id, 2, { evidence: text });
      s.act(keys.issuer, "correct", id, 3, { instruction: text.slice(1) + "y" });
      s.act(keys.issuer, "correct", id, 3, { instruction: text.slice(1) + "z" });
    }
    s.messages.rows = Array.from({ length: limits.messages }, (_, index) => message("m" + index, start, text));
    const shown = s.state.snapshot();
    const frame = bytes({ type: "snapshot", protocol: 1, now: s.clock(), view: shown });
    assert.ok(frame <= limits.frameBytes, `${frame} bytes`);
    assert.equal(shown.tasks.length, limits.openTasks);
    assert.deepEqual(shown.omitted, { tasks: 0, messages: limits.messages });
    assert.ok(shown.tasks.every(task => /\d+ more characters are not shown\]$/.test(task.instruction)));
    // Also with three role prompts of the most characters and bytes. They are never cut.
    const rolePrompts = { prompts: defaultRolePrompts().map(row => ({ ...row, prompt: wide(rolePromptBounds.prompt) })), bounds: rolePromptBounds };
    const prompted = fit({ ...shown, rolePrompts }, viewBytes);
    assert.deepEqual([prompted.tasks.length, prompted.rolePrompts], [limits.openTasks, rolePrompts]);
    // The store and the history keep the whole text.
    assert.equal(s.state.history({ taskId: name(0), search: "resolve" }).entries[0]!.evidence!.length, 240);
    t.diagnostic(`${JSON.stringify(unit)}: ${frame} bytes, ${bytes(prompted)} with the longest role prompts`);
  }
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

test("transfer questions and approved folders stay whole, and only the look at a folder gets short", () => {
  const place = (at: number) => ({ path: `/work/${at}/${wide(30)}`, given: null, outside: "place" as const, bytes: 1, modifiedAt: 1 });
  const question = (id: string) => ({ id, places: Array.from({ length: 50 }, (_, at) => place(at)), more: 7, reason: wide(200) });
  const files = { approvedFolders: Array.from({ length: 20 }, (_, at) => ({ id: `f${at}`, path: wide(100), users: { kind: "every" } })), folderLook: { id: "l", closed: Array(20).fill(wide(30)), moreClosed: 2 },
    transferQuestions: ["a", "b"].map(question) };
  const task = (id: string, phase: TaskView["phase"]) => ({ ...row(id, phase, 1), title: id, alternative: null, report: null, evidence: null, repository: null, milestone: null, requires: [], resources: [] }) as unknown as TaskView;
  const full = { ...view([task("open", "running"), task("closed", "failed")], [message("m", 1, wide(40))]), machines: [], clients: [], agents: [], approvals: [], ...files } as unknown as WorkspaceView;
  assert.equal(fit(full, bytes(full)), full);
  // The first thing that gives way is the list of closed places. He sees each file that he says yes to.
  const small = fit(full, bytes(full) - 1);
  assert.deepEqual([small.tasks.length, small.messages.length, small.omitted], [2, 1, full.omitted]);
  assert.deepEqual(small.transferQuestions!.map(item => [item.id, item.places.length, item.more, item.reason]), ["a", "b"].map(id => [id, 50, 7, wide(200)]));
  assert.deepEqual(small.transferQuestions, full.transferQuestions);
  assert.deepEqual([small.folderLook!.closed.length, small.folderLook!.moreClosed], [3, 19]);
  assert.deepEqual(small.approvedFolders, full.approvedFolders);
  // Then older rows leave as before, and no question does. Past that there is no view.
  const least = fit(full, bytes(small) - 1);
  assert.deepEqual([least.tasks.map(task => task.id), least.transferQuestions!.length], [["open"], 2]);
  assert.deepEqual(least.transferQuestions, full.transferQuestions);
  assert.throws(() => fit(full, 1_000), /too large/);
});

test("names of chats that left count in the size, go with their last row and are cut like other names", () => {
  const closed = { ...row("closed", "failed", 1), owner: "old", origin: "lead" };
  const open = { ...row("open", "running", 2), owner: "lead", origin: "lead" };
  const full = { ...view([closed, open], [message("m", 3)]),
    past: [{ id: "old", name: wide(60) }, { id: "lead", name: "Lead" }] } as WorkspaceView;
  assert.equal(fit(full, bytes(full)), full);
  const fitted = fit(full, bytes(full) - 1);
  assert.deepEqual([fitted.tasks.map(task => task.id), fitted.past], [["open"], [{ id: "lead", name: "Lead" }]]);
  // A chat that only a transfer, a question, the limit or a folder names keeps its name when rows go.
  const rest = { transfers: [{ from: { chat: "sent", machine: "a" }, to: { chat: "got", machine: "b" } }], transferQuestions: [{ from: "asks", to: "got", askedBy: null }],
    transferLimit: { stopped: [{ from: "late", to: null }] }, approvedFolders: [{ users: { kind: "named", roles: [], agents: ["user"] } }] };
  const names = ["sent", "got", "asks", "late", "user"], more = { ...full, ...rest, past: [...full.past!, ...names.map(id => ({ id, name: id }))] } as unknown as WorkspaceView;
  assert.deepEqual(fit(more, bytes(more) - 1).past!.map(({ id }) => id), ["lead", ...names]);
  const long = { ...full, machines: [], clients: [], agents: [], approvals: [], tasks: [], messages: [] as Message[],
    past: Array.from({ length: 4 }, (_, index) => ({ id: "o" + index, name: "n".repeat(2_000) })) };
  const task = { ...row("open", "running", 2), title: "Bake", alternative: null, report: null, evidence: null, repository: null, milestone: null };
  const cut = fit({ ...long, tasks: long.past.map(({ id }, index) => ({ ...task, id: "t" + index, owner: id, origin: id })) } as WorkspaceView, 7_000);
  assert.ok(bytes(cut) <= 7_000);
  assert.deepEqual([cut.past!.length, cut.past!.every(({ name }) => /more characters are not shown\]$/.test(name))], [4, true]);
});
