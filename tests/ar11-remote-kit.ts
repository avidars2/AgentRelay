// Shared pieces for the tests of the stored state of remote access. Disposable directories
// and a simulated credential store. The real one is a program of the system that is started
// by its full path, so no PATH can stop it. Therefore this process can start no program at all.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import * as fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { CredentialFailure, type CredentialStore } from "../src/dashboard/devices/credentials.js";
import { RemoteState } from "../src/dashboard/remote/state.js";
import { permitName, type Files } from "../src/dashboard/remote/permit.js";
import { RemoteRecords, type Addresses, type Browser } from "../src/dashboard/remote/records.js";
import { entryNames, newSecret, pinSealOf, sealOf } from "../src/dashboard/remote/secrets.js";
import { temporaryHome } from "./temp-home.js";

for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"] as const) {
  (childProcess as Record<string, unknown>)[name] = () => { throw Error("These tests start no program."); };
}
syncBuiltinESMExports();

export const self = "5e1f".repeat(8);
export const names = entryNames(self);
export const addresses: Addresses = { page: "https://agents.example.com", relayAddress: "wss://agents.example.com", way: "attached" };
export const id = (number: number) => number.toString(16).padStart(32, "0");
export const minute = 60_000;

export type Place = "permit" | "database" | "store";
export type World = ReturnType<typeof world>;

// One computer: its directory, its credential store and its clock. open() is a start of the
// service, abandon() a crash or a power cut.
export function world(t: TestContext, home = temporaryHome()) {
  const vault = new Map<string, string>();
  const seen = new Set<string>();
  const calls: string[] = [];
  // Every step that changes a place, in order.
  const trace: string[] = [];
  const failing = new Set<Place>();
  const damaged = new Set<string>();
  const clock = { now: 1_700_000_000_000 };
  const timers = new Set<{ run: () => void; delayMs: number }>();
  // count goes up at each step that touches a disk or the store. From crashAt on nothing works.
  const steps = { count: 0, crashAt: Infinity };
  // The store waits at its call number at, counted from now, until release() is called.
  // release(true) lets that one call fail.
  let held: { at: number; reached: () => void; free: Promise<boolean> } | null = null;
  let busy = false;
  const step = (place: Place) => {
    if (++steps.count >= steps.crashAt) throw Error("The computer is off");
    if (failing.has(place)) throw Error("Simulated failure of the " + place);
  };

  async function call<T>(what: string, name: string, work: () => T): Promise<T> {
    assert.equal(busy && made.alone, false, "two calls to the store at the same time");
    busy = true;
    try {
      calls.push(`${what} ${name}`);
      const now = held;
      if (now && --now.at === 0) {
        now.reached();
        const fail = await now.free;
        held = null;
        if (fail) throw new CredentialFailure();
      } else await null;
      try { step("store"); } catch { throw new CredentialFailure(); }
      if (what !== "get") trace.push(what);
      return work();
    } finally {
      busy = false;
    }
  }
  const store: CredentialStore = {
    capability: () => made.hasStore ? { available: true } : { available: false, reason: "None here" },
    get: name => call("get", name, () => {
      if (damaged.has(name)) throw new CredentialFailure(true);
      return vault.get(name) ?? null;
    }),
    set: (name, secret) => call("set", name, () => { vault.set(name, secret); seen.add(secret); }),
    delete: name => call("delete", name, () => { vault.delete(name); })
  };
  function hold(at = 1) {
    let release = (_: boolean) => {}, reached = () => {};
    const arrived = new Promise<void>(go => { reached = go; });
    held = { at, reached, free: new Promise<boolean>(go => { release = go; }) };
    return { arrived, release: (fail = false) => { if (held && held.at > 0) held = null; release(fail); } };
  }

  const guarded = <K extends keyof Files>(name: K): Files[K] =>
    ((...input: unknown[]) => { step("permit"); trace.push(name); return (fs[name] as (...all: unknown[]) => unknown)(...input); }) as unknown as Files[K];
  const files: Files = {
    ftruncateSync: guarded("ftruncateSync"), fsyncSync: guarded("fsyncSync"), renameSync: guarded("renameSync"),
    unlinkSync: guarded("unlinkSync"), writeFileSync: guarded("writeFileSync"),
    readSync: fs.readSync, lstatSync: fs.lstatSync, fstatSync: fs.fstatSync, closeSync: fs.closeSync,
    // Reading works also while the disk refuses every change.
    openSync: ((path: string, flags: string | number, mode?: number) => {
      if (flags !== "r" && ((Number(flags) & fs.constants.O_RDWR) || flags === "wx")) step("permit");
      return fs.openSync(path, flags, mode);
    }) as Files["openSync"]
  };

  const path = join(home, "tasks.sqlite");
  const made = {
    home, vault, seen, calls, trace, failing, damaged, clock, timers, steps, store, hold,
    permit: join(home, permitName),
    // before: the commit fails. after: it works and reports an error all the same.
    commitFails: null as "before" | "after" | null,
    hasStore: true,
    // False while an old run and a new one share the store. Their lines do not know each other.
    alone: true,
    db: undefined as unknown as DatabaseSync,
    state: undefined as unknown as RemoteState,
    // A handle whose transactions fail or stop on demand.
    connect() {
      const db = new DatabaseSync(path);
      return new Proxy(db, { get(target, key) {
        if (key === "exec") return (sql: string) => {
          if (sql.startsWith("BEGIN") || sql === "COMMIT") step("database");
          if (sql === "COMMIT" && made.commitFails === "before") throw Error("Simulated failure of a commit");
          target.exec(sql);
          if (sql === "COMMIT") trace.push("commit");
          if (sql === "COMMIT" && made.commitFails === "after") throw Error("Simulated error after a commit");
        };
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      } });
    },
    open(own = self) {
      made.db = made.connect();
      return made.state = new RemoteState({ db: made.db, directory: home, self: own, credentials: store, files,
        clock: () => clock.now, schedule(run, delayMs) {
          const entry = { run, delayMs };
          timers.add(entry);
          return () => { timers.delete(entry); };
        } });
    },
    abandon() {
      timers.clear();
      made.db.close();
    },
    // The next start after a crash. Everything works again unless the test says otherwise.
    async restart() {
      made.abandon();
      failing.clear();
      Object.assign(steps, { count: 0, crashAt: Infinity });
      const state = made.open();
      const result = await state.start();
      await made.idle();
      return result;
    },
    // Runs what waits for this long, once.
    async pass(delayMs = minute) {
      for (const entry of [...timers]) if (entry.delayMs === delayMs) {
        timers.delete(entry);
        entry.run();
      }
      await made.idle();
    },
    // Until no call to the store follows another one any more.
    async idle() {
      for (let quiet = 0, last = -1; quiet < 5; quiet = calls.length === last ? quiet + 1 : 0) {
        last = calls.length;
        await made.state.settled();
        await new Promise(go => setImmediate(go));
      }
    },
    // The browsers that would get in now.
    inside: () => made.state.browsers().filter(({ id }) => made.state.knock(id) !== null).map(({ id }) => id),
    rows: () => Object.fromEntries(made.state.browsers().map(({ id, state }) => [id, state])),
    entries: (kind = "") => [...vault.keys()].filter(name => name.startsWith(kind)).sort(),
    self: () => made.db.prepare("SELECT * FROM dash_remote_self").get() as Record<string, unknown>,
    // Everything that the database has about remote access, to see that nothing was written.
    dump: () => JSON.stringify(["dash_remote_self", "dash_remote_browsers", "dash_remote_log"]
      .map(table => made.db.prepare("SELECT * FROM " + table).all())),
    hasPermit: () => {
      const found = fs.lstatSync(made.permit, { throwIfNoEntry: false });
      return found?.isFile() === true && found.size > 0;
    }
  };
  t.after(() => {
    try { made.db?.close(); } catch { /* Closed by the test. */ }
    fs.rmSync(home, { recursive: true, force: true });
  });
  return made;
}

