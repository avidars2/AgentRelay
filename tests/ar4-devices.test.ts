// Device trust lifecycle between providers on loopback. Every credential
// store here is the disposable in-memory one from the kit.
import "./no-store.js";
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import type { Discover } from "../src/dashboard/devices/index.js";
import { deviceIdentity } from "../src/dashboard/devices/identity.js";
import {
  confirmed, decision, device, linked, loopback, pair, pause, refused, retryNow, scripted, station, until
} from "./ar4-devices-kit.js";

const stored = (db: DatabaseSync) =>
  db.prepare("SELECT machine, trust, seal FROM dash_device_machines").all().map(row => ({ ...row }));

test("discovery grants nothing and trust needs the fingerprint both operators compared", { timeout: 30_000 }, async t => {
  let show: (data: object) => void = () => {};
  const asked: (number | undefined)[] = [];
  let stops = 0;
  const discover: Discover = (_, port, emit) => {
    asked.push(port);
    if (port === undefined) show = emit;
    return () => { stops++; };
  };
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop", { discover }).open();
  assert.deepEqual(a.devices.capability(), { available: true });
  assert.deepEqual(asked, [b.devices.port(), undefined]);
  assert.match(a.fingerprint, /^([0-9a-f]{4}-){4}[0-9a-f]{4}$/);
  assert.deepEqual(a.devices.list(), [{
    id: a.id, name: "Studio Mac", platform: "macOS", host: true, discovered: false, trust: "paired", connected: true,
    route: "This machine", lastContact: a.clock.now, fingerprint: a.fingerprint, presentedFingerprint: null,
    identityWarning: null
  }]);

  // A candidate is only a route to try. Malformed or public ones are ignored.
  show({ event: "candidate", host: "8.8.8.8", port: 443 });
  show({ event: "candidate", host: loopback, port: 0 });
  show({ event: "candidate", host: loopback, port: b.devices.port() });
  show({ event: "discovery_unavailable" });
  show({ event: "candidate", host: loopback, port: a.devices.port() });
  await until(() => a.row(b.id) && b.row(a.id), "both presentations");
  assert.deepEqual(b.row(a.id), {
    id: a.id, name: "Studio Mac", platform: "macOS", host: false, discovered: true, trust: "unpaired", connected: false,
    route: "Local network", lastContact: null, fingerprint: null, presentedFingerprint: a.fingerprint, identityWarning: null
  });
  assert.deepEqual(a.row(b.id), {
    id: b.id, name: "Build laptop", platform: "macOS", host: false, discovered: false, trust: "unpaired", connected: false,
    route: "Local network", lastContact: null, fingerprint: null, presentedFingerprint: b.fingerprint, identityWarning: null
  });
  // Seen is not trusted: no link, nothing sent, nothing stored, no secret made.
  assert.equal(a.devices.send(b.id, "early"), false);
  assert.equal(b.devices.send(a.id, "early"), false);
  assert.deepEqual(stored(a.db), []);
  assert.deepEqual([...a.vault.kept.keys()], ["identity." + a.id]);
  assert.deepEqual([a.changes, b.changes], [2, 2]);

  refused(await a.devices.act(device(b.id, "trust")), "confirmation_required");
  refused(await a.devices.act(device(b.id, "trust", "0000-0000-0000-0000-0000")), "conflict");
  refused(await a.devices.act(device(b.id, "trust", a.fingerprint)), "conflict");
  refused(await a.devices.act(device("e".repeat(32), "trust", b.fingerprint)), "unknown_target");
  refused(await a.devices.act(device(a.id, "revoke")), "forbidden");
  refused(await a.devices.act(decision(a, b.id, b.fingerprint)), "unavailable");
  refused(await a.devices.act(device(b.id, "revoke")), "unavailable");
  refused(await a.devices.act({ ...device(b.id, "trust", b.fingerprint), action: "run" } as never), "invalid");
  refused(await a.devices.act(null as never), "invalid");
  assert.deepEqual(stored(a.db), []);
  assert.equal(a.changes, 2);

  const first = confirmed(await a.devices.act(device(b.id, "trust", b.fingerprint, "trust-b")));
  assert.equal(first.duplicate, false);
  assert.equal(first.summary, "Trusted Build laptop. Its agents still need a working session.");
  assert.deepEqual(await a.devices.act(device(b.id, "trust", b.fingerprint, "trust-b")), { ...first, duplicate: true });
  refused(await a.devices.act(device(b.id, "revoke", null, "trust-b")), "op_conflict");
  refused(await a.devices.act(device(b.id, "trust", b.fingerprint)), "unavailable");

  // Trust by one operator is not a link. The other machine still decides.
  await until(() => a.timers.waiting.size === 1, "a refused dial");
  assert.deepEqual(a.row(b.id), { ...a.row(b.id), trust: "paired", connected: false,
    fingerprint: b.fingerprint, presentedFingerprint: null });
  assert.deepEqual(b.row(a.id)!.trust, "unpaired");
  assert.equal(a.devices.send(b.id, "early"), false);
  assert.equal(a.changes, 3);

  confirmed(await b.devices.act(device(a.id, "trust", a.fingerprint)));
  await linked(a, b);
  assert.deepEqual([a.changes, b.changes], [4, 4]);
  assert.equal(a.row(b.id)!.lastContact, a.clock.now);
  assert.deepEqual([a.timers.waiting.size, b.timers.waiting.size], [0, 0]);

  assert.equal(a.devices.send(b.id, { text: "one" }), true);
  assert.equal(b.devices.send(a.id, { text: "two" }), true);
  await until(() => a.messages.length && b.messages.length, "messages");
  assert.deepEqual(b.messages, [{ from: a.id, body: { text: "one" } }]);
  assert.deepEqual(a.messages, [{ from: b.id, body: { text: "two" } }]);
  // Traffic is not a visible change, apart from the last contact once a second.
  assert.deepEqual([a.changes, b.changes], [4, 4]);
  for (const [step, changes] of [[999, 4], [1, 5], [999, 5]] as const) {
    b.clock.now += step;
    const seen = b.messages.length;
    assert.equal(a.devices.send(b.id, "again"), true);
    await until(() => b.messages.length > seen, "another message");
    assert.equal(b.changes, changes);
  }
  assert.equal(b.row(a.id)!.lastContact, b.clock.now - 999);
  assert.equal(a.devices.send(b.id, "x".repeat(40_000)), false);
  assert.equal(a.devices.send("e".repeat(32), "nobody"), false);

  b.shut();
  assert.equal(stops, 2);
});

