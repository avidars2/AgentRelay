// Shared pieces for the device tests. Loopback only, disposable stores.
import assert from "node:assert/strict";
import { once } from "node:events";
import { rmSync } from "node:fs";
import type { Socket } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { connect, type TLSSocket } from "node:tls";
import type { Intent, Outcome } from "../dashboard/src/contracts.js";
import {
  CredentialFailure, createDeviceProvider, type DeviceIntent, type DeviceLog, type DeviceMachine, type DeviceOptions,
  type DeviceService
} from "../src/dashboard/devices/index.js";
import type { SharedStore } from "../src/dashboard/devices/credentials.js";
import { deviceIdentity, newIdentitySecret, protocol, shortFingerprint } from "../src/dashboard/devices/identity.js";
import { temporaryHome } from "./temp-home.js";

export const loopback = "127.0.0.1";

// Stands in for a platform credential store. It exists only under tests/,
// so no launch of the service can select it.
export function memoryCredentials(entries: Record<string, string> = {}) {
  const kept = new Map(Object.entries(entries));
  // Every secret this store ever held, also after it was removed.
  const seen = new Set(kept.values());
  // held keeps every call waiting, like a tool behind a system prompt.
  const state = { broken: false, held: null as Promise<void> | null, waiting: 0 };
  const guard = async () => {
    state.waiting++;
    await state.held;
    state.waiting--;
    if (state.broken) throw new CredentialFailure();
  };
  const store: SharedStore = {
    capability: () => ({ available: true }),
    async get(name) { await guard(); return kept.get(name) ?? null; },
    async set(name, secret) { await guard(); kept.set(name, secret); seen.add(secret); },
    async add(name, secret) {
      await guard();
      if (!kept.has(name)) kept.set(name, secret);
      seen.add(secret);
      return kept.get(name)!;
    },
    async delete(name) { await guard(); kept.delete(name); }
  };
  const hold = () => {
    let open = () => {};
    state.held = new Promise(done => { open = done; });
    return () => { state.held = null; open(); };
  };
  return { store, kept, seen, state, hold };
}

export function manualTimers() {
  const waiting = new Set<{ run: () => void; delayMs: number }>();
  return {
    waiting,
    schedule(run: () => void, delayMs: number) {
      const entry = { run, delayMs };
      waiting.add(entry);
      return () => { waiting.delete(entry); };
    },
    fire() {
      for (const entry of [...waiting]) {
        waiting.delete(entry);
        entry.run();
      }
    }
  };
}

// Most of what a test waits for happens in this process: both ends of a socket, the service
// and its store. On a busy machine the time can be over before any of it had its turn. So the
// wait ends only when the time is over and this process also had its turns in it, one for each
// 10 ms. On a quiet machine there are more, and the time alone counts.
// Turns that block, for example on a locked store, can take seconds each. So after three times
// the time the wait gives up whatever the turns were, but not before 20 seconds, which leaves a
// slow machine room. And not after 45 seconds, unless more was asked for: most tests have a limit
// of 60, and one that reaches it does not say what it waited for. A test without a limit fails
// here too, and does not hang.
export async function until(check: () => unknown, label: string, timeoutMs = 5000) {
  const start = Date.now();
  const longest = Math.max(timeoutMs, Math.min(Math.max(3 * timeoutMs, 20_000), 45_000));
  for (let turns = 0; !check(); turns++) {
    const passed = Date.now() - start;
    if (passed > longest || (passed > timeoutMs && turns * 10 >= timeoutMs)) assert.fail("Timed out waiting for " + label);
    await new Promise(done => setTimeout(done, 5));
  }
}

export const pause = (ms: number) => new Promise(done => setTimeout(done, ms));

// Resolves when a socket is closed, also when it failed first.
export function gone(socket: Socket) {
  socket.on("error", () => {});
  return new Promise<void>(done => { socket.once("close", () => done()); });
}

// Reconnect timers are manual here. This runs the one a station has planned.
export async function retryNow(from: Station) {
  await until(() => from.timers.waiting.size === 1, "a planned retry");
  from.timers.fire();
}

let operations = 0;
export function device(machineId: string, action: Extract<Intent, { kind: "device" }>["action"],
  fingerprint: string | null = null, operationId = "op-" + ++operations): Extract<Intent, { kind: "device" }> {
  return { kind: "device", operationId, expectedVersion: 0, machineId, action, fingerprint };
}

// A decision about a changed identity by an operator who sees the current state.
export function decision(from: Station, machineId: string, fingerprint: string | null, operationId?: string): DeviceIntent {
  const seen = from.warning(machineId);
  return { ...device(machineId, "accept_change", fingerprint, operationId),
    ...(seen ? { warning: { fingerprint: seen.fingerprint, firstAt: seen.firstAt } } : {}) };
}

export function confirmed(outcome: Outcome) {
  assert.equal(outcome.status, "confirmed", JSON.stringify(outcome));
  return outcome as Extract<Outcome, { status: "confirmed" }>;
}

