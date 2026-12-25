// Without --lan: trust can be taken away and a machine forgotten, and nothing
// else about machines is possible. The network stays closed, and the credential
// store is used only by those two actions. Loopback only, in-memory store.
import assert from "node:assert/strict";
import { Socket as DatagramSocket } from "node:dgram";
import { once } from "node:events";
import { connect, Server, Socket } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { Outcome } from "../dashboard/src/contracts.js";
import type { AssemblyOptions } from "../src/dashboard/assembly.js";
import { platformCredentialStore, removalStore } from "../src/dashboard/devices/credentials.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled, hour } from "./ar4-assembly-fixture.js";
import { device, loopback, memoryCredentials, pair, scripted, station, until } from "./ar4-devices-kit.js";
import { settle } from "./ar4-assembly-text-kit.js";
import { mark, ownOf } from "./ar12-own-kit.js";
import { grant, marked, open } from "./ar12-own-liar-kit.js";
import type { Service } from "./ar12-text-kit.js";

const slow = { timeout: 60_000 };

// Restarts the service without --lan. It gets the whole store, as from the real
// command, and calls has everything that it asked of it.
async function close(f: Service, unpairing = true) {
  const { pairing } = f.setup;
  const calls: string[] = [];
  const { store } = f.vault;
  const seen: AssemblyOptions["unpairing"] = {
    ...store,
    capability() { calls.push("capability"); return store.capability(); },
    get(name: string) { calls.push(`get ${name}`); return store.get(name); },
    set(name: string, secret: string) { calls.push(`set ${name}`); return store.set(name, secret); },
    delete(name: string) { calls.push(`delete ${name}`); return store.delete(name); }
  } as AssemblyOptions["unpairing"];
  await f.restart(() => {
    delete f.setup.pairing;
    if (unpairing) f.setup.unpairing = seen!;
  });
  return { calls, reopen: () => f.restart(() => { delete f.setup.unpairing; f.setup.pairing = pairing!; }) };
}

async function paired(t: TestContext) {
  const f = await assembled(t, { pairing: true });
  const laptop = await station(t, "Laptop").open();
  await f.pair(laptop);
  const self = f.view().machines.find(item => item.host)!.id;
  const port = f.app.devices.port()!;
  const act = (action: string, fingerprint: string | null = null, extra: object = {}) =>
    f.submit({ kind: "device", machineId: laptop.id, action, fingerprint, ...extra });
  const told = async () => (await f.history("?limit=50")).entries.map(item => [item.action, item.summary] as const);
  return { f, laptop, self, port, act, told, secret: `peer.${self}.${laptop.id}` };
}
const count = (f: Service, table: string) => {
  const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"), { readOnly: true });
  try { return Number(db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()!.total); } finally { db.close(); }
};

test("without --lan trust is removed and the machine forgotten, with a closed network and one use of the store each", slow, async t => {
  const { f, laptop, self, port, act, told, secret } = await paired(t);
  const { calls, reopen } = await close(f);
  await until(() => !laptop.row(self)!.connected, "the closed link");
  const shown = () => { const { trust, connected } = f.machine(laptop.id)!; return [trust, connected]; };
  // The page lists it. A start asks nothing of the store.
  assert.deepEqual(shown(), ["paired", null]);
  assert.equal(f.view().capabilities.device!.available, false);
  assert.deepEqual(calls, []);
  refused(await act("forget"), "conflict");
  assert.deepEqual(calls, []);
  const events = laptop.events().length;

  const removed = confirmed(await act("revoke"));
  assert.equal(removed.summary, "Removed trust in Laptop. This computer has no connection to other machines now, so Laptop is not told. " +
    "It is refused when it next tries to connect.");
  assert.deepEqual(shown(), ["revoked", null]);
  assert.deepEqual(calls, [`delete ${secret}`]);
  assert.deepEqual([...f.vault.kept.keys()], [`identity.${self}`]);
  confirmed(await act("forget"));
  assert.equal(f.machine(laptop.id), undefined);
  assert.deepEqual(calls, [`delete ${secret}`, `delete ${secret}`]);
  assert.deepEqual((await told()).slice(0, 2).map(([action]) => action), ["forget", "revoke"]);

  // Nobody listens, and nobody called the other machine.
  assert.equal(f.app.devices.port(), null);
  const socket = connect(port, loopback);
  const [error] = await once(socket, "error") as [NodeJS.ErrnoException];
  assert.equal(error.code, "ECONNREFUSED");
  assert.equal(laptop.events().length, events);

  // With --lan again it is a stranger, although it still trusts this computer.
  await reopen();
  assert.equal(laptop.devices.dial(loopback, f.app.devices.port()!), true);
  await until(() => f.machine(laptop.id)?.presentedFingerprint, "the stranger");
  assert.deepEqual([f.machine(laptop.id)!.trust, f.machine(laptop.id)!.connected, f.app.devices.proven(laptop.id)], ["unpaired", false, false]);
  assert.deepEqual([laptop.row(self)!.trust, laptop.row(self)!.connected], ["paired", false]);
});

