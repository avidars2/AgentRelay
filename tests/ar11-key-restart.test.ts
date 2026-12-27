// What a restart of a client with a lasting key changes (#51): tier C falls to B until the operator
// confirms it again, and an approval for its tasks that was not used ends. Real service code, the
// built task client, the real guest code and the real connector, each with a stand-in for the
// credential store. No model and no real client.
import assert from "node:assert/strict";
import { connect } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { loweredAtRestart } from "../src/dashboard/actions/ledger.js";
import { taskEndpoint } from "../src/dashboard/sessions/ipc.js";
import type { Result } from "../src/protocol.js";
import { serveTasks } from "../src/task-socket.js";
import { Identity, receive, send } from "../src/wire.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { assembled, hour } from "./ar4-assembly-fixture.js";
import { fakeProvider, guest, relay } from "./ar4-assembly-text-kit.js";
import { memoryCredentials, until } from "./ar4-devices-kit.js";
import { within } from "./ar4-host-support.js";
import { chat } from "./ar12-connector-kit.js";
import { home, keyName, lead, program, type Service } from "./ar11-key-kit.js";

const slow = { timeout: 90_000 };
const [runA, runB, runC] = ["a1", "b2", "c3"].map(part => part.repeat(16)) as [string, string, string];
const trusted = { tier: "C", confirmed: true };

// A client that names its run, or none.
async function come(directory: string, identity: Identity, run?: unknown) {
  const socket = connect(join(directory, "tasks.sock"));
  socket.on("error", () => {});
  const closed = new Promise<void>(done => socket.once("close", () => done()));
  const waiting: ((frame: Result) => void)[] = [];
  const next = () => within(new Promise<Result>((done, failed) => {
    waiting.push(done);
    void closed.then(() => failed(Error("closed")));
  }), "an answer");
  receive(socket, frame => waiting.shift()?.(frame as Result), 32_768);
  send(socket, { ...identity.prove(await next(), "AR3"), ...run !== undefined && { run } });
  const { fingerprint } = await next() as unknown as { fingerprint: string };
  return { fingerprint, call(command: object) { send(socket, command); return next(); },
    async leave() { socket.destroy(); await closed; } };
}
type Came = Awaited<ReturnType<typeof come>>;
const left = (f: Service, fingerprint: string) => until(() => !f.app.sessions.isConnected(fingerprint), "the client to leave");
async function again(f: Service, client: Came, identity: Identity, run?: unknown) {
  await client.leave();
  await left(f, client.fingerprint);
  return come(f.stateDirectory, identity, run);
}
const tier = (f: Service, name = "Sable") => f.agent(name).tier;
const raise = async (f: Service, id: string) => confirmed(await f.submit({ kind: "tier", agentId: id, tier: "C", confirmed: true }));
const acts = async (f: Service) => (await f.history()).entries.filter(entry => entry.action === "tier").map(entry => [entry.actor, entry.summary]);
const waits = (f: Service) => f.view().approvals.map(item => item.taskId);
const approve = async (f: Service, id: string) =>
  confirmed(await f.operate("decide", id, { approvalId: f.view().approvals.find(item => item.taskId === id)!.id, approved: true, note: "Go" }));
// A task of this builder that the operator approved and that has not started.
async function approved(f: Service, builder: Pick<Came, "call">, work = "deploy") {
  const id = await f.delivered({ work });
  assert.equal((await f.step(builder, "accept", id)).phase, "accepted");
  await approve(f, id);
  assert.deepEqual(waits(f), []);
  return id;
}

