// Machines on the assembled service: trust ends sessions, and an identity
// warning is settled only by a decision that names it. Loopback only, with
// the in-memory credential store.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { assembled } from "./ar4-assembly-fixture.js";
import { confirmed, refused } from "./ar4-actions-fixture.js";
import { scripted, station, until } from "./ar4-devices-kit.js";

const slow = { timeout: 60_000 };

// A paired laptop with an agent that is working, and another key that claimed
// the id of that laptop.
async function claimed(t: TestContext, claim = true) {
  const f = await assembled(t, { pairing: true });
  const laptop = await station(t, "Laptop").open();
  await f.pair(laptop);
  const lead = await f.peer();
  await f.start(lead, "Fable", "orchestrator");
  const builder = f.remote(laptop.id);
  await f.start(builder, "Sable", "builder");
  const id = await f.running(builder);
  const other = await scripted(f.app.devices.port()!, { machine: laptop.id });
  const present = async () => {
    const attempts = f.machine(laptop.id)!.identityWarning?.attempts ?? 0;
    const attempt = await other.open();
    assert.deepEqual(await attempt.hear(), { op: "pending" });
    await attempt.closed;
    await until(() => (f.machine(laptop.id)!.identityWarning?.attempts ?? 0) > attempts, "the warning");
    f.settled("an identity warning");
  };
  if (claim) await present();
  // What the page sends: only fields that the view shows.
  const decide = (fingerprint: string | null, warning?: { fingerprint: string; firstAt: number }) =>
    f.submit({ kind: "device", machineId: laptop.id, action: "accept_change", fingerprint, ...(warning ? { warning } : {}) });
  const shown = () => {
    const { fingerprint, firstAt } = f.machine(laptop.id)!.identityWarning!;
    return { fingerprint, firstAt };
  };
  // Everything that a refused decision must leave alone.
  const unchanged = async (act: () => Promise<unknown>) => {
    const before = f.view();
    await act();
    assert.deepEqual({ ...f.view(), now: 0 }, { ...before, now: 0 });
    assert.equal(f.row(id).phase, "running");
    assert.equal(builder.seen.ended, false);
  };
  return { f, laptop, builder, id, other, present, decide, shown, unchanged };
}

test("removing trust in a machine ends its sessions and leaves their running work unknown", slow, async t => {
  const { f, laptop, builder, id } = await claimed(t, false);
  const open = await f.tab();
  confirmed(await f.submit({ kind: "device", machineId: laptop.id, action: "revoke", fingerprint: null }));
  await open.shows(view => view.machines.some(item => item.trust === "revoked") &&
    view.tasks.find(item => item.id === id)!.phase === "uncertain", "the removed machine");
  assert.equal(builder.seen.ended, true);
  assert.equal(f.agent("Sable").session, null);
  assert.notEqual(f.agent("Fable").session, null);
  await until(() => laptop.devices.list().every(item => item.host || !item.connected), "the closed link");
  // The machine cannot get a session until it is trusted again.
  const again = f.remote(laptop.id);
  refused(await f.submit({ kind: "grant", clientId: again.fingerprint, name: "Moss", role: "builder", tier: "B",
    confirmed: false, durationMs: 1_800_000 }), "unavailable");
});

test("an identity warning blocks nothing, and keeping the current identity clears it", slow, async t => {
  const { f, laptop, builder, id, other, decide, shown, present } = await claimed(t);
  const machine = f.machine(laptop.id)!;
  assert.deepEqual([machine.trust, machine.connected, machine.fingerprint, machine.presentedFingerprint],
    ["paired", true, laptop.fingerprint, other.fingerprint]);
  assert.deepEqual(machine.identityWarning, { fingerprint: other.fingerprint, attempts: 1, firstAt: f.time.clock(), lastAt: f.time.clock() });
  assert.equal((await builder.call({ op: "status" })).error, undefined);

  confirmed(await decide(laptop.fingerprint, shown()));
  assert.deepEqual([f.machine(laptop.id)!.identityWarning, f.machine(laptop.id)!.fingerprint, f.machine(laptop.id)!.connected],
    [null, laptop.fingerprint, true]);
  assert.equal(f.row(id).phase, "running");
  assert.equal(builder.seen.ended, false);
  await present();
});