test("a machine whose trust was removed without --lan is refused at the next start with it", slow, async t => {
  const { f, laptop, self, act } = await paired(t);
  const { reopen } = await close(f);
  confirmed(await act("revoke"));
  await reopen();
  const before = f.app.devices.refusals().revoked;
  assert.equal(laptop.devices.dial(loopback, f.app.devices.port()!), true);
  await until(() => f.app.devices.refusals().revoked > before, "the refusal");
  assert.deepEqual([f.machine(laptop.id)!.trust, f.machine(laptop.id)!.connected, f.app.devices.proven(laptop.id)], ["revoked", false, false]);
  // The other computer is told nothing. It only cannot connect.
  assert.deepEqual([laptop.row(self)!.trust, laptop.row(self)!.connected], ["paired", false]);
});

test("nothing that gives trust or a mark is possible without --lan, and nothing asks the store", slow, async t => {
  const { f, laptop, act } = await paired(t);
  const other = await scripted(f.app.devices.port()!, { machine: laptop.id });
  await (await other.open()).closed;
  await until(() => f.machine(laptop.id)!.identityWarning, "the warning");
  const { fingerprint, firstAt } = f.machine(laptop.id)!.identityWarning!;
  const accept = () => act("accept_change", other.fingerprint, { warning: { fingerprint, firstAt } });
  const { calls } = await close(f);
  const before = { ...f.view(), now: 0 };
  for (const action of ["trust", "accept_change", "own"]) refused(await act(action, laptop.fingerprint), "unavailable");
  // This one passes the action layer, which lets an answer to a warning through. The provider refuses it.
  assert.match(refused(await accept(), "unavailable").message, /^Machine pairing is off\./);
  assert.deepEqual({ ...f.view(), now: 0 }, before);
  confirmed(await act("revoke"));
  const asked = calls.length;
  for (const action of ["trust", "accept_change", "own"]) refused(await act(action, laptop.fingerprint), "unavailable");
  refused(await accept(), "stale");
  assert.equal(f.machine(laptop.id)!.trust, "revoked");
  assert.equal(calls.length, asked);
});

test("a store that fails without --lan keeps the machine listed, and the page and the history say so", slow, async t => {
  const { f, laptop, act, told, secret } = await paired(t);
  const { calls } = await close(f);
  f.vault.state.broken = true;
  // Trust ends in any case.
  const removed = confirmed(await act("revoke"));
  const unsure = /Whether its stored secret is gone is not known yet\. AgentRelay tries again when you forget the machine, or when it starts with --lan\./;
  assert.match(removed.summary, unsure);
  assert.match((await told())[0]![1], unsure);
  f.time.advance(1_000);
  assert.match(refused(await act("forget"), "unavailable").message, /could not be removed, so it stays revoked/);
  assert.deepEqual((await told())[0], ["not_forgotten", "Laptop was not forgotten. Its stored secret could not be removed. It stays without trust."]);
  assert.equal((await f.history("?search=not_forgotten")).entries.length, 1);
  assert.equal((await told()).filter(([action]) => action === "forget").length, 0);
  // Neither a restart nor time changes that, and the start does not try it by itself.
  const asked = calls.length;
  await f.restart();
  assert.equal(calls.length, asked);
  assert.equal(f.machine(laptop.id)!.trust, "revoked");
  assert.ok(f.vault.kept.has(secret));
  f.vault.state.broken = false;
  confirmed(await act("forget"));
  assert.equal(f.machine(laptop.id), undefined);
  assert.ok(!f.vault.kept.has(secret));
});

