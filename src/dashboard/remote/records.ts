import type { DatabaseSync, SQLInputValue } from "node:sqlite";

export type Mode = "off" | "on" | "revoked";
export type Way = "attached" | "alone" | "apart";
export type Addresses = { page: string; relayAddress: string; way: Way };

export type Passkey = {
  id: string;
  user: string;
  key: string;
  algorithm: number;
  counter: number;
  eligible: boolean;
  backedUp: boolean;
};
export type Browser = {
  // 16 random bytes as hex. Never used again.
  id: string;
  name: string;
  key: string;
  method: "passkey" | "password";
  passkey: Passkey | null;
  enrolledAt: number;
  connectedAt: number | null;
  usedAt: number | null;
  // The last good proof. 0 means that the next thing it needs is a proof.
  provenAt: number;
  tries: number;
  epoch: number;
  seal: string;
  // Over what only the operator changes, with the pin alone. See secrets.ts.
  pinSeal: string;
  state: "active" | "suspended" | "removed";
  removedAt: number | null;
};
// salt and check in hex, cost as password.ts will write it. The random value that belongs to
// it is in the credential store.
export type Password = { number: number; salt: string; cost: string; check: string };

export type Self = {
  mode: Mode;
  epoch: number;
  // The highest number that was ever taken for an epoch, a key set or a password. A number is
  // taken before its entry is written, so an attempt that failed never shares its name.
  lastEpoch: number;
  // 0 while remote access is not set up.
  keySet: number;
  lastKeySet: number;
  addresses: Addresses | null;
  password: Password | null;
  lastPassword: number;
  // Entries of the credential store that are to be deleted. One that is being made stands
  // here too, until the database uses it. So a crash leaves no entry that nobody knows.
  leftovers: string[];
};
export type Stored = { self: Self; browsers: Browser[] };
// The names of entries are made from ids and numbers, and the file can be edited. sound: the
// numbers are numbers. whole: every row is one that this program can have written. The rows
// that are not are left out. dropped: their ids, as far as they can be ids.
export type Loaded = { stored: Stored; sound: boolean; whole: boolean; dropped: string[] };

export type RemoteEvent = "enrolled" | "removed" | "revoked" | "returned" | "wrong_password" |
  // Five wrong passwords, so this browser is out.
  "locked" |
  "link_used_twice" | "counter_went_back" |
  // A try that counts although its hash gave no answer.
  "unchecked_password" |
  // Whoever holds sessions failed when it was told that this browser lost its place.
  "session_not_ended" |
  // Something that has to hear of every change threw. It names no browser.
  "watcher_failed" |
  // The row of this browser was found to be another one than was enrolled. Once for each run.
  "altered";
export type Entry = { at: number; event: RemoteEvent; browser: string | null };

export const keptEvents = 200;
// What a browser can cause from far away, as often as it likes. Of each kind the newest ones
// of each browser stay, as many as tries put it out. So nobody pushes out what the
// operator and the machine did, or what another browser did.
const causedFromAfar: readonly RemoteEvent[] = ["wrong_password", "unchecked_password", "counter_went_back", "link_used_twice",
  "session_not_ended", "watcher_failed"];
export const keptOfOne = 5;
// The entries that stay, oldest first. The two kinds of causes have keptEvents places each.
export function keep<T extends Entry>(entries: readonly T[]): T[] {
  const places = new Map<string, number>();
  const stays = (group: string, most: number) => {
    const taken = places.get(group) ?? 0;
    if (taken < most) places.set(group, taken + 1);
    return taken < most;
  };
  return entries.toReversed().filter(({ event, browser }) => causedFromAfar.includes(event)
    ? stays(`${event} ${browser}`, keptOfOne) && stays("afar", keptEvents) : stays("here", keptEvents)).reverse();
}
export const keptRemoved = 50;