test("a restarted task client with a kept key is the same agent at tier B, until the operator confirms C", slow, async t => {
  const { f, box } = await home(t);
  const start = async () => {
    const run = program(t, f.root, box, ["dist/src/tasks.js", "client", "--name", keyName]);
    const { fingerprint } = await run.frame(0) as { fingerprint: string };
    let line = 0;
    return { fingerprint,
      call: async (command: object) => { run.child.stdin.write(JSON.stringify(command) + "\n"); return await run.frame(++line) as Result; },
      async kill() { run.child.kill("SIGKILL"); await run.exit(); await left(f, fingerprint); } };
  };
  const first = await start();
  await lead(f);
  const id = await f.start(first, "Sable", "builder", trusted);
  const running = await f.running(first);
  const open = await approved(f, first);
  assert.equal((await first.call({ op: "usage", used: 3, limit: 10, unit: "%", resetsAt: null })).error, undefined);
  const { session, role, primary, usage } = f.agent("Sable");
  await first.kill();
  assert.equal(tier(f), "C");

  const second = await start();
  assert.equal(second.fingerprint, first.fingerprint);
  const now = f.agent("Sable");
  assert.deepEqual([now.id, now.tier, now.session, now.role, now.primary, now.usage], [id, "B", session, role, primary, usage]);
  assert.deepEqual([f.row(running).phase, f.row(running).owner], ["running", id]);
  // The approval was for the time before, so the question is there again.
  assert.deepEqual(waits(f), [open]);
  assert.equal((await f.step(second, "start", open)).error, "approval_required");
  // It is the act of the service and no choice of the operator.
  assert.deepEqual((await acts(f))[0], ["service", "Sable: " + loweredAtRestart]);
  assert.equal(f.app.actions.lastTiers([id])!.get(id), undefined);
  await raise(f, id);
  assert.deepEqual([tier(f), (await acts(f))[0]![0]], ["C", "operator"]);

  await second.kill();
  const third = await start();
  assert.equal((await third.call({ op: "status" })).tier, "B");
  // The row of the service is newer, and his last choice is still his own.
  assert.deepEqual((await acts(f)).map(([actor]) => actor), ["service", "operator", "service"]);
  assert.deepEqual(f.app.actions.lastTiers([id])!.get(id), { tier: "C", afar: false });
  assert.equal(f.agent("Sable").tierFromAfar, false);
});

test("a connection of the same run changes nothing, also after a restart of the service", slow, async t => {
  const f = await assembled(t);
  const identity = new Identity();
  await lead(f);
  let client = await come(f.stateDirectory, identity, runA);
  await f.start(client, "Sable", "builder", trusted);
  const open = await approved(f, client);
  const { policyVersion } = f.view();
  client = await again(f, client, identity, runA);
  await f.restart();
  client = await come(f.stateDirectory, identity, runA);
  assert.deepEqual([tier(f), f.view().policyVersion, waits(f), await acts(f)], ["C", policyVersion, [], []]);
  assert.equal((await f.step(client, "start", open)).execute, true);
  // Another run is a restart, once.
  client = await again(f, client, identity, runB);
  assert.equal(tier(f), "B");
  const after = f.view().policyVersion;
  client = await again(f, client, identity, runB);
  assert.deepEqual([f.view().policyVersion, (await acts(f)).length], [after, 1]);
});

test("a client that names no run is a new one at each connection, and a wrong run ends the connection", async t => {
  const f = await assembled(t);
  const identity = new Identity();
  let client = await come(f.stateDirectory, identity);
  const id = await f.start(client, "Sable", "builder", trusted);
  // The last two: it named a run once and then no more, and then the same one again.
  for (const run of [undefined, undefined, runA, undefined, runA]) {
    client = await again(f, client, identity, run);
    assert.equal(tier(f), "B");
    await raise(f, id);
  }
  await client.leave();
  await left(f, client.fingerprint);
  for (const wrong of ["", "a1", runA.toUpperCase(), runA + "a", 1, null, [runA]]) {
    await assert.rejects(come(f.stateDirectory, identity, wrong), /closed/);
  }
  assert.deepEqual([tier(f), f.app.sessions.isConnected(client.fingerprint)], ["C", false]);
});

test("a restart at tier A or B changes no tier, and ends approvals only when the agent has one", async t => {
  const f = await assembled(t);
  const [other, identity] = [new Identity(), new Identity()];
  await lead(f);
  let owner = await come(f.stateDirectory, other, runA);
  await f.start(owner, "Sable", "builder");
  let client = await come(f.stateDirectory, identity, runA);
  const id = await f.start(client, "Iris", "reviewer", { tier: "A" });
  const open = await approved(f, owner, "push");
  for (const level of ["A", "B"] as const) {
    if (level === "B") {
      confirmed(await f.submit({ kind: "tier", agentId: id, tier: "B", confirmed: false }));
      await approve(f, open);
    }
    const before = f.view().policyVersion;
    // A program that starts again and again, with and without a run.
    for (const run of [runB, runC, undefined, undefined, runA]) {
      client = await again(f, client, identity, run);
      assert.deepEqual([tier(f, "Iris"), f.view().policyVersion, waits(f)], [level, before, []]);
    }
  }
  // The agent that has the approval loses it once, and nothing more in a loop.
  owner = await again(f, owner, other, runB);
  assert.deepEqual([tier(f), waits(f)], ["B", [open]]);
  const ended = f.view().policyVersion;
  for (const run of [runC, undefined, runA]) owner = await again(f, owner, other, run);
  assert.equal(f.view().policyVersion, ended);
  // Nothing was lowered, so nothing says so.
  assert.equal((await acts(f)).some(([actor]) => actor === "service"), false);
});

