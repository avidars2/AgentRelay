// The lasting key of the task client (#51): the built program with --name against the real
// service. The credential store is the stand-in of ar11-key-store.ts, never a real one.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { clientArguments, clientIdentity } from "../src/connector/client-key.js";
import { chatIdentity } from "../src/connector/key.js";
import { Identity, send } from "../src/wire.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour } from "./ar4-assembly-fixture.js";
import { until } from "./ar4-devices-kit.js";
import { disposable } from "./helpers.js";
import { holdsNothing, home, impostor, keyName, lead, madeUpSecret, program, stored, type Service } from "./ar11-key-kit.js";
import { faster, vault, type Vault } from "./ar11-key-store.js";

const slow = { timeout: 90_000 };
const entry = "task." + keyName;
const named = ["--name", keyName];

// A task client that said hello. Each command gets the next line.
async function client(t: TestContext, f: { root: string }, box: Vault, args = named) {
  const run = program(t, f.root, box, ["dist/src/tasks.js", "client", ...args]);
  const { fingerprint } = await run.frame(0) as { fingerprint: string };
  let line = 0;
  return { ...run, fingerprint,
    async call(command: object) {
      run.child.stdin.write(JSON.stringify(command) + "\n");
      return run.frame(++line);
    },
    async leave() {
      run.child.stdin.end();
      assert.equal(await run.exit(), 0);
    } };
}
const gone = (f: Service, fingerprint: string) => until(() => !f.app.sessions.isConnected(fingerprint), "the client to leave");

test("a secret gives another key for each kind, and the same key in every version", () => {
  const prints = [clientIdentity("task", madeUpSecret), clientIdentity("guest", madeUpSecret), new Identity(madeUpSecret),
    chatIdentity(madeUpSecret, ""), chatIdentity(madeUpSecret, "codex th_1")].map(key => key.fingerprint);
  assert.equal(new Set(prints).size, 5);
  assert.deepEqual(prints.slice(0, 2), ["7875a03fe3001b0ef05d2312ee992d42", "d98d5acfb74ecc1b798f5c0f087b3aa8"]);
});

test("a secret of another form gives no key", () => {
  for (const secret of ["", "zz", "5e".repeat(31), "5E".repeat(32), "5e".repeat(33), "5e".repeat(32) + "\n"]) {
    for (const make of [() => clientIdentity("task", secret), () => clientIdentity("guest", secret), () => chatIdentity(secret, "")]) {
      assert.throws(make, { damaged: true });
    }
  }
});

test("only --name and what the client takes is a command line", () => {
  assert.deepEqual(clientArguments(["--name", "a.b1"], 0), { name: "a.b1", others: [] });
  assert.deepEqual(clientArguments(["/bin/x", "--name=desk", "Studio"], 2), { name: "desk", others: ["/bin/x", "Studio"] });
  assert.deepEqual(clientArguments([], 0), { name: undefined, others: [] });
  for (const args of [["--name"], ["--name", ""], ["--name", "A"], ["--name", "a/b"], ["--name", ".a"], ["--name", "x".repeat(41)], ["--nmae", "a"], ["--nmae=a"], ["--name", "a", "--name", "b"], ["--name=a", "--name=a"], ["a"], ["--name", "a", "b"]]) {
    assert.equal(clientArguments(args, 0), null, args.join(" "));
  }
});

test("a restarted task client with a kept key is the same agent, with its working session and tasks", slow, async t => {
  const { f, box } = await home(t);
  const first = await client(t, f, box);
  assert.deepEqual(box.names(), [entry]);
  assert.equal(first.fingerprint, clientIdentity("task", box.secret(entry)).fingerprint);
  assert.match(first.seen.err, /^The key is kept\..*\n$/);
  await lead(f);
  const id = await f.start(first, "Sable", "builder");
  const { session } = f.agent("Sable");
  const task = await f.running(first);
  first.child.kill("SIGKILL");
  await first.exit();
  await gone(f, first.fingerprint);
  assert.equal(f.agent("Sable").state, "offline");

  const second = await client(t, f, box);
  assert.equal(second.fingerprint, first.fingerprint);
  assert.deepEqual(f.view().clients, []);
  assert.deepEqual([f.agent("Sable").id, f.agent("Sable").session], [id, session]);
  assert.equal(((await second.call({ op: "read", id: task })).job as { phase: string }).phase, "running");
  assert.equal((await f.step(second, "report", task, { evidence: "a".repeat(40) })).phase, "verification");
  // Asked once more and nothing added.
  assert.deepEqual(box.calls(), ["capability", "get", "add", "capability", "get"]);

  // The same after a restart of the service, which ends the client.
  await f.restart();
  assert.equal(await second.exit(), 0);
  const third = await client(t, f, box);
  assert.equal(third.fingerprint, first.fingerprint);
  assert.equal(((await third.call({ op: "read", id: task })).job as { phase: string }).phase, "verification");
  assert.deepEqual(f.view().clients, []);
  await third.leave();
  for (const [what, run] of Object.entries({ first, second, third })) holdsNothing(run.seen.out + run.seen.err, box, what);
  await f.stop();
  holdsNothing(stored(f), box, "the workspace");
});