test("trust lasts across a restart of either side or both, without a new approval", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const [port, pinned, own] = [a.devices.port(), a.row(b.id)!.fingerprint, a.fingerprint];
  const approvals = () => [...a.events(), ...b.events()].filter(event => event === "trusted" || event === "accepted").length;
  assert.equal(approvals(), 2);

  // Before start nothing is known about connections, and nothing is trusted yet.
  a.shut();
  const cold = a.create();
  assert.equal(cold.list()[1]!.connected, null);
  assert.equal(cold.capability().available, false);
  assert.equal(cold.port(), null);
  await cold.start();
  await linked(a, b);
  assert.deepEqual([a.devices.port(), a.row(b.id)!.fingerprint, a.fingerprint, a.row(b.id)!.trust], [port, pinned, own, "paired"]);

  await b.reopen();
  await linked(a, b);
  assert.equal(b.row(a.id)!.fingerprint, own);

  // Both come back at once and dial each other. One connection survives.
  a.shut();
  b.shut();
  a.logs.length = b.logs.length = 0;
  await Promise.all([a.open(), b.open()]);
  await linked(a, b);
  // The connection that loses the tie may carry the link for a moment first.
  await pause(200);
  await linked(a, b);
  a.devices.send(b.id, "from a");
  b.devices.send(a.id, "from b");
  await until(() => a.messages.length && b.messages.length, "messages after restart");
  await pause(100);
  assert.deepEqual([a.messages, b.messages], [[{ from: b.id, body: "from b" }], [{ from: a.id, body: "from a" }]]);
  for (const events of [a.events(b.id), b.events(a.id)]) {
    const count = (name: string) => events.filter(event => event === name).length;
    assert.equal(events.at(-1), "connected");
    assert.equal(count("connected") - count("disconnected"), 1);
  }
  assert.ok(a.row(b.id)!.connected && b.row(a.id)!.connected);
  assert.equal(approvals(), 0);

  // A lost connection comes back by itself, with longer waits each time.
  b.shut();
  await until(() => a.row(b.id)!.connected === false && a.timers.waiting.size === 1, "a noticed");
  const waits: number[] = [];
  for (let round = 0; round < 10; round++) {
    assert.equal(a.timers.waiting.size, 1);
    const [next] = [...a.timers.waiting];
    waits.push(next!.delayMs);
    a.clock.now += next!.delayMs;
    a.timers.fire();
    await until(() => a.timers.waiting.size === 1, "next attempt");
  }
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 16_000, 32_000, 64_000, 128_000, 256_000, 300_000]);
  await b.open();
  await linked(a, b);
  assert.deepEqual([a.timers.waiting.size, b.timers.waiting.size], [0, 0]);
});

