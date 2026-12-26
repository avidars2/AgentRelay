// Device trust under hostile connections, slow or broken stores and a
// database that refuses to write. Loopback and in-memory stores only.
import "./no-store.js";
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, createServer, Socket, type AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { DeviceIntent } from "../src/dashboard/devices/index.js";
import { crowdedOut } from "../src/dashboard/devices/links.js";
import { DeviceRecords } from "../src/dashboard/devices/records.js";
import { newIdentitySecret } from "../src/dashboard/devices/identity.js";
import {
  confirmed, decision, device, gone, linked, loopback, pair, pause, refused, retryNow, scripted, station, trustScripted, until,
  type Station
} from "./ar4-devices-kit.js";

const rows = (a: Station) => a.db.prepare("SELECT machine, trust, cleanup FROM dash_device_machines").all().map(row => ({ ...row }));

// Another connection holds the write lock, so every write here fails.
function lock(t: TestContext, of: Station) {
  const other = new DatabaseSync(of.path);
  other.exec("BEGIN IMMEDIATE");
  const free = () => { if (other.isOpen) { other.exec("ROLLBACK"); other.close(); } };
  t.after(free);
  return free;
}

test("silent connections never keep a paired machine out and are closed after five seconds", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const peer = await scripted(a.devices.port()!);
  await trustScripted(a, peer);
  const open = new Set<Socket>();
  const ended: Promise<void>[] = [];
  const started = Date.now();
  for (let index = 0; index < 40; index++) {
    const socket = connect(a.devices.port()!, loopback);
    open.add(socket);
    ended.push(gone(socket).then(() => { open.delete(socket); }));
    await once(socket, "connect");
  }
  t.after(() => { for (const socket of open) socket.destroy(); });
  await until(() => open.size <= 4, "all but four to be closed at once");
  assert.ok(Date.now() - started < 4000);
  assert.ok(a.devices.refusals().crowded >= 36);

  // From the same address, while the places are full.
  const link = await peer.open();
  assert.deepEqual(await link.hear(), { op: "ready" });
  link.say({ op: "ready" });
  link.say({ op: "data", sequence: 1, body: "through" });
  await until(() => a.messages.length === 1, "a message");
  // More silent ones do not end the link either.
  for (let index = 0; index < 10; index++) {
    const socket = connect(a.devices.port()!, loopback);
    open.add(socket);
    ended.push(gone(socket).then(() => { open.delete(socket); }));
  }
  await Promise.all(ended);
  assert.ok(Date.now() - started < 9000);
  assert.equal(a.row(peer.machine)!.connected, true);
  link.say({ op: "data", sequence: 2, body: "still open" });
  await until(() => a.messages.length === 2, "a second message");
  link.socket.destroy();
});

test("places for unproven connections are bounded for each address and over all of them", () => {
  type Place = { group: string | null; shared: boolean; since: number; id: number };
  let now = 0;
  const places = new Set<Place>();
  let id = 0;
  const add = (group: string, shared = true) => {
    const place = { group, shared, since: now, id: ++id };
    places.add(place);
    const out: number[] = [];
    for (let next = crowdedOut(places, place, now); next; next = crowdedOut(places, place, now)) {
      places.delete(next);
      out.push(next.id);
    }
    return out;
  };
  for (let index = 0; index < 4; index++) assert.deepEqual(add("host x"), []);
  assert.deepEqual(add("host x"), [1]);
  for (let index = 0; index < 12; index++) assert.deepEqual(add("host " + index), []);
  now += 2000;
  // The address with the most gives way, not the ones with a single connection.
  assert.deepEqual(add("host new"), [2]);
  // Known addresses and approved keys have their own places.
  for (let index = 0; index < 4; index++) assert.deepEqual(add("host paired", false), []);
  assert.deepEqual(add("host paired", false), [19]);
  const shared = () => [...places].filter(place => place.shared);
  for (let index = 100; index < 115; index++) add("host " + index);
  assert.equal(shared().length, 16);
  // All of them are young now. None of those can be ended by another address.
  for (let index = 115; index < 355; index++) assert.ok(!add("host " + index).some(gone => gone > 24));
  const young = shared().map(place => place.id);
  assert.equal(young.length, 256);
  assert.deepEqual(add("host late"), [id]);
  assert.deepEqual(shared().map(place => place.id), young);
  // Once they had their time, a newcomer gets a place again and the rest is cut back.
  now += 2000;
  add("host next");
  assert.equal(shared().length, 16);
  assert.ok(shared().some(place => place.group === "host next"));
  assert.equal([...places].filter(place => !place.shared).length, 4);
  // A link uses no place at all.
  const link = { group: null, shared: false, since: 0, id: 0 };
  places.add(link);
  assert.equal(crowdedOut(places, link, now), undefined);
});

test("a dialed address that never answers is given up, and closing waits for nobody", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const accepted: Promise<void>[] = [];
  const mute = createServer(socket => { accepted.push(gone(socket)); socket.resume(); });
  mute.listen(0, loopback);
  await once(mute, "listening");
  t.after(() => mute.close());
  const { port } = mute.address() as AddressInfo;
  const started = Date.now();
  assert.equal(a.devices.dial(loopback, port), true);
  assert.equal(a.devices.dial(loopback, port), false);
  await until(() => accepted.length === 1, "the dial");
  await accepted[0];
  const waited = Date.now() - started;
  assert.ok(waited > 4000 && waited < 8000, "gave up after " + waited + " ms");

  // The other end may see the close a moment before this side does.
  await until(() => a.devices.dial(loopback, port), "the route to be free");
  await until(() => accepted.length === 2, "the second dial");
  const silent = connect(a.devices.port()!, loopback);
  const ended = gone(silent);
  await once(silent, "connect");
  const closing = Date.now();
  a.devices.close();
  await Promise.all([accepted[1], ended]);
  assert.ok(Date.now() - closing < 1000);
});

