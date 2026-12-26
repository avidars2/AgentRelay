// What device trust must refuse, keep bounded and keep out of sight.
import "./no-store.js";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { connect as connectTcp, createServer, type AddressInfo } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { connect as connectTls } from "node:tls";
import { createDeviceProvider, platformCredentialStore } from "../src/dashboard/devices/index.js";
import { deviceIdentity } from "../src/dashboard/devices/identity.js";
import { TaskService } from "../src/task-service.js";
import {
  confirmed, decision, device, gone, linked, loopback, pair, refused, retryNow, scripted, station, trustScripted, until
} from "./ar4-devices-kit.js";

test("a recorded handshake and a repeated or reordered message are refused", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const peer = await scripted(a.devices.port()!);
  await trustScripted(a, peer);

  // Everything the trusted peer sends passes a relay that keeps the bytes.
  const recorded: Buffer[] = [];
  const relay = createServer(client => {
    const upstream = connectTcp(a.devices.port()!, loopback);
    client.on("data", chunk => { recorded.push(chunk); upstream.write(chunk); });
    upstream.on("data", chunk => client.write(chunk));
    const end = () => { client.destroy(); upstream.destroy(); };
    for (const socket of [client, upstream]) socket.on("close", end).on("error", end);
  });
  relay.listen(0, loopback);
  await once(relay, "listening");
  t.after(() => relay.close());
  const live = await peer.open((relay.address() as AddressInfo).port);
  assert.deepEqual(await live.hear(), { op: "ready" });
  live.say({ op: "ready" });
  live.say({ op: "data", sequence: 1, body: "once" });
  await until(() => a.messages.length === 1, "the first message");
  assert.equal(a.row(peer.machine)!.connected, true);
  live.socket.destroy();
  await until(() => a.row(peer.machine)!.connected === false, "the disconnect");

  // The same bytes again, as an attacker on the network could send them.
  assert.ok(Buffer.concat(recorded).length > 500);
  const replay = connectTcp(a.devices.port()!, loopback);
  replay.resume();
  replay.write(Buffer.concat(recorded));
  await gone(replay);
  assert.equal(a.messages.length, 1);
  assert.equal(a.row(peer.machine)!.connected, false);
  assert.deepEqual(a.events(peer.machine), ["presented", "trusted", "connected", "disconnected"]);

  // A trusted peer that repeats, skips or rewinds a message loses its link.
  const cases: [number[], string[]][] = [[[1, 1], ["a"]], [[1, 3], ["a"]], [[1, 2, 1], ["a", "b"]], [[2], []], [[0], []]];
  for (const [sequences, delivered] of cases) {
    a.messages.length = 0;
    const link = await peer.open();
    assert.deepEqual(await link.hear(), { op: "ready" });
    link.say({ op: "ready" });
    sequences.forEach((sequence, index) => link.say({ op: "data", sequence, body: "abc"[index] }));
    await link.closed;
    assert.deepEqual(a.messages.map(message => message.body), delivered);
    await until(() => a.row(peer.machine)!.connected === false, "the dropped link");
  }
  assert.equal(a.events(peer.machine).filter(event => event === "replay").length, 4);
});