test("a secret that was left without --lan is removed at the next start with it", slow, async t => {
  const { f, laptop, act, secret } = await paired(t);
  const { reopen } = await close(f);
  f.vault.state.broken = true;
  confirmed(await act("revoke"));
  f.vault.state.broken = false;
  await reopen();
  await until(() => !f.vault.kept.has(secret), "the cleanup");
  assert.equal(f.machine(laptop.id)!.trust, "revoked");
});

test("a service that gets no store at all removes trust and forgets nothing", slow, async t => {
  const { f, laptop, act, secret } = await paired(t);
  await close(f, false);
  assert.match(confirmed(await act("revoke")).summary, /not known yet/);
  refused(await act("forget"), "unavailable");
  assert.equal(f.machine(laptop.id)!.trust, "revoked");
  assert.ok(f.vault.kept.has(secret));
});

test("a stop between the two writes leaves the machine without trust and listed", slow, async t => {
  const { f, laptop, act, secret } = await paired(t);
  await close(f);
  // Removing trust: the database first. The store still works on it when the service ends.
  const release = f.vault.hold();
  assert.match(confirmed(await act("revoke")).summary, /not known yet/);
  await f.restart();
  assert.equal(f.machine(laptop.id)!.trust, "revoked");
  // The delete of that service ends without having done anything.
  f.vault.state.broken = true;
  release();
  await until(() => f.vault.state.waiting === 0, "the end of the first delete");
  f.vault.state.broken = false;
  assert.ok(f.vault.kept.has(secret));
  // Forgetting: the store first. The database does not take the second write.
  const store = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  t.after(() => store.close());
  store.exec("CREATE TRIGGER broken BEFORE DELETE ON dash_device_machines BEGIN SELECT RAISE(ABORT, 'broken'); END");
  refused(await act("forget"), "failed");
  assert.ok(!f.vault.kept.has(secret));
  await f.restart();
  assert.equal(f.machine(laptop.id)!.trust, "revoked");
  store.exec("DROP TRIGGER broken");
  confirmed(await act("forget"));
  assert.equal(f.machine(laptop.id), undefined);
});

test("own marks, what was set for the chats there and their sessions end the same way with and without --lan", slow, async t => {
  const tables = ["dash_device_own", "dash_device_machines", "dash_own_peers", "dash_own_chats", "dash_own_aside", "dash_own_kept_keys", "task_grants"];
  const left = async (lan: boolean) => {
    const { f, other, line } = await marked(t);
    const chats = ["aa", "bb"].map(name => name.repeat(16));
    const named = (kept: string[]) => ({ grants: kept.map(chat => grant(chat, { name: chat === chats[0] ? "Set aside" : "Running", left: 8 * hour })) });
    await line.does(named(chats));
    for (const name of ["Set aside", "Running"]) {
      confirmed(await f.submit({ kind: "tier", agentId: f.agent(name).id, tier: "A", confirmed: false }));
      confirmed(await f.submit({ kind: "pause", agentId: f.agent(name).id, paused: true }));
    }
    await line.does(named(chats.slice(1)));
    // With --lan the link is open while the trust ends.
    if (!lan) await close(f);
    assert.equal(f.machine(other.id)!.connected, lan ? true : null);
    const totals = () => tables.map(table => count(f, table));
    const before = totals();
    assert.deepEqual([before[0], before[3], before[4]], [1, 1, 1]);
    const removed = confirmed(await f.submit({ kind: "device", machineId: other.id, action: "revoke", fingerprint: null }));
    assert.match(removed.summary, /1 working session ended\./);
    const revoked = totals();
    confirmed(await f.submit({ kind: "device", machineId: other.id, action: "forget", fingerprint: null }));
    return { before, revoked, forgotten: totals(), secrets: [...f.vault.kept.keys()].filter(name => name.startsWith("peer.")).length };
  };
  const [before, closed] = [await left(true), await left(false)];
  assert.deepEqual(closed, before);
  // In the order of the tables. The mark, the chats and what was set aside are gone with the
  // trust. What stays is the old agreement, which counts for nothing without its mark, and
  // the working session of the chat here.
  assert.deepEqual(closed.before, [1, 1, 1, 1, 1, 0, 2]);
  assert.deepEqual(closed.revoked, [0, 1, 1, 0, 0, 0, 1]);
  assert.deepEqual(closed.forgotten, [0, 0, 1, 0, 0, 0, 1]);
  assert.equal(closed.secrets, 0);
});

