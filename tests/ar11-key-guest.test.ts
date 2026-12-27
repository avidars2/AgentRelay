// The lasting key of the managed guest (#51): the real guest code with a name against the real
// service, with a script in place of the provider. The credential store is the stand-in of
// ar11-key-store.ts, never a real one. No model and no real client.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { clientIdentity } from "../src/connector/client-key.js";
import { Problem } from "../src/connector/problem.js";
import type { Result } from "../src/protocol.js";
import { guestsKeepKeys } from "../src/dashboard/text/guest.js";
import { send } from "../src/wire.js";
import { confirmed } from "./ar4-actions-fixture.js";
import { hour } from "./ar4-assembly-fixture.js";
import { delivery, fakeProvider, grant, guest, reaches, relay, settle, tell, twoMachines } from "./ar4-assembly-text-kit.js";
import { until } from "./ar4-devices-kit.js";
import { within } from "./ar4-host-support.js";
import { holdsNothing, home, impostor, keyName, lead, madeUpSecret, program, stored, type Service } from "./ar11-key-kit.js";
import { faster, vault, type Vault } from "./ar11-key-store.js";

const slow = { timeout: 90_000 };
const entry = "guest." + keyName;
const kept = (box: Vault) => ({ kept: { name: keyName, store: box.store } });
const gone = (f: Service, fingerprint: string) => until(() => !f.app.sessions.isConnected(fingerprint), "the guest to leave");
// The command with its option on, and as it is shipped.
const join = (t: TestContext, f: { root: string }, box: Vault, binary: string, ...more: string[]) =>
  program(t, f.root, box, ["dist/tests/ar11-key-join.js", binary, ...more]);
const shipped = (t: TestContext, f: { root: string }, box: Vault, binary: string, ...more: string[]) =>
  program(t, f.root, box, ["dist/src/coordinate.js", "join", binary, ...more]);
// A task that this key accepted and started.
const working = (f: Service, key: string) => f.running({ call: async command => f.app.tasks.request(key, command) as Result });
// Why a guest did not start, as the operator reads it.
async function refusal(starting: Promise<unknown>) {
  try { await starting; } catch (error) {
    assert.ok(error instanceof Problem, String(error));
    return error;
  }
  return assert.fail("It started");
}

test("a restarted guest with a kept key is the same agent, with its working session and tasks", slow, async t => {
  const { f, box } = await home(t);
  const { binary, turns, starts } = fakeProvider(t);
  const first = await guest(t, f, binary, kept(box));
  const key = await first.registered();
  assert.deepEqual(box.names(), [entry]);
  assert.equal(key, clientIdentity("guest", box.secret(entry)).fingerprint);
  assert.deepEqual(first.events.map(item => item.event), ["ready", "key", "registered"]);
  assert.equal(first.seen("key")[0]!.kept, true);
  await lead(f);
  const id = await f.start({ fingerprint: key }, "Neon", "builder");
  const { session } = f.agent("Neon");
  const task = await working(f, key);
  await tell(f, id, "To the first");
  await reaches(f, "To the first", "delivered");
  first.stop();
  await gone(f, key);

  const second = await guest(t, f, binary, kept(box));
  assert.equal(await second.registered(), key);
  assert.deepEqual(f.view().clients, []);
  assert.deepEqual([f.agent("Neon").id, f.agent("Neon").session, f.row(task).owner], [id, session, id]);
  // The service ended the text session with the process, and the next one has another provider.
  await until(() => f.agent("Neon").messaging.available, "the new text session");
  await tell(f, id, "To the second");
  await reaches(f, "To the second", "delivered");
  assert.deepEqual([turns(), starts().length], [["To the first", "To the second"], 2]);
  assert.deepEqual(box.calls(), ["capability", "get", "add", "capability", "get"]);
  holdsNothing(JSON.stringify([first.events, second.events, f.view()]), box, "what the guest and the page show");
  second.stop();
  await f.stop();
  holdsNothing(stored(f), box, "the workspace");
});

