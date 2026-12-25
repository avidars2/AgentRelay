import type { DatabaseSync } from "node:sqlite";
import type { CredentialStore } from "../devices/credentials.js";
import { Permit, type Files } from "./permit.js";
import {
  keptRemoved, RemoteRecords, type Addresses, type Browser, type Entry, type Mode, type Stored
} from "./records.js";
import { entryNames, knockOf, newSecret, sealHolds, sealOf, Secrets, type EntryNames, type Read } from "./secrets.js";

// The rule for every wait. After it, and before anything is stored, begun, sent or carried
// out, look again. If something changed, do nothing, delete what was stored on the way and
// answer "changed". A revoke, a removal, a lock or "off" wins over what began before it.
//
// Where it applies, what is waited for, and what happens when the look fails:
//
//  1  Start and switching on: the store, to read the secrets. No link and no permit.
//  2  A start that finds the access secret missing: the store. Nothing is written, and in
//     any case only for the epoch that was read.
//  3  The first keys: the store. The new entries are deleted.
//  4  Start over: the store. The new entries are deleted, the browsers stay removed.
//  5  A changed page address waits for nothing. It makes the others here lose.
//  6  A password: its place in the line, then the hash. No sign-in. The counted try stays.
//  7  A passkey proof does not wait. It looks all the same, so nobody has to know that.
//  8  A session that begins or is renewed, and a locked page that goes on: the turn of the
//     first view. The channel ends with the reason.
//  9  An action with a proof, directly before it runs: the waits of 6 and 7. It is denied.
// 10  Confirming a new browser: the store. The new pin is deleted.
// 11  An enrolment that replaces an old one: the store. The new pin is deleted and the old
//     browser stays. Its own pin is deleted only after the transaction that ends it.
// 12  Letting browsers back in: the store. The new access secret is deleted.
// 13  Letting one browser back in later: the store, to read its pin. It stays suspended.
// 14  Setting or removing the password: the hash and the store. The new entry is deleted
//     and the old password stays.
// 15  Deletions that were put off: the store. Nothing to look at, because no later entry has
//     the name of an earlier one.
// 16  A revoke, a removal or a lock, after its first turn: the store. It wins over all that
//     began before it, and not over what the operator does at the machine after it. Its
//     repeat is bound to its epoch, that of a removal to its browser.
//
// Built here: 1 to 4, 12, 13, 15 and 16. The others come with the parts that wait there.

export type Look = { mode: Mode; epoch: number; state(browser: string): Browser["state"] | undefined };
// True only while everything is as it was. No await may stand between this and what follows it.
export type Ticket = { holds(): boolean };

export class Guard {
  private service = 0;
  private readonly browsers = new Map<string, number>();

  constructor(private readonly look: () => Look) {}

  // For a revoke, a lock, on, off, a return, a new password, a new page address, starting over
  // and a stop. It is not the epoch, because it must also count when the database fails.
  rise() {
    this.service++;
  }

  // For a removal, a suspension or a sign-out of one browser.
  changed(browser: string) {
    this.browsers.set(browser, this.of(browser) + 1);
  }

  private of(browser: string) {
    return this.browsers.get(browser) ?? 0;
  }

  // still is a condition of the caller, such as "the channel is open". Only true counts.
  ticket(browsers: readonly string[] = [], still: () => boolean = () => true): Ticket {
    const now = () => {
      const { mode, epoch, state } = this.look();
      return JSON.stringify([this.service, mode, epoch, browsers.map(id => [this.of(id), state(id) ?? null])]);
    };
    const before = now();
    return {
      holds() {
        try { return now() === before && still() === true; } catch { return false; }
      }
    };
  }
}

// What the assembly gives to this folder, besides the way to the relay. Work can only be
// frozen from here. The layer that carries out what an operator wants is not among these.
export type RemoteParts = {
  db: DatabaseSync;
  directory: string;
  // The id of this machine, 32 characters.
  self: string;
  // Required. Nothing here falls back to the store of the platform.
  credentials: CredentialStore;
  freezeAll(browserId: string, requestId: string): Promise<{ frozen: boolean }>;
};

