// Shared pieces for the tests of the stored state of remote access. Disposable directories
// and a simulated credential store. The real one is a program of the system that is started
// by its full path, so no PATH can stop it. Therefore this process can start no program at all.
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import * as fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { CredentialFailure, type CredentialStore } from "../src/dashboard/devices/credentials.js";
import { RemoteState, type StateOptions } from "../src/dashboard/remote/state.js";
import { permitName, type Files } from "../src/dashboard/remote/permit.js";
import { RemoteRecords, type Addresses, type Browser, type Passkey } from "../src/dashboard/remote/records.js";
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
// The key of an enrolled browser as its row has it.
export const keyOf = (number: number) => number.toString(16).padStart(2, "0").repeat(32);

// "folder": its sync, after a deletion of the permit and after a commit.
export type Place = "permit" | "database" | "store" | "folder";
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
  // Nobody sets this one. It begins at another number on purpose.
  const steady = { now: 5_000 };
  // Stands in for scrypt. A test can hold it at its call number at, counted from now.
  const hashes = { count: 0, running: 0, most: 0, fails: false };
  let heldHash: { at: number; reached: () => void; free: Promise<void> } | null = null;
  const lost: string[] = [];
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

  function holdHash(at = 1) {
    let release = () => {}, reached = () => {};
    const arrived = new Promise<void>(go => { reached = go; });
    heldHash = { at, reached, free: new Promise<void>(go => { release = go; }) };
    return { arrived, release: () => { release(); } };
  }
  async function slowHash(password: Buffer, salt: Buffer) {
    hashes.count++;
    hashes.most = Math.max(hashes.most, ++hashes.running);
    try {
      const now = heldHash;
      if (now && --now.at === 0) {
        now.reached();
        await now.free;
        heldHash = null;
      } else await null;
      if (hashes.fails) throw Error("No memory");
      return createHash("sha256").update(salt).update(password).digest();
    } finally {
      hashes.running--;
    }
  }

  const guarded = <K extends keyof Files>(name: K): Files[K] =>
    ((...input: unknown[]) => { step("permit"); trace.push(name); return (fs[name] as (...all: unknown[]) => unknown)(...input); }) as unknown as Files[K];
  const folders = new Set<number>();
  const files: Files = {
    ftruncateSync: guarded("ftruncateSync"),
    fsyncSync(file) {
      const folder = folders.has(file);
      step(folder ? "folder" : "permit");
      trace.push(folder ? "folder" : "fsyncSync");
      if (made.syncs) fs.fsyncSync(file);
    }, renameSync: guarded("renameSync"),
    unlinkSync: guarded("unlinkSync"), writeFileSync: guarded("writeFileSync"),
    readSync: fs.readSync, lstatSync: fs.lstatSync, fstatSync: fs.fstatSync, closeSync(file) { folders.delete(file); fs.closeSync(file); },
    // Reading works also while the disk refuses every change.
    openSync: ((path: string, flags: string | number, mode?: number) => {
      if (flags !== "r" && ((Number(flags) & fs.constants.O_RDWR) || flags === "wx")) step("permit");
      const file = fs.openSync(path, flags, mode);
      if (flags === "r") folders.add(file);
      return file;
    }) as Files["openSync"]
  };

  const path = join(home, "tasks.sqlite");
  const made = {
    home, vault, seen, calls, trace, failing, damaged, clock, steady, timers, steps, store, hold, hashes, holdHash, lost,
    permit: join(home, permitName),
    // before: the commit fails. after: it works and reports an error all the same.
    commitFails: null as "before" | "after" | null,
    hasStore: true,
    // False: a sync is a step that can fail, and no more. For a test of many worlds that makes its power cuts itself.
    syncs: true,
    // What a holder of sessions does besides, when a test has one.
    onLost: null as ((browser: string) => void) | null,
    onProven: null as ((browser: string) => void) | null,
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
    open(own = self, more: { localPage?: boolean | undefined; platform?: string } = {}) {
      made.db = made.connect();
      return made.state = new RemoteState({ db: made.db, directory: home, self: own, credentials: store, files,
        clock: () => clock.now, slowHash, onLost: browser => { lost.push(browser); made.onLost?.(browser); }, onProven: browser => { made.onProven?.(browser); }, schedule(run, delayMs) {
          const entry = { run, delayMs };
          timers.add(entry);
          return () => { timers.delete(entry); };
        }, ...more } as StateOptions);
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
export function enrol(of: World, count: number, passkeyOf?: (number: number) => Passkey, tries = 2, bare = false, key = keyOf) {
  const db = new DatabaseSync(join(of.home, "tasks.sqlite"));
  const records = new RemoteRecords(db);
  const { stored } = records.load();
  const access = of.vault.get(names.access(stored.self.epoch))!;
  // Without a password nobody can be enrolled with one, unless the test asks for just that.
  const passkey = (number: number) => number % 2 === 1 || !(stored.self.password || bare);
  for (let number = 1; number <= count; number++) {
    const pin = newSecret();
    const row: Browser = { id: id(number), name: "Browser " + number, key: key(number), method: passkey(number) ? "passkey" : "password",
      passkey: passkey(number) ? passkeyOf?.(number) ?? { id: "cred" + number, user: "user" + number, key: "spki" + number, algorithm: -7, counter: 3,
        eligible: true, backedUp: false } : null,
      enrolledAt: of.clock.now + number, connectedAt: null, usedAt: null, provenAt: of.clock.now, tries: number === 2 ? tries : 0,
      epoch: stored.self.epoch, seal: "", pinSeal: "", state: "active", removedAt: null };
    row.seal = sealOf(pin, access, stored.self.addresses!.page, row, stored.self.password?.number ?? null);
    row.pinSeal = pinSealOf(pin, stored.self.addresses!.page, stored.self.keySet, row);
    of.vault.set(names.pin(row.id), pin);
    of.seen.add(pin);
    stored.browsers.push(row);
  }
  assert.equal(records.save(stored), true);
  db.close();
}

// Remote access that is on, with this many browsers. on = false leaves it switched off.
export async function ready(t: TestContext, count = 2, on = true, more: { password?: string; passkeyOf?: (number: number) => Passkey; tries?: number; bare?: boolean; key?: (number: number) => string; syncs?: boolean } = {}) {
  const made = world(t);
  made.syncs = more.syncs ?? true;
  assert.deepEqual(await made.open().setUp(addresses), { ok: true });
  if (more.password) assert.deepEqual(await made.state.setPassword(more.password), { ok: true });
  made.abandon();
  enrol(made, count, more.passkeyOf, more.tries, more.bare, more.key);
  const state = made.open();
  if (on) {
    assert.deepEqual(await state.turnOn(), { ok: true });
    if (!more.bare) assert.equal(made.inside().length, count);
  }
  await made.idle();
  made.calls.length = 0;
  made.steps.count = made.hashes.count = made.lost.length = 0;
  return made;
}

// The table of the browsers made again without a key and without rules, as somebody can who owns the
// file. extra: a copy of the first browser with these changes comes to it.
export function loose(of: World, extra = "") {
  of.db.exec("CREATE TABLE other AS SELECT * FROM dash_remote_browsers; DROP TABLE dash_remote_browsers; ALTER TABLE other RENAME TO dash_remote_browsers");
  if (extra) of.db.exec(`CREATE TEMP TABLE copied AS SELECT * FROM dash_remote_browsers WHERE id='${id(1)}'; UPDATE copied SET ${extra};
    INSERT INTO dash_remote_browsers SELECT * FROM copied; DROP TABLE copied`);
}

// A small model of an authenticator and of the browser before it, written from Web
// Authentication Level 3 (5.8.1, 6.1, 6.5.1) and RFC 9053. It uses nothing of the product.
export const b64 = (data: Uint8Array | string) => Buffer.from(data).toString("base64url");
const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest();
const hex = (text: string) => Buffer.from(text, "hex");
export type Making = {
  challenge: Uint8Array; origin?: string; party?: string; flags?: number; counter?: number;
  // Fields of the client data to change. undefined takes one out.
  client?: Record<string, unknown>; clientText?: string | Uint8Array; tail?: Uint8Array; user?: string | undefined;
};
export type Device = ReturnType<typeof device>;
export function device(algorithm: -7 | -8 | -257 = -7, options: { id?: Uint8Array; keys?: { publicKey: KeyObject; privateKey: KeyObject } } = {}) {
  const keys = options.keys ?? (algorithm === -7 ? generateKeyPairSync("ec", { namedCurve: "P-256" })
    : algorithm === -8 ? generateKeyPairSync("ed25519") : generateKeyPairSync("rsa", { modulusLength: 2_048 }));
  const id = Buffer.from(options.id ?? randomBytes(16)), user = b64(randomBytes(32));
  const jwk = keys.publicKey.export({ format: "jwk" });
  const part = (name: string) => Buffer.from(String(jwk[name]), "base64url");
  const modulus = algorithm === -257 ? part("n") : Buffer.alloc(0);
  const cose = algorithm === -7 ? [hex("a5010203262001215820"), part("x"), hex("225820"), part("y")]
    : algorithm === -8 ? [hex("a4010103272006215820"), part("x")]
      : [hex("a40103033901002059"), Buffer.from([modulus.length >> 8, modulus.length & 255]), modulus, hex("21430100"), hex("01")];
  const made = { id: b64(id), user, key: b64(keys.publicKey.export({ format: "der", type: "spki" })), algorithm, counter: 7, cose: Buffer.concat(cose),
    // Present, verified, and one that may be synchronised.
    flags: 0x0d,
    party: "agents.example.com", origin: "https://agents.example.com",
    client: (type: string, of: Making) => of.clientText !== undefined ? Buffer.from(of.clientText)
      : Buffer.from(JSON.stringify({ type, challenge: b64(of.challenge), origin: of.origin ?? made.origin, crossOrigin: false, ...of.client })),
    data: (of: Making, flags: number, tail: Uint8Array) => {
      const counter = Buffer.alloc(4);
      counter.writeUInt32BE(of.counter ?? made.counter);
      return Buffer.concat([sha256(of.party ?? made.party), Buffer.from([flags]), counter, tail]);
    },
    attested: (name: Uint8Array = id, length = name.length) => Buffer.concat([Buffer.alloc(16), Buffer.from([length >> 8, length & 255]), name, made.cose]),
    create: (of: Making) => ({ clientData: b64(made.client("webauthn.create", of)), key: made.key, algorithm: algorithm as number, id: made.id,
      authenticatorData: b64(made.data(of, of.flags ?? made.flags | 0x40, of.tail ?? made.attested())) }),
    get(of: Making) {
      made.counter = of.counter ?? made.counter + 1;
      const client = made.client("webauthn.get", of), data = made.data(of, of.flags ?? made.flags, of.tail ?? Buffer.alloc(0));
      return { clientData: b64(client), authenticatorData: b64(data), id: made.id,
        signature: b64(sign(algorithm === -8 ? null : "sha256", Buffer.concat([data, sha256(client)]), keys.privateKey)),
        ..."user" in of ? of.user === undefined ? {} : { userHandle: of.user } : { userHandle: user } };
    },
    row: (): Passkey => ({ id: made.id, user, key: made.key, algorithm, counter: 7, eligible: true, backedUp: false })
  };
  return made;
}