// The database takes no change of a machine until the answer is called.
function refusing(f: Service) {
  const run = (sql: string) => {
    const db = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
    try { db.exec(sql); } finally { db.close(); }
  };
  run("CREATE TRIGGER broken BEFORE UPDATE ON dash_device_machines BEGIN SELECT RAISE(ABORT, 'broken'); END");
  return () => run("DROP TRIGGER broken");
}

for (const kind of ["works", "fails", "lies"]) {
  test(`trust that the database keeps is not shown as removed, while the store ${kind}`, slow, async t => {
    const { f, laptop, act, told } = await paired(t);
    const { reopen } = await close(f);
    if (kind === "lies") await f.restart(() => { f.setup.unpairing = { delete: async () => {} }; });
    f.vault.state.broken = kind === "fails";
    const free = refusing(f);
    assert.equal(refused(await act("revoke"), "failed").message, "Trust in Laptop was not removed, because this could not be saved. " +
      "Laptop stays paired and may connect again when AgentRelay starts with --lan. Remove trust again.");
    assert.equal(f.machine(laptop.id)!.trust, "paired");
    assert.equal((await told()).filter(([action]) => action === "revoke").length, 0);
    refused(await act("forget"), "conflict");
    free();
    f.vault.state.broken = false;
    await reopen();
    // Only a secret that is really gone ends the approval without the database.
    assert.deepEqual([f.machine(laptop.id)!.trust, f.app.devices.proven(laptop.id)], kind === "works" ? ["changed", false] : ["paired", true]);
    // Trying again, as the answer says, removes it.
    await close(f);
    confirmed(await act("revoke"));
    assert.equal(f.machine(laptop.id)!.trust, "revoked");
  });
}

test("with --lan the same answer says that the machine is cut off and stays paired", slow, async t => {
  const { f, laptop, self, act } = await paired(t);
  const free = refusing(f);
  assert.equal(refused(await act("revoke"), "failed").message, "Trust in Laptop was not removed, because this could not be saved. " +
    "Laptop is disconnected and stays refused while AgentRelay runs, but it stays paired and may connect again after a restart. Remove trust again.");
  await until(() => !laptop.row(self)!.connected, "the closed link");
  assert.deepEqual([f.machine(laptop.id)!.trust, f.machine(laptop.id)!.connected], ["paired", false]);
  free();
  confirmed(await act("revoke"));
});