test("accepting the other key ends the sessions of the machine that had the old one", slow, async t => {
  const { f, laptop, builder, id, other, decide, shown } = await claimed(t);
  // Away, or it would claim its id with the replaced key at once.
  laptop.shut();
  const outcome = confirmed(await decide(other.fingerprint, shown()));
  assert.match(outcome.summary, /1 working session ended/);
  const machine = f.machine(laptop.id)!;
  assert.deepEqual([machine.trust, machine.fingerprint, machine.presentedFingerprint, machine.identityWarning],
    ["paired", other.fingerprint, null, null]);
  assert.equal(f.row(id).phase, "uncertain");
  assert.equal(builder.seen.ended, true);
  // The accepted key is let in now.
  const link = await other.open();
  assert.deepEqual(await link.hear(), { op: "ready" });
  link.socket.destroy();
});

test("a decision without a warning is refused while one is open and changes nothing", slow, async t => {
  const { laptop, other, decide, unchanged } = await claimed(t);
  await unchanged(async () => { refused(await decide(laptop.fingerprint), "stale"); });
  await unchanged(async () => { refused(await decide(other.fingerprint), "stale"); });
});

test("a decision that names an older warning is refused and changes nothing", slow, async t => {
  const { f, laptop, other, present, decide, shown, unchanged } = await claimed(t);
  const old = shown();
  confirmed(await decide(laptop.fingerprint, old));
  f.time.advance(60_000);
  await present();
  assert.notEqual(shown().firstAt, old.firstAt);
  await unchanged(async () => { refused(await decide(other.fingerprint, old), "stale"); });
  await unchanged(async () => { refused(await decide(laptop.fingerprint, old), "stale"); });
  await unchanged(async () => {
    refused(await decide(other.fingerprint, { ...shown(), fingerprint: laptop.fingerprint }), "stale");
  });
  confirmed(await decide(laptop.fingerprint, shown()));
});

test("trust, its warning and the end of a machine's sessions outlive a restart", slow, async t => {
  const { f, laptop, builder, id, decide, shown } = await claimed(t);
  await f.restart();
  await f.linked(laptop);
  assert.notEqual(f.machine(laptop.id)!.identityWarning, null);
  assert.equal(f.row(id).phase, "uncertain");
  assert.notEqual(f.agent("Sable").session, null);
  confirmed(await decide(laptop.fingerprint, shown()));
  // The store forgets the machine while the service is down.
  await f.restart(() => { f.vault.kept.clear(); });
  assert.notEqual(f.machine(laptop.id)?.trust, "paired");
  assert.equal(f.agent("Sable")?.session ?? null, null);
  assert.ok((await builder.call({ op: "status" })).error);
});

test("a refused decision for the other key ends nothing", slow, async t => {
  const { f, laptop, builder, id, other, decide, shown, unchanged, present } = await claimed(t);
  // Another key than the one shown.
  await unchanged(async () => { refused(await decide("0000-0000-0000-0000-0000", shown()), "conflict"); });
  // The store does not answer when the new approval must be kept.
  f.vault.state.broken = true;
  const outcome = refused(await decide(other.fingerprint, shown()), "unavailable");
  assert.match(outcome.message, /Nothing changed/);
  assert.doesNotMatch(outcome.message, /ended/);
  assert.deepEqual([f.row(id).phase, builder.seen.ended, f.machine(laptop.id)!.fingerprint], ["running", false, laptop.fingerprint]);
  assert.notEqual(f.agent("Sable").session, null);
  f.vault.state.broken = false;

  // After a restart the key is known from the warning only. It must be shown again.
  await f.restart();
  await f.linked(laptop);
  const session = f.agent("Sable").session;
  assert.notEqual(session, null);
  refused(await decide(other.fingerprint, shown()), "unavailable");
  assert.deepEqual(f.agent("Sable").session, session);
  assert.notEqual(f.machine(laptop.id)!.identityWarning, null);
  await present();
  assert.match(confirmed(await decide(other.fingerprint, shown())).summary, /1 working session ended/);
  assert.equal(f.agent("Sable")?.session ?? null, null);
});

