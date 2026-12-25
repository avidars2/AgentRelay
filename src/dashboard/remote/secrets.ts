import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { CredentialFailure, type CredentialStore } from "../devices/credentials.js";
import type { Browser } from "./records.js";

export const newSecret = () => randomBytes(32).toString("hex");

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
  #line: Promise<unknown> = Promise.resolve();

  constructor(store: CredentialStore) {
    this.#store = store;
  }

  #next<T>(call: () => Promise<T>): Promise<T> {
    const job = this.#line.then(call);
    this.#line = job.catch(() => {});
    return job;
  }

  available() {
    return this.#store.capability().available;
  }

  // "Missing" is an answer of the store. "Locked" is none, and nothing may be concluded from it.
  async read(name: string): Promise<Read> {
    try {
      const secret = await this.#next(() => this.#store.get(name));
      return secret === null ? { secret, why: "missing" } : { secret };
    } catch (error) {
      return { secret: null, why: error instanceof CredentialFailure && error.damaged ? "damaged" : "locked" };
    }
  }

  // After false the entry may exist all the same. The caller deletes it.
  write(name: string, secret: string): Promise<boolean> {
    return this.#next(() => this.#store.set(name, secret)).then(() => true, () => false);
  }

  delete(name: string): Promise<boolean> {
    return this.#next(() => this.#store.delete(name)).then(() => true, () => false);
  }

  // Resolves when every call made so far has ended.
  async settled(): Promise<void> {
    await this.#line;
  }
}

const bytes = (secret: string) => {
  if (!/^[a-f0-9]{64}$/.test(secret)) throw Error("Invalid secret");
  return Buffer.from(secret, "hex");
};
const derive = (secret: Buffer, label: string) => Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), label, 32));

// What a browser shows the relay to be let through. It comes from the pin alone, so nothing
// that the relay sees is near the key of the seal.
export const knockOf = (pin: string) => derive(bytes(pin), "knock").toString("hex");

type Sealed = Omit<Browser, "seal">;

// Version, then each field with its length in front. Without the lengths two different rows
// could give the same bytes. Name, last connection, last use, counter, backup state, tries
// and state are left out on purpose: they change without the operator.
export function sealInput(page: string, browser: Sealed): Buffer {
  const { passkey } = browser;
  const fields = [page, browser.id, browser.key, browser.method, String(browser.epoch), String(browser.provenAt),
    ...passkey ? [passkey.id, passkey.user, passkey.key, String(passkey.algorithm), passkey.eligible ? "1" : "0"]
      : ["", "", "", "", ""]];
  return Buffer.concat([Buffer.from([1]), ...fields.flatMap(field => {
    const text = Buffer.from(field, "utf8");
    const length = Buffer.alloc(4);
    length.writeUInt32BE(text.length);
    return [length, text];
  })]);
}

// Ties a row to the pin of its browser and to the access secret of the epoch. So a changed
// or an old row can take trust away and never add it.
export function sealOf(pin: string, access: string, page: string, browser: Sealed): string {
  const key = derive(Buffer.concat([bytes(pin), bytes(access)]), "seal");
  return createHmac("sha256", key).update(sealInput(page, browser)).digest("hex");
}

export function sealHolds(pin: string, access: string, page: string, browser: Browser): boolean {
  const [stored, right] = [Buffer.from(browser.seal), Buffer.from(sealOf(pin, access, page, browser))];
  return stored.length === right.length && timingSafeEqual(stored, right);
}