// The timers of quiet links, run only by the test. With a short real one a machine that
// stands still for a moment misses the answer, and the link is closed although it is alive.
const idleMs = 61_000;
function quietTimers(t: TestContext) {
  type Quiet = { armed: boolean; run(): void };
  // Those of open links, oldest first.
  const running = new Set<Quiet>();
  const { setTimeout: real, clearTimeout: clear } = globalThis;
  const set = (run: () => void, ms?: number, ...rest: never[]) => {
    if (ms !== idleMs) return real(run, ms, ...rest);
    const timer = { armed: true, run, unref: () => timer, refresh: () => { timer.armed = true; return timer; } };
    running.add(timer);
    return timer;
  };
  t.mock.method(globalThis, "setTimeout", Object.assign(set, real) as unknown as typeof setTimeout);
  t.mock.method(globalThis, "clearTimeout", (timer: never) => { if (!running.delete(timer)) clear(timer); });
  // Nothing came for the whole time. Returns whether the service would notice the next time.
  const pass = (timer: Quiet) => {
    assert.equal(timer.armed, true, "the time runs");
    timer.armed = false;
    timer.run();
    return timer.armed;
  };
  return { running, pass,
    // The same, and then something comes. That starts the time again.
    async answered(timer: Quiet) {
      assert.equal(pass(timer), true);
      timer.armed = false;
      await until(() => timer.armed, "the answer");
    } };
}

test("a quiet link must answer, and one that does not is closed", { timeout: 30_000 }, async t => {
  const quiet = quietTimers(t);
  const a = await station(t, "Studio Mac", { idleMs }).open();
  const b = await station(t, "Build laptop", { idleMs }).open();
  await pair(a, b);
  // Both ends may have dialed. Then one of the two connections still ends.
  const connections = (of: Station) => (of.devices as unknown as { links: { slots: Set<unknown> } }).links.slots.size;
  await until(() => connections(a) === 1 && connections(b) === 1 && quiet.running.size === 2, "one link");
  // One end asks at a time, so what it hears is the answer.
  for (let round = 0; round < 3; round++) for (const timer of [...quiet.running]) await quiet.answered(timer);
  for (const side of [a, b]) assert.equal(side.events().includes("disconnected"), false);
  assert.ok(a.row(b.id)!.connected && b.row(a.id)!.connected);

  const peer = await scripted(a.devices.port()!);
  await trustScripted(a, peer);
  const link = await peer.open();
  assert.deepEqual(await link.hear(), { op: "ready" });
  link.say({ op: "ready" });
  await until(() => quiet.running.size === 3, "the link");
  const timer = [...quiet.running][2]!;
  const answer = quiet.answered(timer);
  assert.deepEqual(await link.hear(), { op: "beat" });
  link.say({ op: "alive" });
  await answer;
  assert.equal(quiet.pass(timer), true);
  assert.deepEqual(await link.hear(), { op: "beat" });
  assert.equal(a.row(peer.machine)!.connected, true);
  // No answer to that one.
  quiet.pass(timer);
  await link.closed;
  await until(() => a.row(peer.machine)!.connected === false, "the dead link");
});

test("a revoked key stays out under every machine id until the operator pairs it anew", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const secret = newIdentitySecret();
  const port = a.devices.port()!;
  const peer = await scripted(port, { secret, machine: "1".repeat(32) });
  const alias = await scripted(port, { secret, machine: "2".repeat(32), name: "Friendly" });
  const turnedAway = async (who: typeof peer) => {
    const attempt = await who.open();
    assert.deepEqual(await attempt.hear(), { op: "pending" });
    await attempt.closed;
  };
  // Both ids are shown before either is approved. One key is one machine.
  await turnedAway(alias);
  await trustScripted(a, peer);
  const taken = refused(await a.devices.act(device(alias.machine, "trust", alias.fingerprint)), "conflict");
  assert.match(taken.message, /already stored/);
  confirmed(await a.devices.act(device(alias.machine, "forget")));
  await turnedAway(alias);
  assert.equal(a.row(alias.machine), undefined);
  assert.equal(a.devices.refusals().key_in_use, 1);

  confirmed(await a.devices.act(device(peer.machine, "revoke")));
  for (let restart = 0; restart < 2; restart++) {
    const { revoked } = a.devices.refusals();
    await turnedAway(peer);
    await turnedAway(alias);
    assert.deepEqual(a.devices.list().map(row => [row.id, row.trust]).slice(1), [[peer.machine, "revoked"]]);
    assert.equal(a.devices.refusals().revoked, revoked + 2);
    refused(await a.devices.act(device(alias.machine, "trust", alias.fingerprint)), "unknown_target");
    await a.reopen();
  }

  // Forgetting is a decision of the operator. The key is then a stranger and nothing more.
  confirmed(await a.devices.act(device(peer.machine, "forget")));
  await turnedAway(alias);
  assert.deepEqual([a.row(alias.machine)!.trust, a.row(alias.machine)!.connected], ["unpaired", false]);
  confirmed(await a.devices.act(device(alias.machine, "trust", alias.fingerprint)));
});

