// Writes the record of an enrolment, which keys.ts reads. Everything is one transaction, so there
// is a whole record or none, also when the browser is closed in the middle.
import type { Timers } from "../contracts/ends.js";
import { readMs, recordPlace, type StoredRecord } from "./keys.js";

// What the record has beside the fields that keys.ts needs. credential is the id of the passkey.
export type EnrolledRecord = StoredRecord & { browser: string; method: "passkey" | "password"; credential: string | null };

// True only when the browser has said that all of it is written. Never fails, and tells no cause.
function change(storage: IDBFactory, timers: Timers, work: (store: IDBObjectStore) => void): Promise<boolean> {
  return new Promise(resolve => {
    let running: IDBTransaction | null = null;
    let done = false;
    function answer(good: boolean) {
      if (done) return;
      done = true;
      timers.clear(limit);
      resolve(good);
    }
    const limit = timers.set(() => {
      // One that cannot be stopped any more says by itself how it ended. Until then nobody knows.
      try { running?.abort(); } catch { return; }
      answer(false);
    }, readMs);
    try {
      const opening = storage.open(recordPlace.database);
      opening.onupgradeneeded = () => { opening.result.createObjectStore(recordPlace.store); };
      opening.onerror = () => answer(false);
      opening.onsuccess = () => {
        const database = opening.result;
        // Too late: it was told that nothing is written.
        if (done) return database.close();
        try {
          running = database.transaction(recordPlace.store, "readwrite", { durability: "strict" });
          running.oncomplete = () => answer(true);
          running.onabort = () => answer(false);
          work(running.objectStore(recordPlace.store));
        } catch {
          try { running?.abort(); } catch { /* it is over */ }
          answer(false);
        }
        // It waits for the transaction.
        database.close();
      };
    } catch { answer(false); }
  });
}

// Whether this browser can keep such a key, before a link is used up. Nothing stays: the key is
// written and taken away in one transaction, in a place that no reader looks at.
export const tryStorage = (storage: IDBFactory, timers: Timers, key: CryptoKey) => change(storage, timers, store => {
  store.put(key, "trial");
  store.delete("trial");
});
// Without replace a record that is there stays, and nothing is written.
export const writeRecord = (storage: IDBFactory, timers: Timers, record: EnrolledRecord, replace: boolean) =>
  change(storage, timers, store => { replace ? store.put(record, recordPlace.key) : store.add(record, recordPlace.key); });
