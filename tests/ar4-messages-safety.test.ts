// What must never happen to a text: sent twice, sent without end, sent late, or
// withdrawn by somebody without the authority. Asserted on the stored rows.
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import type { Outcome } from "../dashboard/src/contracts.js";
import { maxHoldMs, MessageRefused, type Posted } from "../src/dashboard/messages/index.js";
import { intent, setup } from "./ar4-messages-doubles.js";

const frozen = "Everything is frozen. It is sent after you resume.";
const offline = { state: "deferred" as const, reason: "The machine is not connected." };
const refused = (code: string) => (error: unknown) => error instanceof MessageRefused && error.code === code;
const agent = (id: string) => ({ kind: "agent" as const, id });
let posts = 0;
const from = (sender: string, to: string, text: string, extra: Partial<Posted> = {}): Posted =>
  ({ operationId: `safety-${++posts}`, sender, kind: "message", to: agent(to), text, taskId: null, replyTo: null,
    ackRequested: false, ...extra });
const rows = (db: DatabaseSync) => db.prepare(`SELECT message, agent, state, reason FROM dash_deliveries
  ORDER BY message, position`).all().map(row => [row.message, row.agent, row.state, row.reason]);

test("resuming inside a transaction is refused, so a rollback can never send a text twice", async t => {
  const f = setup(t, { frozen: true });
  await f.provider.send(intent("sable", "Held."), ["sable"]);
  f.db.exec("BEGIN");
  assert.throws(() => f.provider.freeze(false), /outside a database transaction/);
  f.db.exec("ROLLBACK");
  assert.equal(f.taken.length, 0);
  assert.deepEqual(f.freezes, [true]);
  assert.deepEqual(rows(f.db), [[1, "sable", "queued", frozen]]);
  f.emit({ type: "route", agent: "sable" });
  assert.equal(f.taken.length, 0);

  f.provider.freeze(false);
  f.emit({ type: "route", agent: "sable" });
  assert.equal(f.taken.length, 1);
  assert.equal(rows(f.db)[0]![2], "sent");

  // Freezing only stops, so it always works. After a rollback nothing leaves.
  f.db.exec("BEGIN");
  f.provider.freeze(true);
  f.db.exec("ROLLBACK");
  await f.provider.send(intent("flint", "After the rollback."), ["flint"]);
  assert.equal(f.taken.length, 1);
});

test("answers between two agents end: an answer to an answer is recorded and never sent on", async t => {
  const f = setup(t, { orchestrator: "wren" });
  f.provider.post(from("iris", "sable", "Is the page ready?"), ["sable"]);
  // Every text that leaves is answered, also the copies for the orchestrator.
  const answered = new Set<string>();
  for (let round = 0; round < 30; round++) {
    const next = f.taken.find(item => item.request && !answered.has(item.request));
    if (!next) break;
    answered.add(next.request!);
    f.emit({ type: "outcome", request: next.request!, state: "delivered", reply: `Answer ${answered.size}.` });
  }
  const recorded = "Recorded only. An answer to an answer is not sent on.";
  assert.equal(f.taken.length, answered.size);
  assert.ok(answered.size < 10, `${answered.size} turns`);
  const deep = f.db.prepare(`SELECT d.state, d.reason FROM dash_deliveries d JOIN dash_messages m ON m.seq = d.message
    JOIN dash_messages first ON first.seq = m.reply_to WHERE first.reply_to IS NOT NULL`).all();
  assert.ok(deep.length > 0);
  assert.ok(deep.every(row => row.state === "withdrawn" && row.reason === recorded));
  // Every answer is kept and none is waiting for a later drain.
  assert.equal(f.provider.count(), 1 + answered.size);
  for (const name of ["iris", "sable", "wren"]) f.emit({ type: "route", agent: name });
  assert.equal(f.taken.length, answered.size);
  assert.ok(f.provider.history({}).entries.every(entry => !entry.important));
});

