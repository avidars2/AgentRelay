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
    const { presentedFingerprint, identityWarning } = f.machine(laptop.id)!;
    return { fingerprint: presentedFingerprint!, firstAt: identityWarning!.firstAt };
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
  // Exactly the fields of the contract. The key is in presentedFingerprint.
  assert.deepEqual(machine.identityWarning, { attempts: 1, firstAt: f.time.clock(), lastAt: f.time.clock() });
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