test("another secret under the same name is a stranger", slow, async t => {
  const { f, box } = await home(t);
  const first = await client(t, f, box);
  await lead(f);
  await f.start(first, "Sable", "builder");
  const task = await f.running(first);
  await first.leave();
  await gone(f, first.fingerprint);
  box.put(entry, madeUpSecret);
  const other = await client(t, f, box);
  assert.notEqual(other.fingerprint, first.fingerprint);
  assert.equal((await other.call({ op: "read", id: task })).error, "unpaired");
  await until(() => f.view().clients.length === 1, "the stranger in the list");
  assert.equal(f.agent("Sable").state, "offline");
});

test("a second task client with a key in use is refused, and the first goes on", slow, async t => {
  const { f, box } = await home(t);
  const first = await client(t, f, box);
  await lead(f);
  await f.start(first, "Sable", "builder");
  const second = program(t, f.root, box, ["dist/src/tasks.js", "client", ...named]);
  assert.equal(await second.exit(), 1);
  assert.equal(second.seen.out, "");
  assert.match(second.seen.err, /^The AgentRelay service refused this key\. A client with this name is connected already.*\n$/);
  assert.equal((await first.call({ op: "status" })).error, undefined);
  holdsNothing(second.seen.err, box, "the refusal");
  // Once the first is gone, whoever has the secret is that client. The documents say so.
  await first.leave();
  await gone(f, first.fingerprint);
  assert.equal((await client(t, f, box)).fingerprint, first.fingerprint);
});

test("a damaged or a locked store stops the task client, and nothing new is kept", slow, async t => {
  const { f, box } = await home(t);
  for (const [mode, says, calls] of [["damaged", /cannot be used\..*Choose another name\./, ["capability", "get"]],
    ["locked", /may be locked\..*does not go on\./, ["capability", "get"]],
    ["locked add", /may be locked\..*does not go on\./, ["capability", "get", "add"]]] as const) {
    box.is(mode);
    const before = box.calls().length;
    const run = program(t, f.root, box, ["dist/src/tasks.js", "client", ...named]);
    assert.equal(await run.exit(), 1, mode);
    assert.equal(run.seen.out, "", mode);
    assert.match(run.seen.err, says);
    assert.equal(run.seen.err.trim().split("\n").length, 1);
    assert.doesNotMatch(run.seen.err, /[a-f0-9]{64}/);
    holdsNothing(run.seen.err, box, mode);
    assert.deepEqual(box.calls().slice(before), calls);
    assert.deepEqual(box.names(), []);
    await until(() => f.app.sessions.connected().length === 0, "nobody to be connected");
  }
  // An entry that is there stays as it is.
  box.put(entry, madeUpSecret);
  for (const mode of ["damaged", "locked"] as const) {
    box.is(mode);
    assert.equal(await program(t, f.root, box, ["dist/src/tasks.js", "client", ...named]).exit(), 1);
    assert.deepEqual([box.names(), box.secret(entry)], [[entry], madeUpSecret]);
  }
});

test("without a credential store the task client says so in one line and has a key in memory", slow, async t => {
  const { f, box } = await home(t);
  box.is("none");
  const first = await client(t, f, box);
  assert.equal(first.seen.err, "This computer has no credential store that AgentRelay supports. The key is in memory only. After a restart this client is a new agent.\n");
  await first.leave();
  assert.notEqual((await client(t, f, box)).fingerprint, first.fingerprint);
  assert.deepEqual([box.names(), box.calls()], [[], ["capability", "capability"]]);
});

test("without a name the task client never asks for the store and says nothing more than before", slow, async t => {
  const { f, box } = await home(t);
  box.put(entry, madeUpSecret);
  const first = await client(t, f, box, []);
  assert.deepEqual(first.frames(), [{ workspace: "ar3", fingerprint: first.fingerprint }]);
  await first.leave();
  const second = await client(t, f, box, []);
  await second.leave();
  assert.notEqual(second.fingerprint, first.fingerprint);
  assert.deepEqual([first.seen.err, second.seen.err, box.calls()], ["", "", []]);
});

test("after a revoke the kept key of a task client is that of a stranger", slow, async t => {
  const { f, box } = await home(t);
  const first = await client(t, f, box);
  await lead(f);
  const id = await f.start(first, "Sable", "builder");
  const task = await f.running(first);
  confirmed(await f.submit({ kind: "revoke", agentId: id }));
  // The service ends the connection, and the program with it.
  assert.equal(await first.exit(), 0);
  const back = await client(t, f, box);
  assert.equal(back.fingerprint, first.fingerprint);
  for (const command of [{ op: "status" }, { op: "read", id: task }]) assert.equal((await back.call(command)).error, "unpaired");
  assert.deepEqual(f.view().clients.map(item => item.id), [first.fingerprint]);
  // Only a new working session makes it an agent, and that is another one without the old tasks.
  const next = await f.start(back, "Iris", "builder");
  assert.notEqual(next, id);
  assert.equal((await f.step(back, "report", task, { evidence: "a".repeat(40) })).error, "forbidden");
});

