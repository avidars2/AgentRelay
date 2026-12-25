// What must never happen to a text: sent twice, sent without end, sent late, or
// withdrawn by somebody without the authority. Asserted on the stored rows.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import type { Outcome } from "../dashboard/src/contracts.js";
import { createMessageProvider, MessageRefused, type Posted, textLimits } from "../src/dashboard/messages/index.js";
import { Authority } from "../src/task-authority.js";
import { fakeTime, fakeTransport, intent, setup } from "./ar4-messages-doubles.js";

// The start value of how long a text may wait.
const maxHoldMs = textLimits.wait.first * 3_600_000;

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
  const withdrawn = "Not sent. The operator withdrew this message.";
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
    ["sable", "failed", "Not sent. It waited longer than a message may wait. Send it again if it still applies."],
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
  const f = setup(t, { primaries: { builder: "flint" } });
  f.plan("flint", offline);
  await f.provider.send(intent({ kind: "role", role: "builder" }, "For the builder."), ["flint"]);
  f.primaries.builder = "moss";
  assert.equal(f.provider.primaryChanged("builder", "flint", "moss"), 1);
  assert.deepEqual(f.taken.filter(item => item.request).map(item => item.agent), ["moss"]);
  assert.deepEqual(f.db.prepare("SELECT agent, moved_from, state FROM dash_deliveries").all().map(row => ({ ...row })),
    [{ agent: "moss", moved_from: "flint", state: "sent" }]);
});

test("a role without an earlier primary gives its waiting text to the first new one", async t => {
  const f = setup(t, { orchestrator: "iris", primaries: { builder: "heron", reviewer: "flint" } });
  for (const name of ["flint", "rowan", "iris", "wren"]) f.plan(name, offline);
  const role = (name: "builder" | "reviewer" | "orchestrator") => ({ kind: "role" as const, role: name });
  await f.provider.send(intent(role("builder"), "Left before."), ["heron"]);
  f.primaries.builder = undefined;
  await f.provider.send(intent(role("builder"), "For the builder."), ["flint"]);
  await f.provider.send(intent(role("builder"), "Also for the builder."), ["rowan"]);
  await f.provider.send(intent("flint", "For Flint only."), ["flint"]);
  await f.provider.send(intent(role("reviewer"), "For the reviewer."), ["flint"]);
  const stored = () => f.db.prepare(`SELECT message, agent, moved_from, state FROM dash_deliveries
    ORDER BY message, position`).all().map(row => [row.message, row.agent, row.moved_from, row.state]);

  f.primaries.builder = "moss";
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
  f.primaries.reviewer = "sable";
  assert.equal(f.provider.primaryChanged("reviewer", null, "sable"), 1);
  assert.deepEqual(stored().at(-1), [5, "sable", "flint", "queued"]);

  // One text waits for the old holder and, as a copy, for the orchestrator. It moves once.
  f.provider.post(from("rowan", "wren", "For the orchestrator.", { to: role("orchestrator") }), ["wren"]);
  f.primaries.orchestrator = "robin";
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
    message: "This message looks like it holds a credential. Remove it, then send again." });
  assert.equal(f.provider.count(), 0);
});

const builder = { kind: "role" as const, role: "builder" as const };
const vacant = (role: string) => `No agent is the primary ${role} now. It is sent after you choose one.`;
const busy = { state: "deferred" as const, reason: "The session is answering an earlier text." };
const left = (f: { taken: { agent: string; text: string; request: string | null }[] }) =>
  f.taken.filter(item => item.request).map(item => [item.agent, item.text]);

test("an agent that lost its role gets no text of the role, although it stays connected and nobody reports it", async t => {
  const f = setup(t, { primaries: { builder: "flint" } });
  f.plan("flint", busy);
  await f.provider.send(intent(builder, "For the builder."), ["flint"]);
  await f.provider.send(intent("flint", "For Flint."), ["flint"]);

  // Flint answers its earlier text and could take the next one.
  f.primaries.builder = undefined;
  f.plan("flint", null);
  f.emit({ type: "route", agent: "flint" });
  // Text by id is unaffected and is not held back by the text before it.
  assert.deepEqual(left(f), [["flint", "For Flint."]]);
  assert.deepEqual(f.provider.list(10)[0]!.deliveries, [{ agent: "flint", state: "queued", reason: vacant("builder") }]);
  assert.deepEqual(f.provider.history({}).entries[1]!.deliveries![0]!.reason, vacant("builder"));
  f.provider.freeze(true);
  f.provider.freeze(false);
  assert.equal(left(f).length, 1);

  // Flint gets its role back: once, by the next thing that happens on any route.
  f.primaries.builder = "flint";
  f.emit({ type: "route", agent: "sable" });
  f.provider.primaryChanged("builder", null, "flint");
  f.provider.primaryChanged("builder", null, "flint");
  assert.deepEqual(left(f), [["flint", "For Flint."], ["flint", "For the builder."]]);
});

