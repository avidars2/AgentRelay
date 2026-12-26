import { addressesOf } from "./address.js";
import { Guard, type RemoteParts, type Ticket } from "./guard.js";
import { entryOf, matches, newSalt, passwordBytes, slowHash, usable, weakness, type SlowHash, type Weak } from "./password.js";
import { Permit, type Files } from "./permit.js";
import { highestStart, keep, keptRemoved, RemoteRecords, type Addresses, type Browser, type Entry, type Mode, type Passkey, type Stored, wholeTime } from "./records.js";
import { entryNames, knockOf, newSecret, pinSealHolds, pinSealOf, sealHolds, sealOf, Secrets, type EntryNames, type Read } from "./secrets.js";
import { alike, nameOf } from "./enrol-link.js";
import { checkProof, partyOf, type Asserted, type Party } from "./webauthn.js";

export type StateOptions = Omit<RemoteParts, "freezeAll"> & {
  clock?: () => number;
  // Returns what cancels it. The wait does not depend on the clock above.
  schedule?: (run: () => void, delayMs: number) => () => void;
  files?: Files;
  // Only for tests: how it goes where a directory cannot be synced.
  platform?: string;
  // Tests hold it or make it fast.
  slowHash?: SlowHash;
  // Only for tests: passkeys of a page at http://localhost.
  localPage?: boolean;
  // Called in the turn in which a browser loses its place or its sign-in, whatever caused it,
  // once for each one and after the write. Whoever holds sessions ends that of
  // this browser here. When it throws, the log says "session_not_ended". stop() does not call it.
  onLost?: (browser: string) => void;
  // Called in the turn in which a good proof of a browser was stored, also the first one at its
  // enrolment. What it throws is swallowed, because the proof is stored by then.
  onProven?: (browser: string) => void;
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
  // The row of a browser is not the one that was enrolled. It has to be added again.
  | "altered"
  | "database" | "permit"
  // A removal is not sure to last, and the store has not deleted the pin of that browser. A power cut could
  // bring the browser back, so nothing writes a permit until one of the two is settled.
  | "removal"
  // The page's address is none that a passkey can belong to.
  | "address"
  // The relay's address has no TLS, no hostname or something after it, or the way is none.
  | "relay"
  // The permit or the access secret was missing, so every browser was suspended.
  | "revoked"
  // The proof was wrong, or it is one that this browser does not use.
  | "refused"
  | "no_password"
  // Another password of this browser is being looked at, or too many of all.
  | "busy"
  // For an enrolment: all places are taken, the key or the passkey is known already, or the
  // name is none or belongs to another browser.
  | "full" | "known" | "name" | "name_taken";
export type Result = { ok: true } | { ok: false; why: Why; browser?: string };
// at: when it was proven, as it is stored.
// "locked": it was the fifth wrong password of this browser, so it is out.
export type Proven = { ok: true; at: number } | { ok: false; why: Why | "locked" };

// Where the end of access holds. One of the three is enough after a restart. permit is true
// only when the missing permit tells the next start something: while the database says "on".
// With any other mode a permit is missing anyway. database is true only after the folder was synced,
// because a power cut can undo a commit before that.
export type Ended = { permit: boolean; database: boolean; store: Promise<boolean> };
// saved: the browser stays out after a restart. When it is false, the operator has to remove
// it again after the next start, because the list then still has it. The permit goes at
// once when the database fails. "destroyed": the next start suspends everyone.
export type Removed = { saved: boolean; database: boolean; store: boolean; permit: "kept" | "destroyed" | "failed" };

// destroyed: no valid permit is left. counts: that ends access after a restart, because the
// database says "on" and its numbers are sound. A mode in a damaged one is worth nothing. database: it
// has this end.
// secrets: every access secret that this end owes the store, and whether it is gone. One could be
// read by a restart, another one by a copy of the files. known: they are all of them, because it
// was known which epoch the database had. Empty for "off", which deletes none.
type End = { destroyed: boolean; counts: boolean; database: boolean; known: boolean; secrets: Map<string, boolean> };
const gone = ({ known, secrets }: End) => known && secrets.size > 0 && [...secrets.values()].every(Boolean);
const left = ({ secrets }: End) => [...secrets].filter(([, isGone]) => !isGone).map(([name]) => name);
const holds = (end: End) => end.database || gone(end) || (end.destroyed && end.counts);
// pass belongs to the password. Null: there is none, or its entry cannot be used.
type Keys = { key: string; room: string; access: string; pass: string | null };
// permit: only when a browser was replaced and its removal is not sure to last. Then the permit
// went, as for a removal. "destroyed": the next start suspends everyone, also the new one.
export type Enrolled = { ok: true; permit?: "destroyed" | "failed" } | Failed;
export type PasswordSet = { ok: true } | Failed | { ok: false; why: "weak"; weak: Weak };
// What an entry of the credential store was for that is still to be deleted. An old copy of the
// files could use it. access: of a revoke or an earlier epoch.
export type OldEntry = "access" | "browser" | "password" | "service";
// A browser that is not enrolled yet. The knock is that of its pin, which stays in the state.
export type NewBrowser = { readonly id: string; readonly knock: string };
export type Wanted = {
  name: string;
  // 64 hex characters, the form that an arrival is compared with.
  key: string;
  // Null: it uses the password.
  passkey: Passkey | null;
  // When the passkey was used for the first time. 0 for a password.
  provenAt: number;
  // The browser whose place it takes.
  replaces: string | null;
};
type Loaded = { keys: Keys; pins: Map<string, string>; unusable: string[] };
type Failed = Extract<Result, { ok: false }>;
// The suspended browsers whose row is the one that was enrolled, and those without a pin. One that is
// in neither list is altered, or it changed meanwhile.
export type Checked = { ok: true; right: string[]; missing: string[] } | Failed;
type Saved = { mode: Mode; epoch: number };

// Wrong passwords of one browser. The fifth puts it out, and no other one. (The owner, 26 December 2026.)
export const mostTries = 5;
// Passwords that wait or are being hashed, of all browsers together.
export const mostWaiting = 5;
// Also those that are suspended, because each of them can be let back in. The host has as many
// places for sessions, and a session stays when the last page closes.
export const mostBrowsers = 8;
const repeatMs = 60_000;
// The times of the last connection and the last use are written at most this often.
const useMs = 60_000;
const stopMs = 3_000;
const done: Result = { ok: true };
const no = (why: Why, browser?: string): Failed => ({ ok: false, why, ...browser !== undefined && { browser } });
const kindOf = (name: string): OldEntry => name.startsWith("browser.") ? "browser" : name.startsWith("remote.access.") ? "access"
  : name.startsWith("remote.pass.") ? "password" : "service";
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
  readonly #slowHash: SlowHash;
  readonly #localPage: boolean;
  readonly #onLost: NonNullable<StateOptions["onLost"]>;
  readonly #onProven: NonNullable<StateOptions["onProven"]>;
  // The pins of browsers that nobody has confirmed. They are in no store, and each is gone
  // with the object that newBrowser() gave.
  readonly #unconfirmed = new WeakMap<NewBrowser, string>();
  // One hash at a time, because each takes 128 MiB. machine: those of a new password.
  readonly #line = { machine: [] as (() => Promise<void>)[], remote: [] as (() => Promise<void>)[] };
  #hashing = false;
  // The browsers whose password waits or is being hashed.
  readonly #waiting = new Set<string>();
  // Those whose counter went back since their last good proof. The log says it once, or
  // whoever has a copy could push everything else out of it.
  readonly #wentBack = new Set<string>();
  // What counts while the service runs, also when the database did not get it.
  #stored: Stored;
  // The numbers in the database are no numbers. Then nothing is opened, and nothing is
  // written until the operator starts over.
  #unsound: boolean;
  // A row in the database is none that this program wrote. Access stays closed until the
  // operator starts over.
  #foreign: boolean;
  #keys: Keys | null = null;
  #pins = new Map<string, string>();
  // The browsers whose second seal did not hold when it was last looked at.
  readonly #altered = new Set<string>();
  #stopped = false;
  // Entries that are being written now. They are noted for deletion already.
  readonly #making = new Set<string>();
  // The deletions that the store has not answered yet, each asked for once.
  readonly #going = new Map<string, Promise<boolean>>();
  // Every run through a list of deletions. ended: one in its list failed.
  readonly #lists = new Set<{ names: readonly string[]; ended: boolean }>();
  // The last end of access, until the permit is destroyed and the database has it.
  #end: End | null = null;
  // Removals that the database did not get: the browser, its pin, and whether that is gone. Also a
  // browser that is out after five wrong passwords. Its pin is null, because it stays for its return.
  // closes: the permit has to go for it. Not for the one that is only out, and no more once the operator has
  // opened access again, because that wrote a permit of its own.
  readonly #unsavedRemovals = new Map<string, { pin: string | null; gone: boolean; closes: boolean }>();
  // What the log has to say about them once the database works again.
  #events: Entry[] = [];
  // A write that has to last was committed, and the folder could not be synced after it.
  #unsynced = false;
  // The same, and no other place holds it: a sign-out, a password, or what this start found. So
  // the operator hears of it. Never true without the one above.
  #unsure = false;
  // The last time that the clock gave, for what must not fail when it gives none.
  #lastTime = 1;
  #repeating = false;
  // The one attempt of deleteOld() that is under way.
  #deleting: Promise<Result> | null = null;
  #cancel: (() => void) | null = null;

  constructor(options: StateOptions) {
    const { db, directory, self, credentials, clock = Date.now, schedule = timer, files } = options;
    this.#slowHash = options.slowHash ?? slowHash;
    this.#localPage = options.localPage === true;
    this.#onLost = options.onLost ?? (() => {});
    this.#onProven = options.onProven ?? (() => {});
    this.#names = entryNames(self);
    this.#records = new RemoteRecords(db);
    this.#secrets = new Secrets(credentials, this.#names.ours);
    this.#permit = new Permit(directory, self, files, options.platform);
    this.#clock = clock;
    this.#schedule = schedule;
    const { stored, sound, whole, dropped } = this.#records.load();
    this.#stored = stored;
    this.#unsound = !sound;
    this.#foreign = !whole;
    this.#stored.self.leftovers = this.#stored.self.leftovers.filter(this.#names.ours);
    const owed = this.#stored.self.leftovers.filter(name => kindOf(name) === "browser");
    // Those browsers have to be added again. This is written once the operator has answered.
    for (const id of dropped) this.#note(this.#stored, this.#names.pin(id));
    this.guard = new Guard(() => ({ mode: this.mode, epoch: this.epoch, state: id => this.#find(id)?.state }), () => this.#report("watcher_failed"));
    // An earlier run may have ended before it could sync its last commit. A power cut could still
    // undo what was read here.
    if (sound && this.epoch && !this.#lastsAlone()) {
      // Neither is a removal of that run whose pin is still there sure to last. Nobody knows here whether it was
      // synced then, so it counts as one that was not.
      for (const pin of owed) this.#unsavedRemovals.set(pin.split(".").at(-1)!, { pin, gone: false, closes: false });
    }
  }

  get mode() { return this.#stored.self.mode; }
  get epoch() { return this.#stored.self.epoch; }
  // Only then may a link to the relay exist and a browser get in.
  get open() { return this.#keys !== null; }
  // True while the operator has to be told "not saved". For a removal that is so although the
  // permit is gone: then a restart ends access for everyone.
  get unsaved() {
    return this.#unsure || (this.#end !== null && !holds(this.#end)) || [...this.#unsavedRemovals.values()].some(item => !item.gone);
  }
  // False while the last commit that has to last could not be synced. On some network drives
  // that never works. It is no trouble by itself, only a reason when unsaved is true.
  get folderSyncs() { return !this.#unsynced; }
  // Why access stays closed: the numbers are none, or a row is not one of this program.
  get damaged(): "numbers" | "rows" | null { return this.#unsound ? "numbers" : this.#foreign ? "rows" : null; }
  get hasStore() { return this.#secrets.available(); }
  get addresses(): Addresses | null { return structuredClone(this.#stored.self.addresses); }
  // What the store has not deleted, by kind and never by name. An entry that is being made is
  // noted too, and is none of these. Neither is one whose deletion is under way: that is in
  // deleting, and nobody may say of it that it is gone.
  get undeleted(): OldEntry[] { return this.#kinds(false); }
  get deleting(): OldEntry[] { return this.#kinds(true); }
  #kinds(underWay: boolean) { return [...new Set(this.#owed().filter(name => this.#underWay(name) === underWay).map(kindOf))]; }
  // Copies, so nobody can change a row from outside.
  browsers(): Browser[] { return structuredClone(this.#stored.browsers); }
  browser(id: string): Browser | null { return structuredClone(this.#find(id) ?? null); }
  // Whether its row was found to be another one than was enrolled. False also says that nobody has
  // looked, because that needs the pin. See check().
  altered(id: string) { return this.#altered.has(id) && this.#find(id)?.state !== "removed"; }
  // Without one every browser with a password is suspended.
  get hasPassword() { return this.#stored.self.password !== null; }
  // Whether a password could be right now: access is open, one is set, and its entry is there.
  get passwordWorks() {
    const { password } = this.#stored.self;
    return Boolean(this.#keys?.pass) && password !== null && usable(password);
  }
  // Where the page is served from. Null while that is no address that a passkey can belong to.
  get party(): Party | null {
    const { addresses } = this.#stored.self;
    return addresses && partyOf(addresses.page, this.#localPage);
  }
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

  // Every write to the database goes through here, and none after a stop.
  #save(next: Stored, events: Entry[] = []): boolean {
    if (this.#stopped || this.#unsound) return false;
    try {
      if (!this.#records.save(next, [...this.#events, ...events])) return false;
    } catch {
      return false;
    }
    this.#stored = next;
    this.#events = [];
    this.#foreign = false;
    // The whole state was written, so nothing is missing there any more once it lasts.
    if (this.#unsynced || this.#end?.database === false || this.#unsavedRemovals.size) this.#lasts();
    return true;
  }

  // In the turn of a commit that a power cut must not undo: an end, a removal, a sign-out and a
  // new password. The folder is synced once. Only then the database counts as saved.
  #lasts(): boolean {
    this.#unsynced = !this.#permit.syncCommit();
    if (this.#unsynced) return false;
    this.#unsure = false;
    this.#unsavedRemovals.clear();
    if (this.#end) this.#end.database = true;
    return true;
  }

  // The same for a write that nothing else would hold.
  #lastsAlone(): boolean {
    this.#unsure = !this.#lasts();
    this.#plan();
    return !this.#unsure;
  }

  // The same for a write that removed these browsers. While it does not last, it is repeated and
  // the operator hears of it.
  #removalLasts(browsers: readonly string[]): boolean {
    if (this.#lasts()) return true;
    for (const id of browsers) this.#unsavedRemovals.set(id, { pin: this.#names.pin(id), gone: false, closes: true });
    this.#plan();
    return false;
  }

  // After a stop the files may belong to the next run.
  #destroyPermit() { return !this.#stopped && this.#permit.destroy(); }
  #entry(event: Entry["event"], browser: string | null = null): Entry { return { at: this.#time(), event, browser }; }
  // For the log and for a removal. A clock that gives no time must not hold up either of them,
  // and with that time the row could not be read again.
  #time() {
    const now = this.#clock();
    return wholeTime(now) ? this.#lastTime = now : this.#lastTime;
  }

  // At the start of the service, and for "Try again" when the store did not answer.
  async start(): Promise<Result> {
    if (this.#stopped) return no("stopped");
    if (this.open) return done;
    if (this.#unsound || this.#foreign) return no("damaged");
    if (this.mode !== "on" || !this.#ready) {
      this.#destroyPermit();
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

  // From "off". Nobody was suspended, so everyone is back. After a revoke this does
  // nothing: access then returns only through letBackIn. [A7]
  async turnOn(): Promise<Result> {
    if (this.#stopped) return no("stopped");
    if (this.#unsound || this.#foreign) return no("damaged");
    if (!this.#ready) return no("not_set_up");
    if (this.mode !== "off") return no("not_now");
    if (!this.#secrets.available()) return no("no_store");
    const ticket = this.guard.ticket();
    const unfinished = await this.#finishRemovals(ticket);
    if (unfinished) return unfinished;
    const loaded = await this.#load(ticket);
    if ("ok" in loaded) return loaded;
    // Others may have had a turn since the last look in there.
    if (!ticket.holds()) return no("changed");
    if (this.#unfinished) return no("removal");
    const next = structuredClone(this.#stored);
    next.self.mode = "on";
    if (!this.#save(next)) return no("database");
    if (!this.#permit.write(this.epoch)) {
      this.turnOff();
      return no("permit");
    }
    this.#returned();
    this.#enter(loaded);
    void this.#clean();
    return done;
  }

  // Not a revoke. The access secret stays and nobody is suspended. After a revoke
  // it changes nothing, so it can never weaken one.
  turnOff(): Ended {
    if (this.#stopped || !this.#ready || this.mode === "revoked" ||
      (this.mode === "off" && this.#records.saved.mode === "off")) return this.#closedAlready();
    return this.#close("off", this.#records.saved);
  }

  revoke() { return this.#shut(); }

  // Only an epoch of 0 says that there never was anything to end, and only in a sound database. A
  // missing address or key set says nothing, because it can come back. Damaged numbers say
  // nothing either, so there every end is made in full and told as not saved, whatever mode stands there.
  #shut(saved?: Saved | null): Ended {
    if (this.#stopped || (this.epoch === 0 && !this.#unsound)) return this.#closedAlready();
    saved ??= this.#relied();
    // The database and memory have an end. A second one has nothing to end.
    if (!this.#unsound && this.mode === "revoked" && saved?.mode === "revoked") return this.#closedAlready();
    return this.#close("revoked", saved);
  }

  // What a restart would find. It is read again before anybody relies on it, because the
  // database can have been edited or replaced since. The next write goes over what stands there,
  // and no number may go down. Null: an end was stored and could not be read again, or somebody
  // made the numbers damaged since. When anything else cannot be read, what was known before counts.
  #relied(): Saved | null {
    const { saved } = this.#records;
    if (this.#unsound) return saved;
    const found = this.#records.look();
    if (found === "damaged") return null;
    if (!found) return saved.mode === "revoked" ? null : saved;
    found.adopt();
    const { self } = this.#stored;
    for (const name of ["lastEpoch", "lastKeySet", "lastPassword"] as const) self[name] = Math.max(self[name], found.self[name]);
    // After an end the epoch belongs to no secret, so it can follow.
    if (self.mode === "revoked") self.epoch = Math.max(self.epoch, found.self.epoch);
    return found.self;
  }

  // There is nothing to end, but something may be under way that would open. It loses.
  #closedAlready(): Ended {
    this.guard.rise();
    const end = this.#end;
    const destroyed = this.#destroyPermit();
    if (end) end.destroyed ||= destroyed;
    if (this.#stopped || this.#unsound) return { permit: false, database: false, store: Promise.resolve(false) };
    // The operator has answered a damaged row, or something earlier is not sure to last. The mode
    // stays, so this opens nothing.
    if (this.#foreign || this.#unsynced) this.#save(this.#stored);
    this.#plan();
    const database = end ? end.database : !this.#unsynced;
    // The secrets of an end that is not sure to last are tried again at once.
    const store = !end || database ? Promise.resolve(false) : this.#discardAll(end);
    return { permit: end !== null && end.destroyed && end.counts, database, store };
  }

  // One turn, whatever fails: memory, the permit, the database. Then the store is asked to
  // delete the access secret, without waiting for it.
  #close(mode: "off" | "revoked", saved: Saved | null): Ended {
    // [A7] Without its access secret no stored browser counts any more, so an old copy of the files
    // brings nobody back. That is why a password alone cannot let anyone back in. Every secret
    // goes that a restart could read: the one of the epoch in the database, our own, which a
    // copy of the files from today has, and what an earlier end still owes. Only in an
    // edited or replaced database the highest epoch is another one than ours. Then it is the best
    // guess at the real one. The mode in a damaged one says nothing about our own secret.
    // The one that a restart would read comes first.
    const earlier = this.#end?.secrets, { epoch, lastEpoch } = this.#stored.self;
    const names = mode === "off" ? [] : [...saved && saved.mode !== "revoked" ? [this.#names.access(saved.epoch)] : [], ...earlier?.keys() ?? [],
      ...this.mode !== "revoked" || (this.#unsound && !this.#end) ? [epoch, lastEpoch].map(this.#names.access) : []];
    const secrets = new Map(names.filter(this.#names.ours).map(name => [name, earlier?.get(name) === true]));
    this.guard.rise();
    const inside = [...this.#pins.keys()];
    this.#keys = null;
    this.#pins.clear();
    const next = structuredClone(this.#stored);
    if (mode !== "off") {
      if (next.self.mode !== mode) this.#report(mode);
      next.self.epoch = ++next.self.lastEpoch;
      for (const browser of next.browsers) if (browser.state === "active") browser.state = "suspended";
    }
    next.self.mode = mode;
    for (const [name, isGone] of secrets) if (!isGone) this.#note(next, name);
    this.#stored = next;
    const end: End = { destroyed: this.#destroyPermit(), counts: saved?.mode === "on" && !this.#unsound, database: false,
      // When nobody knows what is stored, no deletion says that access has ended.
      known: saved !== null && !this.#unsound, secrets };
    this.#end = end;
    this.#save(next);
    this.#plan();
    this.#lost(inside);
    return { permit: end.destroyed && end.counts, database: end.database, store: this.#discardAll(end) };
  }

  // Every secret that this end still owes. True only when all of them are gone, and they are all.
  async #discardAll(end: End): Promise<boolean> {
    await Promise.all(left(end).map(async name => { if (await this.#discard(name)) end.secrets.set(name, true); }));
    return gone(end);
  }

  // The mode says "on", but the permit or the access secret is not there. So an end did not
  // reach the database, a switch was interrupted, or these files are an old copy. Nothing is
  // read from the store then. The access secret is still deleted, once, so that no old copy
  // of the files can use it. It ends what this start has read and nothing newer, so the database
  // is not read again: another run may have given access back since.
  async #fallen(): Promise<Failed> {
    await this.#shut(this.#records.saved).store;
    return no("revoked");
  }

  // An entry that is noted for deletion counts as gone already. The store may have failed then,
  // and somebody can have put a row back that uses it.
  async #entryOf(name: string): Promise<Read> {
    return this.#stored.self.leftovers.includes(name) ? { secret: null, why: "missing" } : this.#secrets.read(name);
  }

  // Everything that is needed to open. The caller goes on in the same turn.
  async #load(ticket: Ticket): Promise<Loaded | Failed> {
    if (!this.#secrets.available()) return no("no_store");
    const { page } = this.#stored.self.addresses!;
    const access = await this.#entryOf(this.#names.access(this.epoch));
    if (!ticket.holds()) return no("changed");
    // A locked store has not said that the secret is gone. A damaged one can never be used again.
    if (access.secret === null) return access.why === "locked" ? no("store_locked") : this.#fallen();
    const keys = await this.#loadKeys(ticket);
    if ("ok" in keys) return keys;
    const pins = new Map<string, string>();
    const unusable: string[] = [];
    for (const { id, tries } of this.#stored.browsers.filter(item => item.state === "active")) {
      // A crash before the fifth answer gives no free try.
      if (tries >= mostTries) {
        unusable.push(id);
        continue;
      }
      const read = await this.#entryOf(this.#names.pin(id));
      if (!ticket.holds()) return no("changed");
      if (read.secret === null && read.why === "locked") return no("store_locked");
      // It may have been removed or signed out meanwhile, so this is the row as it is now.
      const row = this.#find(id);
      if (row?.state !== "active") continue;
      const isSame = read.secret !== null && this.#enrolled(id, read.secret);
      // Without the entry of the password its browsers can prove nothing. One that is missing
      // can also mean that this file is older than a new password.
      if (read.secret !== null && row.epoch === this.epoch && (row.method !== "password" || keys.pass !== null) &&
        sealHolds(read.secret, access.secret, page, row, this.#stored.self.password?.number ?? null) && isSame) {
        pins.set(id, read.secret);
      } else unusable.push(id);
    }
    return { keys: { ...keys, access: access.secret }, pins, unusable };
  }

  async #loadKeys(ticket: Ticket): Promise<Omit<Keys, "access"> | Failed> {
    const { keySet, password } = this.#stored.self;
    const key = await this.#entryOf(this.#names.key(keySet));
    if (!ticket.holds()) return no("changed");
    if (key.secret === null) return trouble(key);
    const room = await this.#entryOf(this.#names.room(keySet));
    if (!ticket.holds()) return no("changed");
    if (room.secret === null) return trouble(room);
    if (!password) return { key: key.secret, room: room.secret, pass: null };
    const pass = await this.#entryOf(this.#names.pass(password.number));
    if (!ticket.holds()) return no("changed");
    // Then the browsers with a password are out until there is a new one. Those with a passkey
    // do not need it.
    if (pass.secret === null && pass.why === "locked") return no("store_locked");
    return { key: key.secret, room: room.secret, pass: pass.secret };
  }

  // A removal that a power cut could undo, of a browser whose pin is still there. A permit written now would let
  // that browser in again. One that is only out after five wrong passwords is none: its pin has to stay.
  get #unfinished() { return [...this.#unsavedRemovals.values()].some(({ pin, gone }) => pin !== null && !gone); }

  // Before a return writes a permit: those removals once more, in the database and in the store. Either is enough.
  // One can come during a later wait, so the return looks again in the turn in which it writes.
  async #finishRemovals(ticket: Ticket): Promise<Failed | null> {
    if (!this.#unfinished) return null;
    this.#save(this.#stored);
    await Promise.all([...this.#unsavedRemovals.values()].map(({ pin, gone }) => pin !== null && !gone && this.#discard(pin)));
    if (!ticket.holds()) return no("changed");
    return this.#unfinished ? no("removal") : null;
  }

  // The operator opened access. Each removal is in the database by now, in the same write, and its pin is gone or
  // the folder was synced. Without the sync it stays noted, and its repeat would take the new permit without a word.
  #returned() {
    for (const item of this.#unsavedRemovals.values()) item.closes = false;
  }

  // The last step of every opening. The permit is on disk by now.
  #enter({ keys, pins, unusable }: Loaded) {
    this.guard.rise();
    this.#keys = keys;
    // One that was read early may have been removed while a later one was read.
    this.#pins = new Map([...pins].filter(([id]) => this.#find(id)?.state === "active"));
    this.#end = null;
    // The folder may work now. A removal that the database did not get has to be written first,
    // because a sync alone would forget it.
    if (this.#unsavedRemovals.size) this.#save(this.#stored);
    else if (this.#unsynced) this.#lasts();
    this.#plan();
    if (!unusable.length) return;
    // Without its pin or a right seal one browser is out. The others are not. The epoch stays,
    // so the seal goes in the same write. Otherwise an edited state would bring the browser back
    // once the missing entry is there again.
    const next = structuredClone(this.#stored);
    for (const browser of next.browsers) if (browser.state === "active" && unusable.includes(browser.id)) {
      if (browser.tries >= mostTries) this.#report("locked", browser.id);
      Object.assign(browser, { state: "suspended", provenAt: 0, seal: "" });
      this.guard.changed(browser.id);
    }
    // When this is not saved, the next start finds the same.
    if (!this.#save(next)) this.#stored = next;
  }

  // Makes the first key set and leaves the mode "off". As everywhere, nothing is written over a
  // damaged row before the operator has answered it.
  async setUp(addresses: Addresses): Promise<Result> {
    if (this.#stopped) return no("stopped");
    if (this.#unsound || this.#foreign) return no("damaged");
    if (this.#stored.self.keySet) return no("not_now");
    const wanted = addressesOf(addresses, this.#localPage);
    return typeof wanted === "string" ? no(wanted) : this.#makeKeys(wanted);
  }

  // The place 5, at the machine only and after a question. Passkeys and what the browsers stored
  // belong to the old address, so every browser has to be added again. It revokes first, and
  // when only that worked, nothing else has happened. So an old copy of the database cannot open
  // access at the old address. The keys of the service and the password stay. Afterwards access is
  // revoked, and only "Let back in" opens it. [A7] It waits for nothing. The same goes for
  // another address of the relay and another way of deploying. The epoch rises in any case, also
  // when access had ended before, so that a page that still shows the old addresses cannot let
  // anybody back in at the new ones.
  changeAddresses(addresses: Addresses): Result {
    if (this.#stopped) return no("stopped");
    if (this.#unsound || this.#foreign) return no("damaged");
    if (!this.#stored.self.keySet) return no("not_set_up");
    const wanted = addressesOf(addresses, this.#localPage);
    if (typeof wanted === "string") return no(wanted);
    const { page, relayAddress, way } = wanted, old = this.#stored.self.addresses;
    if (old?.page === page && old.relayAddress === relayAddress && old.way === way) return this.#settled() ? done : no("database");
    const { epoch } = this;
    if (!this.revoke().database) return no("database");
    const next = structuredClone(this.#stored), gone = this.#strikeAll(next);
    if (next.self.epoch === epoch) next.self.epoch = ++next.self.lastEpoch;
    next.self.addresses = { page, relayAddress, way };
    if (!this.#save(next, gone.map(id => this.#entry("removed", id)))) return no("database");
    for (const id of gone) this.guard.changed(id);
    void this.#clean();
    return this.#removalLasts(gone) ? done : no("database");
  }

  // Whether everything that was committed is sure to last. Tries once more when it is not.
  #settled() { return !this.#unsynced || (this.#save(this.#stored) && !this.#unsynced); }

  #strikeAll(next: Stored): string[] {
    const here = next.browsers.filter(item => item.state !== "removed");
    for (const browser of here) this.#strike(next, browser);
    return here.map(({ id }) => id);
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

  // For a damaged key, a row that is not ours and numbers that are none. Every browser is removed
  // and has to be added again. Without a store nothing happens at all. When a write fails, nothing
  // has happened but a revoke. When the store fails, or the folder cannot confirm the removals, every
  // browser is removed already and there are no keys. Access is closed in each of these cases and
  // stays so, and only another "Start over" or "Set up" goes on from there.
  // given: only for a database whose addresses are missing or would not be taken today. With
  // good ones it does nothing, because another address has changeAddresses(). Both are looked at
  // before anything is written.
  async startOver(given?: Addresses): Promise<Result> {
    if (this.#stopped) return no("stopped");
    const { addresses, keySet, lastKeySet, epoch, lastEpoch } = this.#stored.self;
    // Somebody can have edited them since they were stored.
    const kept = addresses && addressesOf(addresses, this.#localPage);
    if (given && kept && typeof kept !== "string") return no("not_now");
    const wanted = given ? addressesOf(given, this.#localPage) : kept;
    if (!wanted) return no(this.#unsound ? "damaged" : "not_set_up");
    if (typeof wanted === "string") return no(wanted);
    if (!this.#secrets.available()) return no("no_store");
    // Every number that is stored may have its entries, whatever mode or key set somebody wrote beside
    // it. A revoke finds nothing to end where the database says that access has ended.
    const old = [...[keySet, lastKeySet].flatMap(set => [this.#names.key(set), this.#names.room(set)]),
      ...[epoch, lastEpoch].map(this.#names.access)].filter(this.#names.ours);
    if (this.#unsound) {
      // One read that failed at the start looks like damage, and then nobody here knows what is
      // stored. Only numbers that are none now may be written over.
      if (this.#records.look() !== "damaged") return no("database");
      const failed = this.#renumber();
      if (failed) return failed;
    } else if (keySet || given || this.#foreign || this.mode !== "revoked" || this.#stored.browsers.some(item => item.state !== "removed")) {
      // Without a key set there can still be browsers in an edited database, and an access secret
      // for an old copy of it. None may stay. What is left out is an attempt that got this far
      // before: all of it is done, and the keys may be under way.
      if (!this.revoke().database) return no("database");
      const next = structuredClone(this.#stored), gone = this.#strikeAll(next);
      for (const name of old) this.#note(next, name);
      next.self.keySet = 0;
      if (!this.#save(next, gone.map(id => this.#entry("removed", id))) || !this.#removalLasts(gone)) return no("database");
    } else {
      // The next write has them. Those of an attempt that is under way are noted already.
      for (const name of old) this.#note(this.#stored, name);
      if (!this.#settled()) return no("database");
    }
    const result = await this.#makeKeys(wanted);
    // A store that has just failed is not asked again.
    if (result.ok) void this.#clean();
    return result;
  }

  // The numbers of the database are none, so nothing can be written over them with a condition.
  // All of them begin anew at the clock in milliseconds. That is above every number that was
  // counted up from 1. Those that can still be read are looked at too, for a clock that was set
  // back since an earlier start of this kind. So no old name comes again. The password goes,
  // because its number may be the damaged one. An entry whose number is lost stays in the store.
  // Nothing of ours leads to it any more. Whoever puts the old fields of a password back into the
  // database makes that password count again, and with it neither a browser nor access.
  #renumber(): Failed | null {
    this.guard.rise();
    this.#destroyPermit();
    const now = this.#clock(), fits = (number: number) => wholeTime(number) && number < highestStart;
    if (!fits(now)) return no("not_now");
    const next = structuredClone(this.#stored), { self } = next;
    const at = Math.max(now, ...[self.epoch, self.lastEpoch, self.keySet, self.lastKeySet, self.lastPassword, self.password?.number ?? 0,
      ...next.browsers.map(({ epoch }) => epoch), ...self.leftovers.map(name => Number(name.split(".").at(-1)))].filter(fits));
    const old = [...[self.keySet, self.lastKeySet].flatMap(set => [this.#names.key(set), this.#names.room(set)]),
      ...[self.epoch, self.lastEpoch].map(this.#names.access), ...[self.password?.number ?? 0, self.lastPassword].map(this.#names.pass)];
    for (const name of old.filter(this.#names.ours)) this.#note(next, name);
    const gone = this.#strikeAll(next);
    Object.assign(self, { mode: "revoked", epoch: at, lastEpoch: at, keySet: 0, lastKeySet: at, password: null, lastPassword: at });
    const events = [...this.#events, this.#entry("revoked"), ...gone.map(id => this.#entry("removed", id))];
    try {
      if (!this.#records.save(next, events, true)) return no("database");
    } catch {
      return no("database");
    }
    this.#stored = next;
    this.#events = [];
    this.#unsound = this.#foreign = false;
    // Whatever could still be read is noted now. A number that is lost stays lost, so "Try again"
    // could wait for nothing more.
    if (this.#end) this.#end.known = true;
    return this.#removalLasts(gone) ? null : no("database");
  }

  // [A7] The only way back after a revoke, and only the machine may call it.
  // [A9] It takes the browsers that the operator chose. The others stay suspended.
  async letBackIn(chosen: readonly string[]): Promise<Result> {
    if (this.#stopped) return no("stopped");
    if (this.#unsound || this.#foreign) return no("damaged");
    if (!this.#ready) return no("not_set_up");
    if (this.mode !== "revoked") return no("not_now");
    const ids = [...new Set(chosen)];
    for (const id of ids) if (this.#find(id)?.state !== "suspended") return no("not_now", id);
    if (!this.#secrets.available()) return no("no_store");
    const ticket = this.guard.ticket(ids);
    const unfinished = await this.#finishRemovals(ticket);
    if (unfinished) return unfinished;
    const pins = new Map<string, string>();
    for (const id of ids) {
      const pin = await this.#pinOf(id, ticket);
      if (typeof pin !== "string") return pin;
      if (!ticket.holds()) return no("changed");
      // No seal of an epoch holds now, so this one says whether the row is still the browser
      // that was enrolled.
      if (!this.#enrolled(id, pin)) return this.#refuseAltered(id);
      pins.set(id, pin);
    }
    const keys = await this.#loadKeys(ticket);
    if ("ok" in keys) return keys;
    if (!ticket.holds()) return no("changed");
    const useless = keys.pass === null ? ids.find(id => this.#find(id)?.method === "password") : undefined;
    if (useless !== undefined) return no("no_password", useless);
    const next = structuredClone(this.#stored);
    const epoch = ++next.self.lastEpoch;
    const name = this.#names.access(epoch), access = newSecret();
    return this.#withEntries(next, [name], async () => {
      const written = await this.#secrets.write(name, access);
      if (!ticket.holds()) return no("changed");
      if (!written) return no("store_locked");
      if (this.#unfinished) return no("removal");
      const back = structuredClone(this.#stored);
      Object.assign(back.self, { mode: "on", epoch });
      this.#drop(back, [name]);
      for (const browser of back.browsers) {
        const pin = pins.get(browser.id);
        if (pin !== undefined) this.#readmit(back, browser, pin, access);
        // Only an edited row can be active here. It was not chosen, so it stays out like the others.
        else if (browser.state === "active") Object.assign(browser, { state: "suspended", provenAt: 0, seal: "" });
      }
      if (!this.#save(back, [this.#entry("returned"), ...ids.map(id => this.#entry("returned", id))])) return no("database");
      if (!this.#permit.write(epoch)) {
        this.revoke();
        return no("permit");
      }
      this.#returned();
      this.#enter({ keys: { ...keys, access }, pins, unusable: [] });
      void this.#clean();
      return done;
    });
  }

  // [A7] [A9] One suspended browser while access is on, with the secret of the running epoch. Also the
  // only way back after five wrong passwords.
  async letBackOne(id: string): Promise<Result> {
    if (this.#stopped) return no("stopped");
    if (!this.open || this.#find(id)?.state !== "suspended") return no("not_now", id);
    const ticket = this.guard.ticket([id]);
    const pin = await this.#pinOf(id, ticket);
    if (typeof pin !== "string") return pin;
    if (!ticket.holds()) return no("changed");
    if (!this.#enrolled(id, pin)) return this.#refuseAltered(id);
    if (this.#find(id)!.method === "password" && !this.#keys!.pass) return no("no_password", id);
    const next = structuredClone(this.#stored);
    this.#readmit(next, next.browsers.find(item => item.id === id)!, pin, this.#keys!.access);
    if (!this.#save(next, [this.#entry("returned", id)])) return no("database");
    this.guard.changed(id);
    this.#pins.set(id, pin);
    return done;
  }

  // A new pin would make a new identity that nobody compared. So without its pin a browser
  // has to be added again.
  async #pinOf(id: string, ticket: Ticket): Promise<string | Failed> {
    const read = await this.#entryOf(this.#names.pin(id));
    if (!ticket.holds()) return no("changed");
    if (read.secret !== null) return read.secret;
    return read.why === "locked" ? no("store_locked") : no("no_pin", id);
  }

  #enrolled(id: string, pin: string) {
    const row = this.#find(id), { addresses, keySet } = this.#stored.self;
    const isSame = row !== undefined && pinSealHolds(pin, addresses!.page, keySet, row);
    if (isSame) this.#altered.delete(id);
    // The log says it once, or opening the same dialog again and again would fill it.
    else if (row !== undefined && !this.#altered.has(id)) {
      this.#altered.add(id);
      this.#report("altered", id);
    }
    return isSame;
  }
  // Where no other write follows that would carry the entry of the log.
  #refuseAltered(id: string): Failed {
    if (this.#events.length) this.#save(this.#stored);
    return no("altered", id);
  }

  // At the machine only, before the operator chooses whom to let back in. An edited name or date
  // looks like any other until the row is held against its pin. It changes nothing but what
  // altered() and the log say, and it ends at the first pin that the store does not give, because each try may
  // open a dialog of the system. A return looks again at whom it lets in.
  async check(): Promise<Checked> {
    if (this.#stopped) return no("stopped");
    if (this.#unsound || this.#foreign) return no("damaged");
    if (!this.#ready) return no("not_set_up");
    if (!this.#secrets.available()) return no("no_store");
    const ticket = this.guard.ticket(), right: string[] = [], missing: string[] = [];
    for (const { id } of this.#stored.browsers.filter(item => item.state === "suspended")) {
      if (this.#find(id)?.state !== "suspended") continue;
      const pin = await this.#pinOf(id, ticket);
      if (typeof pin !== "string" && pin.why !== "no_pin") return pin;
      if (!ticket.holds()) return no("changed");
      // It may have been removed or let back in meanwhile.
      if (this.#find(id)?.state !== "suspended") continue;
      if (typeof pin !== "string") missing.push(id);
      else if (this.#enrolled(id, pin)) right.push(id);
      else this.#refuseAltered(id);
    }
    return { ok: true, right, missing };
  }

  // It needs a proof first, because somebody else may hold it by now.
  #readmit(next: Stored, browser: Browser, pin: string, access: string) {
    Object.assign(browser, { state: "active", epoch: next.self.epoch, provenAt: 0, tries: 0 });
    this.#seal(next, browser, pin, access);
  }

  #seal({ self }: Stored, browser: Browser, pin: string, access: string) {
    browser.seal = sealOf(pin, access, self.addresses!.page, browser, self.password?.number ?? null);
  }

  // At the machine only. It takes effect in this turn. The answer waits for the store. Null:
  // there is no such browser. While the database is damaged nobody gets in, and a write would
  // open it again, so the operator has to revoke, switch off or start over first. Numbers that
  // are none are never written over, so there a removal goes on and takes the pin.
  async remove(id: string): Promise<Removed | Failed | null> {
    const row = this.#find(id);
    if (this.#stopped || !row || row.state === "removed") return null;
    if (this.#foreign && !this.#unsound) return no("damaged");
    const pin = this.#names.pin(id), { mode } = this.#records.saved;
    this.guard.changed(id);
    this.#pins.delete(id);
    const next = structuredClone(this.#stored);
    this.#strike(next, next.browsers.find(item => item.id === id)!);
    this.#stored = next;
    this.#report("removed", id);
    const unsaved = { pin, gone: false, closes: true };
    let permit: Removed["permit"] = "kept";
    // It leaves this list when the database has it and the folder was synced.
    this.#unsavedRemovals.set(id, unsaved);
    this.#save(next);
    if (this.#unsavedRemovals.has(id)) {
      // In this turn, because a crash can come before the store has answered. Where the
      // database says anything but "on", a missing permit holds nobody back.
      permit = this.#destroyPermit() && mode === "on" ? "destroyed" : "failed";
    }
    this.#plan();
    this.#lost([id]);
    const store = unsaved.gone = await this.#discard(pin);
    // Another write may have saved it by now.
    const database = this.#unsavedRemovals.get(id) !== unsaved;
    return { saved: database || store, database, store, permit };
  }

  #strike(next: Stored, browser: Browser) {
    Object.assign(browser, { state: "removed", removedAt: this.#time(), tries: 0, provenAt: 0, seal: "", pinSeal: "" });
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
    this.#seal(next, browser, pin, this.#keys.access);
    this.#stored = next;
    const saved = this.#save(next) && this.#lastsAlone();
    this.#lost([id]);
    return saved;
  }

  // A page of this browser connected, or a signed-in one is there. For the list at the machine,
  // and to notice a clock that was set back. Neither is sealed, so nothing is allowed because
  // of them. The last use never goes back here. Only a proof sets it anew.
  noteUse(id: string, what: { connected: boolean; used: boolean }) {
    const row = this.#find(id), now = this.#clock();
    if (!this.open || row?.state !== "active" || !wholeTime(now)) return;
    const connected = what.connected && Math.abs(now - (row.connectedAt ?? -Infinity)) >= useMs;
    const used = what.used && now - (row.usedAt ?? -Infinity) >= useMs;
    if (!connected && !used) return;
    const next = structuredClone(this.#stored);
    Object.assign(next.browsers.find(item => item.id === id)!, connected && { connectedAt: now }, used && { usedAt: now });
    if (!this.#save(next)) this.#stored = next;
  }

  // Comes after the write, so nothing that happens in there is written over. What fails there
  // stops nothing, and the log says so.
  #lost(browsers: readonly string[]) {
    let failed = false;
    for (const id of browsers) try { this.#onLost(id); } catch {
      failed = true;
      this.#report("session_not_ended", id);
    }
    if (failed) this.#save(this.#stored);
  }

  // The next write carries it. While none works, only those wait that the log would keep.
  #report(event: Entry["event"], browser: string | null = null) {
    this.#events = keep([...this.#events, this.#entry(event, browser)]);
  }

  // Waits for its place, then runs. Whoever comes here looks again first. A new password goes
  // before everyone else, so it waits for one hash at most.
  #inLine<T>(line: "machine" | "remote", work: () => Promise<T>): Promise<T> {
    return new Promise((done, failed) => {
      this.#line[line].push(() => work().then(done, failed));
      void this.#hashNext();
    });
  }
  async #hashNext() {
    if (this.#hashing) return;
    this.#hashing = true;
    for (let job; (job = this.#line.machine.shift() ?? this.#line.remote.shift());) await job();
    this.#hashing = false;
  }

  // The place 6. still says whether the request and everything around it is as it was. It is
  // asked before the work and once more in the turn of the write. The try is counted before
  // the hash and stays counted unless the password was right, whatever happens meanwhile.
  // One password of a browser waits or is hashed at a time, and mostWaiting of all together. Only a password
  // browser has tries. They are not sealed, so whoever can write to the database can lower them. That
  // gives more tries, and never a proof.
  async provePassword(id: string, password: string, still: () => boolean): Promise<Proven> {
    const ticket = this.guard.ticket([id], still);
    const look = () => {
      const row = this.#find(id), { password: stored } = this.#stored.self, pass = this.#keys?.pass;
      if (!this.open || row?.state !== "active" || !ticket.holds()) return no("changed");
      // Not compared and not counted, so it tells nothing. [A10]
      if (row.method !== "password") return no("refused");
      return stored && pass && usable(stored) ? { stored, pass } : no("damaged");
    };
    const early = look();
    if ("ok" in early) return early;
    if (this.#waiting.has(id) || this.#waiting.size >= mostWaiting) return no("busy");
    // Too long, or no text at all. No work, and nothing that could have been right.
    const bytes = passwordBytes(password);
    if (!bytes) return no("refused");
    this.#waiting.add(id);
    try {
      return await this.#inLine("remote", async () => {
        const now = look();
        if ("ok" in now) return now;
        const counted = structuredClone(this.#stored);
        counted.browsers.find(item => item.id === id)!.tries++;
        if (!this.#save(counted)) {
          this.#stored = counted;
          return this.#failed(id, "unchecked_password", "database");
        }
        const hash = await this.#slowHash(bytes, Buffer.from(now.stored.salt, "hex")).catch(() => null);
        if (!hash) return this.#failed(id, "unchecked_password", "not_now");
        const right = matches(now.stored, now.pass, hash);
        hash.fill(0);
        if (!right) return this.#failed(id, "wrong_password", ticket.holds() ? "refused" : "changed");
        const proven = ticket.holds() ? this.#prove(id, browser => { browser.tries = 0; }) : no("changed");
        // Or five right ones over a bad connection would put it out.
        if (!proven.ok) this.#takeBack(id);
        return proven;
      });
    } finally {
      this.#waiting.delete(id);
      bytes.fill(0);
    }
  }

  // A counted try that was not right. It is logged, and the fifth puts this browser out, also when
  // nobody waits for the answer any more.
  #failed(id: string, event: "wrong_password" | "unchecked_password", why: Why): Extract<Proven, { ok: false }> {
    this.#report(event, id);
    const row = this.#find(id);
    if (row?.state === "active" && row.tries >= mostTries) {
      this.#putOut(id);
      return { ok: false, why: "locked" };
    }
    this.#save(this.#stored);
    return no(why);
  }

  // One browser after five wrong passwords, in one turn. The others keep everything, and access stays as
  // it is. It keeps its pin and its second seal, so that it can be let back in. The first seal goes, or an
  // edited state would bring it back. Its tries stay until then and say why it is out.
  #putOut(id: string) {
    this.guard.changed(id);
    this.#pins.delete(id);
    const next = structuredClone(this.#stored);
    Object.assign(next.browsers.find(item => item.id === id)!, { state: "suspended", provenAt: 0, seal: "" });
    this.#stored = next;
    this.#report("locked", id);
    if (this.#save(next)) this.#lastsAlone();
    else {
      // Told as not saved, and repeated. The permit stays, or one browser could end access for all at the next
      // start. A restart gives no free guess: nothing was hashed whose count the database did not have.
      this.#unsavedRemovals.set(id, { pin: null, gone: false, closes: false });
      this.#plan();
    }
    this.#lost([id]);
  }

  // Something may have cleared the tries during the hash.
  #takeBack(id: string) {
    const next = structuredClone(this.#stored), browser = next.browsers.find(item => item.id === id);
    if (!browser?.tries) return;
    // A start or "On" during the hash found five and put it out. That took its first seal, a revoke does not.
    if (browser.state === "suspended" && browser.tries >= mostTries && browser.seal === "") return;
    browser.tries--;
    if (!this.#save(next)) this.#stored = next;
  }

  // The place 7. It waits for nothing, and looks all the same.
  provePasskey(id: string, answer: Asserted, challenge: Uint8Array, still: () => boolean): Proven {
    const row = this.#find(id), { party } = this;
    if (!this.open || row?.state !== "active" || still() !== true) return no("changed");
    if (row.method !== "passkey" || !row.passkey || !party) return no("refused");
    const checked = checkProof(answer, row.passkey, { ...party, challenge });
    if (checked.ok) {
      const proven = this.#prove(id, ({ passkey }) => Object.assign(passkey!, { counter: checked.counter, backedUp: checked.backedUp }));
      if (proven.ok) this.#wentBack.delete(id);
      return proven;
    }
    if (checked.why === "counter" && !this.#wentBack.has(id)) {
      this.#wentBack.add(id);
      this.#report("counter_went_back", id);
      this.#save(this.#stored);
    }
    return no("refused");
  }

  // Every check has passed, in this turn. Not saved means that it did not happen.
  #prove(id: string, change: (browser: Browser) => void): Proven {
    const next = structuredClone(this.#stored), at = this.#clock();
    const browser = next.browsers.find(item => item.id === id)!, pin = this.#pins.get(id);
    if (pin === undefined) return no("changed");
    if (!wholeTime(at)) return no("not_now");
    change(browser);
    // Also the last use, whatever it was. When the clock was set back, the old one lies ahead of
    // it and would ask for one proof after another.
    browser.provenAt = browser.usedAt = at;
    this.#seal(next, browser, pin, this.#keys!.access);
    if (!this.#save(next)) return no("database");
    this.#proven(id);
    return { ok: true, at };
  }
  #proven(id: string) {
    try { this.#onProven(id); } catch { /* the proof counts by the wall clock all the same */ }
  }

  // Whether one more browser can be enrolled, or one in the place of another.
  enrolable(replaces: string | null = null): Result {
    if (this.#stopped) return no("stopped");
    if (!this.open) return no("not_now");
    const here = this.#stored.browsers.filter(item => item.state !== "removed" && item.id !== replaces);
    if (replaces !== null) {
      const old = this.#find(replaces);
      if (!old || old.state === "removed") return no("not_now", replaces);
    }
    return here.length < mostBrowsers ? done : no("full");
  }

  // Nothing is stored for it. The browser gets the knock before the operator confirms, and it
  // opens nothing until then.
  newBrowser(): NewBrowser {
    const pin = newSecret(), made = Object.freeze({ id: newSecret().slice(0, 32), knock: knockOf(pin) });
    this.#unconfirmed.set(made, pin);
    return made;
  }

  // The names of the others, for a new browser or for one that gets another name.
  names(except: string | null = null) {
    return this.#stored.browsers.filter(item => item.state !== "removed" && item.id !== except).map(({ name }) => name);
  }
  #nameFlaw(name: string, except: string | null) {
    if (nameOf(name) !== name) return no("name");
    return this.names(except).some(other => alike(other, name)) ? no("name_taken") : null;
  }

  // Asked before the pin is written and once more in the turn of the write.
  #flawOf({ name, key, passkey, replaces }: Wanted): Failed | null {
    const room = this.enrolable(replaces);
    if (!room.ok) return room;
    // In any state. The rows of the last 50 removed browsers are kept, so a removed key or
    // passkey is refused until 50 more were removed after it. Then it is as new as any other,
    // and the operator would have to confirm it.
    if (!/^[a-f0-9]{64}$/.test(key) || this.knows(key) ||
      (passkey && this.#stored.browsers.some(item => item.passkey?.id === passkey.id))) return no("known");
    if (!passkey && !this.passwordWorks) return no("no_password");
    return this.#nameFlaw(name, replaces);
  }
  knows(key: string) { return this.#stored.browsers.some(item => item.key === key); }

  // The places 10 and 11, and the only way to a new row. At the machine only, after the
  // operator has compared the fingerprint. still says whether the enrolment is as it was. A
  // browser that is replaced ends in the same transaction, and its pin is deleted after it.
  // added() is called in the turn of the write, or never.
  async enrol(browser: NewBrowser, wanted: Wanted, still: () => boolean, added: () => void = () => {}): Promise<Enrolled> {
    if (this.#stopped) return no("stopped");
    const { key, passkey, replaces } = wanted, { id } = browser, pin = this.#unconfirmed.get(browser);
    if (pin === undefined) return no("not_now");
    const flaw = this.#flawOf(wanted);
    if (flaw) return flaw;
    const ticket = this.guard.ticket(replaces === null ? [] : [replaces], still), name = this.#names.pin(id);
    if (!ticket.holds()) return no("changed");
    // Before anything is written. The clock is looked at again after the wait.
    if (!wholeTime(this.#clock()) || (passkey && !wholeTime(wanted.provenAt))) return no("not_now");
    // Good for one try, whatever comes of it.
    this.#unconfirmed.delete(browser);
    let permit: "destroyed" | "failed" | null = null;
    const result = await this.#withEntries(structuredClone(this.#stored), [name], async () => {
      const written = await this.#secrets.write(name, pin);
      if (!ticket.holds()) return no("changed");
      if (!written) return no("store_locked");
      const late = this.#flawOf(wanted), at = this.#clock();
      if (late) return late;
      if (!wholeTime(at)) return no("not_now");
      const made = structuredClone(this.#stored);
      // A clock that was set back since the first use must not put that use into the future.
      const provenAt = passkey ? Math.min(wanted.provenAt, at) : 0;
      const row: Browser = { id, name: wanted.name, key, method: passkey ? "passkey" : "password", passkey: passkey && { ...passkey },
        enrolledAt: at, connectedAt: null, usedAt: provenAt || null, provenAt, tries: 0, epoch: made.self.epoch, seal: "", pinSeal: "",
        state: "active", removedAt: null };
      this.#seal(made, row, pin, this.#keys!.access);
      row.pinSeal = pinSealOf(pin, made.self.addresses!.page, made.self.keySet, row);
      made.browsers.push(row);
      this.#drop(made, [name]);
      if (replaces !== null) this.#strike(made, made.browsers.find(item => item.id === replaces)!);
      if (!this.#save(made, [this.#entry("enrolled", id), ...replaces === null ? [] : [this.#entry("removed", replaces)]])) return no("database");
      this.#pins.set(id, pin);
      if (provenAt) this.#proven(id);
      if (replaces !== null) {
        this.guard.changed(replaces);
        this.#pins.delete(replaces);
        // As for a removal. The new browser stays, and after a restart all have to be let back in.
        if (!this.#removalLasts([replaces])) permit = this.#destroyPermit() ? "destroyed" : "failed";
      }
      try { added(); } catch { /* it is enrolled all the same */ }
      if (replaces !== null) {
        this.#lost([replaces]);
        void this.#discard(this.#names.pin(replaces));
      }
      return done;
    });
    return result.ok && permit ? { ok: true, permit } : result;
  }

  // At the machine only. The second seal has the name, so it is made anew, and only over a row
  // that is still the one that was enrolled. Otherwise a new name would make an edited key or date
  // right. While the browser is in, its pin is here. Otherwise the store is asked. Every write says
  // that the rows are whole again, so there is none for a name while they are not.
  async rename(id: string, name: string): Promise<Result> {
    const look = () => {
      if (this.#stopped) return no("stopped");
      if (this.#unsound || this.#foreign) return no("damaged");
      const row = this.#find(id);
      if (!row || row.state === "removed" || !this.#ready) return no("not_now", id);
      return this.#nameFlaw(name, id);
    };
    const early = look();
    if (early) return early;
    // Otherwise a missing store would look like a missing pin, and that one asks for a new enrolment.
    if (!this.#pins.has(id) && !this.#secrets.available()) return no("no_store");
    const ticket = this.guard.ticket([id]), pin = this.#pins.get(id) ?? await this.#pinOf(id, ticket);
    if (typeof pin !== "string") return pin;
    if (!ticket.holds()) return no("changed");
    // Another browser may have got this name during the wait.
    const late = look();
    if (late) return late;
    if (!this.#enrolled(id, pin)) return no("altered", id);
    const next = structuredClone(this.#stored), { addresses, keySet } = next.self;
    const row = next.browsers.find(item => item.id === id)!;
    row.name = name;
    row.pinSeal = pinSealOf(pin, addresses!.page, keySet, row);
    return this.#save(next) ? done : no("database");
  }

  // Two browsers had the secret of one link. No browser is named, because neither is enrolled.
  linkUsedTwice() {
    if (this.#unsound || this.#foreign) return;
    this.#report("link_used_twice");
    this.#save(this.#stored);
  }

  // At the machine only. The database is the only switch: before its write the old password
  // is whole, after it the new one. Every browser with a password has to prove itself anew.
  // Their seal covers the number of the password, so a row from before is worth nothing.
  // While access is closed, nothing that a seal is made from is read for that. So they lose
  // their seal and have to be let back in. [A7]
  async setPassword(password: string): Promise<PasswordSet> {
    if (this.#stopped) return no("stopped");
    if (this.#unsound || this.#foreign) return no("damaged");
    if (!this.#ready) return no("not_set_up");
    const weak = weakness(password, this.party?.id ?? "");
    if (weak) return { ok: false, why: "weak", weak };
    if (!this.#secrets.available()) return no("no_store");
    const ticket = this.guard.ticket(), salt = newSalt(), secret = newSecret();
    const bytes = passwordBytes(password)!;
    const hash = await this.#inLine("machine", async () => ticket.holds()
      ? this.#slowHash(bytes, Buffer.from(salt, "hex")).catch(() => null) : null);
    bytes.fill(0);
    if (!ticket.holds()) return no("changed");
    if (!hash) return no("not_now");
    const next = structuredClone(this.#stored);
    const number = ++next.self.lastPassword, name = this.#names.pass(number), entry = entryOf(number, salt, secret, hash);
    hash.fill(0);
    return this.#withEntries(next, [name], async () => {
      const written = await this.#secrets.write(name, secret);
      if (!ticket.holds()) return no("changed");
      if (!written) return no("store_locked");
      const made = structuredClone(this.#stored), old = made.self.password;
      made.self.password = entry;
      this.#drop(made, [name]);
      if (old) this.#note(made, this.#names.pass(old.number));
      const users: string[] = [];
      for (const browser of made.browsers) {
        // One that is out keeps its count, which says why, until it is let back in.
        if (browser.state === "active") browser.tries = 0;
        if (browser.method !== "password" || browser.state === "removed") continue;
        const pin = this.#pins.get(browser.id);
        if (browser.state === "active") users.push(browser.id);
        if (this.#keys && browser.state === "active" && pin !== undefined) {
          browser.provenAt = 0;
          this.#seal(made, browser, pin, this.#keys.access);
        } else Object.assign(browser, { state: "suspended", provenAt: 0, seal: "" });
      }
      if (!this.#save(made)) return no("database");
      // When the folder cannot be synced, a power cut could bring back the old row, and with an
      // entry that could not be deleted the old password too. So it is repeated and told.
      this.#lastsAlone();
      this.guard.rise();
      if (this.#keys) this.#keys = { ...this.#keys, pass: secret };
      this.#lost(users);
      if (old) void this.#discard(this.#names.pass(old.number));
      return done;
    });
  }

  // At the machine only. Those browsers could never prove anything again. The seal goes in
  // the same write, because the state is not sealed and an edited row would be back. The
  // second seal stays, so they can be let back in once there is a new password.
  removePassword(): Result {
    if (this.#stopped) return no("stopped");
    if (this.#unsound || this.#foreign) return no("damaged");
    const next = structuredClone(this.#stored), old = next.self.password;
    // Something may be under way that would set one.
    this.guard.rise();
    if (!old) return no("no_password");
    next.self.password = null;
    for (const browser of next.browsers) if (browser.state === "active") browser.tries = 0;
    this.#note(next, this.#names.pass(old.number));
    const users = next.browsers.filter(item => item.method === "password" && item.state !== "removed");
    for (const browser of users) Object.assign(browser, { state: "suspended", provenAt: 0, seal: "" });
    if (!this.#save(next)) return no("database");
    this.#lastsAlone();
    for (const { id } of users) this.#pins.delete(id);
    if (this.#keys) this.#keys = { ...this.#keys, pass: null };
    this.#lost(users.map(({ id }) => id));
    void this.#discard(this.#names.pass(old.number));
    return done;
  }

  // Ends this object. What is not saved yet is tried once more, for three seconds at most.
  // After that nothing of this object reaches the permit, the database or the store. A new
  // entry that was being made stays noted, and the next start deletes it.
  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.guard.rise();
    this.#keys = null;
    this.#pins.clear();
    const last = this.#repeat();
    // What the log still has to say. Not over damaged rows, because that would open them again.
    if (this.#events.length && !this.#foreign) this.#save(this.#stored);
    this.#stopped = true;
    this.#cancel?.();
    this.#cancel = null;
    let cancel = () => {};
    await Promise.race([last, new Promise<void>(late => { cancel = this.#schedule(late, stopMs); })]);
    cancel();
    this.#secrets.end();
  }

  // Not while one repeat still waits for the store. It plans the next one when it is done.
  #plan() {
    const end = this.#end;
    if (this.#stopped || (!this.#unsavedRemovals.size && !this.#unsynced && (!end || (end.destroyed && end.database)))) {
      this.#cancel?.();
      this.#cancel = null;
    } else if (!this.#repeating) this.#cancel ??= this.#schedule(() => {
      this.#cancel = null;
      this.#repeating = true;
      void this.#repeat().finally(() => {
        this.#repeating = false;
        this.#plan();
      });
    }, repeatMs);
  }

  // What the database did not get, or what is not sure to last there, once more. It writes only over what
  // this object left there. A return of access clears the end and what closes in the turn in which it
  // takes effect, so this can never undo one.
  async #repeat(): Promise<void> {
    const end = this.#end, removals = [...this.#unsavedRemovals.values()];
    // Those of an earlier run beside a damaged row. A write or a deletion would answer it for the operator.
    if (this.#foreign && !this.#unsound && !end) {
      if (this.#unsynced) this.#lasts();
      return;
    }
    // The permit first, here too. Not for one that is only out after five wrong passwords.
    if ((end && !end.destroyed) || removals.some(({ closes }) => closes)) {
      const destroyed = this.#destroyPermit();
      if (end) end.destroyed ||= destroyed;
    }
    if (removals.length || (end && !end.database)) this.#save(this.#stored);
    // The rest is written already. Over a damaged row nothing may be before the operator has answered.
    else if (this.#unsynced) this.#lasts();
    // For an end the store is asked again only while no other place has it, since each try may
    // open a dialog of the system. For a removal it is asked in each repeat, as long as there are any.
    const jobs: Promise<unknown>[] = [];
    if (end && !holds(end)) jobs.push(this.#discardAll(end));
    for (const item of removals) if (!item.gone && item.pin !== null) {
      jobs.push(this.#discard(item.pin).then(gone => { item.gone ||= gone; }));
    }
    await Promise.all(jobs);
  }

  #note({ self }: Stored, name: string) {
    if (!self.leftovers.includes(name)) self.leftovers.push(name);
  }

  #drop({ self }: Stored, names: readonly string[]) {
    self.leftovers = self.leftovers.filter(name => !names.includes(name));
  }

  // Deletes one entry and then its note. A note that stays only costs one more deletion. Whoever
  // wants the same deletion meanwhile gets the same answer, so the system asks once.
  #discard(name: string): Promise<boolean> {
    const going = this.#going.get(name);
    if (going) return going;
    const job = this.#discardOnce(name);
    this.#going.set(name, job);
    return job;
  }
  async #discardOnce(name: string): Promise<boolean> {
    const isGone = await this.#secrets.delete(name);
    this.#going.delete(name);
    if (!isGone) {
      for (const list of this.#lists) if (list.names.includes(name)) list.ended = true;
      return false;
    }
    for (const item of this.#unsavedRemovals.values()) if (item.pin === name) item.gone = true;
    if (this.#end?.secrets.has(name)) this.#end.secrets.set(name, true);
    if (this.#stored.self.leftovers.includes(name)) {
      const next = structuredClone(this.#stored);
      this.#drop(next, [name]);
      if (!this.#save(next)) this.#stored = next;
    }
    return true;
  }

  #underWay(name: string) { return this.#going.has(name) || [...this.#lists].some(list => list.names.includes(name)); }
  #owed() { return this.#stored.self.leftovers.filter(name => !this.#making.has(name)); }

  // "Try again", at the machine only, because each attempt may open a dialog of the system. One
  // attempt for everything that is owed, the access secrets first, and it ends at the first
  // failure. A second call during it gets the same answer, and a deletion that is under way for
  // another reason is waited for. ok: the store has confirmed all.
  deleteOld(): Promise<Result> {
    return this.#deleting ??= this.#deleteOnce().finally(() => { this.#deleting = null; });
  }
  async #deleteOnce(): Promise<Result> {
    if (this.#stopped) return no("stopped");
    // A deletion writes its note, and over a damaged row nothing may be before the operator has answered.
    if (this.damaged) return no("damaged");
    if (!this.hasStore) return no("no_store");
    const access = (name: string) => Number(kindOf(name) === "access");
    const all = await this.#clean(this.#owed().sort((a, b) => access(b) - access(a)));
    if (this.#stopped) return no("stopped");
    if (!all) return no("store_locked");
    // The database could not be read at the last end, so it may name a secret that nobody here knows.
    if (this.#end && !this.#end.known) return no("database");
    return this.#owed().length ? no("changed") : done;
  }

  // The deletions that were put off, until the first one fails. False when one did.
  async #clean(names: readonly string[] = [...this.#stored.self.leftovers]): Promise<boolean> {
    const list = { names, ended: false };
    this.#lists.add(list);
    try {
      for (const name of names) {
        if (this.#stopped || list.ended) return false;
        // Looked at again before each one: a return may have made and used it meanwhile.
        if (!this.#stored.self.leftovers.includes(name) || this.#making.has(name)) continue;
        if (!await this.#discard(name)) return false;
      }
      return !list.ended;
    } finally {
      this.#lists.delete(list);
    }
  }
}