export type StateOptions = Omit<RemoteParts, "freezeAll"> & {
  clock?: () => number;
  // Returns what cancels it. The wait does not depend on the clock above.
  schedule?: (run: () => void, delayMs: number) => () => void;
  files?: Files;
};

export type Why =
  | "stopped"
  // Not possible in this mode, or with this browser.
  | "not_now" | "not_set_up"
  // Something else happened during a wait.
  | "changed"
  // This platform has no store, it did not answer, or an entry that is needed is unusable.
  | "no_store" | "store_locked" | "damaged"
  | "no_pin"
  | "database" | "permit"
  // The permit or the access secret was missing, so every browser was suspended.
  | "revoked";
export type Result = { ok: true } | { ok: false; why: Why; browser?: string };

// Where the end of access is stored. One of the three is enough after a restart.
export type Ended = { permit: boolean; database: boolean; store: Promise<boolean> };
export type Removed = { database: boolean; store: boolean; permit: "kept" | "destroyed" | "failed" };

type End = { permit: boolean; database: boolean; gone: boolean; secret: string | null };
type Keys = { key: string; room: string; access: string };
type Loaded = { keys: Keys; pins: Map<string, string>; unusable: string[] };
type Failed = Extract<Result, { ok: false }>;

const repeatMs = 60_000;
const stopMs = 3_000;
const done: Result = { ok: true };
const no = (why: Why, browser?: string): Failed => ({ ok: false, why, ...browser !== undefined && { browser } });
const trouble = (read: Read) => no("why" in read && read.why === "locked" ? "store_locked" : "damaged");

function timer(run: () => void, delayMs: number) {
  const handle = setTimeout(run, delayMs).unref();
  return () => clearTimeout(handle);
}

// The stored state of remote access and every change to it. It opens no connection and knows
// no session. Those who do ask it, and end theirs in the same turn. Everything private is
// truly private, so an object that ends up in a log shows no secret.
export class RemoteState {
  readonly guard: Guard;
  readonly #records: RemoteRecords;
  readonly #secrets: Secrets;
  readonly #permit: Permit;
  readonly #names: EntryNames;
  readonly #clock: () => number;
  readonly #schedule: NonNullable<StateOptions["schedule"]>;
  // What counts while the service runs, also when the database did not get it.
  #stored: Stored;
  // The epoch that the database has, as far as is known.
  #saved: number;
  #keys: Keys | null = null;
  #pins = new Map<string, string>();
  #stopped = false;
  // Entries that are being written now. They are noted for deletion already.
  readonly #making = new Set<string>();
  // The last end of access, until the permit is destroyed and the database has it. secret is
  // the access secret of the epoch that the database had then, and gone that it is deleted.
  #end: End | null = null;
  // Removals that the database did not get: the browser, its pin, and whether that is gone.
  readonly #unsavedRemovals = new Map<string, { pin: string; gone: boolean; permit: boolean }>();
  #cancel: (() => void) | null = null;