test("a role that moved gives its waiting text to the new primary once, with or without the hook", async t => {
  for (const hook of [true, false]) {
    const f = setup(t, { primaries: { builder: "flint" } });
    f.plan("flint", busy);
    await f.provider.send(intent(builder, "One."), ["flint"]);
    await f.provider.send(intent(builder, "Two."), ["flint"]);
    f.primaries.builder = "moss";
    assert.equal(f.provider.list(1)[0]!.deliveries[0]!.reason,
      "This role has another primary now. The message goes to that chat.");
    f.plan("flint", null);
    if (hook) f.provider.primaryChanged("builder", "flint", "moss");
    // The old holder is ready first. That alone moves the text.
    f.emit({ type: "route", agent: "flint" });
    f.emit({ type: "route", agent: "moss" });
    f.provider.primaryChanged("builder", "flint", "moss");
    assert.deepEqual(left(f), [["moss", "One."], ["moss", "Two."]]);
    assert.deepEqual(f.db.prepare("SELECT agent, moved_from FROM dash_deliveries").all().map(row => ({ ...row })),
      Array(2).fill({ agent: "moss", moved_from: "flint" }));
  }
});

test("the hook cannot give role text to an agent that is not the primary", async t => {
  const f = setup(t);
  await f.provider.send(intent(builder, "For the builder."), ["flint"]);
  assert.equal(f.provider.primaryChanged("builder", "flint", "moss"), 0);
  f.primaries.builder = "wren";
  assert.equal(f.provider.primaryChanged("builder", "flint", "moss"), 1);
  assert.deepEqual(left(f), [["wren", "For the builder."]]);
});

test("the primary is asked again for every text, so a role lost during a drain stops the rest", async t => {
  const f = setup(t, { frozen: true, primaries: { builder: "flint" } });
  for (const text of ["One.", "Two."]) await f.provider.send(intent(builder, text), ["flint"]);
  const submit = f.transport.submit;
  f.transport.submit = text => { f.primaries.builder = undefined; return submit(text); };
  f.provider.freeze(false);
  assert.deepEqual(left(f), [["flint", "One."]]);
  assert.deepEqual(rows(f.db).map(row => row[2]), ["sent", "queued"]);
});

test("a copy waits for the primary orchestrator of the moment it leaves", async t => {
  const f = setup(t, { orchestrator: "iris" });
  f.plan("iris", busy);
  f.provider.post(from("rowan", "wren", "Between agents."), ["wren"]);
  f.primaries.orchestrator = undefined;
  f.plan("iris", null);
  f.emit({ type: "route", agent: "iris" });
  assert.deepEqual(left(f), [["wren", "Between agents."]]);
  assert.equal(f.provider.list(1)[0]!.deliveries[1]!.reason, `Copy for the orchestrator. ${vacant("orchestrator")}`);
  f.primaries.orchestrator = "heron";
  f.emit({ type: "route", agent: "iris" });
  f.emit({ type: "route", agent: "heron" });
  assert.deepEqual(left(f), [["wren", "Between agents."], ["heron", "Between agents."]]);
});

test("role text held over a restart goes to the new primary once and never again after another restart", async t => {
  const first = setup(t);
  await first.provider.send(intent(builder, "Held."), ["flint"]);
  assert.deepEqual(left(first), []);
  let f = first.restart();
  f.emit({ type: "route", agent: "flint" });
  assert.deepEqual(left(f), []);
  assert.deepEqual(f.provider.list(1)[0]!.deliveries, [{ agent: "flint", state: "queued", reason: vacant("builder") }]);

  first.primaries.builder = "moss";
  f = first.restart();
  f.emit({ type: "route", agent: "flint" });
  assert.deepEqual(left(f), [["moss", "Held."]]);
  f = first.restart();
  for (const agent of ["flint", "moss"]) f.emit({ type: "route", agent });
  f.provider.primaryChanged("builder", null, "moss");
  first.primaries.builder = "flint";
  f.provider.primaryChanged("builder", "moss", "flint");
  assert.deepEqual(left(f), []);
  assert.deepEqual(rows(f.db).map(row => row.slice(0, 3)), [[1, "moss", "unknown"]]);
});