test("nothing is read from a machine without trust and malformed peers are dropped", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const port = a.devices.port()!;

  const stranger = await scripted(port, { machine: "1".repeat(32) });
  const early = await stranger.open();
  early.say({ op: "ready" });
  early.say({ op: "data", sequence: 1, body: "ignored" });
  assert.deepEqual(early.hello, { op: "hello", machine: a.id, name: "Studio Mac", platform: "macOS", port });
  assert.deepEqual(await early.hear(), { op: "pending" });
  await early.closed;
  assert.equal(a.row(stranger.machine)!.connected, false);
  assert.deepEqual(a.messages, []);

  const silent = async (options: Parameters<typeof scripted>[1]) => {
    const peer = await scripted(port, options);
    const link = await peer.open();
    assert.equal(await link.hear(), null);
    await link.closed;
  };
  await silent({ machine: "not a machine id" });
  await silent({ machine: "2".repeat(32), name: "" });
  await silent({ machine: "2".repeat(32), name: "x".repeat(65) });
  await silent({ machine: "2".repeat(32), name: "Build\u202elaptop" });
  await silent({ machine: "2".repeat(32), name: "Build\nlaptop" });
  // Its own id and its own key are never another machine.
  await silent({ machine: a.id });
  const mirror = await scripted(port, { machine: "3".repeat(32), secret: a.vault.kept.get("identity." + a.id)! });
  const reflected = await mirror.open();
  assert.equal(reflected.hello, null);

  const long = await (await scripted(port, { machine: "4".repeat(32) })).open();
  long.say({ op: "ready", padding: "x".repeat(40_000) });
  await long.closed;

  // The AR5 probe protocol and a client without a certificate get nowhere.
  const options = { host: loopback, port, rejectUnauthorized: false, minVersion: "TLSv1.3" as const };
  const identity = await deviceIdentity(stranger.secret);
  const probe = connectTls({ ...options, key: identity.key, cert: identity.cert, ALPNProtocols: ["agentrelay-ar5"] });
  await gone(probe);
  const anonymous = connectTls({ ...options, ALPNProtocols: ["agentrelay-ar4"] });
  let said = "";
  anonymous.on("data", chunk => { said += chunk; });
  await gone(anonymous);
  assert.equal(said, "");

  assert.deepEqual(a.devices.list().map(machine => machine.id), [a.id, stranger.machine, "4".repeat(32)]);
  assert.deepEqual(a.messages, []);

  // A name that peers would refuse to show is refused before anything starts.
  for (const name of ["", "x".repeat(65), "Studio\u0007Mac"]) {
    assert.throws(() => createDeviceProvider({ db: a.db, self: { name, platform: null }, address: loopback, credentials: a.vault.store }));
  }
  assert.throws(() => createDeviceProvider({ db: a.db, self: { name: "Studio Mac", platform: null }, address: "8.8.8.8", credentials: a.vault.store }));
  // Without a store there is nothing to fall back to.
  assert.throws(() => createDeviceProvider({ db: a.db, self: { name: "Studio Mac", platform: null }, address: loopback, credentials: undefined as never }), /Credential store required/);
});

test("a peer that stalls before it is linked is cut off after five seconds", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const identity = await deviceIdentity((await scripted(0)).secret);
  const slow = connectTls({ host: loopback, port: a.devices.port()!, key: identity.key, cert: identity.cert,
    rejectUnauthorized: false, ALPNProtocols: ["agentrelay-ar4"] });
  const closed = gone(slow);
  slow.resume();
  await once(slow, "secureConnect");
  const started = Date.now();
  // One byte at a time keeps an idle timeout from ever firing.
  const drip = setInterval(() => slow.write(" "), 200);
  t.after(() => clearInterval(drip));
  await closed;
  const waited = Date.now() - started;
  assert.ok(waited > 4000 && waited < 8000, "closed after " + waited + " ms");
  assert.equal(a.devices.list().length, 1);
});

test("machines without trust can change only a bounded part of the view", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const base = a.changes;
  const knock = async (index: number) => {
    const peer = await scripted(a.devices.port()!, { machine: index.toString(16).padStart(32, "0") });
    await (await peer.open()).closed;
    return peer.machine;
  };
  // b used one of the twelve changes a minute that strangers get.
  const first: string[] = [];
  for (let index = 1; index <= 20; index++) first.push(await knock(index));
  assert.equal(a.devices.list().length, 2 + 11);
  assert.equal(a.changes, base + 11);

  a.clock.now += 60_000;
  for (let index = 21; index <= 32; index++) await knock(index);
  const listed = a.devices.list();
  // Sixteen unpaired rows at most. The oldest ones gave way.
  assert.equal(listed.filter(machine => machine.trust === "unpaired").length, 16);
  assert.equal(listed.some(machine => machine.id === first[0]), false);
  assert.equal(a.changes, base + 23);
  // The paired machine and its link were never part of that.
  assert.deepEqual([a.row(b.id)!.trust, a.row(b.id)!.connected], ["paired", true]);
  assert.equal(a.db.prepare("SELECT count(*) AS count FROM dash_device_machines").get()!.count, 1);
});