test("a revoke during a changed identity keeps both keys out", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const port = a.devices.port()!;
  const machine = "1".repeat(32);
  const old = await scripted(port, { machine });
  await trustScripted(a, old);
  const fresh = await scripted(port, { machine });
  await (await fresh.open()).closed;
  assert.equal(a.row(machine)!.trust, "changed");
  confirmed(await a.devices.act(device(machine, "revoke")));
  await a.reopen();
  for (const secret of [old.secret, fresh.secret]) {
    const alias = await scripted(port, { secret, machine: "2".repeat(32) });
    await (await alias.open()).closed;
    assert.equal(a.row(alias.machine), undefined);
  }
  assert.equal(a.devices.refusals().revoked, 2);
});

test("a database that refuses writes costs one link, never the process", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  const c = await scripted(a.devices.port()!, { machine: "c".repeat(32) });
  await pair(a, b);
  await trustScripted(a, c);
  const held = await c.open();
  assert.deepEqual(await held.hear(), { op: "ready" });
  held.say({ op: "ready" });
  await until(() => a.row(c.machine)!.connected, "the second link");

  // The write in the close callback of the socket fails.
  let free = lock(t, a);
  held.socket.destroy();
  await until(() => a.row(c.machine)!.connected === false, "the disconnect");
  assert.deepEqual(a.events(c.machine).slice(-2), ["not_saved", "disconnected"]);
  assert.equal(a.row(b.id)!.connected, true);
  assert.equal(a.devices.send(b.id, "still serving"), true);
  await until(() => b.messages.length === 1, "a message on the other link");

  // The write when a link comes up fails. That link is refused.
  const early = await c.open();
  assert.deepEqual(await early.hear(), { op: "ready" });
  early.say({ op: "ready" });
  await early.closed;
  assert.equal(a.row(c.machine)!.connected, false);
  // So does the note about a changed identity. The key stays out all the same.
  const other = await scripted(a.devices.port()!, { machine: c.machine });
  const attempt = await other.open();
  assert.deepEqual(await attempt.hear(), { op: "pending" });
  await attempt.closed;

  free();
  const late = await c.open();
  assert.deepEqual(await late.hear(), { op: "ready" });
  late.say({ op: "ready" });
  await until(() => a.row(c.machine)!.connected, "the link after the lock");
  // Closing everything with a locked database is quiet as well.
  free = lock(t, a);
  a.devices.close();
  await late.closed;
  free();
});

test("an approval that SQLite refuses is not made, and the same operation works later", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const peer = await scripted(a.devices.port()!);
  await (await peer.open()).closed;
  const free = lock(t, a);
  refused(await a.devices.act(device(peer.machine, "trust", peer.fingerprint, "trust-later")), "failed");
  assert.equal(a.row(peer.machine)!.trust, "unpaired");
  assert.deepEqual([...a.vault.kept.keys()], ["identity." + a.id]);
  free();
  confirmed(await a.devices.act(device(peer.machine, "trust", peer.fingerprint, "trust-later")));
});

test("a change whose receipt cannot be written leaves the machine as it was", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => { db.close(); });
  const records = new DeviceRecords(db);
  records.save({ machine: "b1".repeat(16), name: "Build laptop", platform: "macOS", trust: "paired", fingerprint: "f1".repeat(32), seal: "seal",
    host: null, port: null, lastContact: null, rejected: null, cleanup: 0, claimKey: null, claims: 0, claimedFirst: null, claimedLast: null, replaced: "" });
  const all = () => ["self", "machines", "receipts"].map(name => db.prepare(`SELECT * FROM dash_device_${name}`).all().map(row => ({ ...row })));
  const before = all();
  const revoke = () => records.confirm("op", "request", "Revoked", 1, () => { records.save({ ...records.machines()[0]!, trust: "revoked" }); });
  // The machine and the revision are written before the receipt.
  db.exec("CREATE TRIGGER full BEFORE INSERT ON dash_device_receipts BEGIN SELECT RAISE(FAIL, 'disk full'); END");
  assert.throws(revoke, /disk full/);
  assert.deepEqual(all(), before);
  db.exec("DROP TRIGGER full");
  assert.deepEqual(revoke(), { version: 1, summary: "Revoked" });
  assert.equal(records.machines()[0]!.trust, "revoked");
});

test("revoke acts at once while the credential store keeps other work waiting", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const c = await scripted(a.devices.port()!, { machine: "c".repeat(32) });
  await (await c.open()).closed;
  const release = a.vault.hold();
  const trusting = a.devices.act(device(c.machine, "trust", c.fingerprint));
  await until(() => a.vault.state.waiting === 1, "the store to be busy");
  b.devices.send(a.id, "too late");

  const started = Date.now();
  const revoking = a.devices.act(device(b.id, "revoke", null, "revoke-b"));
  // Before anything else runs.
  assert.deepEqual([a.row(b.id)!.trust, a.row(b.id)!.connected], ["revoked", false]);
  assert.deepEqual(rows(a), [{ machine: b.id, trust: "revoked", cleanup: 1 }]);
  await until(() => b.row(a.id)!.connected === false, "b was disconnected");
  const done = confirmed(await revoking);
  assert.ok(Date.now() - started < 3000);
  assert.match(done.summary, /^Removed trust in Build laptop and disconnected it\. Whether its stored secret is gone is not known yet/);
  assert.deepEqual(a.messages, []);
  assert.ok(a.vault.kept.has(`peer.${a.id}.${b.id}`));

  release();
  confirmed(await trusting);
  await until(() => !a.vault.kept.has(`peer.${a.id}.${b.id}`), "the cleanup");
  await until(() => rows(a).find(row => row.machine === b.id)!.cleanup === 0, "the note about it");
  // The same operation asked again tells the current state.
  assert.deepEqual(await a.devices.act(device(b.id, "revoke", null, "revoke-b")),
    { ...done, duplicate: true, summary: "Removed trust in Build laptop and disconnected it." });
});