export function refused(outcome: Outcome, code: string) {
  assert.equal(outcome.status, "denied", JSON.stringify(outcome));
  assert.equal((outcome as Extract<Outcome, { status: "denied" }>).code, code);
  return outcome as Extract<Outcome, { status: "denied" }>;
}

// One machine with its own disposable database file and credential store.
// reopen() is a restart: new handle, new provider, nothing kept in memory.
export function station(t: TestContext, name: string, extra: Partial<DeviceOptions> = {}) {
  const home = temporaryHome();
  const path = join(home, "devices.sqlite");
  const vault = memoryCredentials();
  const timers = manualTimers();
  const clock = { now: 1_700_000_000_000 };
  const logs: DeviceLog[] = [];
  const messages: { from: string; body: unknown }[] = [];
  const self = {
    path, vault, timers, clock, logs, messages, extra,
    // Runs on each new handle before the provider sees it.
    prepare: (_: DatabaseSync) => {},
    db: undefined as unknown as DatabaseSync,
    devices: undefined as unknown as DeviceService,
    changes: 0,
    create() {
      self.db = new DatabaseSync(path);
      self.prepare(self.db);
      self.devices = createDeviceProvider({
        db: self.db, self: { name, platform: "macOS" }, address: loopback, credentials: vault.store,
        clock: () => clock.now, schedule: timers.schedule, log: entry => logs.push(entry), ...self.extra
      });
      self.devices.onChange(() => { self.changes++; });
      self.devices.onMessage((from, body) => { messages.push({ from, body }); });
      return self.devices;
    },
    async open() {
      await self.create().start();
      return self;
    },
    shut() {
      self.devices.close();
      self.db.close();
      timers.waiting.clear();
    },
    async reopen() {
      self.shut();
      return self.open();
    },
    get id() { return self.devices.list()[0]!.id; },
    get fingerprint() { return self.devices.list()[0]!.fingerprint!; },
    row(id: string): DeviceMachine | undefined { return self.devices.list().find(item => item.id === id); },
    warning(id: string) { return self.row(id)?.identityWarning ?? null; },
    events(machine?: string) {
      return logs.filter(entry => !machine || entry.machine === machine).map(entry => entry.event);
    }
  };
  t.after(() => {
    try {
      self.shut();
    } catch {
      // Already closed by the test.
    }
    rmSync(home, { recursive: true, force: true });
  });
  return self;
}
export type Station = ReturnType<typeof station>;

// Both operators compare and approve. Ends with an encrypted link.
export async function pair(a: Station, b: Station) {
  assert.equal(b.devices.dial(loopback, a.devices.port()!), true);
  await until(() => a.row(b.id)?.presentedFingerprint && b.row(a.id)?.presentedFingerprint, "both presentations");
  confirmed(await a.devices.act(device(b.id, "trust", b.fingerprint)));
  confirmed(await b.devices.act(device(a.id, "trust", a.fingerprint)));
  await linked(a, b);
}

export async function linked(a: Station, b: Station) {
  await until(() => a.row(b.id)?.connected && b.row(a.id)?.connected, "link between " + a.id + " and " + b.id);
}

// The scripted peer presents itself once and the operator approves it.
export async function trustScripted(a: Station, peer: Awaited<ReturnType<typeof scripted>>) {
  const first = await peer.open();
  assert.deepEqual(await first.hear(), { op: "pending" });
  await first.closed;
  confirmed(await a.devices.act(device(peer.machine, "trust", peer.fingerprint)));
}

// A hand-written peer that speaks the wire protocol with its own key. It
// lets a test send what a real provider never would.
export async function scripted(port: number, options: { secret?: string; machine?: string; name?: string } = {}) {
  const secret = options.secret ?? newIdentitySecret();
  const identity = await deviceIdentity(secret);
  const machine = options.machine ?? "f".repeat(32);
  // Every line of every connection as it came, also one that no test asked for.
  const heard: string[] = [];
  async function open(target = port) {
    const socket: TLSSocket = connect({
      host: loopback, port: target, key: identity.key, cert: identity.cert, minVersion: "TLSv1.3",
      ALPNProtocols: [protocol], rejectUnauthorized: false
    });
    socket.on("error", () => {});
    const closed = gone(socket);
    await once(socket, "secureConnect");
    const input = createInterface({ input: socket });
    input.on("line", line => heard.push(line));
    const lines = input[Symbol.asyncIterator]();
    const say = (frame: object) => socket.write(JSON.stringify(frame) + "\n");
    const hear = async () => {
      const next = await lines.next();
      return next.done ? null : JSON.parse(next.value) as { op: string };
    };
    say({ op: "hello", machine, name: options.name ?? "Scripted", platform: "Linux", port: 0 });
    const hello = await hear();
    return { socket, say, hear, hello, closed };
  }
  return { secret, machine, heard, fingerprint: shortFingerprint(identity.fingerprint), open };
}