test("a newer connection from a paired machine replaces the older one without a gap", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const peer = await scripted(a.devices.port()!);
  await trustScripted(a, peer);
  const older = await peer.open();
  assert.deepEqual(await older.hear(), { op: "ready" });
  older.say({ op: "ready" });
  older.say({ op: "data", sequence: 1, body: "older" });
  await until(() => a.messages.length === 1, "the first message");
  const changes = a.changes;

  // The machine lost its connection without this side noticing, and dials again.
  const newer = await peer.open();
  assert.deepEqual(await newer.hear(), { op: "ready" });
  await older.closed;
  newer.say({ op: "ready" });
  newer.say({ op: "data", sequence: 1, body: "newer" });
  await until(() => a.messages.length === 2, "the second message");
  assert.deepEqual(a.messages.map(message => message.body), ["older", "newer"]);
  assert.equal(a.row(peer.machine)!.connected, true);
  assert.equal(a.changes, changes);
  assert.deepEqual(a.events(peer.machine), ["presented", "trusted", "connected"]);
});

test("the number of machines with stored trust is bounded", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const approve = async (index: number) => {
    const peer = await scripted(a.devices.port()!, { machine: index.toString(16).padStart(32, "0") });
    await (await peer.open()).closed;
    a.clock.now += 6000;
    return a.devices.act(device(peer.machine, "trust", peer.fingerprint));
  };
  for (let index = 1; index <= 32; index++) confirmed(await approve(index));
  refused(await approve(33), "capacity");
  assert.equal(a.db.prepare("SELECT count(*) AS count FROM dash_device_machines").get()!.count, 32);
  assert.equal(a.vault.kept.size, 33);
  // Revoked machines still count until they are forgotten.
  confirmed(await a.devices.act(device("1".padStart(32, "0"), "revoke")));
  refused(await a.devices.act(device("21".padStart(32, "0"), "trust", a.row("21".padStart(32, "0"))!.presentedFingerprint)), "capacity");
  confirmed(await a.devices.act(device("1".padStart(32, "0"), "forget")));
  confirmed(await a.devices.act(device("21".padStart(32, "0"), "trust", a.row("21".padStart(32, "0"))!.presentedFingerprint)));
});