test("another secret under the same name is a stranger", slow, async t => {
  const { f, box } = await home(t);
  const { binary, turns } = fakeProvider(t);
  const first = await guest(t, f, binary, kept(box));
  const key = await first.registered();
  const id = await grant(f, key);
  first.stop();
  await gone(f, key);
  box.put(entry, madeUpSecret);
  const other = await guest(t, f, binary, kept(box));
  const print = await other.registered();
  assert.notEqual(print, key);
  assert.deepEqual(f.view().clients.map(item => item.id), [print]);
  assert.deepEqual([f.agent("Neon").id, f.agent("Neon").state], [id, "offline"]);
  await tell(f, id, "For the first only");
  assert.notEqual(delivery(f, "For the first only").state, "delivered");
  assert.deepEqual(turns(), []);
});

test("a second guest with a key in use is refused before its provider starts, and the first goes on", slow, async t => {
  const { f, box } = await home(t);
  const { binary, starts } = fakeProvider(t);
  const first = await guest(t, f, binary, kept(box));
  const id = await grant(f, await first.registered());
  const { code, reason } = await refusal(guest(t, f, binary, kept(box)));
  assert.equal(code, "key_refused");
  assert.match(reason, /A client with this name is connected already/);
  assert.equal(starts().length, 1);
  await tell(f, id, "Still here");
  await reaches(f, "Still here", "delivered");
  assert.equal(first.seen("disconnected").length, 0);
});

test("a damaged or a locked store stops the guest, and nothing new is kept", slow, async t => {
  const { f, box } = await home(t);
  const { binary, starts } = fakeProvider(t);
  for (const [mode, code] of [["damaged", "key_damaged"], ["locked", "key_unavailable"]] as const) {
    box.is(mode);
    const problem = await refusal(guest(t, f, binary, kept(box)));
    assert.equal(problem.code, code);
    assert.match(problem.reason, /does not go on/);
    holdsNothing(problem.reason, box, mode);
    assert.doesNotMatch(problem.reason, /[a-f0-9]{64}/);
  }
  assert.deepEqual([box.names(), starts(), box.calls()], [[], [], ["capability", "get", "capability", "get"]]);
  // Known only after the service registered it. It says no fingerprint then.
  box.is("locked add");
  const late = await guest(t, f, binary, kept(box));
  const ended = await refusal(within(late.done, "the end of the guest"));
  assert.equal(ended.code, "key_unavailable");
  assert.doesNotMatch(ended.reason, /[a-f0-9]{64}/);
  assert.deepEqual(late.events.map(item => item.event), ["ready"]);
  await until(() => f.view().clients.length === 0, "the guest to leave");
  assert.deepEqual(box.names(), []);
  // An entry that is there stays as it is.
  box.put(entry, madeUpSecret);
  box.is("damaged");
  await refusal(guest(t, f, binary, kept(box)));
  assert.equal(box.secret(entry), madeUpSecret);
});

test("without a credential store the guest says so in one line and has a key in memory", slow, async t => {
  const { f, box } = await home(t);
  const { binary } = fakeProvider(t);
  box.is("none");
  const prints = [];
  for (let times = 0; times < 2; times++) {
    const own = await guest(t, f, binary, kept(box));
    prints.push(await own.registered());
    assert.deepEqual(own.seen("key"), [{ event: "key", kept: false,
      reason: "This computer has no credential store that AgentRelay supports. The key is in memory only. After a restart this client is a new agent." }]);
    own.stop();
  }
  assert.notEqual(prints[0], prints[1]);
  assert.deepEqual([box.names(), box.calls()], [[], ["capability", "capability"]]);
});