test("the approval of an assignment ends when the one that directs the task starts again", async t => {
  const f = await assembled(t);
  const identity = new Identity();
  let client = await come(f.stateDirectory, identity, runA);
  await f.start(client, "Fable", "orchestrator", { tier: "A" });
  const id = await f.create();
  await approve(f, id);
  assert.deepEqual(waits(f), []);
  client = await again(f, client, identity, runB);
  assert.deepEqual([tier(f, "Fable"), waits(f)], ["A", [id]]);
});

test("the real connector of a chat names no run and keeps tier C, whether it, the service or both start again", slow, async t => {
  const f = await assembled(t);
  const { store } = memoryCredentials();
  const start = () => chat(t, { endpoint: () => taskEndpoint(f.stateDirectory), store, returnMs: [20, 100] },
    { meta: { "antigravity.google/conversation_id": "one" } });
  await lead(f);
  let sable = await start();
  const fingerprint = String((await sable.ok("join", { name: "sable" })).fingerprint);
  const id = await f.start({ fingerprint }, "Sable", "builder", trusted);
  assert.equal(f.agent("Sable").kind, "client");
  const { policyVersion } = f.view();
  const same = () => assert.deepEqual([tier(f), f.agent("Sable").id, f.view().policyVersion], ["C", id, policyVersion]);
  const rows = () => { const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
    try { return db.prepare("SELECT session FROM dash_runs WHERE session=?").all(id); } finally { db.close(); } };
  for (let times = 0; times < 2; times++) {
    await sable.close();
    await left(f, fingerprint);
    sable = await start();
    assert.equal((await sable.ok("join", { name: "sable" })).fingerprint, fingerprint);
    same();
  }
  // The same connector comes back by itself.
  await f.restart();
  await until(() => f.app.sessions.isConnected(fingerprint), "the chat to come back", 20_000);
  same();
  assert.deepEqual([await acts(f), rows()], [[], []]);
});

test("a chat that comes back while the service still starts keeps tier C, and another client does not", async t => {
  const f = await assembled(t);
  const [one, two] = [new Identity(), new Identity()];
  const chatting = await come(f.stateDirectory, one);
  const id = await f.start(chatting, "Sable", "builder", trusted);
  await chatting.call({ op: "text", call: "hello", id: 1, client: "other" });
  const client = await come(f.stateDirectory, two);
  const other = await f.start(client, "Iris", "reviewer", trusted);
  await f.stop();
  // So it is until the assembly has put its parts together: nobody can say where a chat joined.
  const early = await serveTasks(f.stateDirectory, { clock: f.time.clock, placeOf: () => "unknown" });
  try {
    await (await come(f.stateDirectory, one)).leave();
    await (await come(f.stateDirectory, two)).leave();
    assert.deepEqual(early.tasks.batch(tx => [tx.session(id)!.tier, tx.session(other)!.tier]), ["C", "B"]);
  } finally { await early.close(); }
});

// The limit of the rule. It guards against an ordinary restart. A program behind the client that
// wants to keep tier C for this working session can, in either of these two ways.
test("LIMIT: a client that says hello, or that repeats its run, keeps tier C", async t => {
  const f = await assembled(t);
  const [says, repeats] = [new Identity(), new Identity()];
  let one = await come(f.stateDirectory, says, runA);
  const id = await f.start(one, "Sable", "builder", trusted);
  assert.equal((await one.call({ op: "text", call: "hello", id: 1, client: "other" })).error, undefined);
  assert.equal(f.agent("Sable").kind, "client");
  one = await again(f, one, says, runB);
  one = await again(f, one, says);
  assert.equal(tier(f), "C");
  let two = await come(f.stateDirectory, repeats, runA);
  await f.start(two, "Iris", "reviewer", trusted);
  // Another process that knows the run is taken for the same one.
  two = await again(f, two, repeats, runA);
  assert.equal(tier(f, "Iris"), "C");
  // It holds for that session only.
  confirmed(await f.submit({ kind: "revoke", agentId: id }));
  await left(f, says.fingerprint);
  one = await come(f.stateDirectory, says, runC);
  await f.start(one, "Later", "builder", trusted);
  one = await again(f, one, says, runB);
  assert.equal(tier(f, "Later"), "B");
});

