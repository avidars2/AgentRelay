// Without --lan: trust can be taken away and a machine forgotten, and nothing
// else about machines is possible. The network stays closed, and the credential
// store is used only by those two actions. Loopback only, in-memory store.
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { AssemblyOptions } from "../src/dashboard/assembly.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { assembled, hour } from "./ar4-assembly-fixture.js";
import { loopback, station, until } from "./ar4-devices-kit.js";
import { grant, marked } from "./ar12-own-liar-kit.js";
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
  const { calls } = await close(f);
  const before = { ...f.view(), now: 0 };
  for (const action of ["trust", "accept_change", "own"]) refused(await act(action, laptop.fingerprint), "unavailable");
  refused(await act("accept_change", laptop.fingerprint, { warning: { fingerprint: laptop.fingerprint, firstAt: 1 } }), "stale");
  assert.deepEqual({ ...f.view(), now: 0 }, before);
  confirmed(await act("revoke"));
  const asked = calls.length;
  for (const action of ["trust", "accept_change", "own"]) refused(await act(action, laptop.fingerprint), "unavailable");
  refused(await act("accept_change", laptop.fingerprint, { warning: { fingerprint: laptop.fingerprint, firstAt: 1 } }), "stale");
  assert.equal(f.machine(laptop.id)!.trust, "revoked");
  assert.equal(calls.length, asked);
});

test("a store that fails without --lan keeps the machine listed, and the page and the history say so", slow, async t => {
  const { f, laptop, act, told, secret } = await paired(t);
  await close(f);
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
  // Neither a restart nor time changes that.
  await f.restart();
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
  assert.ok(f.vault.kept.has(secret));
  release();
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
    if (lan) await f.restart();
    else await close(f);
    const totals = () => tables.map(table => count(f, table));
    const before = totals();
    assert.deepEqual([before[0], before[3], before[4]], [1, 1, 1]);
    const removed = confirmed(await f.submit({ kind: "device", machineId: other.id, action: "revoke", fingerprint: null }));
    assert.match(removed.summary, /1 working session ended\./);
    const revoked = totals();
    confirmed(await f.submit({ kind: "device", machineId: other.id, action: "forget", fingerprint: null }));
    return { before, revoked, forgotten: totals(), secrets: [...f.vault.kept.keys()].filter(name => name.startsWith("peer.")).length };
  };
  const [open, closed] = [await left(true), await left(false)];
  assert.deepEqual(closed, open);
  // The mark, the chats and what was set aside are gone with the trust.
  assert.deepEqual([closed.revoked[0], closed.revoked[3], closed.revoked[4]], [0, 0, 0]);
  assert.deepEqual([closed.forgotten[1], closed.secrets], [0, 0]);
});