test("after a revoke the kept key of a guest is that of a stranger", slow, async t => {
  const { f, box } = await home(t);
  const { binary, turns } = fakeProvider(t);
  const first = await guest(t, f, binary, kept(box));
  const key = await first.registered();
  await lead(f);
  const id = await f.start({ fingerprint: key }, "Neon", "builder");
  const task = await working(f, key);
  confirmed(await f.submit({ kind: "revoke", agentId: id }));
  first.stop();
  await gone(f, key);
  const back = await guest(t, f, binary, kept(box));
  assert.equal(await back.registered(), key);
  await until(() => f.view().clients.length === 1, "the stranger in the list");
  assert.equal(f.app.sessions.facts([id]).get(id)!.session, null);
  await tell(f, id, "For the revoked one");
  await tell(f, key, "For the stranger");
  assert.deepEqual([delivery(f, "For the revoked one").state, delivery(f, "For the stranger").state], ["unsupported", "unsupported"]);
  const next = await grant(f, key, "Later");
  assert.notEqual(next, id);
  assert.notEqual(f.row(task).owner, next);
  assert.deepEqual(turns(), []);
});

test("a working session that ended by time stays ended for the kept key of a guest", slow, async t => {
  const { f, box } = await home(t);
  const { binary, turns } = fakeProvider(t);
  const first = await guest(t, f, binary, kept(box));
  const key = await first.registered();
  const id = await grant(f, key);
  first.stop();
  await gone(f, key);
  f.time.advance(2 * hour);
  const back = await guest(t, f, binary, kept(box));
  await back.registered();
  assert.deepEqual([f.agent("Neon").state, f.agent("Neon").messaging.available], ["expired", false]);
  await tell(f, id, "Too late");
  assert.deepEqual(turns(), []);
  confirmed(await f.submit({ kind: "session", agentId: id, durationMs: 2 * hour, confirmed: false }));
  await until(() => f.agent("Neon").messaging.available, "the text session");
});

test("an entry copied from a task client or a chat gives a guest another key", slow, async t => {
  const { f, box } = await home(t);
  const { binary } = fakeProvider(t);
  box.put(entry, madeUpSecret);
  box.put("task.other", madeUpSecret);
  box.put("chat.other", madeUpSecret);
  const own = await (await guest(t, f, binary, kept(box))).registered();
  assert.equal(own, clientIdentity("guest", madeUpSecret).fingerprint);
  assert.notEqual(own, clientIdentity("task", madeUpSecret).fingerprint);
  const other = await guest(t, f, binary, { kept: { name: "other", store: box.store } });
  assert.notEqual(await other.registered(), own);
  assert.notEqual(box.secret("guest.other"), madeUpSecret);
});

test("a name is kept only after the service registered the guest", slow, async t => {
  const { binary, starts } = fakeProvider(t);
  const wrong = "0".repeat(32);
  for (const [code, answer] of [["key_refused", socket => socket.destroy()],
    ["wrong_service", socket => send(socket, { workspace: "ar3", fingerprint: wrong })]] as [string, Parameters<typeof impostor>[1]][]) {
    const place = await impostor(t, answer);
    assert.equal((await refusal(guest(t, { stateDirectory: place.directory } as Service, binary, kept(place.box)))).code, code);
    assert.deepEqual([place.box.names(), place.box.calls()], [[], ["capability", "get"]]);
  }
  assert.deepEqual(starts(), []);
  // The key is proven, and the service refuses the guest itself.
  const { f, box } = await home(t);
  const lost = await guest(t, f, binary, { ...kept(box), machine: "Nobody" });
  await within(lost.done, "the end of the guest");
  assert.deepEqual(lost.events.map(item => item.event), ["ready", "refused"]);
  assert.deepEqual([box.names(), box.calls()], [[], ["capability", "get"]]);
  // A provider that does not start leaves nothing either.
  await assert.rejects(guest(t, f, "/nonexistent/provider", kept(box)), /The provider did not start/);
  assert.deepEqual(box.names(), []);
});