test("a changed identity is disconnected and waits for a fresh comparison", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const old = b.fingerprint;
  const sealed = stored(a.db);

  // The laptop lost its key. It comes back with the same machine id and a new one.
  b.shut();
  b.vault.kept.delete("identity." + b.id);
  await until(() => a.row(b.id)!.connected === false, "a noticed");
  const before = a.changes;
  await b.open();
  assert.notEqual(b.fingerprint, old);
  await until(() => a.row(b.id)!.trust === "changed", "changed identity");
  assert.deepEqual(a.row(b.id), { ...a.row(b.id), trust: "changed", connected: false,
    fingerprint: old, presentedFingerprint: b.fingerprint });
  assert.equal(a.changes, before + 1);
  // The approval stays as it was, and it covers only the key that the operator approved.
  const kept = stored(a.db);
  assert.deepEqual(kept, sealed);
  await until(() => b.timers.waiting.size === 1, "b was refused");
  assert.equal(b.row(a.id)!.connected, false);
  assert.equal(a.devices.send(b.id, "no"), false);

  // The changed state survives a restart and still refuses the machine.
  // The other key stays visible, but it must be shown again to be accepted.
  // The approval is still stored as paired. It does not cover the new key.
  b.shut();
  const { attempts } = a.warning(b.id)!;
  await a.reopen();
  await b.open();
  assert.equal(a.row(b.id)!.trust, "changed");
  await until(() => a.warning(b.id)!.attempts > attempts, "the key again");
  assert.equal(a.row(b.id)!.connected, false);
  assert.deepEqual(stored(a.db), kept);
  b.shut();
  await a.reopen();
  assert.deepEqual([a.row(b.id)!.trust, a.row(b.id)!.presentedFingerprint], ["changed", b.fingerprint]);
  refused(await a.devices.act(decision(a, b.id, b.fingerprint)), "unavailable");
  await b.open();
  await retryNow(a);
  const seen = a.warning(b.id)!.attempts;
  await until(() => a.warning(b.id)!.attempts > seen || a.timers.waiting.size === 1, "presented again");
  assert.equal(a.row(b.id)!.connected, false);
  await until(() => a.timers.waiting.size === 1, "a keeps asking");

  refused(await a.devices.act(device(b.id, "trust", b.fingerprint)), "unavailable");
  refused(await a.devices.act(decision(a, b.id, null)), "confirmation_required");
  refused(await a.devices.act(decision(a, b.id, "0000-0000-0000-0000-0000")), "conflict");
  assert.equal(a.row(b.id)!.trust, "changed");
  // Keeping the old identity lets nobody in. The new key asks again.
  confirmed(await a.devices.act(decision(a, b.id, old)));
  assert.deepEqual([a.row(b.id)!.trust, a.row(b.id)!.connected, a.warning(b.id)], ["paired", false, null]);
  await retryNow(b);
  await until(() => a.row(b.id)!.trust === "changed", "the new key once more");
  assert.equal(a.row(b.id)!.connected, false);
  const accepted = confirmed(await a.devices.act(decision(a, b.id, b.fingerprint)));
  assert.equal(accepted.summary, "Accepted the new identity of Build laptop. Its agents still need a working session.");
  await linked(a, b);
  assert.deepEqual(a.row(b.id), { ...a.row(b.id), trust: "paired", fingerprint: b.fingerprint, presentedFingerprint: null });
});