test("a correction replaces only text of lower authority or of its own sender", async t => {
  const f = setup(t, { orchestrator: "iris" });
  for (const name of ["flint", "moss", "iris"]) f.plan(name, offline);
  const task = { taskId: "canyon" };
  const waiting = () => f.db.prepare(`SELECT m.body FROM dash_deliveries d JOIN dash_messages m ON m.seq = d.message
    WHERE d.state = 'queued' AND d.copy = 0 ORDER BY m.seq`).all().map(row => row.body);
  await f.provider.send(intent("flint", "Operator to Flint.", task), ["flint"]);
  await f.provider.send(intent("moss", "Operator to Moss.", task), ["moss"]);
  f.provider.post(from("rowan", "flint", "Rowan.", { ...task, kind: "instruction" }), ["flint"]);
  f.provider.post(from("sable", "flint", "Sable.", { ...task, kind: "instruction" }), ["flint"]);

  // Another agent has the same authority as Rowan and less than the operator.
  f.provider.post(from("sable", "flint", "Sable corrects.", { ...task, kind: "correction" }), ["flint"]);
  assert.deepEqual(waiting(), ["Operator to Flint.", "Operator to Moss.", "Rowan.", "Sable corrects."]);
  f.provider.post(from("iris", "flint", "Iris corrects.", { ...task, kind: "correction" }), ["flint"]);
  assert.deepEqual(waiting(), ["Operator to Flint.", "Operator to Moss.", "Iris corrects."]);
  assert.deepEqual(f.db.prepare("SELECT superseded_by FROM dash_messages ORDER BY seq").all()
    .map(row => row.superseded_by), [null, null, 6, 5, 6, null]);
  f.provider.post(from("operator", "flint", "Operator corrects.", { ...task, kind: "correction" }), ["flint"]);
  assert.deepEqual(waiting(), ["Operator corrects."]);
});

test("the operator withdraws a text only while it waits", async t => {
  const f = setup(t);
  f.plan("rowan", offline);
  await f.provider.send(intent({ kind: "group", ids: ["flint", "rowan"] }, "Both."), ["flint", "rowan"]);
  const withdrawn = "Not sent. The operator withdrew this text.";
  const result = f.provider.withdraw("m-1");
  assert.deepEqual(result.map(item => [item.agent, item.state]), [["flint", "queued"], ["rowan", "failed"]]);
  assert.equal(result[1]!.reason, withdrawn);
  assert.deepEqual(rows(f.db).map(row => row[2]), ["sent", "withdrawn"]);
  assert.equal(f.changes(), 2);
  assert.deepEqual(f.provider.withdraw("m-1"), result);
  assert.equal(f.changes(), 2);
  f.plan("rowan", null);
  f.emit({ type: "route", agent: "rowan" });
  assert.deepEqual(f.taken.filter(item => item.request).map(item => item.agent), ["flint"]);
  assert.equal(f.provider.history({}).entries[0]!.important, false);

  // Held by a freeze: withdrawn, then resumed.
  f.provider.freeze(true);
  await f.provider.send(intent("sable", "Typed during the freeze."), ["sable"]);
  f.provider.withdraw("m-2");
  f.provider.freeze(false);
  assert.deepEqual(rows(f.db)[2], [2, "sable", "withdrawn", withdrawn]);
  assert.equal(f.taken.filter(item => item.agent === "sable").length, 0);

  await f.provider.send(intent("sable", "Left."), ["sable"]);
  const before = rows(f.db);
  assert.throws(() => f.provider.withdraw("m-3"), refused("conflict"));
  f.emit({ type: "outcome", request: f.request("sable"), state: "delivered", reply: null });
  assert.throws(() => f.provider.withdraw("m-3"), refused("conflict"));
  assert.throws(() => f.provider.withdraw("m-99"), refused("unknown_target"));
  assert.throws(() => f.provider.withdraw("3 OR 1=1"), refused("unknown_target"));
  assert.deepEqual(rows(f.db).slice(0, 3), before.slice(0, 3));
});

test("text held longer than two hours fails when dispatch resumes, also after a restart", async t => {
  const first = setup(t, { frozen: true });
  await first.provider.send(intent("sable", "Old."), ["sable"]);
  first.time.advance(1);
  await first.provider.send(intent("sable", "Just in time."), ["sable"]);
  first.time.advance(maxHoldMs);
  const f = first.restart(true);
  f.provider.freeze(false);
  assert.deepEqual(f.taken.map(item => item.text), ["Just in time."]);
  assert.deepEqual(rows(f.db).map(row => row.slice(1)), [
    ["sable", "failed", "Not sent. It waited longer than two hours. Send it again if it still applies."],
    ["sable", "sent", "Sent. No answer has arrived yet."]]);
  assert.equal(f.provider.history({}).entries[1]!.important, true);
  f.emit({ type: "route", agent: "sable" });
  assert.equal(f.taken.length, 1);
});