test("another key and the end of the old sessions are stored together or not at all", slow, async t => {
  const { f, laptop, builder, id, other, decide, shown } = await claimed(t);
  const store = new DatabaseSync(join(f.stateDirectory, "tasks.sqlite"));
  t.after(() => store.close());
  for (const [table, moment] of [["dash_device_receipts", "INSERT"], ["task_grants", "DELETE"]]) {
    store.exec(`CREATE TRIGGER broken BEFORE ${moment} ON ${table} BEGIN SELECT RAISE(ABORT, 'broken'); END`);
    refused(await decide(other.fingerprint, shown()), "failed");
    assert.deepEqual([f.row(id).phase, builder.seen.ended, f.machine(laptop.id)!.fingerprint, f.machine(laptop.id)!.connected],
      ["running", false, laptop.fingerprint, true]);
    store.exec("DROP TRIGGER broken");
  }
  confirmed(await decide(other.fingerprint, shown()));
  assert.equal(f.row(id).phase, "uncertain");
});

test("a client that waits is closed when the key of its machine is replaced or removed", slow, async t => {
  for (const change of ["accept", "revoke"]) {
    const { f, laptop, other, decide, shown } = await claimed(t);
    const waiting = f.remote(laptop.id);
    const local = await f.peer();
    confirmed(change === "accept" ? await decide(other.fingerprint, shown())
      : await f.submit({ kind: "device", machineId: laptop.id, action: "revoke", fingerprint: null }));
    assert.equal(waiting.seen.ended, true);
    assert.deepEqual(f.view().clients.map(item => item.id), [local.fingerprint]);
    refused(await f.submit({ kind: "grant", clientId: waiting.fingerprint, name: "Moss", role: "builder", tier: "B",
      confirmed: false, durationMs: 1_800_000 }), "unknown_target");
    // It may register again over a link with the key that counts now.
    if (change === "accept") await f.start(f.remote(laptop.id), "Moss", "builder");
  }
});

test("keeping the identity always ends the warning, also while the approval is not verified", slow, async t => {
  // The stored approval is gone after a restart. The machine shows no key, its
  // own key, or the other one again.
  for (const showing of ["nothing", "its own key", "the other key"]) {
    const { f, laptop, other, decide, shown, present } = await claimed(t);
    if (showing !== "its own key") laptop.shut();
    await f.restart(() => { f.vault.kept.delete(`peer.${f.view().machines.find(item => item.host)!.id}.${laptop.id}`); });
    const row = () => f.machine(laptop.id)!;
    if (showing === "its own key") {
      await until(() => row().presentedFingerprint === laptop.fingerprint, "its own key");
      f.settled("the key that is shown again");
    }
    if (showing === "the other key") await present();
    assert.deepEqual([row().trust, row().identityWarning!.fingerprint], ["changed", other.fingerprint], showing);
    const { summary } = confirmed(await decide(laptop.fingerprint, shown()));
    assert.match(summary, /still has to be approved again/);
    assert.doesNotMatch(summary, /ended/);
    // Only the warning ended. Nothing was approved.
    const own = showing === "its own key" ? laptop.fingerprint : null;
    assert.deepEqual([row().trust, row().connected, row().fingerprint, row().presentedFingerprint, row().identityWarning],
      ["changed", false, laptop.fingerprint, own, null], showing);
    assert.equal(f.app.devices.proven(laptop.id), false);
    await f.restart();
    assert.deepEqual([row().trust, row().identityWarning], ["changed", null]);
    if (showing !== "its own key") continue;
    // The approval is a decision of its own.
    await until(() => row().presentedFingerprint === laptop.fingerprint, "its own key once more");
    confirmed(await decide(laptop.fingerprint));
    assert.equal(row().trust, "paired");
  }
});