test("another key under a paired machine id cannot end, replace or block the proven link", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const { changes } = a;
  const impostor = await scripted(a.devices.port()!, { machine: b.id, name: "Build laptop" });
  // More than strangers may change in a minute.
  for (let round = 0; round < 15; round++) {
    const attempt = await impostor.open();
    assert.deepEqual(await attempt.hear(), { op: "pending" });
    await attempt.closed;
  }
  assert.equal(a.devices.refusals().impostor, 15);
  assert.deepEqual(a.events(b.id).filter(event => event.startsWith("refused")), ["refused_impostor"]);
  // The machine stays usable and the operator sees the claim next to its state.
  assert.deepEqual(a.row(b.id), { ...a.row(b.id), trust: "paired", connected: true,
    fingerprint: b.fingerprint, presentedFingerprint: impostor.fingerprint });
  assert.deepEqual(a.warning(b.id),
    { fingerprint: impostor.fingerprint, attempts: 15, firstAt: a.clock.now, lastAt: a.clock.now });
  assert.ok(a.changes > changes && a.changes <= changes + 13);
  assert.equal(b.events().includes("disconnected"), false);
  assert.equal(a.devices.send(b.id, "still here"), true);
  await until(() => b.messages.length === 1, "a message on the same link");

  // While the machine is away its id can be claimed. That is shown, never connected.
  b.shut();
  await until(() => a.row(b.id)!.connected === false, "a noticed");
  const attempt = await impostor.open();
  assert.deepEqual(await attempt.hear(), { op: "pending" });
  await attempt.closed;
  assert.deepEqual(a.row(b.id), { ...a.row(b.id), trust: "changed", connected: false,
    fingerprint: b.fingerprint, presentedFingerprint: impostor.fingerprint });
  // Strangers use up every change of this minute, and the host restarts.
  for (let index = 1; index <= 14; index++) {
    const stranger = await scripted(a.devices.port()!, { machine: index.toString(16).padStart(32, "0") });
    await (await stranger.open()).closed;
  }
  await a.reopen();
  assert.equal(a.row(b.id)!.trust, "changed");

  // The machine with the approved key returns by itself. The warning stays.
  await b.open();
  await linked(a, b);
  assert.deepEqual(a.row(b.id), { ...a.row(b.id), trust: "paired", fingerprint: b.fingerprint,
    presentedFingerprint: impostor.fingerprint });
  assert.equal(a.warning(b.id)!.attempts, 16);
  assert.equal(a.events().filter(event => event === "trusted" || event === "accepted").length, 1);
  assert.equal(a.events(b.id).includes("approved_key_returned"), true);
  const again = await impostor.open();
  assert.deepEqual(await again.hear(), { op: "pending" });
  await again.closed;
  assert.deepEqual([a.row(b.id)!.trust, a.row(b.id)!.connected], ["paired", true]);
});

test("revoke ends an open link at once and the machine stays refused", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const pin = `peer.${a.id}.${b.id}`;
  assert.ok(a.vault.kept.has(pin));
  refused(await a.devices.act(device(b.id, "forget")), "conflict");

  a.clock.now += 5000;
  const outcome = a.devices.act(device(b.id, "revoke", null, "revoke-b"));
  const done = confirmed(await outcome);
  assert.equal(done.summary, "Removed trust in Build laptop and disconnected it.");
  assert.deepEqual(a.row(b.id), { ...a.row(b.id), trust: "revoked", connected: false, lastContact: a.clock.now });
  assert.equal(a.devices.send(b.id, "no"), false);
  assert.equal(a.vault.kept.has(pin), false);
  assert.deepEqual(stored(a.db), [{ machine: b.id, trust: "revoked", seal: null }]);
  await until(() => b.row(a.id)!.connected === false, "b was disconnected");
  assert.deepEqual(await a.devices.act(device(b.id, "revoke", null, "revoke-b")), { ...done, duplicate: true });
  refused(await a.devices.act(device(b.id, "revoke")), "unavailable");
  refused(await a.devices.act(device(b.id, "trust", b.fingerprint)), "unavailable");

  // The revoked machine keeps trying and is turned away each time.
  a.logs.length = 0;
  for (let round = 0; round < 3; round++) await retryNow(b);
  await until(() => b.timers.waiting.size === 1, "b was refused again");
  assert.equal(b.row(a.id)!.connected, false);
  assert.deepEqual(a.events(), []);
  assert.equal(a.row(b.id)!.presentedFingerprint, null);

  // Putting the old row back by hand does not bring trust back.
  a.db.prepare("UPDATE dash_device_machines SET trust='paired', seal=? WHERE machine=?").run("0".repeat(64), b.id);
  await a.reopen();
  assert.equal(a.row(b.id)!.trust, "changed");
  // Receipts outlive the restart. The old operation still answers as before.
  assert.deepEqual(await a.devices.act(device(b.id, "revoke", null, "revoke-b")), { ...done, duplicate: true });
  await retryNow(b);
  await until(() => a.row(b.id)!.presentedFingerprint === b.fingerprint, "b presented");
  assert.equal(a.row(b.id)!.connected, false);
  assert.equal(a.devices.send(b.id, "no"), false);
});