test("when another process was faster with a new name, its key counts for the guest", slow, async t => {
  const { f, box } = await home(t);
  const { binary, starts } = fakeProvider(t);
  box.is("race");
  const own = await guest(t, f, binary, kept(box));
  const key = await own.registered();
  assert.equal(key, clientIdentity("guest", faster).fingerprint);
  assert.deepEqual(own.events.map(item => item.event), ["ready", "key", "registered"]);
  await until(() => f.view().clients.length === 1, "only one client");
  const id = await grant(f, key);
  await tell(f, id, "To the right key");
  await reaches(f, "To the right key", "delivered");
  assert.equal(starts().length, 1);

  // The faster one is still there.
  const g = await home(t);
  g.box.is("race");
  const there = await g.f.peer(clientIdentity("guest", faster));
  const late = await guest(t, g.f, binary, kept(g.box));
  assert.equal((await refusal(within(late.done, "the end of the guest"))).code, "key_refused");
  assert.equal(late.seen("registered").length, 0);
  assert.equal(there.socket.destroyed, false);
});

test("a connection that is lost while a new name is being kept leads to one guest with the right key", slow, async t => {
  for (const mode of ["works", "race"] as const) {
    const { f, box } = await home(t);
    const line = await relay(t, f);
    const { binary } = fakeProvider(t);
    box.is(mode);
    let open = () => {}, asked = 0;
    const held = new Promise<void>(done => { open = done; });
    const store = () => ({ ...box.store(), async add(name: string, secret: string) {
      asked++;
      await held;
      return box.store().add(name, secret);
    } });
    const own = await guest(t, f, binary, { kept: { name: keyName, store }, directory: line.directory });
    await until(() => asked, "the store to be asked");
    line.cut();
    await until(() => own.seen("disconnected").length && own.status().connected, "the guest to come back");
    // It does not name a key that is not kept.
    assert.equal(own.seen("registered").length, 0);
    line.cut();
    open();
    const key = await own.registered();
    assert.equal(key, clientIdentity("guest", box.secret(entry)).fingerprint);
    await settle(200);
    assert.deepEqual([asked, own.status().connected, own.seen("waiting").length], [1, true, 0]);
    assert.deepEqual(f.view().clients.map(item => item.id), [key]);
  }
});

test("a guest of a paired machine keeps its key and its working session there", slow, async t => {
  const { host, away, linked } = await twoMachines(t);
  await linked();
  const { binary } = fakeProvider(t);
  const box = vault(away.root);
  const start = () => guest(t, away, binary, { ...kept(box), machine: "Studio" });
  const first = await start();
  const key = await first.registered();
  assert.deepEqual(first.events.map(item => item.event).filter(name => name !== "ready").slice(0, 3), ["key", "carried", "registered"]);
  const id = await grant(host, key);
  first.stop();
  await gone(host, key);
  assert.equal(await (await start()).registered(), key);
  await until(() => host.agent("Neon").messaging.available, "the text session");
  assert.equal(host.agent("Neon").id, id);
  assert.deepEqual(host.view().clients, []);
});

test("the command keeps a key only with --name, and says what the service will not do after a crash", slow, async t => {
  const { f, box } = await home(t);
  const { binary, turns } = fakeProvider(t);
  const registered = async (run: ReturnType<typeof program>) => {
    const shown = () => run.frames().find(item => item.event === "registered");
    await until(() => shown() || run.child.exitCode !== null, "the registration", 20_000);
    return String(shown()!.fingerprint);
  };
  const plain = join(t, f, box, binary);
  await registered(plain);
  plain.child.stdin.end();
  assert.equal(await plain.exit(), 0);
  assert.deepEqual([box.calls(), plain.frames().some(item => item.event === "key")], [[], false]);

  const first = join(t, f, box, binary, "--name", keyName);
  const key = await registered(first);
  const id = await grant(f, key);
  await tell(f, id, "Before the crash");
  await reaches(f, "Before the crash", "delivered");
  first.child.kill("SIGKILL");
  await first.exit();
  await gone(f, key);
  // The text session waits for the process that is gone, so the next one ends it.
  const second = join(t, f, box, binary, "--name", keyName);
  assert.equal(await registered(second), key);
  assert.equal(f.agent("Neon").id, id);
  await until(() => !f.agent("Neon").messaging.available, "the end of the text session");
  second.child.stdin.end();
  assert.equal(await second.exit(), 0);
  // Once it was stopped in order, the next start has a new one.
  const third = join(t, f, box, binary, "--name", keyName);
  assert.equal(await registered(third), key);
  await until(() => f.agent("Neon").messaging.available, "the new text session");
  await tell(f, id, "After it");
  await reaches(f, "After it", "delivered");
  assert.deepEqual(turns(), ["Before the crash", "After it"]);

  box.is("damaged");
  const damaged = join(t, f, box, binary, "--name", keyName);
  assert.equal(await damaged.exit(), 1);
  assert.deepEqual(damaged.frames().map(item => item.event), ["setup_failed"]);
  assert.match(String(damaged.frames()[0]!.reason), /cannot be used/);
  const wrong = join(t, f, box, binary, "--name", "Not.A.Name");
  assert.equal(await wrong.exit(), 1);
  assert.match(wrong.seen.err, /^Usage: /);
  for (const run of [first, second, third, damaged, wrong]) holdsNothing(run.seen.out + run.seen.err, box, "the output");
});

