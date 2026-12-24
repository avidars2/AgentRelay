// #41. The assembled service under two operators' browsers at once: what a
// refusal leaves behind, what a reconnect costs, and freeze between clients.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { Outcome } from "../dashboard/src/contracts.js";
import { paths, proofHeader } from "../dashboard/src/live/contracts/wire.js";
import { confirmed, refused, task } from "./ar4-actions-fixture.js";
import { assembled, minute } from "./ar4-assembly-fixture.js";
import { gitIn, rehearse } from "./ar4-integration-rehearse.js";
import { call, json, signIn, turn, until } from "./ar4-host-support.js";
import { disposable } from "./helpers.js";

type App = Awaited<ReturnType<typeof assembled>>;
type Session = Awaited<ReturnType<typeof signIn>>;

// Every statement of this process, BEGIN and COMMIT included.
function counting(t: TestContext) {
  const count = { sql: 0, transactions: 0 };
  for (const method of ["get", "all", "run", "iterate"] as const) {
    const original = StatementSync.prototype[method] as (...args: unknown[]) => unknown;
    t.mock.method(StatementSync.prototype, method, function (this: StatementSync, ...args: unknown[]) {
      count.sql++;
      return original.apply(this, args);
    });
  }
  const exec = DatabaseSync.prototype.exec;
  t.mock.method(DatabaseSync.prototype, "exec", function (this: DatabaseSync, sql: string) {
    count.sql++;
    if (sql.startsWith("BEGIN")) count.transactions++;
    return exec.call(this, sql);
  });
  return { get now() { return { ...count }; } };
}

// Exactly one request, without the fixture's own look at the view.
const post = async (f: App, as: Session, body: object) => call(f.app, paths.intents, json(body, as.write));
const freeze = (f: App, operationId: string, enabled: boolean, seen = f.view()) =>
  ({ operationId, expectedVersion: seen.version, policyVersion: seen.policyVersion, kind: "freeze", enabled });
// Every row of every table, read from the file by another connection.
function stored(f: App) {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(row => String(row.name));
    return Object.fromEntries(tables.map(name => [name, db.prepare(`SELECT * FROM "${name}"`).all()]));
  } finally {
    db.close();
  }
}

test("a freeze with three tabs in two browsers is one transaction and one update for each tab", async t => {
  const f = await assembled(t);
  await f.team();
  await f.delivered();
  const other = await signIn(f.app);
  const tabs = [await f.tab(), await f.tab(), await f.tab(other)];
  const count = counting(t);
  const outcome = confirmed((await post(f, f.session, freeze(f, "stop", true))).json());
  for (const tab of tabs) await tab.shows(view => view.frozen, "the freeze");
  await turn();
  assert.equal(count.now.transactions, 1);
  assert.deepEqual(tabs.map(tab => tab.open.frames.length), [2, 2, 2]);
  assert.ok(tabs.every(tab => tab.view.version === outcome.version));

  // Half an hour of nothing: no statement, no frame, and no timer that fires.
  const quiet = count.now;
  f.time.advance(30 * minute);
  await turn();
  assert.deepEqual(count.now, quiet);
  assert.deepEqual(tabs.map(tab => tab.open.frames.length), [2, 2, 2]);
});