test("without a credential store pairing fails closed and revoking still works", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const port = a.devices.port()!;

  // A platform without a supported store.
  a.shut();
  let ran = 0;
  a.extra.credentials = platformCredentialStore({ platform: "linux", run: async () => { ran++; return { code: 0, stdout: "" }; } });
  await a.open();
  const capability = a.devices.capability();
  assert.equal(capability.available, false);
  assert.match((capability as { reason: string }).reason, /Keychain or Windows data protection/);
  assert.equal(a.devices.port(), null);
  assert.equal(a.devices.dial(loopback, b.devices.port()!), false);
  assert.equal(a.devices.send(b.id, "no"), false);
  assert.deepEqual([a.devices.list()[0]!.fingerprint, a.row(b.id)!.connected, a.row(b.id)!.trust], [null, null, "paired"]);
  assert.deepEqual(a.events().slice(-1), ["unavailable"]);
  // Nothing listens, so the paired machine cannot come in either.
  const closedPort = connectTcp(port, loopback);
  await gone(closedPort);
  assert.equal(closedPort.bytesRead, 0);
  assert.equal(ran, 0);
  a.shut();

  // A store that is there but does not answer.
  delete a.extra.credentials;
  a.vault.state.broken = true;
  await a.open();
  assert.deepEqual(a.devices.capability(), { available: false,
    reason: "The credential store of this computer did not answer. Unlock this computer, then restart AgentRelay to change trust." });
  assert.deepEqual([a.devices.port(), a.row(b.id)!.connected], [null, null]);
  // It answers again. Trust was kept, so the link returns without approval.
  a.vault.state.broken = false;
  await a.devices.start();
  assert.deepEqual(a.devices.capability(), { available: true });
  await linked(a, b);

  // A stored identity that is not a key is trouble, not a reason to make a new one.
  a.shut();
  const identity = a.vault.kept.get("identity." + a.id)!;
  for (const bad of ["zz", "0".repeat(64), "f".repeat(64)]) {
    a.vault.kept.set("identity." + a.id, bad);
    await a.open();
    assert.equal(a.devices.capability().available, false);
    assert.equal(a.vault.kept.get("identity." + a.id), bad);
    a.shut();
  }
  a.vault.kept.set("identity." + a.id, identity);
  await a.open();
  await linked(a, b);

  // The store fails while the operator approves a new machine.
  const c = await scripted(a.devices.port()!, { machine: "c".repeat(32), name: "Render box" });
  await (await c.open()).closed;
  a.vault.state.broken = true;
  const changes = a.changes;
  const denied = refused(await a.devices.act(device(c.machine, "trust", c.fingerprint, "trust-c")), "unavailable");
  assert.match(denied.message, /Nothing changed\.$/);
  assert.equal(a.devices.capability().available, false);
  assert.equal(a.changes, changes + 1);
  assert.equal(a.row(c.machine)!.trust, "unpaired");
  assert.equal(a.db.prepare("SELECT count(*) AS count FROM dash_device_machines").get()!.count, 1);
  // The open link to an already paired machine is not a new trust decision.
  assert.equal(a.row(b.id)!.connected, true);

  // Removing trust never needs the store.
  confirmed(await a.devices.act(device(b.id, "revoke")));
  assert.deepEqual([a.row(b.id)!.trust, a.row(b.id)!.connected], ["revoked", false]);
  assert.ok(a.events(b.id).includes("secret_kept"));
  assert.ok(a.vault.kept.has(`peer.${a.id}.${b.id}`));
  await until(() => b.row(a.id)!.connected === false, "b was disconnected");
  await retryNow(b);
  await until(() => b.timers.waiting.size === 1, "b was refused");
  assert.equal(a.row(b.id)!.connected, false);
  const kept = refused(await a.devices.act(device(b.id, "forget")), "unavailable");
  assert.match(kept.message, /stays revoked/);
  assert.equal(a.row(b.id)!.trust, "revoked");

  a.vault.state.broken = false;
  confirmed(await a.devices.act(device(b.id, "forget")));
  assert.equal(a.vault.kept.has(`peer.${a.id}.${b.id}`), false);
  // The same operation retried after the store came back is a new attempt, not a stale denial.
  confirmed(await a.devices.act(device(c.machine, "trust", c.fingerprint, "trust-c")));
  assert.deepEqual(a.devices.capability(), { available: true });
});

