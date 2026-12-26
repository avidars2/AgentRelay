import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { CredentialFailure, type CredentialStore } from "../devices/credentials.js";
import type { Browser } from "./records.js";

export const newSecret = () => randomBytes(32).toString("hex");

const form = /^[a-f0-9]{64}$/;
const machine = /^[a-f0-9]{32}$/;

// The entries of remote access in the credential store. The numbers only rise and the id of
// a browser is random, so no later entry gets the name of an earlier one. A deletion that
// was put off can therefore never hit a new entry.
export function entryNames(self: string) {
  if (!machine.test(self)) throw Error("Invalid machine id");
  const own = new RegExp(`^(remote\\.(key|room|access|pass)\\.${self}\\.[1-9][0-9]{0,15}|browser\\.${self}\\.[a-f0-9]{32})$`);
  return {
    key: (set: number) => `remote.key.${self}.${set}`,
    room: (set: number) => `remote.room.${self}.${set}`,
    // [A7] One for each epoch. A revoke deletes it, so only a return that makes a new one helps.
    access: (epoch: number) => `remote.access.${self}.${epoch}`,
    pass: (number: number) => `remote.pass.${self}.${number}`,
    pin: (browser: string) => `browser.${self}.${browser}`,
    // The database can be edited. A name from it must not reach the entry of anything else.
    ours: (name: string) => own.test(name)
  };
}
export type EntryNames = ReturnType<typeof entryNames>;

export type Read = { secret: string } | { secret: null; why: "missing" | "damaged" | "locked" };

// Every call to the store stands in this one line, so a deletion and a later write cannot
// overtake each other. Nothing else in this folder keeps the store.
export class Secrets {
  readonly #store: CredentialStore;
  readonly #ours: (name: string) => boolean;
  #line: Promise<unknown> = Promise.resolve();
  #ended = false;

  constructor(store: CredentialStore, ours: (name: string) => boolean) {
    this.#store = store;
    this.#ours = ours;
  }

  #next<T>(name: string, call: () => Promise<T>): Promise<T> {
    const job = this.#line.then(() => {
      if (this.#ended || !this.#ours(name)) throw new CredentialFailure();
      return call();
    });
    this.#line = job.catch(() => {});
    return job;
  }

  // From now on nothing in the line reaches the store. It may belong to the next run.
  end() {
    this.#ended = true;
  }

  available() {
    return this.#store.capability().available;
  }

  // "Missing" is an answer of the store. "Locked" is none, and nothing may be concluded from it.
  async read(name: string): Promise<Read> {
    try {
      const secret = await this.#next(name, () => this.#store.get(name));
      if (secret === null) return { secret, why: "missing" };
      return form.test(secret) ? { secret } : { secret: null, why: "damaged" };
    } catch (error) {
      return { secret: null, why: error instanceof CredentialFailure && error.damaged ? "damaged" : "locked" };
    }
  }

  // After false the entry may exist all the same. The caller deletes it.
  write(name: string, secret: string): Promise<boolean> {
    return this.#next(name, () => this.#store.set(name, secret)).then(() => true, () => false);
  }

  delete(name: string): Promise<boolean> {
    return this.#next(name, () => this.#store.delete(name)).then(() => true, () => false);
  }

  // Resolves when every call made so far has ended.
  async settled(): Promise<void> {
    await this.#line;
  }
}

const bytes = (secret: string) => {
  if (!form.test(secret)) throw Error("Invalid secret");
  return Buffer.from(secret, "hex");
};
const derive = (secret: Buffer, label: string) => Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), label, 32));

// What a browser shows the relay to be let through. It comes from the pin alone, so nothing
// that the relay sees is near the key of the seal.
export const knockOf = (pin: string) => derive(bytes(pin), "knock").toString("hex");

type Sealed = Omit<Browser, "seal" | "pinSeal">;

function layout(fields: string[]): Buffer {
  return Buffer.concat([Buffer.from([1]), ...fields.flatMap(field => {
    const text = Buffer.from(field, "utf8");
    const length = Buffer.alloc(4);
    length.writeUInt32BE(text.length);
    return [length, text];
  })]);
}
const passkeyOf = ({ passkey }: Sealed) => passkey
  ? [passkey.id, passkey.user, passkey.key, String(passkey.algorithm), passkey.eligible ? "1" : "0"] : ["", "", "", "", ""];
const equal = (stored: string, right: string) => {
  const [left, other] = [Buffer.from(stored), Buffer.from(right)];
  return left.length === other.length && timingSafeEqual(left, other);
};

// Version, then each field with its length in front. Without the lengths two different rows
// could give the same bytes. Last connection, last use, counter, backup state, tries and state
// are left out on purpose: they change without the operator. The name and the date of the
// enrolment are in the second seal below, and whoever checks this one checks that one too.
//
// password is the number of the password. A password browser has it as one more field, so a row
// from before a new password is worth nothing after it.
export function sealInput(page: string, browser: Sealed, password: number | null): Buffer {
  return layout([page, browser.id, browser.key, browser.method, String(browser.epoch), String(browser.provenAt),
    ...passkeyOf(browser), ...browser.method === "password" ? [String(password ?? 0)] : []]);
}

// Ties a row to the pin of its browser and to the access secret of the epoch. So a changed
// row can take trust away and never add it. The same holds for an old one after a revoke, a
// removal or a new password. An old row from before a sign-out does undo the sign-out.
export function sealOf(pin: string, access: string, page: string, browser: Sealed, password: number | null): string {
  const key = derive(Buffer.concat([bytes(pin), bytes(access)]), "seal");
  return createHmac("sha256", key).update(sealInput(page, browser, password)).digest("hex");
}

export function sealHolds(pin: string, access: string, page: string, browser: Browser, password: number | null): boolean {
  return equal(browser.seal, sealOf(pin, access, page, browser, password));
}

// The seal above ends with its epoch. This one ties what only the operator changes to the pin
// alone, so that a key which somebody put into the database after a revoke is not let back in.
// The name and the date of the enrolment are in it, because the operator chooses by them whom to
// let back in. With the number of the key set, a row from before "Start over" is not let back in
// either. It is made at the enrolment and again for a new name, and lets nobody in by itself. An
// old copy of a row from before a new name still fits, and brings the old name of that browser back.
export function pinSealOf(pin: string, page: string, keySet: number, browser: Sealed): string {
  return createHmac("sha256", derive(bytes(pin), "identity"))
    .update(layout([page, String(keySet), browser.id, browser.key, browser.method, ...passkeyOf(browser),
      browser.name, String(browser.enrolledAt)])).digest("hex");
}

export function pinSealHolds(pin: string, page: string, keySet: number, browser: Browser): boolean {
  return equal(browser.pinSeal, pinSealOf(pin, page, keySet, browser));
}
