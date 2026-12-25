import type { DatabaseSync, SQLInputValue } from "node:sqlite";

export type Mode = "off" | "on" | "revoked" | "locked";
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

export type RemoteEvent = "enrolled" | "removed" | "revoked" | "locked" | "returned" | "wrong_password" |
  "link_used_twice" | "counter_went_back";
export type Entry = { event: RemoteEvent; browser: string | null };

export const keptEvents = 200;
export const keptRemoved = 50;

const flag = (value: unknown) => value === 1;

// The non-secret facts about remote access. New tables only, so an older build that opens
// the same database does not notice them.
export class RemoteRecords {
  constructor(private readonly db: DatabaseSync, private readonly clock: () => number) {
    db.exec(`CREATE TABLE IF NOT EXISTS dash_remote_self (
      slot INTEGER PRIMARY KEY CHECK(slot = 1),
      mode TEXT NOT NULL CHECK(mode IN ('off','on','revoked','locked')), epoch INTEGER NOT NULL, lastEpoch INTEGER NOT NULL,
      keySet INTEGER NOT NULL, lastKeySet INTEGER NOT NULL, page TEXT, relayAddress TEXT, way TEXT,
      passwordNumber INTEGER, passwordSalt TEXT, passwordCost TEXT, passwordCheck TEXT, lastPassword INTEGER NOT NULL,
      leftovers TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS dash_remote_browsers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL, method TEXT NOT NULL CHECK(method IN ('passkey','password')),
      passkeyId TEXT, passkeyUser TEXT, passkeyKey TEXT, passkeyAlgorithm INTEGER, passkeyCounter INTEGER,
      passkeyEligible INTEGER, passkeyBackedUp INTEGER,
      enrolledAt INTEGER NOT NULL, connectedAt INTEGER, usedAt INTEGER, provenAt INTEGER NOT NULL, tries INTEGER NOT NULL,
      epoch INTEGER NOT NULL, seal TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('active','suspended','removed')),
      removedAt INTEGER);
      CREATE TABLE IF NOT EXISTS dash_remote_log (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, event TEXT NOT NULL, browser TEXT)`);
    db.exec("INSERT OR IGNORE INTO dash_remote_self VALUES(1,'off',0,0,0,0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,0,'')");
  }

  load(): Stored {
    const row = this.db.prepare("SELECT * FROM dash_remote_self").get()!;
    const number = (value: unknown) => Number(value);
    const text = (value: unknown) => String(value);
    const maybe = (value: unknown) => value === null ? null : Number(value);
    return {
      self: {
        mode: row.mode as Mode, epoch: number(row.epoch), lastEpoch: number(row.lastEpoch),
        keySet: number(row.keySet), lastKeySet: number(row.lastKeySet),
        addresses: row.page === null ? null : { page: text(row.page), relayAddress: text(row.relayAddress), way: row.way as Way },
        password: row.passwordNumber === null ? null : { number: number(row.passwordNumber), salt: text(row.passwordSalt),
          cost: text(row.passwordCost), check: text(row.passwordCheck) },
        lastPassword: number(row.lastPassword), leftovers: text(row.leftovers).split(" ").filter(Boolean)
      },
      browsers: this.db.prepare("SELECT * FROM dash_remote_browsers ORDER BY enrolledAt, id").all().map(item => ({
        id: text(item.id), name: text(item.name), key: text(item.key), method: item.method as Browser["method"],
        passkey: item.passkeyId === null ? null : { id: text(item.passkeyId), user: text(item.passkeyUser),
          key: text(item.passkeyKey), algorithm: number(item.passkeyAlgorithm), counter: number(item.passkeyCounter),
          eligible: flag(item.passkeyEligible), backedUp: flag(item.passkeyBackedUp) },
        enrolledAt: number(item.enrolledAt), connectedAt: maybe(item.connectedAt), usedAt: maybe(item.usedAt),
        provenAt: number(item.provenAt), tries: number(item.tries), epoch: number(item.epoch), seal: text(item.seal),
        state: item.state as Browser["state"], removedAt: maybe(item.removedAt)
      }))
    };
  }

  // Writes everything in one transaction, or throws and keeps nothing. from is the epoch that
  // the caller last knew to be stored. When another one stands there, or a number would go
  // down, nothing is written and the answer is false. The new epoch may stand there already,
  // because a commit can work and still report an error.
  save({ self, browsers }: Stored, from: number, events: readonly Entry[] = []): boolean {
    // Outside the try. When this fails there is nothing of ours to roll back.
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const { addresses, password } = self;
      const { changes } = this.run(`UPDATE dash_remote_self SET mode=?, epoch=?, lastEpoch=?, keySet=?, lastKeySet=?,
        page=?, relayAddress=?, way=?, passwordNumber=?, passwordSalt=?, passwordCost=?, passwordCheck=?, lastPassword=?, leftovers=?
        WHERE epoch IN (?, ?) AND lastEpoch <= ? AND lastKeySet <= ? AND lastPassword <= ?`,
        self.mode, self.epoch, self.lastEpoch, self.keySet, self.lastKeySet,
        addresses?.page ?? null, addresses?.relayAddress ?? null, addresses?.way ?? null,
        password?.number ?? null, password?.salt ?? null, password?.cost ?? null, password?.check ?? null,
        self.lastPassword, self.leftovers.join(" "),
        from, self.epoch, self.lastEpoch, self.lastKeySet, self.lastPassword);
      if (Number(changes) === 1) {
        this.run("DELETE FROM dash_remote_browsers");
        for (const item of browsers) {
          const { passkey } = item;
          this.run("INSERT INTO dash_remote_browsers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            item.id, item.name, item.key, item.method,
            passkey?.id ?? null, passkey?.user ?? null, passkey?.key ?? null, passkey?.algorithm ?? null,
            passkey?.counter ?? null, passkey ? Number(passkey.eligible) : null, passkey ? Number(passkey.backedUp) : null,
            item.enrolledAt, item.connectedAt, item.usedAt, item.provenAt, item.tries, item.epoch, item.seal,
            item.state, item.removedAt);
        }
        const at = this.clock();
        for (const { event, browser } of events) {
          this.run("INSERT INTO dash_remote_log(at, event, browser) VALUES(?,?,?)", at, event, browser);
        }
        this.run("DELETE FROM dash_remote_log WHERE sequence <= (SELECT MAX(sequence) FROM dash_remote_log) - ?", keptEvents);
      }
      this.db.exec("COMMIT");
      return Number(changes) === 1;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // SQLite may have rolled back by itself, for example on a full disk.
      }
      throw error;
    }
  }

  log() {
    return this.db.prepare("SELECT at, event, browser FROM dash_remote_log ORDER BY sequence").all()
      .map(({ at, event, browser }) => ({ at, event, browser }) as Entry & { at: number });
  }

  private run(sql: string, ...values: SQLInputValue[]) {
    return this.db.prepare(sql).run(...values);
  }
}
