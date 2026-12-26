// Reads what this browser keeps from its enrolment. It only reads: #49 makes the key,
// writes the record and removes it. Nothing here can make a key or export one.
import type { BrowserKeys, Bytes } from "./seal.js";
import type { Timers } from "../contracts/ends.js";

// Where the record lies, under the exact address of the page. #49 writes it there.
export const recordPlace = { database: "agentrelay-remote", store: "browser", key: "this" } as const;
// How long the storage may take. A browser can leave a request without an answer.
export const readMs = 10_000;

// What the record must have. Other fields belong to #49 and are left alone.
export type StoredRecord = {
  // An X25519 key for deriveBits that cannot be exported, and its 32 public bytes.
  privateKey: CryptoKey;
  publicKey: Uint8Array;
  // The 32 bytes of the service's public key. This is the pin.
  servicePublic: Uint8Array;
  // Both as 43 characters of base64url, as the relay gets them.
  workspace: string;
  knock: string;
  // The id by which the service knows this browser, 32 characters of hex, from its enrol_ready. No
  // secret. A passkey signs it, so without it no proof with one can be right.
  browser?: string;
};
export type BrowserRecord = { keys: BrowserKeys; servicePublic: Bytes; workspace: string; knock: string; browser?: string };
// unreadable: the storage gave an error or no answer, or the record is not a right one.
export type Found = BrowserRecord | "none" | "unreadable";

// 32 bytes in the one right spelling, else null.
export function bytesOf(text: unknown): Bytes | null {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(text)) return null;
  const plain = text.replaceAll("-", "+").replaceAll("_", "/") + "=";
  const raw = atob(plain);
  return btoa(raw) === plain ? Uint8Array.from(raw, letter => letter.charCodeAt(0)) : null;
}
const isKey = (value: unknown): value is Uint8Array => value instanceof Uint8Array && value.length === 32;

export function checkRecord(value: unknown): BrowserRecord | null {
  const { privateKey, publicKey, servicePublic, workspace, knock, browser } = Object(value) as Partial<StoredRecord>;
  if (!(privateKey instanceof CryptoKey) || privateKey.type !== "private" || privateKey.extractable ||
    privateKey.algorithm.name !== "X25519" || !privateKey.usages.includes("deriveBits")) return null;
  if (!isKey(publicKey) || !isKey(servicePublic) || !bytesOf(workspace) || !bytesOf(knock)) return null;
  if (browser !== undefined && !(typeof browser === "string" && /^[0-9a-f]{32}$/.test(browser))) return null;
  // The relay refuses such an offer.
  if (workspace === knock) return null;
  return { keys: { privateKey, publicKey: publicKey.slice() }, servicePublic: servicePublic.slice(), workspace: workspace!, knock: knock!,
    ...(browser !== undefined && { browser }) };
}

// Never fails. The cause of an error is not told, because it could name what is stored.
export function readRecord(storage: IDBFactory, timers: Timers): Promise<Found> {
  return new Promise(resolve => {
    let database: IDBDatabase | null = null;
    let done = false;
    function answer(found: Found) {
      if (done) return;
      done = true;
      timers.clear(limit);
      // An open database would hold up #49 when it writes.
      database?.close();
      resolve(found);
    }
    const limit = timers.set(() => answer("unreadable"), readMs);
    try {
      // Without a version it opens what is there.
      const opening = storage.open(recordPlace.database);
      let missing = false;
      // There was no database. Without this the browser would now make an empty one.
      opening.onupgradeneeded = () => {
        missing = true;
        opening.transaction!.abort();
      };
      opening.onerror = () => answer(missing ? "none" : "unreadable");
      opening.onsuccess = () => {
        database = opening.result;
        if (done) return database.close();
        try {
          if (!database.objectStoreNames.contains(recordPlace.store)) return answer("none");
          const reading = database.transaction(recordPlace.store, "readonly").objectStore(recordPlace.store).get(recordPlace.key);
          reading.onerror = () => answer("unreadable");
          reading.onsuccess = () => {
            if (reading.result === undefined) return answer("none");
            try { answer(checkRecord(reading.result) ?? "unreadable"); } catch { answer("unreadable"); }
          };
        } catch { answer("unreadable"); }
      };
    } catch { answer("unreadable"); }
  });
}
