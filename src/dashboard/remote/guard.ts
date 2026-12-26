import type { DatabaseSync } from "node:sqlite";
import type { CredentialStore } from "../devices/credentials.js";
import type { Browser, Mode } from "./records.js";

// The rule for every wait. After it, and before anything is stored, begun, sent or carried
// out, look again. If something changed, do nothing, delete what was stored on the way and
// answer "changed". A revoke, a removal, five wrong passwords or "off" win over what began before.
//
// Where it applies, what is waited for, and what happens when the look fails:
//
//  1  Start and switching on: the store, to read the secrets. No link and no permit.
//  2  A start that finds the access secret missing: the store. Nothing is written, and in
//     any case only for the epoch that was read.
//  3  The first keys: the store. The new entries are deleted.
//  4  Start over: the store. The new entries are deleted, the browsers stay removed.
//  5  A changed page address waits for nothing. It makes the others here lose.
//  6  A password: its place in the line, then the hash. No sign-in. The counted try stays,
//     unless the password was right.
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
// 15  Deletions that were put off: the store. Directly before each one: is the name still
//     on the list, and is no entry of that name being made? If not, it is left alone.
// 16  A revoke or a removal, after its first turn: the store. It wins over all that
//     began before it, and not over what the operator does at the machine after it. Its
//     repeat is bound to its epoch, that of a removal to its browser.
// 17  A new name of a browser that is not in: the store, to read its pin. The old name stays.
// 18  Looking whether the rows of suspended browsers were altered: the store, to read their pins.
//     Only the log is written. What was found before stays.
//
// All of them are built in this folder.

export type Look = { mode: Mode; epoch: number; state(browser: string): Browser["state"] | undefined };
// True only while everything is as it was. No await may stand between this and what follows it.
export type Ticket = { holds(): boolean };

export class Guard {
  private service = 0;
  private readonly browsers = new Map<string, number>();
  private readonly watchers: (() => void)[] = [];

  // failed: a watcher threw. It is told so without what was thrown.
  constructor(private readonly look: () => Look, private readonly failed: () => void) {}

  // For a revoke, on, off, a return, a new password, a new page address, starting over
  // and a stop. It is not the epoch, because it must also count when the database fails.
  rise() {
    this.service++;
    this.tell();
  }

  // For a removal, five wrong passwords, another suspension or a sign-out of one browser.
  changed(browser: string) {
    this.browsers.set(browser, this.of(browser) + 1);
    this.tell();
  }

  // For whoever holds a ticket without waiting for anything. It is called in the turn of the
  // change and before the change is complete, so it only makes a note to look. What it throws
  // stops nothing, because a revoke and every other end begin with this call.
  watch(run: () => void) {
    this.watchers.push(run);
  }
  private tell() {
    for (const run of this.watchers) try { run(); } catch { this.failed(); }
  }

  private of(browser: string) {
    return this.browsers.get(browser) ?? 0;
  }

  // still is a condition of the caller, such as "the channel is open". Only true counts.
  ticket(browsers: readonly string[] = [], still: () => boolean = () => true): Ticket {
    const watched = [...browsers];
    const now = () => {
      const { mode, epoch, state } = this.look();
      return JSON.stringify([this.service, mode, epoch, watched.map(id => [this.of(id), state(id) ?? null])]);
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