test("a refused action changes no row of the store and reaches no tab", async t => {
  const f = await assembled(t);
  const { builder } = await f.team();
  const running = await f.running(builder);
  const created = await f.create();
  const other = await signIn(f.app);
  const tabs = [await f.tab(), await f.tab(other)];
  const old = f.view();
  confirmed(await f.submit({ kind: "route", from: "orchestrator", to: "builder", tier: "B" }));
  for (const tab of tabs) await tab.shows(view => view.policyVersion > old.policyVersion, "the new rules");
  const now = f.view();
  const at = (id: string) => ({ taskId: id, taskVersion: f.row(id).version });
  let counter = 0;
  const intent = (body: object) => ({ operationId: `no-${++counter}`, expectedVersion: now.version, ...body });
  const before = stored(f);
  const cases: [object, Extract<Outcome, { status: "denied" }>["code"]][] = [
    [{ kind: "freeze", enabled: false, policyVersion: old.policyVersion }, "stale"],
    [{ kind: "deliver", taskId: created, taskVersion: 99 }, "stale"],
    [{ kind: "deliver", ...at(created), actor: "operator" }, "invalid"],
    [{ kind: "create", task: { ...task(), command: "rm -rf /" } }, "invalid"],
    [{ kind: "device", machineId: f.view().machines[0]!.id, action: "trust", fingerprint: null }, "unavailable"]
  ];
  for (const [body, code] of cases) refused((await post(f, other, intent(body))).json(), code);
  // Refused for what they are about. The exact code belongs to other tests.
  for (const body of [{ kind: "verify", ...at(running), evidence: "Not reported yet" },
    { kind: "deliver", taskId: "task-none", taskVersion: 1 }]) {
    assert.equal((await post(f, other, intent(body))).json().status, "denied", JSON.stringify(body));
  }
  // Refused at the door: another origin, no proof, and a proof that never was.
  const good = intent({ kind: "deliver", ...at(created) });
  for (const [headers, status] of [[{ ...other.write, origin: "http://127.0.0.1:1" }, 403],
    [{ origin: f.app.origin }, 401], [{ ...other.write, [proofHeader]: "x".repeat(43) }, 401]] as const) {
    assert.equal((await call(f.app, paths.intents, json(good, headers))).status, status);
  }
  await turn();
  assert.deepEqual(stored(f), before);
  assert.deepEqual(tabs.map(tab => tab.open.frames.length), [2, 2]);
  // The same body with a good proof is taken, so the refusals were about what they say.
  confirmed((await post(f, other, good)).json());
});

test("a client that lost its connection gets one snapshot, equal to what the other followed", async t => {
  const f = await assembled(t);
  const { builder } = await f.team();
  const other = await signIn(f.app);
  const [away, here] = [await f.tab(other), await f.tab()];
  const last = away.view.version;
  away.open.socket.terminate();
  const running = await f.running(builder, { title: "While away" });
  await f.step(builder, "report", running, { evidence: f.evidence });
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  await here.shows(view => view.frozen, "the freeze");
  assert.ok(here.view.version > last + 4);

  // As the page does it: one check of the session, then one socket.
  const count = counting(t);
  assert.equal((await call(f.app, paths.session, { headers: other.read })).status, 200);
  const back = await f.tab(other);
  await turn();
  assert.equal(count.now.sql, 0);
  assert.equal(back.open.frames.length, 1);
  assert.deepEqual({ ...back.view, now: 0 }, { ...here.view, now: 0 });
  assert.equal(back.view.tasks.find(item => item.id === running)!.phase, "verification");

  // A tab that missed an update asks once and gets the same view.
  back.open.socket.send(JSON.stringify({ type: "resync" }));
  await until(() => back.open.frames.length === 2);
  assert.equal(count.now.sql, 0);
  const again = back.open.frames[1]!;
  assert.ok(again.type === "snapshot");
  assert.deepEqual({ ...again.view, now: 0 }, { ...here.view, now: 0 });
});

test("an action whose answer was lost happened once, also when it is repeated after a restart", async t => {
  const f = await assembled(t);
  await f.team();
  const body = { operationId: "lost", expectedVersion: f.view().version, kind: "create", task: task({ title: "Only once" }) };
  const mine = () => f.view().tasks.filter(item => item.title === "Only once").length;
  // The browser goes away after the last byte of the request.
  const { body: text, headers } = json(body, f.session.write);
  const req = request({ host: "127.0.0.1", port: f.app.port, path: paths.intents, method: "POST", agent: false,
    headers: { ...headers, host: new URL(f.app.origin).host } });
  req.on("error", () => {});
  req.end(text, () => setImmediate(() => req.destroy()));
  await until(() => mine() === 1);
  const first = confirmed((await post(f, f.session, body)).json());
  assert.equal(first.duplicate, true);
  // Another browser, after a restart. The session of before is gone.
  const { proof } = f.session;
  await f.restart();
  assert.equal((await call(f.app, paths.intents, json(body, { ...f.session.write, [proofHeader]: proof }))).status, 401);
  assert.equal(confirmed((await post(f, f.session, body)).json()).duplicate, true);
  assert.equal(mine(), 1);
  // The same operation for something else is no retry.
  refused((await post(f, f.session, { ...body, task: task({ title: "Something else" }) })).json(), "op_conflict");
  assert.equal(f.view().tasks.length, 1);
});