test("a working session that ended by time stays ended for a kept key until the operator extends it", slow, async t => {
  const { f, box } = await home(t);
  const first = await client(t, f, box);
  await lead(f);
  const id = await f.start(first, "Sable", "builder");
  const task = await f.running(first);
  await first.leave();
  await gone(f, first.fingerprint);
  f.time.advance(2 * hour);
  const back = await client(t, f, box);
  assert.equal((await back.call({ op: "read", id: task })).error, "unpaired");
  assert.equal(f.agent("Sable").state, "expired");
  confirmed(await f.submit({ kind: "session", agentId: id, durationMs: 2 * hour, confirmed: false }));
  assert.equal((await back.call({ op: "read", id: task })).error, undefined);
});

test("an entry copied from a guest or a chat gives a task client another key", slow, async t => {
  const { f, box } = await home(t);
  box.put(entry, madeUpSecret);
  const { fingerprint } = await client(t, f, box);
  assert.equal(fingerprint, clientIdentity("task", madeUpSecret).fingerprint);
  assert.notEqual(fingerprint, clientIdentity("guest", madeUpSecret).fingerprint);
  // It looks for its own entry only.
  box.put("guest.other", madeUpSecret);
  box.put("chat.other", madeUpSecret);
  const other = await client(t, f, box, ["--name", "other"]);
  assert.notEqual(other.fingerprint, fingerprint);
  assert.notEqual(box.secret("task.other"), madeUpSecret);
});

test("a name is kept only after the service took the key", slow, async t => {
  const wrong = "0".repeat(32);
  for (const [says, answer] of [[/refused this key/, socket => socket.destroy()],
    [/did not name the key of this client/, socket => send(socket, { workspace: "ar3", fingerprint: wrong })]] as [RegExp, Parameters<typeof impostor>[1]][]) {
    const place = await impostor(t, answer);
    const run = program(t, place.root, place.box, ["dist/src/tasks.js", "client", ...named]);
    assert.equal(await run.exit(), 1);
    assert.equal(run.seen.out, "");
    assert.match(run.seen.err, says);
    assert.deepEqual([place.box.names(), place.box.calls()], [[], ["capability", "get"]]);
  }
});

test("when another process was faster with a new name, its key counts", slow, async t => {
  const { f, box } = await home(t);
  box.is("race");
  const own = await client(t, f, box);
  assert.equal(own.fingerprint, clientIdentity("task", faster).fingerprint);
  assert.equal(own.frames().length, 1);
  await until(() => f.app.sessions.connected().length === 1, "only one connection");
  await own.leave();
  await gone(f, own.fingerprint);

  // The faster one is still there.
  const g = await home(t);
  g.box.is("race");
  const there = await g.f.peer(clientIdentity("task", faster));
  const late = program(t, g.f.root, g.box, ["dist/src/tasks.js", "client", ...named]);
  assert.equal(await late.exit(), 1);
  assert.equal(late.seen.out, "");
  assert.match(late.seen.err, /connected already/);
  assert.equal(there.socket.destroyed, false);
});

test("a second connection that cannot be opened ends the task client with one line", slow, async t => {
  for (const [undo, says] of [["open place", /^The client could not start\.\n$/], ["no socket", /^The AgentRelay service ended the connection\..*\n$/]] as const) {
    const { f, box } = await home(t);
    box.is("held add");
    const run = program(t, f.root, box, ["dist/src/tasks.js", "client", ...named]);
    await until(() => box.calls().includes("add"), "the store to be asked", 20_000);
    // Another process is faster, so the client has to connect again and cannot.
    if (undo === "open place") chmodSync(f.stateDirectory, 0o755);
    else unlinkSync(join(f.stateDirectory, "tasks.sock"));
    box.is("race");
    const code = await run.exit();
    if (undo === "open place") chmodSync(f.stateDirectory, 0o700);
    assert.deepEqual([code, run.seen.out], [1, ""], undo);
    assert.match(run.seen.err, says);
    await until(() => f.app.sessions.connected().length === 0, "nobody to be connected");
  }
});

test("a wrong command line and a missing service reach no store", slow, async t => {
  const root = disposable(t), box = vault(root);
  for (const args of [["--name", "Not.A.Name"], ["--nmae", "mistyped"], ["--nmae=mistyped"], ["surplus"]]) {
    const run = program(t, root, box, ["dist/src/tasks.js", "client", ...args]);
    assert.equal(await run.exit(), 1);
    assert.match(run.seen.err, /^Usage: /);
    assert.equal(run.seen.err.includes(args.at(-1)!), false);
  }
  const directory = join(root, "Library/Application Support/AgentRelay/ar3");
  for (const make of [() => {}, () => { mkdirSync(directory, { recursive: true, mode: 0o700 }); }]) {
    make();
    const run = program(t, root, box, ["dist/src/tasks.js", "client", ...named]);
    assert.equal(await run.exit(), 1);
    assert.match(run.seen.err, /^The AgentRelay service is not running on this computer\./);
  }
  assert.deepEqual([box.calls(), box.names()], [[], []]);
});