test("a stored secret under another name or for another key does not restore trust", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  const c = await scripted(a.devices.port()!, { machine: "c".repeat(32) });
  await pair(a, b);
  // The metadata is edited to pin another key under the laptop's sealed row.
  const attempt = await c.open();
  await attempt.closed;
  const full = (await deviceIdentity(c.secret)).fingerprint;
  a.db.prepare("UPDATE dash_device_machines SET fingerprint=?, machine=? WHERE machine=?").run(full, c.machine, b.id);
  a.vault.kept.set(`peer.${a.id}.${c.machine}`, a.vault.kept.get(`peer.${a.id}.${b.id}`)!);
  await a.reopen();
  assert.equal(a.row(c.machine)!.trust, "changed");
  const retry = await c.open();
  assert.deepEqual(await retry.hear(), { op: "pending" });
  await retry.closed;
  assert.equal(a.row(c.machine)!.connected, false);
});

test("forget removes the metadata and the stored secret, and the machine starts over", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  confirmed(await a.devices.act(device(b.id, "revoke")));
  // The secret survives a failed removal and forget takes it away later.
  a.vault.kept.set(`peer.${a.id}.${b.id}`, "9".repeat(64));
  const done = confirmed(await a.devices.act(device(b.id, "forget", null, "forget-b")));
  assert.equal(done.summary, "Forgot Build laptop. The block on its key ends. " +
    "The same key can ask again under any name and could then be approved again.");
  assert.equal(a.row(b.id), undefined);
  assert.deepEqual(stored(a.db), []);
  assert.deepEqual([...a.vault.kept.keys()], ["identity." + a.id]);
  assert.deepEqual(await a.devices.act(device(b.id, "forget", null, "forget-b")), { ...done, duplicate: true });
  refused(await a.devices.act(device(b.id, "forget")), "unknown_target");

  // It is a stranger again: shown as unpaired, refused until approved again.
  await retryNow(b);
  await until(() => a.row(b.id), "b presented again");
  assert.deepEqual(a.row(b.id), { ...a.row(b.id), trust: "unpaired", connected: false,
    fingerprint: null, presentedFingerprint: b.fingerprint });
  await a.reopen();
  assert.equal(a.row(b.id), undefined);

  // An unpaired machine can be dismissed without any stored secret.
  await retryNow(b);
  await until(() => a.row(b.id), "b presented after the restart");
  // Nothing was blocked, so nothing ends.
  assert.equal(confirmed(await a.devices.act(device(b.id, "forget"))).summary,
    "Forgot Build laptop. It must be paired again to return.");
  assert.equal(a.row(b.id), undefined);
  await retryNow(b);
  await until(() => a.row(b.id), "b presented once more");
  confirmed(await a.devices.act(device(b.id, "trust", b.fingerprint)));
  await linked(a, b);
});

test("a machine that lost its whole credential store is paired again by both operators", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const old = b.fingerprint;
  b.shut();
  b.vault.kept.clear();
  await b.open();
  // Its metadata still names the host, but nothing in it counts without the secret.
  assert.notEqual(b.fingerprint, old);
  assert.deepEqual(b.events().slice(-3), ["identity_created", "unverified", "started"]);
  // Each side shows the other's current key without anyone dialing by hand.
  await until(() => a.row(b.id)!.presentedFingerprint === b.fingerprint &&
    b.row(a.id)!.presentedFingerprint === a.fingerprint, "both keys shown");
  assert.deepEqual([a.row(b.id)!.trust, b.row(a.id)!.trust], ["changed", "changed"]);
  assert.deepEqual([a.row(b.id)!.connected, b.row(a.id)!.connected], [false, false]);
  assert.equal(a.row(b.id)!.fingerprint, old);

  confirmed(await a.devices.act(decision(a, b.id, b.fingerprint)));
  await until(() => a.timers.waiting.size === 1, "a refused dial");
  assert.equal(a.row(b.id)!.connected, false);
  confirmed(await b.devices.act(decision(b, a.id, a.fingerprint)));
  await linked(a, b);
});