test("freeze from one client binds the other at once, and only current rules lift it", async t => {
  const f = await assembled(t);
  const { builder } = await f.team();
  const other = await signIn(f.app);
  const [mine, theirs] = [await f.tab(), await f.tab(other)];
  const waiting = await f.create();
  const offered = await f.delivered();
  const running = await f.running(builder);
  const before = f.view();
  confirmed((await post(f, f.session, freeze(f, "stop", true))).json());
  // The other client still acts on what it saw before the freeze arrived.
  const send = (operationId: string) => ({ operationId, expectedVersion: before.version, kind: "deliver", taskId: waiting,
    taskVersion: before.tasks.find(item => item.id === waiting)!.version });
  refused((await post(f, other, send("late"))).json(), "frozen");
  refused((await post(f, other, { operationId: "new", expectedVersion: before.version, kind: "create", task: task() })).json(), "frozen");
  refused((await post(f, other, freeze(f, "lift", false, before))).json(), "stale");
  assert.equal((await f.step(builder, "accept", offered)).error, "frozen");
  assert.equal((await f.step(builder, "report", running, { evidence: f.evidence })).phase, "verification");
  await theirs.shows(view => view.frozen && view.tasks.find(item => item.id === running)?.phase === "verification", "freeze and report");
  // A second freeze by the other one is no error and lifts nothing.
  confirmed((await post(f, other, freeze(f, "stop-2", true, theirs.view))).json());
  assert.equal(f.view().frozen, true);
  confirmed((await post(f, other, freeze(f, "lift-2", false))).json());
  await mine.shows(view => !view.frozen && view.tasks.find(item => item.id === running)?.phase === "verification", "the end of the freeze");
  confirmed((await post(f, other, send("late-2"))).json());
  assert.equal((await f.step(builder, "accept", offered)).phase, "accepted");
});

test("a freeze and a burst of sends from two clients end in one order for everybody", async t => {
  const f = await assembled(t);
  await f.team();
  const other = await signIn(f.app);
  const tabs = [await f.tab(), await f.tab(other)];
  const ids: string[] = [];
  for (let index = 0; index < 8; index++) ids.push(await f.create({ title: `Send ${index}` }));
  const seen = f.view();
  const sends = ids.map((taskId, index) => post(f, other, { operationId: `send-${index}`, expectedVersion: seen.version,
    kind: "deliver", taskId, taskVersion: 1 }));
  const [stop, ...results] = await Promise.all([post(f, f.session, freeze(f, "stop", true, seen)), ...sends]);
  confirmed(stop!.json());
  // Each send came before the freeze or was refused by it. Nothing in between.
  const outcomes = results.map(reply => reply.json() as Outcome);
  ids.forEach((id, index) => {
    const outcome = outcomes[index]!;
    if (outcome.status !== "confirmed") refused(outcome, "frozen");
    assert.equal(f.row(id).phase, outcome.status === "confirmed" ? "delivered" : "created");
  });
  for (const tab of tabs) {
    await tab.shows(view => view.version === f.view().version, "the last commit");
    assert.deepEqual({ ...tab.view, now: 0 }, { ...f.view(), now: 0 });
  }
});

test("a task carries a repository reference and a commit as plain text", async t => {
  const repository = join(disposable(t), "sample");
  mkdirSync(join(repository, "fixtures"), { recursive: true });
  writeFileSync(join(repository, "fixtures", "message.txt"), "Hello from a disposable repository\n");
  const git = gitIn(repository, repository);
  git("init", "-q", "--template=", "-b", "main");
  git("add", "--", "fixtures/message.txt");
  git("commit", "-q", "-m", "Sample");
  await rehearse(t, repository, "sample");

  // A reference is a label. One that looks like a path or a command stays text.
  const f = await assembled(t);
  await f.team();
  for (const reference of ["../../etc/passwd", "file:///etc/passwd", "$(touch /tmp/x)", "<b>bold</b>"]) {
    assert.equal(f.row(await f.create({ repository: reference })).repository, reference);
  }
  refused(await f.submit({ kind: "create", task: task({ repository: "x".repeat(81) }) }), "invalid");
});
