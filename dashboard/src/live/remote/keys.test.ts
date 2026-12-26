// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { bytesOf, checkRecord, readMs, readRecord, recordPlace, type StoredRecord } from "./keys";
import { browserId, knock, madeRecord, text43, twoClocks, workspace } from "../../../e2e/support/remote-tab";

type Request = { result?: unknown; transaction?: { abort(): void }; onupgradeneeded?(): void; onsuccess?(): void; onerror?(): void };
// As much of IndexedDB as reading needs. It writes down what was asked of it.
function storage(kept: unknown, how: "there" | "no database" | "no store" | "error" | "read error" | "silent" | "throws" = "there", late?: Promise<void>) {
  const log: string[] = [];
  const later = (run: () => void) => { setImmediate(run); };
  const factory = { open(name: string, ...more: unknown[]) {
    log.push(`open ${name}${more.length ? " with a version" : ""}`);
    if (how === "throws") throw Error(`SECRET ${name}`);
    const opening: Request = { transaction: { abort() { log.push("abort"); } } };
    const database = {
      objectStoreNames: { contains: (store: string) => how !== "no store" && store === recordPlace.store },
      close() { log.push("close"); },
      transaction(store: string, mode: string) {
        log.push(`${mode} ${store}`);
        return { objectStore: () => ({ get(key: string) {
          log.push(`get ${key}`);
          const reading: Request = { result: kept };
          later(() => how === "read error" ? reading.onerror!() : reading.onsuccess!());
          return reading;
        } }) };
      }
    };
    later(async () => {
      await late;
      if (how === "silent") return;
      if (how === "no database") opening.onupgradeneeded!();
      if (how === "no database" || how === "error") return opening.onerror!();
      opening.result = database;
      opening.onsuccess!();
    });
    return opening;
  } } as unknown as IDBFactory;
  return { factory, log };
}
const real = { set: (run: () => void, ms: number) => setTimeout(run, ms), clear: (handle: unknown) => clearTimeout(handle as number) };

test("the record is read as #49 stores it, only read, and the database is closed again", async () => {
  const stored = await madeRecord();
  const { factory, log } = storage({ ...stored, name: "Phone", epoch: 3 });
  const found = await readRecord(factory, real);
  expect(found).toEqual({ keys: { privateKey: stored.privateKey, publicKey: stored.publicKey }, servicePublic: stored.servicePublic, workspace, knock, browser: browserId });
  expect(log).toEqual(["open agentrelay-remote", "readonly browser", "get this", "close"]);
});

test("no database, no store and no record all mean that this browser is not enrolled, and none is made", async () => {
  const missing = storage(undefined, "no database");
  expect(await readRecord(missing.factory, real)).toBe("none");
  // The upgrade is taken back, so no empty database stays behind.
  expect(missing.log).toEqual(["open agentrelay-remote", "abort"]);
  for (const how of ["no store", "there"] as const) {
    const { factory, log } = storage(undefined, how);
    expect(await readRecord(factory, real)).toBe("none");
    expect(log.at(-1)).toBe("close");
  }
});

test("a storage that fails or does not answer is told apart from a browser without a record", async () => {
  for (const how of ["error", "read error", "throws"] as const) {
    expect(await readRecord(storage(await madeRecord(), how).factory, real), how).toBe("unreadable");
  }
  const time = twoClocks();
  const reading = readRecord(storage(await madeRecord(), "silent").factory, time.timers);
  expect(time.next(5_000 + readMs - 1)).toBeNull();
  time.next(5_000 + readMs)!();
  expect(await reading).toBe("unreadable");
  // An answer after that is not read, and the database does not stay open.
  let answer = () => {};
  const slow = storage(await madeRecord(), "there", new Promise(done => { answer = done; }));
  const again = readRecord(slow.factory, time.timers);
  time.next(5_000 + 2 * readMs)!();
  answer();
  expect(await again).toBe("unreadable");
  await new Promise(done => { setImmediate(done); });
  expect(slow.log).toEqual(["open agentrelay-remote", "close"]);
});

test("only a right record is taken", async () => {
  const good = await madeRecord();
  expect(checkRecord(good)).not.toBeNull();
  const open = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]) as CryptoKeyPair;
  const other = await crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveKey"]) as CryptoKeyPair;
  const ecdh = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]) as CryptoKeyPair;
  const wrong: [string, Partial<Record<keyof StoredRecord, unknown>>][] = [
    ["a key that can be exported", { privateKey: open.privateKey }], ["a public key in its place", { privateKey: open.publicKey }],
    ["a key for another use", { privateKey: other.privateKey }], ["another kind of key", { privateKey: ecdh.privateKey }],
    ["bytes for a key", { privateKey: new Uint8Array(32) }], ["31 bytes", { publicKey: new Uint8Array(31) }],
    ["a list", { servicePublic: Array(32).fill(1) }], ["33 bytes", { servicePublic: new Uint8Array(33) }],
    ["a short id", { workspace: workspace.slice(1) }], ["another spelling", { knock: `${"A".repeat(42)}B` }],
    ["the id as its knock", { knock: workspace }], ["no knock", { knock: undefined }]
  ];
  for (const [what, change] of wrong) expect(checkRecord({ ...good, ...change }), what).toBeNull();
  for (const value of [null, 1, "text", []]) expect(checkRecord(value)).toBeNull();
  expect(await readRecord(storage({ ...good, knock: "" }).factory, real)).toBe("unreadable");
});

test("base64url has one right spelling of 32 bytes", () => {
  expect(bytesOf(text43(255))).toEqual(new Uint8Array(32).fill(255));
  for (const text of ["", `${text43(1)}=`, text43(1).slice(1), `${text43(1)}A`, ` ${text43(1).slice(1)}`, `${"A".repeat(42)}+`, `${"A".repeat(42)}B`, 7, null]) {
    expect(bytesOf(text)).toBeNull();
  }
});

test("the private key of a record cannot be exported", async () => {
  const record = checkRecord(await madeRecord())!;
  for (const format of ["pkcs8", "jwk", "raw"] as const) {
    await expect(crypto.subtle.exportKey(format as "jwk", record.keys.privateKey), format).rejects.toThrow();
  }
});

// What these two files may not do at all. Comments on lines of their own may speak of anything.
test("no code of this step makes, imports or exports a key, writes a storage, or tells another window or the console", () => {
  for (const file of ["keys.ts", "source.ts"]) {
    const code = readFileSync(`src/live/remote/${file}`, "utf8").replace(/^\s*\/\/.*$/gm, "");
    expect(code.match(/generateKey|exportKey|importKey|wrapKey|deriveBits\(|\.put\(|\.add\(recordPlace|createObjectStore|deleteDatabase|readwrite|BroadcastChannel|postMessage|localStorage|sessionStorage|cookie|console|location|history\.|onmessage\b(?!:|\s*=)|"message"|hashchange|serviceWorker|SharedWorker|\bfetch\b|XMLHttpRequest|wasClean|CloseEvent|addEventListener\("close"/g), file)
      .toBeNull();
    // Its handler takes nothing, so no code of a close can be looked at.
    for (const line of code.split("\n").filter(text => text.includes("onclose"))) {
      expect(line.trim()).toMatch(/^(onclose: \(\(event: never\) => void\) \| null;|socket\.onclose = \(\) => \{|socket\.onopen = socket\.onmessage = socket\.onclose = null;)$/);
    }
  }
});