test("pairing and reconnecting never create a session, a grant or any task authority", { timeout: 30_000 }, async t => {
  const a = station(t, "Studio Mac");
  const statements: string[] = [];
  let granted = false;
  let inspecting = false;
  a.prepare = db => {
    // The composition shares one handle between the task service and devices.
    const tasks = new TaskService(db);
    if (!granted) {
      tasks.operator({ op: "grant", fingerprint: "a".repeat(32), role: "orchestrator" });
      tasks.operator({ op: "grant", fingerprint: "b".repeat(32), role: "builder" });
      granted = true;
    }
    const prepare = db.prepare.bind(db);
    const exec = db.exec.bind(db);
    db.prepare = sql => {
      if (!inspecting) statements.push(sql);
      return prepare(sql);
    };
    db.exec = sql => { statements.push(sql); exec(sql); };
  };
  // Everything in the shared database that is not a device table.
  const others = (db: DatabaseSync) => {
    inspecting = true;
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()
      .map(row => String(row.name)).filter(name => !name.startsWith("dash_device_") && !name.startsWith("sqlite_"));
    const content = JSON.stringify(names.map(name => [name, db.prepare(`SELECT * FROM ${name}`).all()]));
    inspecting = false;
    return content;
  };
  await a.open();
  const before = others(a.db);
  assert.match(before, /task_grants/);
  assert.match(before, /orchestrator/);
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  // When both dial at once, a message on the connection that gives way is
  // lost. This test is about authority, so it sends until one arrives.
  await until(() => b.messages.length > 0 || void a.devices.send(b.id, "text"), "a message");
  await b.reopen();
  await linked(a, b);
  await a.reopen();
  await linked(a, b);
  confirmed(await a.devices.act(device(b.id, "revoke")));
  assert.equal(others(a.db), before);

  // Every statement of the device module names only its own tables.
  assert.ok(statements.length > 10);
  for (const sql of statements) {
    assert.match(sql, /dash_device_(self|machines|receipts|warnings|own)|^(BEGIN IMMEDIATE|COMMIT|ROLLBACK)$/);
    assert.doesNotMatch(sql, /\btask_|\bsessions\b|\bexchanges\b/);
  }
});