test("a receipt and its answer are stored together or not at all", async t => {
  const f = setup(t);
  await f.provider.send(intent("sable", "Answer this."), ["sable"]);
  const event = { type: "outcome" as const, request: f.request("sable"), state: "delivered" as const, reply: "Read." };
  f.db.exec(`CREATE TRIGGER full BEFORE INSERT ON dash_messages BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  assert.throws(() => f.emit(event), /disk full/);
  assert.equal(rows(f.db)[0]![2], "sent");
  f.db.exec("DROP TRIGGER full");
  f.emit(event);
  assert.equal(rows(f.db)[0]![2], "delivered");
  assert.deepEqual(f.db.prepare("SELECT body FROM dash_messages ORDER BY seq").all().map(row => row.body),
    ["Answer this.", "Read."]);
  assert.equal(f.taken.length, 1);
});

test("the action layer reaches the role change by its own name", async t => {
  const f = setup(t);
  f.plan("flint", offline);
  await f.provider.send(intent({ kind: "role", role: "builder" }, "For the builder."), ["flint"]);
  assert.equal(f.provider.primaryChanged("builder", "flint", "moss"), 1);
  assert.deepEqual(f.taken.filter(item => item.request).map(item => item.agent), ["moss"]);
  assert.deepEqual(f.db.prepare("SELECT agent, moved_from, state FROM dash_deliveries").all().map(row => ({ ...row })),
    [{ agent: "moss", moved_from: "flint", state: "sent" }]);
});

test("a role without an earlier primary gives its waiting text to the first new one", async t => {
  const f = setup(t, { orchestrator: "iris" });
  for (const name of ["flint", "rowan", "iris", "wren"]) f.plan(name, offline);
  const role = (name: "builder" | "reviewer" | "orchestrator") => ({ kind: "role" as const, role: name });
  await f.provider.send(intent(role("builder"), "Left before."), ["heron"]);
  await f.provider.send(intent(role("builder"), "For the builder."), ["flint"]);
  await f.provider.send(intent(role("builder"), "Also for the builder."), ["rowan"]);
  await f.provider.send(intent("flint", "For Flint only."), ["flint"]);
  await f.provider.send(intent(role("reviewer"), "For the reviewer."), ["flint"]);
  const stored = () => f.db.prepare(`SELECT message, agent, moved_from, state FROM dash_deliveries
    ORDER BY message, position`).all().map(row => [row.message, row.agent, row.moved_from, row.state]);

  assert.equal(f.provider.primaryChanged("builder", null, "moss"), 2);
  assert.deepEqual(stored(), [[1, "heron", null, "sent"], [2, "moss", "flint", "sent"], [3, "moss", "rowan", "sent"],
    [4, "flint", null, "queued"], [5, "flint", null, "queued"]]);
  assert.deepEqual(f.taken.filter(item => item.agent === "moss").map(item => item.text),
    ["For the builder.", "Also for the builder."]);
  assert.match(f.provider.list(10)[1]!.deliveries[0]!.reason!, /^Moved from flint when the role changed/);
  const changes = f.changes();
  assert.equal(f.provider.primaryChanged("builder", null, "moss"), 0);
  assert.equal(f.changes(), changes);

  // Text that already waits for the new primary stays, unmoved. Frozen: nothing leaves.
  f.provider.freeze(true);
  const taken = f.taken.length;
  assert.equal(f.provider.primaryChanged("reviewer", null, "flint"), 0);
  assert.equal(f.provider.primaryChanged("reviewer", null, "sable"), 1);
  assert.deepEqual(stored().at(-1), [5, "sable", "flint", "queued"]);

  // One text waits for the old holder and, as a copy, for the orchestrator. It moves once.
  f.provider.post(from("rowan", "wren", "For the orchestrator.", { to: role("orchestrator") }), ["wren"]);
  assert.equal(f.provider.primaryChanged("orchestrator", null, "robin"), 1);
  assert.deepEqual(stored().slice(5).map(row => row.slice(1)).sort(),
    [["robin", "iris", "queued"], ["wren", null, "withdrawn"]]);
  assert.equal(f.taken.length, taken);
  assert.throws(() => f.provider.primaryChanged("builder", null, "operator"), refused("invalid"));
  assert.throws(() => f.provider.primaryChanged("builder", undefined as never, "moss"), refused("invalid"));
});

test("a refusal is ready to be shown as a denied outcome and repeats no input", async t => {
  const f = setup(t);
  const secret = `ghp_${"aBcDeFgHiJkLmNoPqRsTuVwXyZ0123"}`;
  const error = await f.provider.send(intent("sable", `Use ${secret}`), ["sable"]).then(() => null, reason => reason);
  assert.ok(error instanceof MessageRefused);
  const outcome: Outcome = { status: "denied", code: error.code, message: error.message };
  assert.deepEqual(outcome, { status: "denied", code: "invalid",
    message: "This text looks like it holds a credential. Remove it, then send again." });
  assert.equal(f.provider.count(), 0);
});