const ids = /^[a-f0-9]{32}$/;
// Far below what a number can hold exactly, so each one that is accepted can still rise.
const highest = 2 ** 48;
const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= highest;
// Numbers from the clock begin below this, so that each one can still rise for a long time.
export const highestStart = 2 ** 47;
// A time that may be stored or signed. A row with any other one could not be read again.
export const wholeTime = (time: number) => count(time) && time > 0;
// Independent of the order of rows and fields.
const shape = ({ self, browsers }: Stored) => JSON.stringify([self, [...browsers].sort((a, b) => a.id < b.id ? -1 : 1)],
  (_, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value);
const flag = (value: unknown) => value === 1n;
// Whether the numbers are numbers, and fit each other. An epoch of 0 says that nothing was ever set
// up, and it is written only while there is nothing else either. Beside any of these somebody
// changed it, and "there is nothing to end" would be wrong.
const soundOf = ({ self, browsers }: { self: Self & { revision: number }; browsers: readonly Browser[] }) =>
  [self.epoch, self.lastEpoch, self.keySet, self.lastKeySet, self.lastPassword, self.revision,
  ...self.password ? [self.password.number] : []].every(count) && ["off", "on", "revoked"].includes(self.mode) &&
  self.lastEpoch >= self.epoch && self.lastKeySet >= self.keySet &&
  // Otherwise the next password would get the name of this one.
  (!self.password || (self.password.number > 0 && self.password.number <= self.lastPassword)) &&
  (self.epoch > 0 || (self.mode === "off" && !self.keySet && !self.addresses && !self.password && !browsers.length));

// The non-secret facts about remote access. New tables only, so an older build that opens
// the same database does not notice them.
export class RemoteRecords {
  // What the database has, as far as this object knows. Nothing is written over anything else.
  private known = { revision: 0, epoch: 0, mode: "off" as Mode };
  // A commit that reported an error and may have worked all the same.
  private doubt: string | null = null;

  constructor(private readonly db: DatabaseSync) {}

  private create() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS dash_remote_self (
      slot INTEGER PRIMARY KEY CHECK(slot = 1),
      mode TEXT NOT NULL CHECK(mode IN ('off','on','revoked')), epoch INTEGER NOT NULL, lastEpoch INTEGER NOT NULL,
      keySet INTEGER NOT NULL, lastKeySet INTEGER NOT NULL, page TEXT, relayAddress TEXT, way TEXT,
      passwordNumber INTEGER, passwordSalt TEXT, passwordCost TEXT, passwordCheck TEXT, lastPassword INTEGER NOT NULL,
      leftovers TEXT NOT NULL, revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS dash_remote_browsers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL, method TEXT NOT NULL CHECK(method IN ('passkey','password')),
      passkeyId TEXT, passkeyUser TEXT, passkeyKey TEXT, passkeyAlgorithm INTEGER, passkeyCounter INTEGER,
      passkeyEligible INTEGER, passkeyBackedUp INTEGER,
      enrolledAt INTEGER NOT NULL, connectedAt INTEGER, usedAt INTEGER, provenAt INTEGER NOT NULL, tries INTEGER NOT NULL,
      epoch INTEGER NOT NULL, seal TEXT NOT NULL, pinSeal TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('active','suspended','removed')),
      removedAt INTEGER);
      CREATE TABLE IF NOT EXISTS dash_remote_log (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, event TEXT NOT NULL, browser TEXT)`);
    this.db.exec("INSERT OR IGNORE INTO dash_remote_self VALUES(1,'off',0,0,0,0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,0,'',0)");
  }

  // The last mode and epoch that are known to be stored.
  get saved(): { mode: Mode; epoch: number } { return this.known; }

  // Never throws. What cannot be read counts as damaged, so remote access stays closed and
  // the rest of the service still starts.
  load(): Loaded {
    let stored: ReturnType<typeof this.read>;
    try {
      this.create();
      stored = this.read();
    } catch {
      return { stored: { self: { mode: "off", epoch: 0, lastEpoch: 0, keySet: 0, lastKeySet: 0, addresses: null, password: null,
        lastPassword: 0, leftovers: [] }, browsers: [] }, sound: false, whole: false, dropped: [] };
    }
    const { self, browsers } = stored;
    // Whoever makes the table again without its rules can put anything into it. Of two rows with one
    // id nobody could say which one was chosen, so neither counts.
    const seen = new Set<string>(), twice = new Set<string>();
    for (const { id } of browsers) (seen.has(id) ? twice : seen).add(id);
    const good = browsers.filter(item => ids.test(item.id) && !twice.has(item.id) &&
      ["passkey", "password"].includes(item.method) && ["active", "suspended", "removed"].includes(item.state) && [item.enrolledAt, item.provenAt, item.tries, item.epoch].every(count) &&
      [item.connectedAt, item.usedAt, item.removedAt].every(at => at === null || count(at)) &&
      (!item.passkey || (Number.isSafeInteger(item.passkey.algorithm) && count(item.passkey.counter))));
    const { revision, ...rest } = self;
    this.known = { revision, epoch: self.epoch, mode: self.mode };
    this.doubt = null;
    return { stored: { self: rest, browsers: good }, sound: soundOf(stored), whole: good.length === browsers.length,
      dropped: browsers.filter(item => !good.includes(item) && ids.test(item.id)).map(({ id }) => id) };
  }

  // What the database says now, for whoever would rely on something that was stored before.
  // "damaged" when the numbers are none, and null when it cannot be read. adopt() makes it what
  // the next write goes over.
  look(): { self: Self; adopt(): void } | "damaged" | null {
    this.settle();
    if (this.db.isTransaction) return null;
    try {
      const read = this.read(), { self } = read;
      if (!soundOf(read)) return "damaged";
      const { revision, ...rest } = self;
      return { self: rest, adopt: () => {
        this.known = { revision, epoch: self.epoch, mode: self.mode };
        this.doubt = null;
      } };
    } catch {
      return null;
    }
  }

  private read(): { self: Self & { revision: number }; browsers: Browser[] } {
    const row = this.all("SELECT * FROM dash_remote_self")[0]!;
    // A text or a blob can have the value of a number for JavaScript, and SQLite compares it as
    // a text. Then no write would ever fit it. So only a whole number of the database is one.
    const number = (value: unknown) => typeof value === "bigint" ? Number(value) : NaN;
    const text = (value: unknown) => String(value);
    const maybe = (value: unknown) => value === null ? null : number(value);
    return {
      self: {
        mode: row.mode as Mode, epoch: number(row.epoch), lastEpoch: number(row.lastEpoch),
        keySet: number(row.keySet), lastKeySet: number(row.lastKeySet),
        addresses: row.page === null ? null : { page: text(row.page), relayAddress: text(row.relayAddress), way: row.way as Way },
        password: row.passwordNumber === null ? null : { number: number(row.passwordNumber), salt: text(row.passwordSalt),
          cost: text(row.passwordCost), check: text(row.passwordCheck) },
        lastPassword: number(row.lastPassword), leftovers: text(row.leftovers).split(" ").filter(Boolean),
        revision: number(row.revision)
      },
      browsers: this.all("SELECT * FROM dash_remote_browsers ORDER BY enrolledAt, id").map(item => ({
        id: text(item.id), name: text(item.name), key: text(item.key), method: item.method as Browser["method"],
        passkey: item.passkeyId === null ? null : { id: text(item.passkeyId), user: text(item.passkeyUser),
          key: text(item.passkeyKey), algorithm: number(item.passkeyAlgorithm), counter: number(item.passkeyCounter),
          eligible: flag(item.passkeyEligible), backedUp: flag(item.passkeyBackedUp) },
        enrolledAt: number(item.enrolledAt), connectedAt: maybe(item.connectedAt), usedAt: maybe(item.usedAt),
        provenAt: number(item.provenAt), tries: number(item.tries), epoch: number(item.epoch), seal: text(item.seal),
        pinSeal: text(item.pinSeal),
        state: item.state as Browser["state"], removedAt: maybe(item.removedAt)
      }))
    };
  }

  // Writes everything in one transaction, or throws and keeps nothing. Unless the database is
  // exactly as this object left it, nothing is written and the answer is false. The same when
  // a number would go down. over: write over whatever stands there. Only for numbers that are
  // none, and the revision then counts on from the new ones.
  save(next: Stored, events: readonly Entry[] = [], over = false): boolean {
    this.settle();
    if (over) this.known = { revision: next.self.lastEpoch, epoch: next.self.epoch, mode: next.self.mode };
    // Outside the try. When this fails there is nothing of ours to roll back.
    this.db.exec("BEGIN IMMEDIATE");
    let doubt: string | null = null;
    try {
      const done = this.write(next, events, over);
      if (done) doubt = shape(next);
      this.db.exec("COMMIT");
      if (done) this.advance(next);
      return done;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // SQLite may have rolled back by itself, for example on a full disk.
      }
      this.doubt = doubt;
      if (this.settle(next)) return true;
      throw error;
    }
  }

  private advance({ self }: Stored) {
    this.known = { revision: this.known.revision + 1, epoch: self.epoch, mode: self.mode };
    this.doubt = null;
  }

  // Looks whether a commit in doubt is there. True when it is.
  private settle(next?: Stored): boolean {
    // In an open transaction this would read what was never committed.
    if (this.doubt === null || this.db.isTransaction) return false;
    try {
      const { self: { revision, ...self }, browsers } = this.read();
      const now = { self, browsers };
      if (revision === this.known.revision + 1 && shape(now) === this.doubt) {
        this.advance(next ?? now);
        return true;
      }
      this.doubt = null;
    } catch {
      // Not known yet. The next write asks again.
    }
    return false;
  }

  private write({ self, browsers }: Stored, events: readonly Entry[], over: boolean): boolean {
    const { addresses, password } = self;
    const { revision, epoch, mode } = this.known;
    const { changes } = this.run(`UPDATE dash_remote_self SET mode=?, epoch=?, lastEpoch=?, keySet=?, lastKeySet=?,
      page=?, relayAddress=?, way=?, passwordNumber=?, passwordSalt=?, passwordCost=?, passwordCheck=?, lastPassword=?,
      leftovers=?, revision=?
      WHERE ? = 1 OR revision = ? AND epoch = ? AND mode = ? AND epoch <= ? AND lastEpoch <= ? AND lastKeySet <= ? AND lastPassword <= ?`,
      self.mode, self.epoch, self.lastEpoch, self.keySet, self.lastKeySet,
      addresses?.page ?? null, addresses?.relayAddress ?? null, addresses?.way ?? null,
      password?.number ?? null, password?.salt ?? null, password?.cost ?? null, password?.check ?? null,
      self.lastPassword, self.leftovers.join(" "), revision + 1, Number(over),
      revision, epoch, mode, self.epoch, self.lastEpoch, self.lastKeySet, self.lastPassword);
    if (Number(changes) !== 1) return false;
    this.run("DELETE FROM dash_remote_browsers");
    for (const item of browsers) {
      const { passkey } = item;
      this.run("INSERT INTO dash_remote_browsers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        item.id, item.name, item.key, item.method,
        passkey?.id ?? null, passkey?.user ?? null, passkey?.key ?? null, passkey?.algorithm ?? null,
        passkey?.counter ?? null, passkey ? Number(passkey.eligible) : null, passkey ? Number(passkey.backedUp) : null,
        item.enrolledAt, item.connectedAt, item.usedAt, item.provenAt, item.tries, item.epoch, item.seal, item.pinSeal,
        item.state, item.removedAt);
    }
    for (const { at, event, browser } of events) {
      this.run("INSERT INTO dash_remote_log(at, event, browser) VALUES(?,?,?)", at, event, browser);
    }
    if (events.length) {
      const all = this.entries(), stay = new Set(keep(all));
      for (const entry of all) if (!stay.has(entry)) this.run("DELETE FROM dash_remote_log WHERE sequence = ?", entry.sequence);
    }
    return true;
  }

  log(): Entry[] { return this.entries().map(({ at, event, browser }) => ({ at, event, browser })); }

  private entries() {
    return this.all("SELECT sequence, at, event, browser FROM dash_remote_log ORDER BY sequence")
      .map(({ sequence, at, event, browser }) => ({ sequence: sequence as bigint, at: Number(at), event, browser }) as Entry & { sequence: bigint });
  }

  // SQLite holds larger numbers than JavaScript, and reading one as a number throws.
  private all(sql: string) {
    const statement = this.db.prepare(sql);
    statement.setReadBigInts(true);
    return statement.all();
  }

  private run(sql: string, ...values: SQLInputValue[]) {
    return this.db.prepare(sql).run(...values);
  }
}