test("without --lan the mark of an own computer is shown, allows nothing, and can be removed but not set", slow, async t => {
  const { f, other, line } = await marked(t);
  const named = { mark: line.mark, grants: [grant("aa".repeat(16), { left: 8 * hour })] };
  await line.does(named);
  const act = (action: string, fingerprint: string | null = null) => f.submit({ kind: "device", machineId: other.id, action, fingerprint });
  const { fingerprint } = f.machine(other.id)!;
  const { calls, reopen } = await close(f);
  const shown = { here: true, agreed: false, there: null, counts: false };
  assert.deepEqual(ownOf(f, other.id), shown);
  assert.equal(f.app.devices.mark(other.id), null);
  assert.deepEqual(f.view().own!.routes, []);

  // Left alone, it counts again once both computers have said it.
  await reopen();
  const again = await open(f, other);
  for (const _ of ["heard", "confirmed"]) await again.inTime(named);
  assert.equal(ownOf(f, other.id).counts, true);
  assert.notEqual(f.agent("Mallory").session, null);

  const { calls: later, reopen: last } = await close(f);
  assert.match(confirmed(await act("disown")).summary, / is not marked as your own computer any more\./);
  assert.deepEqual(ownOf(f, other.id), { ...shown, here: false });
  assert.equal(count(f, "dash_device_own"), 0);
  assert.equal(f.agent("Mallory")?.session ?? null, null);
  assert.equal(f.machine(other.id)!.trust, "paired");
  refused(await act("own", fingerprint), "unavailable");
  assert.equal(count(f, "dash_device_own"), 0);
  assert.deepEqual([calls, later], [[], []]);
  await last();
  assert.deepEqual([ownOf(f, other.id).here, ownOf(f, other.id).agreed], [false, false]);
});

test("the two actions open nothing to the network, and an unknown machine reaches no store", slow, async t => {
  const { f, self, act } = await paired(t);
  const { calls } = await close(f);
  const seen: unknown[] = [];
  const watch = (target: object, name: string, note: (first: unknown) => unknown) => {
    const kept = Reflect.get(target, name) as (...args: unknown[]) => unknown;
    Reflect.set(target, name, function (this: unknown, ...args: unknown[]) { seen.push(note(args[0])); return kept.apply(this, args); });
    t.after(() => { Reflect.set(target, name, kept); });
  };
  watch(Socket.prototype, "connect", first => (Array.isArray(first) ? first[0] as { port?: number } : first as { port?: number })?.port);
  watch(Server.prototype, "listen", () => "listen");
  watch(DatagramSocket.prototype, "bind", () => "bind");
  for (const [machineId, code] of [["d".repeat(32), "unknown_target"], ["x' -a", "invalid"], ["../identity", "invalid"]] as const) for (const action of ["revoke", "forget"]) {
    refused(await f.submit({ kind: "device", machineId, action, fingerprint: null }), code);
  }
  for (const action of ["revoke", "forget"]) refused(await f.submit({ kind: "device", machineId: self, action, fingerprint: null }), "forbidden");
  assert.deepEqual(calls, []);
  confirmed(await act("revoke"));
  confirmed(await act("forget"));
  // Only the page of this test itself, which sends each action to the service.
  assert.ok(seen.length > 0);
  assert.deepEqual([...new Set(seen)], [f.app.port]);
});

test("the store of macOS gets one exact delete for each action and nothing at the start", slow, async t => {
  const { f, act, secret } = await paired(t);
  const runs: unknown[] = [];
  const store = platformCredentialStore({ platform: "darwin", run: async (...call) => { runs.push(call); return { code: 44, stdout: "" }; } });
  await close(f);
  await f.restart(() => { f.setup.unpairing = store; });
  assert.deepEqual(runs, []);
  const removal = ["/usr/bin/security", ["delete-generic-password", "-a", secret, "-s", "agentrelay.devices"], ""];
  confirmed(await act("revoke"));
  assert.deepEqual(runs, [removal]);
  confirmed(await act("forget"));
  assert.deepEqual(runs, [removal, removal]);
});