test("a secret that could not be removed is reported, and removed after a restart", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  a.vault.state.broken = true;
  const done = confirmed(await a.devices.act(device(b.id, "revoke", null, "revoke-b")));
  assert.match(done.summary, /not known yet/);
  assert.equal(a.row(b.id)!.trust, "revoked");
  a.vault.state.broken = false;
  const again = await a.devices.act(device(b.id, "revoke", null, "revoke-b"));
  assert.deepEqual(again, { ...done, duplicate: true });
  await a.reopen();
  await until(() => rows(a)[0]!.cleanup === 0, "the cleanup after the restart");
  assert.deepEqual([...a.vault.kept.keys()], ["identity." + a.id]);
});

test("revoke cuts the link even when SQLite cannot save it", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const free = lock(t, a);
  const failed = refused(await a.devices.act(device(b.id, "revoke", null, "revoke-b")), "failed");
  assert.match(failed.message, /is disconnected and stays refused/);
  assert.equal(a.row(b.id)!.connected, false);
  await until(() => b.row(a.id)!.connected === false, "b was disconnected");
  await retryNow(b);
  await until(() => b.timers.waiting.size === 1, "b was refused");
  assert.equal(a.row(b.id)!.connected, false);
  assert.equal(a.timers.waiting.size, 0);
  await until(() => !a.vault.kept.has(`peer.${a.id}.${b.id}`), "the secret to be gone");
  free();
  // Without the secret the old row grants nothing after a restart.
  await a.reopen();
  await retryNow(b);
  await until(() => a.row(b.id)!.presentedFingerprint === b.fingerprint, "b presented");
  assert.deepEqual([a.row(b.id)!.trust, a.row(b.id)!.connected], ["changed", false]);
  confirmed(await a.devices.act(device(b.id, "revoke", null, "revoke-b")));
  assert.equal(a.row(b.id)!.trust, "revoked");
});

test("another key shown during a credential store call is not approved", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const machine = "1".repeat(32);
  const peer = await scripted(a.devices.port()!, { machine });
  const other = await scripted(a.devices.port()!, { machine });
  const pin = `peer.${a.id}.${machine}`;
  const during = async (action: "trust" | "accept_change", by: typeof peer, work: () => Promise<unknown>) => {
    const release = a.vault.hold();
    const outcome = a.devices.act(action === "trust" ? device(machine, action, by.fingerprint)
      : decision(a, machine, by.fingerprint));
    await until(() => a.vault.state.waiting === 1, "the store to be busy");
    await work();
    release();
    return outcome;
  };
  const show = async (who: typeof peer) => {
    const link = await who.open();
    await link.hear();
    link.socket.destroy();
    await link.closed;
    await pause(50);
  };
  await show(peer);
  refused(await during("trust", peer, () => show(other)), "conflict");
  assert.deepEqual([a.row(machine)!.trust, a.row(machine)!.presentedFingerprint], ["unpaired", other.fingerprint]);
  assert.equal(a.vault.kept.has(pin), false);
  await show(peer);
  confirmed(await during("trust", peer, async () => {}));

  // The approved key returns while the operator accepts another one. The
  // decision of the operator counts, and the link of the old key ends.
  await show(other);
  assert.equal(a.row(machine)!.trust, "changed");
  let old: Awaited<ReturnType<typeof peer.open>> | undefined;
  confirmed(await during("accept_change", other, async () => {
    old = await peer.open();
    assert.deepEqual(await old.hear(), { op: "ready" });
    old.say({ op: "ready" });
    await until(() => a.row(machine)!.connected, "the old key to be linked");
  }));
  await old!.closed;
  assert.deepEqual([a.row(machine)!.trust, a.row(machine)!.fingerprint, a.row(machine)!.connected],
    ["paired", other.fingerprint, false]);
  await a.reopen();
  const link = await other.open();
  assert.deepEqual(await link.hear(), { op: "ready" });
  link.socket.destroy();
});

test("removing trust during an approval wins over it", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const peer = await scripted(a.devices.port()!);
  await (await peer.open()).closed;
  let release = a.vault.hold();
  let approving = a.devices.act(device(peer.machine, "trust", peer.fingerprint));
  await until(() => a.vault.state.waiting === 1, "the store to be busy");
  const stopped = confirmed(await a.devices.act(device(peer.machine, "revoke")));
  assert.equal(stopped.summary, "Stopped the approval of Scripted. It is not trusted.");
  release();
  refused(await approving, "conflict");
  assert.equal(a.row(peer.machine)!.trust, "unpaired");
  assert.deepEqual([...a.vault.kept.keys()], ["identity." + a.id]);

  confirmed(await a.devices.act(device(peer.machine, "trust", peer.fingerprint)));
  const other = await scripted(a.devices.port()!, { machine: peer.machine });
  await (await other.open()).closed;
  release = a.vault.hold();
  approving = a.devices.act(decision(a, peer.machine, other.fingerprint));
  await until(() => a.vault.state.waiting === 1, "the store to be busy again");
  const revoking = a.devices.act(device(peer.machine, "revoke"));
  assert.equal(a.row(peer.machine)!.trust, "revoked");
  release();
  refused(await approving, "conflict");
  confirmed(await revoking);
  await until(() => a.vault.kept.size === 1, "both secrets to be gone");
  assert.equal(a.row(peer.machine)!.trust, "revoked");
});