test("the shipped command refuses --name before it asks for a store, a service or a provider", slow, async t => {
  assert.equal(guestsKeepKeys, false);
  const { f, box } = await home(t);
  const { binary, starts } = fakeProvider(t);
  let connections = 0;
  f.app.sessions.onChange(() => { connections = Math.max(connections, f.app.sessions.connected().length); });
  for (const args of [["--name", keyName], ["--name=" + keyName], ["Studio", "--name", keyName]]) {
    const run = shipped(t, f, box, binary, ...args);
    assert.equal(await run.exit(), 1);
    assert.deepEqual([run.seen.out, run.seen.err], ["", "The option --name is not available for guests yet. Start the guest without it.\n"]);
  }
  assert.deepEqual([box.calls(), box.names(), starts(), connections], [[], [], [], 0]);
  // The usage does not offer it, and says how to write a machine name that looks like an option.
  const wrong = shipped(t, f, box, binary, "one", "two");
  assert.equal(await wrong.exit(), 1);
  assert.match(wrong.seen.err, /^Usage: /);
  assert.doesNotMatch(wrong.seen.err, /--name/);
  assert.match(wrong.seen.err, /has to follow --,/);
  // Without the option it starts as before.
  const plain = shipped(t, f, box, binary);
  await until(() => plain.frames().some(item => item.event === "registered"), "the registration", 20_000);
  plain.child.stdin.end();
  assert.equal(await plain.exit(), 0);
  assert.deepEqual(box.calls(), []);
  // Neither the environment nor a file can turn it on, because the constant asks for nothing.
  assert.match(readFileSync("src/dashboard/text/guest.ts", "utf8"), /^export const guestsKeepKeys = false;$/m);
  assert.match(readFileSync("src/coordinate.ts", "utf8"), /runGuest\(process\.argv\.slice\(3\)\);/);
});

test("a stop while the store is slow starts no provider and keeps no name", slow, async t => {
  const { f, box } = await home(t);
  const { binary, starts } = fakeProvider(t);
  let connections = 0;
  f.app.sessions.onChange(() => { connections += f.app.sessions.connected().length; });
  box.is("held");
  const typed = join(t, f, box, binary, "--name", keyName);
  await until(() => box.calls().includes("get"), "the store to be asked", 20_000);
  typed.child.stdin.write("stop\n");
  // The answer to a line that came after it shows that it was read.
  typed.child.stdin.write("status\n");
  await typed.frame(0);
  box.is("works");
  assert.equal(await typed.exit(), 0);
  assert.deepEqual(typed.frames().map(item => item.event), ["status"]);
  assert.deepEqual([starts(), box.names(), box.calls()], [[], [], ["capability", "get"]]);

  // The same for the end of its time.
  box.is("held");
  const starting = guest(t, f, binary, { ...kept(box), lifetimeMs: 50 });
  await settle(200);
  box.is("works");
  const late = await starting;
  await within(late.done, "the end of the guest");
  await settle(200);
  assert.deepEqual(late.events.map(item => item.event), ["time_over"]);
  assert.deepEqual([starts(), box.names()], [[], []]);
  // Neither of the two came to the service any more.
  assert.equal(connections, 0);
});