test("secrets stay in the credential store: not in SQLite, logs, outcomes, the view or on the wire", { timeout: 30_000 }, async t => {
  const a = await station(t, "Studio Mac").open();
  const b = await station(t, "Build laptop").open();
  await pair(a, b);
  const outcomes: unknown[] = [];
  const heard: unknown[] = [];
  const impostor = await scripted(a.devices.port()!, { machine: b.id });
  const attempt = await impostor.open();
  heard.push(attempt.hello, await attempt.hear());
  await attempt.closed;
  // The laptop comes back with a new key, so the host has to decide again.
  b.shut();
  b.vault.kept.delete("identity." + b.id);
  await b.open();
  await until(() => a.row(b.id)!.presentedFingerprint === b.fingerprint, "the new key");
  outcomes.push(await a.devices.act(decision(a, b.id, impostor.fingerprint)));
  outcomes.push(await a.devices.act(decision(a, b.id, b.fingerprint)));
  await linked(a, b);
  a.vault.state.broken = true;
  outcomes.push(await a.devices.act(device(b.id, "revoke")));
  outcomes.push(await a.devices.act(device(b.id, "forget")));
  a.vault.state.broken = false;
  outcomes.push(await a.devices.act(device(b.id, "forget")));
  await a.reopen();

  const secrets = [...a.vault.seen, ...b.vault.seen];
  // Three identities and the pin secrets of each approval.
  assert.equal(secrets.length, 6);
  const needles: string[] = [];
  for (const secret of secrets) {
    const raw = Buffer.from(secret, "hex");
    needles.push(secret, secret.toUpperCase(), raw.toString("base64"), raw.toString("base64url"), raw.toString("latin1"));
  }
  for (const name of ["identity." + a.id, "identity." + b.id]) {
    const secret = a.vault.kept.get(name) ?? b.vault.kept.get(name)!;
    const pem = (await deviceIdentity(secret)).key.split("\n");
    needles.push(pem[1]!, pem[2]!);
  }
  const haystacks: Record<string, string> = {
    logs: JSON.stringify([a.logs, b.logs]),
    outcomes: JSON.stringify(outcomes),
    view: JSON.stringify([a.devices.list(), b.devices.list(), a.devices.capability()]),
    wire: JSON.stringify(heard)
  };
  for (const side of [a, b]) {
    for (const suffix of ["", "-journal", "-wal"]) {
      if (existsSync(side.path + suffix)) haystacks[side.path + suffix] = readFileSync(side.path + suffix, "latin1");
    }
    for (const table of ["dash_device_self", "dash_device_machines", "dash_device_receipts"]) {
      haystacks[side.path + table] = JSON.stringify(side.db.prepare(`SELECT * FROM ${table}`).all());
    }
  }
  assert.ok(haystacks[a.path]!.length > 4096);
  assert.match(haystacks[b.path + "dash_device_machines"]!, /"seal":"[0-9a-f]{64}"/);
  for (const [where, text] of Object.entries(haystacks)) {
    for (const needle of needles) assert.ok(!text.includes(needle), "secret found in " + where.replace(/^.*\//, ""));
  }
  // Log lines carry an event name and a machine id, and nothing else.
  for (const entry of [...a.logs, ...b.logs]) {
    assert.deepEqual(Object.keys(entry).filter(key => key !== "event" && key !== "machine"), []);
    assert.match(entry.event, /^[a-z_]+$/);
    if (entry.machine) assert.match(entry.machine, /^[a-f0-9]{32}$/);
  }
  assert.doesNotMatch(haystacks.logs!, /127\.0\.0\.1|Studio|laptop/);
});

test("idle costs no SQL and no timer, and each change has a small fixed cost", { timeout: 30_000 }, async t => {
  const a = station(t, "Studio Mac");
  let count = 0;
  a.prepare = db => {
    const prepare = db.prepare.bind(db);
    const exec = db.exec.bind(db);
    db.exec = sql => { count++; exec(sql); };
    db.prepare = sql => {
      const statement = prepare(sql);
      for (const method of ["get", "all", "run"] as const) {
        const original = statement[method].bind(statement) as (...values: never[]) => never;
        Object.assign(statement, { [method]: (...values: never[]) => { count++; return original(...values); } });
      }
      return statement;
    };
  };
  const cost: Record<string, number> = {};
  const measure = async (name: string, work: () => unknown) => {
    count = 0;
    await work();
    cost[name] = count;
  };
  await measure("create", () => a.create());
  await measure("firstStart", () => a.devices.start());
  const b = await station(t, "Build laptop").open();
  await measure("idle", async () => {
    for (let round = 0; round < 100; round++) {
      a.devices.list();
      a.devices.capability();
    }
    await new Promise(done => setTimeout(done, 50));
  });
  assert.equal(a.timers.waiting.size, 0);
  await measure("presentation", async () => {
    b.devices.dial(loopback, a.devices.port()!);
    await until(() => a.row(b.id) && b.row(a.id), "presentations");
  });
  await measure("trust", () => a.devices.act(device(b.id, "trust", b.fingerprint, "trust-b")));
  await measure("duplicate", () => a.devices.act(device(b.id, "trust", b.fingerprint, "trust-b")));
  await measure("refusal", () => a.devices.act(device(b.id, "forget")));
  await until(() => a.timers.waiting.size === 1, "a refused dial");
  await measure("linkUp", async () => {
    confirmed(await b.devices.act(device(a.id, "trust", a.fingerprint)));
    await linked(a, b);
  });
  await measure("messages", async () => {
    for (let round = 0; round < 20; round++) b.devices.send(a.id, round);
    await until(() => a.messages.length === 20, "messages");
  });
  assert.equal(a.timers.waiting.size, 0);
  await measure("linkDown", async () => {
    b.shut();
    await until(() => a.row(b.id)!.connected === false, "a noticed");
  });
  assert.equal(a.timers.waiting.size, 1);
  await measure("revoke", () => a.devices.act(device(b.id, "revoke")));
  assert.equal(a.timers.waiting.size, 0);
  await measure("forget", () => a.devices.act(device(b.id, "forget")));
  a.shut();
  await measure("restart", () => a.open());
  assert.deepEqual(cost, {
    create: 8, firstStart: 1, idle: 0, presentation: 0, trust: 7, duplicate: 1, refusal: 1,
    // The last one of revoke notes that the stored secret is gone too.
    linkUp: 1, messages: 0, linkDown: 1, revoke: 8, forget: 7, restart: 8
  });
});