test("removing trust while the service still reads its store is not undone by the start", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  a.shut();
  const cold = a.create();
  const get = a.vault.store.get;
  let revoking: Promise<unknown> = Promise.resolve();
  a.vault.store.get = async name => {
    const secret = await get(name);
    if (name.startsWith("peer.")) revoking = cold.act(device(b.id, "revoke"));
    return secret;
  };
  await cold.start();
  await revoking;
  assert.deepEqual([a.row(b.id)!.trust, a.row(b.id)!.connected], ["revoked", false]);
  await retryNow(b);
  await until(() => b.timers.waiting.size === 1, "b was refused");
  assert.equal(b.row(a.id)!.connected, false);
});

test("concurrent calls with one operation change trust once", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  b.devices.dial(loopback, a.devices.port()!);
  await until(() => a.row(b.id) && b.row(a.id), "both presentations");
  const trust = device(b.id, "trust", b.fingerprint, "same");
  const together = [a.devices.act(trust), a.devices.act(trust), a.devices.act(device(b.id, "revoke", null, "same"))];
  const [first, second, clash] = await Promise.all(together);
  assert.equal(confirmed(first!).duplicate, false);
  assert.deepEqual(second, { ...first, duplicate: true });
  refused(clash!, "op_conflict");
  assert.equal(a.events().filter(event => event === "trusted").length, 1);
  confirmed(await b.devices.act(device(a.id, "trust", a.fingerprint)));
  await linked(a, b);

  const revoke = device(b.id, "revoke", null, "same-revoke");
  const [cut, repeated] = await Promise.all([a.devices.act(revoke), a.devices.act(revoke)]);
  assert.equal(confirmed(cut!).duplicate, false);
  assert.deepEqual(repeated, { ...cut, duplicate: true });
  const forget = device(b.id, "forget", null, "same-forget");
  const [gone, twice] = await Promise.all([a.devices.act(forget), a.devices.act(forget)]);
  assert.deepEqual(twice, { ...confirmed(gone!), duplicate: true });
});

test("announced routes expire, and one address cannot take all of them", { timeout: 30_000 }, async t => {
  let show: (data: object) => void = () => {};
  const a = await station(t, "Studio Mac", {
    discover: (_, port, emit) => { if (port === undefined) show = emit; return () => {}; }
  }).open();
  const b = await station(t, "Build laptop").open();
  const announce = (port: number) => show({ event: "candidate", host: loopback, port });
  // Ports that nobody listens on. The kernel refuses them at once.
  for (let port = 1; port <= 40; port++) announce(port);
  announce(b.devices.port()!);
  await pause(200);
  assert.equal(a.row(b.id), undefined);
  a.clock.now += 120_000;
  announce(b.devices.port()!);
  await until(() => a.row(b.id)?.discovered, "the machine to be found");
});

test("a damaged identity gets its own explanation, and a damaged approval costs one machine", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  const c = await scripted(a.devices.port()!, { machine: "c".repeat(32) });
  await pair(a, b);
  await trustScripted(a, c);
  const { CredentialFailure } = await import("../src/dashboard/devices/index.js");
  const get = a.vault.store.get;
  a.vault.store.get = async name => {
    if (name.endsWith(c.machine)) throw new CredentialFailure(true);
    return get(name);
  };
  await a.reopen();
  await linked(a, b);
  assert.equal(a.row(c.machine)!.trust, "changed");
  a.vault.store.get = async () => { throw new CredentialFailure(true); };
  await a.reopen();
  const capability = a.devices.capability() as { available: boolean; reason: string };
  assert.equal(capability.available, false);
  assert.match(capability.reason, /identity of this computer is damaged/);
});