test("keeping the identity needs no credential store, and accepting another key does", slow, async t => {
  const { f, laptop, id, builder, other, decide, shown, present } = await claimed(t);
  // The store fails while the service runs.
  f.vault.state.broken = true;
  refused(await decide(other.fingerprint, shown()), "unavailable");
  assert.equal(f.view().capabilities.device!.available, false);
  assert.match(confirmed(await decide(laptop.fingerprint, shown())).summary, /^Kept the approved identity/);
  assert.deepEqual([f.machine(laptop.id)!.identityWarning, f.machine(laptop.id)!.connected, f.row(id).phase, builder.seen.ended],
    [null, true, "running", false]);
  // Nothing else gets past the store that does not answer.
  refused(await decide(laptop.fingerprint), "unavailable");

  // It fails at the start. Nobody knows then whether the approval still counts.
  await present();
  const session = f.agent("Sable").session;
  await f.restart();
  refused(await decide(other.fingerprint, shown()), "unavailable");
  refused(await decide(laptop.fingerprint, { ...shown(), firstAt: 1 }), "stale");
  assert.match(confirmed(await decide(laptop.fingerprint, shown())).summary, /is not known/);
  assert.deepEqual([f.machine(laptop.id)!.identityWarning, f.app.devices.proven(laptop.id)], [null, false]);
  assert.deepEqual(f.agent("Sable").session, session);
  f.vault.state.broken = false;
  await f.restart();
  await f.linked(laptop);
  assert.deepEqual([f.machine(laptop.id)!.identityWarning, f.app.devices.proven(laptop.id)], [null, true]);
});

test("the history tells what happened to each identity warning, in a bounded number of rows", slow, async t => {
  const { f, laptop, other, present, decide, shown } = await claimed(t, false);
  const told = async (query = "") => (await f.history(`?limit=50${query}`)).entries.filter(item => item.action === "identity_warning");
  assert.deepEqual(await told(), []);
  for (let attempt = 1; attempt <= 11; attempt++) await present();
  confirmed(await decide(laptop.fingerprint, shown()));
  await present();
  // Away, or it would claim its id with the replaced key at once.
  laptop.shut();
  confirmed(await decide(other.fingerprint, shown()));
  const again = await scripted(f.app.devices.port()!, { machine: laptop.id });
  await (await again.open()).closed;
  await until(() => f.machine(laptop.id)!.identityWarning, "one more warning");
  confirmed(await f.submit({ kind: "device", machineId: laptop.id, action: "revoke", fingerprint: null }));

  const entries = await told();
  const own = laptop.fingerprint;
  const key = other.fingerprint;
  assert.deepEqual(entries.map(item => [item.actor, item.summary]).reverse(), [
    ["service", `Another key (${key}) claims to be Laptop. The recorded key is ${own}. It was not let in.`],
    ["service", `Another key claimed to be Laptop again, 10 attempts so far, last with ${key}. It was not let in.`],
    ["operator", `The identity warning of Laptop ended after 11 attempts. The recorded key ${own} was kept, not ${key}.`],
    ["service", `Another key (${key}) claims to be Laptop. The recorded key is ${own}. It was not let in.`],
    ["operator", `The identity warning of Laptop ended after 1 attempt. The key ${key} was accepted instead of ${own}.`],
    ["service", `Another key (${again.fingerprint}) claims to be Laptop. The recorded key is ${key}. It was not let in.`],
    ["operator", `The identity warning of Laptop about ${again.fingerprint} ended after 1 attempt, because its trust was removed.`]
  ]);
  assert.ok(entries.every(item => item.category === "device" && item.important));
  assert.equal((await told("&search=10%20attempts")).length, 1);
  assert.equal((await told("&taskId=anything")).length, 0);
  await f.restart();
  assert.deepEqual(await told(), entries);
});