// Stands in for the enrolment, which does not exist yet: the pin and a sealed row.
export function enrol(of: World, count: number) {
  const db = new DatabaseSync(join(of.home, "tasks.sqlite"));
  const records = new RemoteRecords(db);
  const { stored } = records.load();
  const access = of.vault.get(names.access(stored.self.epoch))!;
  for (let number = 1; number <= count; number++) {
    const pin = newSecret();
    const row: Browser = { id: id(number), name: "Browser " + number, key: "aa" + number, method: number % 2 ? "passkey" : "password",
      passkey: number % 2 ? { id: "cred" + number, user: "user" + number, key: "spki" + number, algorithm: -7, counter: 3,
        eligible: true, backedUp: false } : null,
      enrolledAt: of.clock.now + number, connectedAt: null, usedAt: null, provenAt: of.clock.now, tries: number,
      epoch: stored.self.epoch, seal: "", pinSeal: "", state: "active", removedAt: null };
    row.seal = sealOf(pin, access, stored.self.addresses!.page, row);
    row.pinSeal = pinSealOf(pin, stored.self.addresses!.page, stored.self.keySet, row);
    of.vault.set(names.pin(row.id), pin);
    of.seen.add(pin);
    stored.browsers.push(row);
  }
  assert.equal(records.save(stored), true);
  db.close();
}

// Remote access that is on, with this many browsers. on = false leaves it switched off.
export async function ready(t: TestContext, count = 2, on = true) {
  const made = world(t);
  assert.deepEqual(await made.open().setUp(addresses), { ok: true });
  made.abandon();
  enrol(made, count);
  const state = made.open();
  if (on) {
    assert.deepEqual(await state.turnOn(), { ok: true });
    assert.equal(made.inside().length, count);
  }
  await made.idle();
  made.calls.length = 0;
  made.steps.count = 0;
  return made;
}