test("the warning about another key outlives the approved key, a restart and a full budget", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const machine = "1".repeat(32);
  const peer = await scripted(a.devices.port()!, { machine });
  await trustScripted(a, peer);
  const other = await scripted(a.devices.port()!, { machine });
  const show = async (who: typeof peer) => { await (await who.open()).closed; };
  const link = async () => {
    const open = await peer.open();
    assert.deepEqual(await open.hear(), { op: "ready" });
    open.say({ op: "ready" });
    await until(() => a.row(machine)!.connected, "the approved key");
    return open;
  };
  const cut = async (open: Awaited<ReturnType<typeof link>>) => {
    open.socket.destroy();
    await until(() => !a.row(machine)!.connected, "the end of the link");
  };
  assert.equal(a.warning(machine), null);
  // Strangers used every change of this minute. The first claim shows all the same.
  for (let index = 2; index < 16; index++) {
    await show(await scripted(a.devices.port()!, { machine: index.toString(16).padStart(32, "0") }));
  }
  const firstAt = a.clock.now;
  await show(other);
  a.clock.now += 1000;
  await show(other);
  const warning = { fingerprint: other.fingerprint, attempts: 2, firstAt, lastAt: firstAt + 1000 };
  // The state follows the link. The warning does not.
  const visible = (connected: boolean) => {
    assert.deepEqual(a.row(machine), { ...a.row(machine), trust: connected ? "paired" : "changed", connected,
      fingerprint: peer.fingerprint, presentedFingerprint: other.fingerprint });
    assert.deepEqual(a.warning(machine), warning);
  };
  visible(false);
  // The old key, or a copy of it, connects as often as it likes.
  for (let round = 0; round < 3; round++) {
    const open = await link();
    visible(true);
    await cut(open);
    await a.reopen();
    visible(false);
  }

  // Keeping the approved key is a decision of the operator.
  let open = await link();
  refused(await a.devices.act(decision(a, machine, null)), "unavailable");
  const free = lock(t, a);
  refused(await a.devices.act(decision(a, machine, peer.fingerprint)), "failed");
  visible(true);
  free();
  const kept = confirmed(await a.devices.act(decision(a, machine, peer.fingerprint)));
  assert.equal(kept.summary, "Kept the approved identity of Scripted. The other key stays refused.");
  assert.deepEqual(a.row(machine), { ...a.row(machine), trust: "paired", connected: true, presentedFingerprint: null });
  assert.equal(a.warning(machine), null);

  // A claim while the link is open is a new warning, and it is saved at once.
  await show(other);
  assert.deepEqual([a.row(machine)!.trust, a.warning(machine)!.attempts], ["paired", 1]);
  assert.equal(a.db.prepare("SELECT claims FROM dash_device_machines").get()!.claims, 1);
  await cut(open);
  await a.reopen();
  assert.equal(a.warning(machine)!.attempts, 1);
  // Without a link the approved identity can be kept as well, and that lasts.
  confirmed(await a.devices.act(decision(a, machine, peer.fingerprint)));
  await a.reopen();
  assert.deepEqual([a.row(machine)!.trust, a.warning(machine)], ["paired", null]);
  open = await link();
  // Accepting the other key ends the link of the approved one.
  await show(other);
  confirmed(await a.devices.act(decision(a, machine, other.fingerprint)));
  await open.closed;
  assert.deepEqual([a.row(machine)!.connected, a.warning(machine)], [false, null]);
});

test("the key of another stored machine is a warning too, and revoking does not touch its owner", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const port = a.devices.port()!;
  const first = await scripted(port, { machine: "1".repeat(32) });
  const second = await scripted(port, { machine: "2".repeat(32) });
  await trustScripted(a, first);
  await trustScripted(a, second);
  const mixed = await scripted(port, { machine: first.machine, secret: second.secret });
  await (await mixed.open()).closed;
  assert.equal(a.warning(first.machine)!.fingerprint, second.fingerprint);
  refused(await a.devices.act(decision(a, first.machine, second.fingerprint)), "conflict");
  confirmed(await a.devices.act(device(first.machine, "revoke")));
  const link = await second.open();
  assert.deepEqual(await link.hear(), { op: "ready" });
  link.socket.destroy();
});

test("many unproven addresses cannot end or keep out a handshake with an approved key", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const port = a.devices.port()!;
  const peer = await scripted(port);
  await trustScripted(a, peer);

  // Loopback has one address. Each accepted connection gets the source
  // address that the test names, and nothing leaves this computer.
  type Named = Socket & { _getpeername(): { address?: string; port?: number } };
  const prototype = Socket.prototype as Named;
  const original = prototype._getpeername;
  const sources = new Map<number, string>();
  let next = loopback;
  prototype._getpeername = function(this: Named) {
    const name = original.call(this);
    if (this.localPort !== port || name.port === undefined) return name;
    if (!sources.has(name.port)) sources.set(name.port, next);
    return { ...name, address: sources.get(name.port)! };
  };
  t.after(() => { prototype._getpeername = original; });
  const strangers: Socket[] = [];
  t.after(() => { for (const socket of strangers) socket.destroy(); });
  let alive = 0;
  const flood = async (from: number, count: number) => {
    for (let index = from; index < from + count; index++) {
      next = `10.0.${index >> 8}.${index & 255}`;
      const { size } = sources;
      const socket = connect(port, loopback);
      strangers.push(socket);
      alive++;
      void gone(socket).then(() => { alive--; });
      await until(() => sources.size > size, "the connection to be accepted");
    }
  };

  // The relay stops the handshake after the first bytes of the client.
  let resume = () => {};
  const relay = createServer(client => {
    const upstream = connect(port, loopback);
    let held: Buffer[] | null = [];
    client.on("data", chunk => { upstream.write(chunk); });
    upstream.on("data", chunk => { if (held) held.push(chunk); else client.write(chunk); });
    resume = () => { for (const chunk of held ?? []) client.write(chunk); held = null; };
    const end = () => { client.destroy(); upstream.destroy(); };
    for (const socket of [client, upstream]) socket.on("close", end).on("error", end);
  });
  relay.listen(0, loopback);
  await once(relay, "listening");
  t.after(() => relay.close());
  // An unproven place may be given to another after two seconds. That time does not pass while
  // the handshake is held, or a slow machine uses it up with the flood.
  const now = performance.now();
  const still = t.mock.method(performance, "now", () => now);
  next = "10.9.9.9";
  const { size } = sources;
  const opening = peer.open((relay.address() as AddressInfo).port);
  await until(() => sources.size > size, "the start of the handshake");
  await flood(1, 60);
  resume();
  const link = await opening;
  assert.deepEqual(await link.hear(), { op: "ready" });
  link.say({ op: "ready" });
  await until(() => a.row(peer.machine)!.connected, "the link");
  still.mock.restore();

  // A new handshake gets a place while all of them are still open.
  assert.ok(alive > 16);
  next = "10.9.9.10";
  const again = await peer.open();
  assert.deepEqual(await again.hear(), { op: "ready" });
  again.say({ op: "ready" });
  await link.closed;
  await flood(100, 60);
  again.say({ op: "data", sequence: 1, body: "still open" });
  await until(() => a.messages.length === 1, "a message on the link");
  // The deadline frees every place again.
  await until(() => alive === 0, "the strangers to be closed", 9000);
  again.socket.destroy();
  await until(() => !a.row(peer.machine)!.connected, "the end of the link");
  const { links } = a.devices as unknown as { links: { slots: Set<unknown> } };
  await until(() => links.slots.size === 0, "no connection to be kept");
});