  constructor(options: StateOptions) {
    const { db, directory, self, credentials, clock = Date.now, schedule = timer, files } = options;
    this.#names = entryNames(self);
    this.#records = new RemoteRecords(db, clock);
    this.#secrets = new Secrets(credentials);
    this.#permit = new Permit(directory, self, files);
    this.#clock = clock;
    this.#schedule = schedule;
    this.#stored = this.#records.load();
    this.#stored.self.leftovers = this.#stored.self.leftovers.filter(this.#names.ours);
    this.#saved = this.#stored.self.epoch;
    this.guard = new Guard(() => ({ mode: this.mode, epoch: this.epoch, state: id => this.#find(id)?.state }));
  }

  get mode() { return this.#stored.self.mode; }
  get epoch() { return this.#stored.self.epoch; }
  // Only then may a link to the relay exist and a browser get in.
  get open() { return this.#keys !== null; }
  // True while the operator has to be told "not saved". For a removal that is so although the
  // permit is gone: then a restart ends access for everyone.
  get unsaved() {
    const end = this.#end;
    return (end !== null && !end.permit && !end.database && !end.gone) ||
      [...this.#unsavedRemovals.values()].some(item => !item.gone);
  }
  // Copies, so nobody can change a row from outside.
  browsers(): Browser[] { return structuredClone(this.#stored.browsers); }
  log() { return this.#records.log(); }
  // Null while access is closed.
  serviceKeys() { return this.#keys && { key: this.#keys.key, room: this.#keys.room }; }
  knock(browser: string) {
    const pin = this.#pins.get(browser);
    return pin === undefined ? null : knockOf(pin);
  }
  // Resolves when the store has nothing more to do for this part.
  settled() { return this.#secrets.settled(); }

  // Both, because a database that somebody edited can have one without the other.
  get #ready() { return this.#stored.self.keySet > 0 && this.#stored.self.addresses !== null; }
  #find(id: string) { return this.#stored.browsers.find(item => item.id === id); }

  #save(next: Stored, events: Entry[] = []): boolean {
    try {
      if (!this.#records.save(next, this.#saved, events)) return false;
    } catch {
      return false;
    }
    this.#stored = next;
    this.#saved = next.self.epoch;
    // The whole state was written, so nothing is missing there any more.
    this.#unsavedRemovals.clear();
    if (this.#end) this.#end.database = true;
    return true;
  }

  // At the start of the service, and for "Try again" when the store did not answer.
  async start(): Promise<Result> {
    if (this.#stopped) return no("stopped");
    if (this.open) return done;
    if (this.mode !== "on" || !this.#ready) {
      this.#permit.destroy();
      await this.#clean();
      return this.#ready ? done : no("not_set_up");
    }
    // Before the store is touched at all.
    if (!this.#permit.allows(this.epoch)) return this.#fallen();
    const ticket = this.guard.ticket();
    const loaded = await this.#load(ticket);
    if ("ok" in loaded) return loaded;
    // Others may have had a turn since the last look in there.
    if (!ticket.holds()) return no("changed");
    this.#enter(loaded);
    void this.#clean();
    return done;
  }

  // From "off". Nobody was suspended, so everyone is back. After a revoke or a lock this does
  // nothing: access then returns only through letBackIn. [A7]
  async turnOn(): Promise<Result> {
    if (this.#stopped) return no("stopped");
    if (!this.#ready) return no("not_set_up");
    if (this.mode !== "off") return no("not_now");
    const ticket = this.guard.ticket();
    const loaded = await this.#load(ticket);
    if ("ok" in loaded) return loaded;
    // Others may have had a turn since the last look in there.
    if (!ticket.holds()) return no("changed");
    const next = structuredClone(this.#stored);
    next.self.mode = "on";
    if (!this.#save(next)) return no("database");
    if (!this.#permit.write(this.epoch)) {
      this.turnOff();
      return no("permit");
    }
    this.#enter(loaded);
    void this.#clean();
    return done;
  }

  // Not a revoke. The access secret stays and nobody is suspended.
  turnOff(): Ended {
    if (this.#stopped || this.mode === "revoked" || this.mode === "locked") return this.#closedAlready();
    return this.#close(next => { next.self.mode = "off"; }, [], false);
  }

  revoke() { return this.#shut("revoked"); }
  // After five wrong passwords. It returns in the same way as after a revoke.
  lock() { return this.#shut("locked"); }

  #shut(mode: "revoked" | "locked", also: (next: Stored) => Entry[] = () => []): Ended {
    if (this.#stopped || !this.#ready) return this.#closedAlready();
    const events: Entry[] = [{ event: mode, browser: null }];
    return this.#close(next => {
      next.self.mode = mode;
      next.self.epoch = ++next.self.lastEpoch;
      for (const browser of next.browsers) if (browser.state === "active") browser.state = "suspended";
      events.push(...also(next));
    }, events, true);
  }

  // There is nothing to end, but something may be under way that would open. It loses.
  #closedAlready(): Ended {
    this.guard.rise();
    const store = Promise.resolve(false);
    // After a stop the files may belong to the next run.
    if (this.#stopped) return { permit: false, database: false, store };
    const permit = this.#permit.destroy();
    if (this.#end && permit) this.#end.permit = true;
    return { permit, database: this.#end?.database ?? true, store };
  }

  // One turn, whatever fails: memory, the permit, the database. Then the store is asked to
  // delete the access secret, without waiting for it.
  #close(change: (next: Stored) => void, events: Entry[], revoked: boolean): Ended {
    // [A7] Without this secret no stored browser counts any more, so an old copy of the files
    // brings nobody back. That is why a password alone cannot let anyone back in.
    const secret = revoked ? this.#names.access(this.#saved) : null;
    this.guard.rise();
    this.#keys = null;
    this.#pins.clear();
    const next = structuredClone(this.#stored);
    change(next);
    if (secret) this.#note(next, secret);
    this.#stored = next;
    const end: End = { permit: this.#permit.destroy(), database: false, gone: false, secret };
    this.#end = end;
    this.#save(next, events);
    this.#plan();
    const { permit, database } = end;
    const store = secret === null ? Promise.resolve(false) : this.#discard(secret).then(gone => end.gone = gone);
    return { permit, database, store };
  }

  // The mode says "on", but the permit or the access secret is not there. So an end did not
  // reach the database, a switch was interrupted, or these files are an old copy. Nothing is
  // read from the store then. The access secret is still deleted, once, so that no old copy
  // of the files can use it.
  async #fallen(): Promise<Failed> {
    await this.revoke().store;
    return no("revoked");
  }

  // Everything that is needed to open. The caller goes on in the same turn.
  async #load(ticket: Ticket): Promise<Loaded | Failed> {
    if (!this.#secrets.available()) return no("no_store");
    const { page } = this.#stored.self.addresses!;
    const access = await this.#secrets.read(this.#names.access(this.epoch));
    if (!ticket.holds()) return no("changed");
    // A locked store has not said that the secret is gone. A damaged one can never be used again.
    if (access.secret === null) return access.why === "locked" ? no("store_locked") : this.#fallen();
    const keys = await this.#loadKeys(ticket);
    if ("ok" in keys) return keys;
    const pins = new Map<string, string>();
    const unusable: string[] = [];
    for (const { id } of this.#stored.browsers.filter(item => item.state === "active")) {
      const read = await this.#secrets.read(this.#names.pin(id));
      if (!ticket.holds()) return no("changed");
      if (read.secret === null && read.why === "locked") return no("store_locked");
      // It may have been removed or signed out meanwhile, so this is the row as it is now.
      const row = this.#find(id);
      if (row?.state !== "active") continue;
      if (read.secret !== null && row.epoch === this.epoch && sealHolds(read.secret, access.secret, page, row)) {
        pins.set(id, read.secret);
      } else unusable.push(id);
    }
    return { keys: { ...keys, access: access.secret }, pins, unusable };
  }

  async #loadKeys(ticket: Ticket): Promise<{ key: string; room: string } | Failed> {
    const { keySet } = this.#stored.self;
    const key = await this.#secrets.read(this.#names.key(keySet));
    if (!ticket.holds()) return no("changed");
    if (key.secret === null) return trouble(key);
    const room = await this.#secrets.read(this.#names.room(keySet));
    if (!ticket.holds()) return no("changed");
    return room.secret === null ? trouble(room) : { key: key.secret, room: room.secret };
  }

  // The last step of every opening. The permit is on disk by now.
  #enter({ keys, pins, unusable }: Loaded) {
    this.guard.rise();
    this.#keys = keys;
    // One that was read early may have been removed while a later one was read.
    this.#pins = new Map([...pins].filter(([id]) => this.#find(id)?.state === "active"));
    this.#end = null;
    this.#plan();
    if (!unusable.length) return;
    // Without its pin or a right seal one browser is out. The others are not.
    const next = structuredClone(this.#stored);
    for (const browser of next.browsers) if (browser.state === "active" && unusable.includes(browser.id)) {
      browser.state = "suspended";
      this.guard.changed(browser.id);
    }
    // When this is not saved, the next start finds the same.
    if (!this.#save(next)) this.#stored = next;
  }

  // Makes the first key set and leaves the mode "off". The caller has checked the addresses.
  async setUp(addresses: Addresses): Promise<Result> {
    if (this.#stopped) return no("stopped");
    if (this.#stored.self.keySet) return no("not_now");
    return this.#makeKeys(addresses);
  }

  async #makeKeys(addresses: Addresses): Promise<Result> {
    if (!this.#secrets.available()) return no("no_store");
    const ticket = this.guard.ticket();
    const next = structuredClone(this.#stored);
    const set = ++next.self.lastKeySet, epoch = ++next.self.lastEpoch;
    const names = [this.#names.key(set), this.#names.room(set), this.#names.access(epoch)];
    return this.#withEntries(next, names, async () => {
      for (const name of names) {
        const written = await this.#secrets.write(name, newSecret());
        if (!ticket.holds()) return no("changed");
        if (!written) return no("store_locked");
      }
      const made = structuredClone(this.#stored);
      Object.assign(made.self, { mode: "off", epoch, keySet: set, addresses: { ...addresses } });
      this.#drop(made, names);
      if (!this.#save(made)) return no("database");
      this.guard.rise();
      return done;
    });
  }

  // Takes the numbers and notes the names before the first entry exists. So a crash leaves a
  // note, and a second attempt gets other names. Whatever fails later deletes the entries.
  async #withEntries(next: Stored, names: string[], make: () => Promise<Result>): Promise<Result> {
    for (const name of names) this.#note(next, name);
    if (!this.#save(next)) return no("database");
    for (const name of names) this.#making.add(name);
    let result: Result = no("changed");
    try {
      result = await make();
    } finally {
      for (const name of names) this.#making.delete(name);
      const kept = this.#stored.self.leftovers;
      await Promise.all(names.filter(name => kept.includes(name)).map(name => this.#discard(name)));
    }
    return result;
  }

  // For a damaged key. Every browser is removed and has to be added again.
  async startOver(): Promise<Result> {
    if (this.#stopped) return no("stopped");
    const { addresses, keySet } = this.#stored.self;
    if (!addresses) return no("not_set_up");
    if (keySet) {
      const { database } = this.#shut("revoked", next => {
        const gone = next.browsers.filter(item => item.state !== "removed");
        for (const browser of gone) this.#strike(next, browser);
        this.#note(next, this.#names.key(keySet));
        this.#note(next, this.#names.room(keySet));
        next.self.keySet = 0;
        return gone.map(({ id }) => ({ event: "removed", browser: id }));
      });
      if (!database) return no("database");
    }
    const result = await this.#makeKeys(addresses);
    void this.#clean();
    return result;
  }

  // [A7] The only way back after a revoke or a lock, and only the machine may call it.
  // [A9] It takes the browsers that the operator chose. The others stay suspended.
  async letBackIn(chosen: readonly string[]): Promise<Result> {
    if (this.#stopped) return no("stopped");
    if (!this.#ready) return no("not_set_up");
    if (this.mode !== "revoked" && this.mode !== "locked") return no("not_now");
    const ids = [...new Set(chosen)];
    for (const id of ids) if (this.#find(id)?.state !== "suspended") return no("not_now", id);
    if (!this.#secrets.available()) return no("no_store");
    const ticket = this.guard.ticket(ids);
    const pins = new Map<string, string>();
    for (const id of ids) {
      const pin = await this.#pinOf(id, ticket);
      if (typeof pin !== "string") return pin;
      pins.set(id, pin);
    }
    const keys = await this.#loadKeys(ticket);
    if ("ok" in keys) return keys;
    if (!ticket.holds()) return no("changed");
    const next = structuredClone(this.#stored);
    const epoch = ++next.self.lastEpoch;
    const name = this.#names.access(epoch), access = newSecret();
    return this.#withEntries(next, [name], async () => {
      const written = await this.#secrets.write(name, access);
      if (!ticket.holds()) return no("changed");
      if (!written) return no("store_locked");
      const back = structuredClone(this.#stored);
      Object.assign(back.self, { mode: "on", epoch });
      this.#drop(back, [name]);
      for (const browser of back.browsers) {
        browser.tries = 0;
        const pin = pins.get(browser.id);
        if (pin !== undefined) this.#readmit(back, browser, pin, access);
      }
      if (!this.#save(back, [{ event: "returned", browser: null },
        ...ids.map(id => ({ event: "returned" as const, browser: id }))])) return no("database");
      if (!this.#permit.write(epoch)) {
        this.revoke();
        return no("permit");
      }
      this.#enter({ keys: { ...keys, access }, pins, unusable: [] });
      void this.#clean();
      return done;
    });
  }

  // [A7] [A9] One suspended browser while access is on, with the secret of the running epoch.
  async letBackOne(id: string): Promise<Result> {
    if (this.#stopped) return no("stopped");
    if (!this.open || this.#find(id)?.state !== "suspended") return no("not_now", id);
    const ticket = this.guard.ticket([id]);
    const pin = await this.#pinOf(id, ticket);
    if (typeof pin !== "string") return pin;
    if (!ticket.holds()) return no("changed");
    const next = structuredClone(this.#stored);
    this.#readmit(next, next.browsers.find(item => item.id === id)!, pin, this.#keys!.access);
    if (!this.#save(next, [{ event: "returned", browser: id }])) return no("database");
    this.guard.changed(id);
    this.#pins.set(id, pin);
    return done;
  }

  // A new pin would make a new identity that nobody compared. So without its pin a browser
  // has to be added again.
  async #pinOf(id: string, ticket: Ticket): Promise<string | Failed> {
    const read = await this.#secrets.read(this.#names.pin(id));
    if (!ticket.holds()) return no("changed");
    if (read.secret !== null) return read.secret;
    return read.why === "locked" ? no("store_locked") : no("no_pin", id);
  }

  // It needs a proof first, because somebody else may hold it by now.
  #readmit(next: Stored, browser: Browser, pin: string, access: string) {
    Object.assign(browser, { state: "active", epoch: next.self.epoch, provenAt: 0 });
    browser.seal = sealOf(pin, access, next.self.addresses!.page, browser);
  }

  // At the machine only. It takes effect in this turn. The answer waits for the store.
  async remove(id: string): Promise<Removed | null> {
    const row = this.#find(id);
    if (this.#stopped || !row || row.state === "removed") return null;
    const pin = this.#names.pin(id);
    this.guard.changed(id);
    this.#pins.delete(id);
    const next = structuredClone(this.#stored);
    this.#strike(next, next.browsers.find(item => item.id === id)!);
    this.#stored = next;
    const unsaved = { pin, gone: false, permit: false };
    if (!this.#save(next, [{ event: "removed", browser: id }])) this.#unsavedRemovals.set(id, unsaved);
    this.#plan();
    const store = await this.#discard(pin);
    unsaved.gone = store;
    // It may be saved by now, for example by a return of access, whose permit must stay.
    const late = this.#unsavedRemovals.get(id) !== unsaved;
    if (store || late) return { database: late, store, permit: "kept" };
    // Neither place has it. So access must not start again by itself.
    unsaved.permit = this.#permit.destroy();
    return { database: false, store, permit: unsaved.permit ? "destroyed" : "failed" };
  }

  #strike(next: Stored, browser: Browser) {
    Object.assign(browser, { state: "removed", removedAt: this.#clock(), tries: 0, provenAt: 0, seal: "" });
    this.#note(next, this.#names.pin(browser.id));
    const removed = next.browsers.filter(item => item.state === "removed").sort((a, b) => b.removedAt! - a.removedAt!);
    // Of two with the same time the one that is removed now stays.
    const old = new Set(removed.filter(item => item !== browser).slice(keptRemoved - 1));
    next.browsers = next.browsers.filter(item => !old.has(item));
  }

  // The browser stays enrolled and needs a proof. False when it is not saved: then it holds
  // while the service runs. The permit stays also then, because a sign-out is no sign of an
  // attack, and without the permit it would end access for everyone.
  signOut(id: string): boolean | null {
    const row = this.#find(id), pin = this.#pins.get(id);
    if (!this.#keys || row?.state !== "active" || pin === undefined) return null;
    this.guard.changed(id);
    const next = structuredClone(this.#stored);
    const browser = next.browsers.find(item => item.id === id)!;
    browser.provenAt = 0;
    browser.seal = sealOf(pin, this.#keys.access, next.self.addresses!.page, browser);
    this.#stored = next;
    return this.#save(next);
  }

  // Ends this object. What is not saved yet is tried once more, for three seconds at most.
  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.guard.rise();
    this.#keys = null;
    this.#pins.clear();
    this.#cancel?.();
    this.#cancel = null;
    const last = this.#repeat();
    this.#stopped = true;
    let cancel = () => {};
    await Promise.race([last, new Promise<void>(late => { cancel = this.#schedule(late, stopMs); })]);
    cancel();
  }

  #plan() {
    const end = this.#end;
    if (this.#stopped || (!this.#unsavedRemovals.size && (!end || (end.permit && end.database)))) {
      this.#cancel?.();
      this.#cancel = null;
    } else this.#cancel ??= this.#schedule(() => {
      this.#cancel = null;
      void this.#repeat();
      this.#plan();
    }, repeatMs);
  }

  // An end or a removal that the database did not get, once more. It writes only over the
  // epoch that the end replaced. A return of access clears both notes in the turn in which it
  // takes effect, so this can never undo one.
  async #repeat(): Promise<void> {
    const end = this.#end, removals = [...this.#unsavedRemovals.values()];
    // The permit first, here too.
    if ((end && !end.permit) || removals.some(item => !item.gone && !item.permit)) {
      const permit = this.#permit.destroy();
      if (end) end.permit ||= permit;
      for (const item of removals) item.permit = permit;
    }
    if (removals.length || (end && !end.database)) this.#save(this.#stored);
    // For an end the store is asked again only while no other place has it, since each try may
    // open a dialog of the system. For a removal it is asked in each repeat, as long as there are any.
    const jobs: Promise<unknown>[] = [];
    if (end?.secret && !end.permit && !end.database && !end.gone) {
      jobs.push(this.#discard(end.secret).then(gone => { end.gone = gone; }));
    }
    for (const item of removals) if (!item.gone) {
      jobs.push(this.#discard(item.pin).then(gone => { item.gone = gone; }));
    }
    await Promise.all(jobs);
  }

  #note({ self }: Stored, name: string) {
    if (!self.leftovers.includes(name)) self.leftovers.push(name);
  }

  #drop({ self }: Stored, names: readonly string[]) {
    self.leftovers = self.leftovers.filter(name => !names.includes(name));
  }

  // Deletes one entry and then its note. A note that stays only costs one more deletion.
  async #discard(name: string): Promise<boolean> {
    if (!await this.#secrets.delete(name)) return false;
    if (!this.#stopped && this.#stored.self.leftovers.includes(name)) {
      const next = structuredClone(this.#stored);
      this.#drop(next, [name]);
      if (!this.#save(next)) this.#stored = next;
    }
    return true;
  }

  // The deletions that were put off, until the first one fails.
  async #clean(): Promise<void> {
    for (const name of [...this.#stored.self.leftovers]) {
      if (this.#stopped) return;
      if (!this.#making.has(name) && !await this.#discard(name)) return;
    }
  }
}
