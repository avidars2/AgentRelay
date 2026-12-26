// The enrolment with what it takes from a real page by itself. Everything else about it is in
// tests/ar11-enrol-page.test.ts, against the service's end of the channel.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openEnrol, type Enrol } from "./enrol";
import { checkRecord } from "./keys";
import { madeRecord, text43 } from "../../../e2e/support/remote-tab";

// Version 1, the workspace of the tag, a key and a secret that are made up.
const code = Buffer.concat([Buffer.from([1]), Buffer.alloc(32, 1), Buffer.alloc(32, 2), Buffer.alloc(32, 3)]).toString("base64url");
let sockets: string[] = [];
let enrol: Enrol | null = null;
beforeEach(() => {
  sockets = [];
  vi.stubGlobal("WebSocket", class { constructor(address: string) { sockets.push(address); } });
  vi.stubGlobal("indexedDB", { open() { throw Error("no storage"); } });
  document.head.innerHTML = `<meta name="agentrelay-relay" content="wss://agents.example.com"><meta name="agentrelay-workspace" content="${text43(1)}">`;
});
afterEach(() => {
  enrol?.close();
  enrol = null;
  document.head.innerHTML = "";
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

test("a link in the address of the page is gone as soon as the enrolment is opened, without a further entry", () => {
  history.replaceState({ old: true }, "", `/?a=1#enrol=${code}`);
  const entries = history.length;
  enrol = openEnrol();
  expect([location.pathname + location.search + location.hash, history.length, history.state]).toEqual(["/?a=1", entries, null]);
  expect(enrol.state).toEqual({ step: "link", replaces: false });
  expect(sockets).toEqual([]);
});

test("a link that is opened in this tab later is taken in the same way", async () => {
  enrol = openEnrol();
  expect(enrol.state.step).toBe("none");
  const changed = new Promise<void>(done => { enrol!.watch(done); });
  location.hash = `#enrol=${code}`;
  await changed;
  expect([location.hash, enrol.state.step]).toEqual(["", "link"]);
  // A closed one leaves the address to whoever comes next.
  enrol.close();
  location.hash = "#other";
  expect(location.hash).toBe("#other");
});

test("a page without Web Crypto or a storage says so, and a storage that fails uses no link up", async () => {
  history.replaceState(null, "", `/#enrol=${code}`);
  vi.stubGlobal("indexedDB", undefined);
  enrol = openEnrol();
  expect([enrol.state, location.hash]).toEqual([{ step: "failed", why: "too_old", maybeAdded: false }, ""]);
  vi.stubGlobal("indexedDB", { open() { throw Error("no storage"); } });
  // As on a page without https, where a browser has crypto without subtle.
  const { crypto } = globalThis;
  for (const none of [undefined, {}]) {
    vi.stubGlobal("crypto", none);
    expect(enrol.take(`${location.origin}/#enrol=${code}`)).toBe(true);
    expect(enrol.state).toEqual({ step: "failed", why: "too_old", maybeAdded: false });
  }
  vi.stubGlobal("crypto", crypto);
  expect(enrol.take(`${location.origin}/#enrol=${code}`)).toBe(true);
  enrol.begin();
  // The record cannot be read, so the page asks before it would write over one.
  await vi.waitFor(() => { expect(enrol!.state).toEqual({ step: "link", replaces: true }); });
  enrol.begin(true);
  await vi.waitFor(() => { expect(enrol!.state).toEqual({ step: "failed", why: "no_storage", maybeAdded: false }); });
  expect(sockets).toEqual([]);
});

test("the id of a browser goes through the reader of the record, and without a right one the record is unreadable", async () => {
  const id = "0123456789abcdef".repeat(2), record = await madeRecord();
  expect(checkRecord({ ...record, browser: id })?.browser).toBe(id);
  const { browser: _, ...without } = record;
  expect(checkRecord(without)).toBeNull();
  for (const browser of ["", id.toUpperCase(), id.slice(1), `${id}0`, `${id}\n`, undefined, null, 7, [id]]) expect(checkRecord({ ...record, browser }), String(browser)).toBeNull();
});

// Comments on lines of their own may speak of anything.
test("the code of the enrolment tells nothing to the console, another storage, another window or another server", () => {
  for (const file of ["enrol.ts", "enrol-link.ts", "enrol-store.ts"]) {
    const code = readFileSync(`src/live/remote/${file}`, "utf8").replace(/^\s*\/\/.*$/gm, "");
    expect(code.match(/console|localStorage|sessionStorage|cookie|BroadcastChannel|postMessage|serviceWorker|\bfetch\b|XMLHttpRequest|sendBeacon|pushState|"pkcs8"|"jwk"|wasClean|CloseEvent/g), file).toBeNull();
    expect(code.match(/exportKey\([^)]*\)/g) ?? []).toEqual(file === "enrol.ts" ? ['exportKey("raw", pair.publicKey)'] : []);
  }
});