test("a flood of claims blocks nothing and writes a bounded amount", { timeout: 30_000 }, async t => {
  const a = station(t, "Studio Mac");
  let writes = 0;
  a.prepare = db => {
    const prepare = db.prepare.bind(db);
    db.prepare = sql => {
      const statement = prepare(sql);
      const run = statement.run.bind(statement) as (...values: never[]) => never;
      if (sql.includes("dash_device_machines")) {
        Object.assign(statement, { run: (...values: never[]) => { writes++; return run(...values); } });
      }
      return statement;
    };
  };
  await a.open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const changes = a.changes;
  writes = 0;
  // Each claim comes with another key.
  const flood = async (count: number) => {
    let last = "";
    for (let index = 0; index < count; index++) {
      const impostor = await scripted(a.devices.port()!, { machine: b.id });
      await (await impostor.open()).closed;
      last = impostor.fingerprint;
    }
    return last;
  };
  const firstAt = a.clock.now;
  await flood(60);
  // The first claim and the twelve changes a minute that all strangers share.
  assert.ok(writes >= 1 && writes <= 13, writes + " writes");
  assert.ok(a.changes - changes <= 13);
  assert.deepEqual([a.row(b.id)!.trust, a.row(b.id)!.connected, a.warning(b.id)!.attempts], ["paired", true, 60]);
  a.clock.now += 60_000;
  const last = await flood(5);
  assert.ok(writes <= 25);
  assert.deepEqual(a.warning(b.id), { attempts: 65, firstAt, lastAt: a.clock.now, fingerprint: last });
  assert.equal(a.devices.send(b.id, "at work"), true);
  await until(() => b.messages.length === 1, "a message");
  assert.equal(rows(a).length, 1);
  assert.equal(a.db.prepare("SELECT count(*) AS count FROM dash_device_receipts").get()!.count, 1);

  // After a restart nothing contradicts the claim until the approved key is back.
  a.shut();
  a.create();
  assert.deepEqual([a.row(b.id)!.trust, a.warning(b.id)!.attempts], ["changed", 65]);
  await a.devices.start();
  await linked(a, b);
  assert.deepEqual([a.row(b.id)!.trust, a.warning(b.id)!.attempts], ["paired", 65]);
  confirmed(await a.devices.act(decision(a, b.id, b.fingerprint)));
  assert.equal(a.warning(b.id), null);
  await a.reopen();
  await linked(a, b);
  assert.deepEqual([a.row(b.id)!.trust, a.row(b.id)!.presentedFingerprint, a.warning(b.id)], ["paired", null, null]);
});

// A machine whose approved key F1 and another key F2 are both known, with
// an open warning about F2.
async function contested(t: TestContext) {
  const a = await station(t, "Studio Mac").open();
  const machine = "1".repeat(32);
  const [f1, f2, f3] = await Promise.all([1, 2, 3].map(() => scripted(a.devices.port()!, { machine })));
  const show = async (who: typeof f1) => { await (await who!.open()).closed; };
  await trustScripted(a, f1!);
  await show(f2!);
  const decide = (who: typeof f1, warning?: { fingerprint: string; firstAt: number }) =>
    a.devices.act({ ...device(machine, "accept_change", who!.fingerprint), ...(warning ? { warning } : {}) });
  const seen = () => {
    const { fingerprint, firstAt } = a.warning(machine)!;
    return { fingerprint, firstAt };
  };
  // Everything the operator sees and everything that is stored.
  const facts = () => JSON.stringify([a.row(machine), a.db.prepare("SELECT * FROM dash_device_machines").all(),
    a.vault.kept.get(`peer.${a.id}.${machine}`)]);
  return { a, machine, f1: f1!, f2: f2!, f3: f3!, show, decide, seen, facts };
}

test("a key that the operator replaced cannot be accepted again by an old decision", { timeout: 30_000 }, async t => {
  const { a, machine, f1, f2, f3, show, decide, seen, facts } = await contested(t);
  confirmed(await decide(f2, seen()));
  // Without a warning there is nothing to decide.
  let before = facts();
  refused(await decide(f1), "stale");
  assert.equal(facts(), before);

  // The replaced key is back, and an old display still offers to keep it.
  await show(f1);
  assert.equal(a.warning(machine)!.fingerprint, f1.fingerprint);
  for (let restart = 0; restart < 2; restart++) {
    before = facts();
    assert.match(refused(await decide(f1), "stale").message, /You replaced it/);
    // Naming the open warning does not help it.
    assert.match(refused(await decide(f1, seen()), "stale").message, /You replaced it/);
    assert.equal(facts(), before);
    assert.equal(a.row(machine)!.fingerprint, f2.fingerprint);
    await a.reopen();
    await show(f1);
  }
  // It gets in under no other id either, and the current key still works.
  const alias = await scripted(a.devices.port()!, { machine: "2".repeat(32), secret: f1.secret });
  await (await alias.open()).closed;
  assert.equal(a.row(alias.machine), undefined);
  const link = await f2.open();
  assert.deepEqual(await link.hear(), { op: "ready" });
  link.socket.destroy();

  // Every replaced key counts, not only the last one.
  await show(f3);
  confirmed(await decide(f3, seen()));
  for (const old of [f1, f2]) {
    await show(old);
    refused(await decide(old, seen()), "stale");
  }
  assert.equal(a.row(machine)!.fingerprint, f3.fingerprint);
  // Going back takes the whole way: remove, forget and pair.
  confirmed(await a.devices.act(device(machine, "revoke")));
  await show(f1);
  assert.equal(a.row(machine)!.trust, "revoked");
  confirmed(await a.devices.act(device(machine, "forget")));
  await show(f1);
  confirmed(await a.devices.act(device(machine, "trust", f1.fingerprint)));
});