test("the run of another agent, and that of a second process with the same key, count for nothing", async t => {
  const f = await assembled(t);
  const [first, second] = [new Identity(), new Identity()];
  let one = await come(f.stateDirectory, first, runA);
  const two = await come(f.stateDirectory, second, runB);
  await f.start(one, "Sable", "builder", trusted);
  await f.start(two, "Iris", "reviewer", trusted);
  // Refused, because the key is in use. The first goes on with its own run.
  await assert.rejects(come(f.stateDirectory, first, runC), /closed/);
  assert.equal((await one.call({ op: "status" })).tier, "C");
  one = await again(f, one, first, runA);
  assert.deepEqual([tier(f), tier(f, "Iris")], ["C", "C"]);
  one = await again(f, one, first, runB);
  assert.deepEqual([tier(f), tier(f, "Iris")], ["B", "C"]);
});

test("an agent that is paused, frozen or out of time is lowered too, and stays held", async t => {
  const f = await assembled(t);
  const identity = new Identity();
  let client = await come(f.stateDirectory, identity, runA);
  const id = await f.start(client, "Sable", "builder", trusted);
  confirmed(await f.submit({ kind: "pause", agentId: id, paused: true }));
  client = await again(f, client, identity, runB);
  assert.deepEqual([tier(f), f.agent("Sable").state], ["B", "paused"]);
  confirmed(await f.submit({ kind: "pause", agentId: id, paused: false }));
  await raise(f, id);
  confirmed(await f.submit({ kind: "freeze", enabled: true }));
  client = await again(f, client, identity, runC);
  assert.deepEqual([tier(f), f.view().frozen], ["B", true]);
  confirmed(await f.submit({ kind: "freeze", enabled: false }));
  await raise(f, id);
  // Its time is over when it starts again. An extension does not bring tier C back.
  f.time.advance(2 * hour);
  client = await again(f, client, identity, runA);
  assert.equal((await client.call({ op: "status" })).error, "unpaired");
  confirmed(await f.submit({ kind: "session", agentId: id, durationMs: 2 * hour, confirmed: false }));
  assert.deepEqual([tier(f), (await client.call({ op: "status" })).tier], ["B", "B"]);
});

test("a restart that cannot be stored lets nobody in, and nothing of it stays", async t => {
  const f = await assembled(t);
  const identity = new Identity();
  const client = await come(f.stateDirectory, identity, runA);
  const id = await f.start(client, "Sable", "builder", trusted);
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  try {
    await client.leave();
    await left(f, client.fingerprint);
    db.exec("CREATE TRIGGER fault BEFORE INSERT ON dash_actions BEGIN SELECT RAISE(ABORT, 'disk'); END");
    const { policyVersion } = f.view();
    await assert.rejects(come(f.stateDirectory, identity, runB), /closed/);
    assert.deepEqual([tier(f), f.view().policyVersion, f.app.sessions.isConnected(identity.fingerprint)], ["C", policyVersion, false]);
    assert.equal(db.prepare("SELECT run FROM dash_runs").get()!.run, runA);
    db.exec("DROP TRIGGER fault");
    await come(f.stateDirectory, identity, runB);
    assert.equal(tier(f), "B");
    // The page and the terminal show no run, and it goes with its session.
    assert.doesNotMatch(JSON.stringify([f.view(), await f.history(), f.terminal]), new RegExp(`${runA}|${runB}`));
    confirmed(await f.submit({ kind: "revoke", agentId: id }));
    assert.equal(db.prepare("SELECT count(*) AS n FROM dash_runs").get()!.n, 0);
  } finally { db.close(); }
});

test("a guest that lost its connection keeps tier C, and one that was started again does not", slow, async t => {
  const { f, box } = await home(t);
  const { binary } = fakeProvider(t);
  const line = await relay(t, f);
  const kept = { kept: { name: keyName, store: box.store }, directory: line.directory };
  const first = await guest(t, f, binary, kept);
  const key = await first.registered();
  const id = await f.start({ fingerprint: key }, "Neon", "reviewer", trusted);
  line.cut();
  await first.registered(2);
  assert.equal(tier(f, "Neon"), "C");
  first.stop();
  await left(f, key);
  const second = await guest(t, f, binary, kept);
  assert.equal(await second.registered(), key);
  assert.deepEqual([f.agent("Neon").id, tier(f, "Neon"), (await acts(f))[0]![0]], [id, "B", "service"]);
});