test("a store that answers too late still forgets the machine, and the history says so", slow, async t => {
  const { f, laptop, act, told } = await paired(t);
  await close(f);
  confirmed(await act("revoke"));
  const release = f.vault.hold();
  // Not through submit() of the fixture: its page would give up before the service does.
  const outcome = await f.app.actions.submit({ kind: "device", machineId: laptop.id, action: "forget", fingerprint: null,
    operationId: "late", expectedVersion: f.view().version });
  assert.equal(outcome.status, "unknown");
  assert.match((outcome as { message: string }).message, /^Machine pairing did not answer\./);
  assert.equal(f.machine(laptop.id)!.trust, "revoked");
  release();
  await until(() => !f.machine(laptop.id), "the late end");
  assert.equal((await told()).filter(([action]) => action === "forget").length, 1);
});

test("the same action twice at once is done once, also while the store keeps the first one waiting", slow, async t => {
  const { f, laptop, act, told } = await paired(t);
  const { calls } = await close(f);
  const once = (both: Outcome[], code: Parameters<typeof refused>[1]) => {
    assert.deepEqual(both.map(item => item.status).sort(), ["confirmed", "denied"]);
    refused(both.find(item => item.status === "denied")!, code);
  };
  once(await Promise.all([act("revoke"), act("revoke")]), "unavailable");
  const asked = calls.length;
  const release = f.vault.hold();
  const both = ["first", "second"].map(operationId => f.app.actions.submit({ kind: "device", machineId: laptop.id, action: "forget",
    fingerprint: null, operationId, expectedVersion: f.view().version }));
  await until(() => f.vault.state.waiting > 0, "the busy store");
  await settle();
  // The second one waits for its turn and does not reach the store.
  assert.equal(calls.length, asked + 1);
  release();
  once(await Promise.all(both), "unknown_target");
  assert.equal(calls.length, asked + 1);
  assert.equal(f.machine(laptop.id), undefined);
  assert.equal((await told()).filter(([action]) => action === "forget").length, 1);
});

test("with --lan and a store that is locked at the start trust can be removed, and forgetting waits for the store", slow, async t => {
  const { f, laptop, act } = await paired(t);
  f.vault.state.broken = true;
  await f.restart();
  assert.equal(f.view().capabilities.device!.available, false);
  // Not false: the page then says that the other computer is not told.
  assert.equal(f.machine(laptop.id)!.connected, null);
  assert.match(confirmed(await act("revoke")).summary, /is not told\..*not known yet/);
  refused(await act("forget"), "unavailable");
  assert.equal(f.machine(laptop.id)!.trust, "revoked");
  f.vault.state.broken = false;
  confirmed(await act("forget"));
});

test("a stop while the store still works on a forget keeps the machine listed without trust", slow, async t => {
  const a = await station(t, "Studio").open(), b = await station(t, "Laptop").open();
  await pair(a, b);
  const { id } = b;
  confirmed(await a.devices.act(device(id, "revoke")));
  const release = a.vault.hold();
  const forgetting = a.devices.act(device(id, "forget"));
  await until(() => a.vault.state.waiting === 1, "the busy store");
  a.shut();
  release();
  refused(await forgetting, "failed");
  await a.open();
  assert.equal(a.row(id)!.trust, "revoked");
  confirmed(await a.devices.act(device(id, "forget")));
  assert.equal(a.row(id), undefined);
});

test("a secret that the store says it deleted and kept gives a forgotten machine nothing", slow, async t => {
  const { f, laptop, act, secret } = await paired(t);
  const { reopen } = await close(f);
  await f.restart(() => { f.setup.unpairing = { delete: async () => {} }; });
  confirmed(await act("revoke"));
  confirmed(await act("forget"));
  assert.ok(f.vault.kept.has(secret));
  await reopen();
  assert.equal(laptop.devices.dial(loopback, f.app.devices.port()!), true);
  await until(() => f.machine(laptop.id), "the stranger");
  assert.deepEqual([f.machine(laptop.id)!.trust, f.app.devices.proven(laptop.id)], ["unpaired", false]);
});