test("the primary comes from the grants of the task service: revoked or expired is no primary", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const time = fakeTime();
  const authority = new Authority(db);
  const double = fakeTransport();
  const provider = createMessageProvider({ db, transport: double.transport, frozen: false, clock: time.clock,
    timers: time.timers, primary: role => (authority.sessions(time.clock()) as { session: string; role: string;
      primary: boolean }[]).find(item => item.role === role && item.primary)?.session ?? null });
  const pair = (letter: string, ttlMs: number) => authority.grant({ op: "grant", role: "builder", tier: "A",
    fingerprint: letter.repeat(64), ttlMs } as Parameters<Authority["grant"]>[0], time.clock()).session;
  const flint = pair("a", 600_000);
  double.plan(flint, busy);
  await provider.send(intent(builder, "One."), [flint]);
  authority.update(flint);
  double.plan(flint, null);
  double.emit({ type: "route", agent: flint });
  assert.deepEqual(left(double), []);

  const moss = pair("b", 60_000);
  double.plan(moss, busy);
  double.emit({ type: "route", agent: moss });
  time.advance(60_000);
  double.plan(moss, null);
  double.emit({ type: "route", agent: moss });
  assert.deepEqual(left(double), []);
  assert.equal(provider.list(1)[0]!.deliveries[0]!.reason,
    `Moved from ${flint} when the role changed its primary chat. ${vacant("builder")}`);

  const wren = pair("c", 600_000);
  double.emit({ type: "route", agent: wren });
  double.emit({ type: "route", agent: wren });
  assert.deepEqual(left(double), [[wren, "One."]]);
});

const old = "Not sent. It waited longer than a message may wait. Send it again if it still applies.";
test("texts too old to leave do not block new ones for an offline agent", async t => {
  const f = setup(t);
  f.plan("rowan", offline);
  for (let index = 0; index < 50; index++) await f.provider.send(intent("rowan", `Text ${index}.`), ["rowan"]);
  assert.equal((await f.provider.send(intent("rowan", "Too many."), ["rowan"]))[0]!.state, "failed");
  f.time.advance(maxHoldMs + 1);
  assert.deepEqual(await f.provider.send(intent("rowan", "New."), ["rowan"]),
    [{ agent: "rowan", state: "queued", reason: offline.reason }]);
  f.plan("rowan", null);
  f.emit({ type: "route", agent: "rowan" });
  assert.deepEqual(left(f), [["rowan", "New."]]);
});

test("a text past two hours is shown as not sent, also while frozen, offline or without a primary", async t => {
  const first = setup(t);
  first.plan("rowan", offline);
  await first.provider.send(intent("rowan", "Offline."), ["rowan"]);
  await first.provider.send(intent(builder, "No primary."), ["flint"]);
  first.provider.freeze(true);
  await first.provider.send(intent("sable", "Frozen."), ["sable"]);
  const states = (provider: typeof first.provider) => provider.list(10).map(message => message.deliveries[0]);
  first.time.advance(maxHoldMs);
  assert.ok(states(first.provider).every(item => item!.state === "queued"));
  const changes = first.changes();
  first.time.advance(1);
  const expired = ["rowan", "flint", "sable"].map(name => ({ agent: name, state: "failed", reason: old }));
  // The one timer reports it. Nobody has to resume or reconnect first.
  assert.equal(first.changes(), changes + 1);
  assert.deepEqual(states(first.provider), expired);
  assert.ok(first.provider.history({ importantOnly: true }).entries.length === 3);
  assert.equal(first.time.waiting(), 0);
  first.provider.freeze(false);
  assert.deepEqual(left(first), []);

  // A computer that slept has a late timer. The view does not wait for it.
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  let now = 0;
  const provider = createMessageProvider({ db, transport: fakeTransport().transport, frozen: true, primary: () => null,
    clock: () => now, timers: { set: () => 0, clear() {} } });
  await provider.send(intent("sable", "Before sleep."), ["sable"]);
  now = maxHoldMs + 1;
  assert.deepEqual(states(provider), [{ agent: "sable", state: "failed", reason: old }]);
});
