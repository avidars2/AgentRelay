// A made-up computer for the received folder. It lies in a new folder below ignored/ of this
// checkout, never in a real home, a real Downloads folder or a temporary folder of the system.
// The checkout is a project, so the look for one ends at ignored/.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { TransferRow } from "../dashboard/src/shared/transfer.js";
import { openReceived, type ReceivedHooks } from "../src/dashboard/transfer/disk.js";
import type { Places, System } from "../src/dashboard/transfer/places.js";
import { createReceived, type Offer, type ReceivedOptions, type Source } from "../src/dashboard/transfer/received.js";

export const system = process.platform as System;
export const mac = system === "darwin";
export const top = resolve(dirname(fileURLToPath(import.meta.url)), "../../ignored");
export const nobody = { approved: [], chats: [] };

export function receiver(t: Pick<TestContext, "after">) {
  mkdirSync(top, { recursive: true });
  const root = realpathSync.native(mkdtempSync(join(top, "ar7-received-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const at = (...parts: string[]) => join(root, ...parts), home = at("users", "me"), downloads = join(home, "Downloads"), place = join(downloads, "AgentRelay");
  const put = (path: string, content: string | Buffer = "some text") => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return path;
  };
  for (const folder of [downloads, join(home, "Library"), at("users", "other"), at("data"), at("checkout", "src"), join(home, "work", "game")]) mkdirSync(folder, { recursive: true });
  const places: Places = { system, home, homes: [at("users")], closed: [join(home, "Library"), at("data"), at("checkout")] };
  const disk = (hooks: ReceivedHooks = {}) => openReceived({ places, mounts: ["/"] }, { top, ...hooks });
  return { root, at, home, downloads, place, put, places, disk };
}

export const offer = (rows: TransferRow[], more: Partial<Offer> = {}): Offer =>
  ({ machine: "studio", transfer: crypto.randomUUID(), kind: "file", first: rows[0]?.parts[0] ?? "Rock", rows, ...more });
export const file = (bytes: number, ...parts: string[]): TransferRow => ({ kind: "file", parts, bytes });
export const folder = (...parts: string[]): TransferRow => ({ kind: "folder", parts });
// The stand-in for the other computer: each file is its own name again and again, to the announced size.
export const content = (parts: string[], bytes: number) => Buffer.alloc(bytes, parts.join("/"));
export const honest: Source = async function* ({ parts, bytes }) { if (bytes) yield content(parts, bytes); };

// The whole service side with real child processes. db can be handed on, like a start of the service on the same store.
export function service(t: Pick<TestContext, "after">, more: Partial<ReceivedOptions> = {}, made = receiver(t)) {
  const db = more.db ?? new DatabaseSync(":memory:");
  const time = { now: 1_800_000_000_000 };
  const options: ReceivedOptions = { db, places: made.places, nearby: () => nobody, clock: () => time.now, program: new URL("./ar7-received-child.js", import.meta.url), ...more };
  return { ...made, db, time, received: createReceived(options), again: (other: Partial<ReceivedOptions> = {}) => createReceived({ ...options, ...other }) };
}
export async function ready(t: Pick<TestContext, "after">, more: Partial<ReceivedOptions> = {}) {
  const made = service(t, more), chosen = await made.received.choose(made.place);
  if (!chosen.ok) throw new Error(chosen.words);
  return made;
}
export const code = (answer: { ok: boolean; code?: string }) => answer.ok ? "ok" : answer.code;
export function need<T extends { ok: boolean }>(answer: T): Extract<T, { ok: true }> {
  if (!answer.ok) throw new Error(JSON.stringify(answer));
  return answer as Extract<T, { ok: true }>;
}