test("a store that fails while the link is open does not keep the link or the trust", slow, async t => {
  const { f, laptop, self, act, secret } = await paired(t);
  f.vault.state.broken = true;
  assert.match(confirmed(await act("revoke")).summary, /^Removed trust in Laptop and disconnected it\..*not known yet/);
  await until(() => !laptop.row(self)!.connected, "the closed link");
  assert.deepEqual([f.machine(laptop.id)!.trust, f.machine(laptop.id)!.connected], ["revoked", false]);
  refused(await act("forget"), "unavailable");
  f.vault.state.broken = false;
  confirmed(await act("forget"));
  assert.ok(!f.vault.kept.has(secret));
});

test("a stop of the whole service while a forget waits keeps the machine listed", slow, async t => {
  const { f, laptop, act, told } = await paired(t);
  await close(f);
  confirmed(await act("revoke"));
  const release = f.vault.hold();
  // Not over HTTP, whose open request the stop would wait for.
  const forgetting = f.app.actions.submit({ kind: "device", machineId: laptop.id, action: "forget", fingerprint: null,
    operationId: "stopped", expectedVersion: f.view().version });
  await until(() => f.vault.state.waiting === 1, "the busy store");
  await f.restart();
  release();
  assert.notEqual((await forgetting).status, "confirmed");
  assert.equal(f.machine(laptop.id)!.trust, "revoked");
  assert.equal((await told()).filter(([action]) => action === "forget").length, 0);
  confirmed(await act("forget"));
});

test("without --lan the store takes only the secret of a paired machine, and only to delete it", async () => {
  const asked: string[] = [];
  const { store } = memoryCredentials();
  const closed = removalStore("off", { ...store, delete: async (name: string) => { asked.push(name); } });
  const [self, machine] = ["a".repeat(32), "b".repeat(32)];
  assert.deepEqual(closed.capability(), { available: false, reason: "off" });
  for (const name of [`identity.${self}`, "chat.sable", `peer.${self}`, `peer.${self}.${machine}.x`, `peer.${self}.../identity.${self}`,
    `peer.${self}.${"../".repeat(10)}xy`, `peer.${self}.${machine}\n`, `x/peer.${self}.${machine}`, ""]) await assert.rejects(closed.delete(name));
  await assert.rejects(closed.get(`peer.${self}.${machine}`));
  await assert.rejects(closed.set(`peer.${self}.${machine}`, "c".repeat(64)));
  assert.deepEqual(asked, []);
  await closed.delete(`peer.${self}.${machine}`);
  assert.deepEqual(asked, [`peer.${self}.${machine}`]);
  await assert.rejects(removalStore("off").delete(`peer.${self}.${machine}`));
});

test("the same key that is paired again gets nothing back from before", slow, async t => {
  const { f, other, line } = await marked(t);
  const named = { mark: line.mark, grants: [grant("aa".repeat(16), { left: 8 * hour })] };
  await line.does(named);
  confirmed(await f.submit({ kind: "tier", agentId: f.agent("Mallory").id, tier: "A", confirmed: false }));
  // Its computer leaves the chat out, so the tier is set aside here until it comes back.
  await line.does({ mark: line.mark, grants: [] });
  assert.equal(count(f, "dash_own_aside"), 1);
  const { reopen } = await close(f);
  for (const action of ["revoke", "forget"]) confirmed(await f.submit({ kind: "device", machineId: other.id, action, fingerprint: null }));
  await reopen();
  confirmed(await f.submit({ kind: "device", machineId: other.id, action: "trust", fingerprint: await other.shows() }));
  const again = await open(f, other);
  // It says that both marks still hold.
  again.say({ ...named, yours: "b".repeat(32) });
  await settle(200);
  const own = ownOf(f, other.id);
  assert.deepEqual([own.here, own.agreed, own.counts, f.view().agents.map(item => item.name)], [false, false, false, ["Iris"]]);
  // A new mark on both sides is a new start.
  confirmed(await mark(f, other.id));
  await until(() => again.heard()?.mark, "the new mark");
  for (const _ of ["heard", "confirmed"]) await again.inTime({ grants: named.grants });
  assert.equal(f.agent("Mallory").tier, "B");
});