test("of two racing identity decisions exactly one counts", { timeout: 30_000 }, async t => {
  for (const order of ["keep first", "accept first"]) {
    const { a, machine, f1, f2, decide, seen } = await contested(t);
    const warning = seen();
    const [winner, loser] = order === "keep first" ? [f1, f2] : [f2, f1];
    const release = a.vault.hold();
    const both = [decide(winner, warning), decide(loser, warning)];
    await pause(20);
    release();
    const [won, lost] = await Promise.all(both);
    confirmed(won!);
    refused(lost!, "stale");
    for (let restart = 0; restart < 2; restart++) {
      assert.deepEqual([a.row(machine)!.trust, a.row(machine)!.fingerprint, a.warning(machine)],
        ["paired", winner.fingerprint, null], order);
      await a.reopen();
    }
  }
});

test("a decision settles only the warning it was made for", { timeout: 30_000 }, async t => {
  const { a, machine, f1, f2, f3, show, decide, seen, facts } = await contested(t);
  const old = seen();
  // A newer key took the place of F2 in the warning.
  a.clock.now += 1000;
  await show(f3);
  for (let restart = 0; restart < 2; restart++) {
    const before = facts();
    // Naming the right warning does not make up for the wrong key.
    refused(await decide(f2, seen()), "conflict");
    refused(await decide(f2, old), "stale");
    refused(await decide(f1, old), "stale");
    refused(await decide(f3, old), "stale");
    assert.equal(facts(), before);
    await a.reopen();
    await show(f3);
  }
  confirmed(await decide(f1, seen()));
  // The same two keys again are a new warning, which the old display does not answer.
  a.clock.now += 1000;
  await show(f2);
  assert.equal(seen().fingerprint, old.fingerprint);
  refused(await decide(f1, old), "stale");
  refused(await decide(f2, old), "stale");
  assert.equal(a.row(machine)!.fingerprint, f1.fingerprint);

  // The warning changes while the store is busy with the decision about it.
  const release = a.vault.hold();
  const deciding = decide(f2, seen());
  await until(() => a.vault.state.waiting === 1, "the store to be busy");
  await show(f3);
  release();
  refused(await deciding, "conflict");
  assert.deepEqual([a.row(machine)!.fingerprint, a.warning(machine)!.fingerprint], [f1.fingerprint, f3.fingerprint]);
  confirmed(await decide(f3, seen()));
  // A half named warning is no answer to anything.
  refused(await a.devices.act({ ...device(machine, "accept_change", f3.fingerprint), warning: { fingerprint: "x" } } as never), "invalid");
});

test("a decision that names no warning is refused while one is open", { timeout: 30_000 }, async t => {
  const { a, machine, f1, f2, f3, show, decide, seen, facts } = await contested(t);
  const both = async () => {
    const before = facts();
    refused(await decide(f1), "stale");
    refused(await decide(f2), "stale");
    refused(await decide(f3), "stale");
    assert.equal(facts(), before);
  };
  await both();
  // The operator rejects F2 and it returns. An old display still asks to accept it.
  confirmed(await decide(f1, seen()));
  await show(f2);
  await both();
  await a.reopen();
  await show(f2);
  await both();
  // The same while a link with the approved key is open.
  const link = await f1.open();
  assert.deepEqual(await link.hear(), { op: "ready" });
  link.say({ op: "ready" });
  await until(() => a.row(machine)!.connected, "the link");
  await both();
  assert.deepEqual([a.row(machine)!.trust, a.row(machine)!.fingerprint, a.row(machine)!.connected],
    ["paired", f1.fingerprint, true]);
  // An old "keep" does not clear a newer warning unseen.
  await show(f3);
  await both();
  assert.equal(a.warning(machine)!.fingerprint, f3.fingerprint);
  confirmed(await decide(f3, seen()));
  assert.deepEqual([a.row(machine)!.fingerprint, a.warning(machine)], [f3.fingerprint, null]);
});

test("a machine whose approval cannot be verified has no warning to name", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const peer = await scripted(a.devices.port()!);
  await trustScripted(a, peer);
  a.shut();
  a.vault.kept.delete(`peer.${a.id}.${peer.machine}`);
  await a.open();
  await (await peer.open()).closed;
  assert.deepEqual([a.row(peer.machine)!.trust, a.warning(peer.machine)], ["changed", null]);
  const accept = device(peer.machine, "accept_change", peer.fingerprint);
  // A warning that is not there cannot be answered.
  refused(await a.devices.act({ ...accept, operationId: "named", warning: { fingerprint: peer.fingerprint, firstAt: 1 } } as DeviceIntent), "stale");
  // The recorded key is approved again. It is no new identity.
  const again = `Approved ${a.row(peer.machine)!.name} again. Its agents still need a working session.`;
  assert.equal(confirmed(await a.devices.act(accept)).summary, again);
  assert.equal(a.row(peer.machine)!.trust, "paired");
});
