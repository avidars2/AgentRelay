// A small made-up computer in a temporary folder: a home, the home of somebody else, and
// folders that are closed. Usual temporary folders are closed on a real one, so the places
// are handed over. Nothing outside this folder is written, and nothing in a real home is read.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { TestContext } from "node:test";
import type { DecidedFile, Seen } from "../src/dashboard/transfer/contract.js";
import { openDisk, type Disk, type Hooks } from "../src/dashboard/transfer/disk.js";
import { keyPlaces, type Places, type System } from "../src/dashboard/transfer/places.js";
import { disposable } from "./helpers.js";

export const system = process.platform as System;
export const mac = system === "darwin";
// Made up, and put together here so that no file holds anything that looks real.
const letters = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcd";
export const madeUpToken = "gh" + `p_${letters}`;
export const tokenKind = "a GitHub token";

// A new folder of this test alone below the checkout, in the part that Git leaves out.
export function ownFolder(t: Pick<TestContext, "after">) {
  mkdirSync("ignored", { recursive: true });
  const folder = realpathSync.native(mkdtempSync(resolve("ignored", "ar7-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
export function computer(t: Pick<TestContext, "after">, root = disposable(t)) {
  const users = join(root, "users"), home = join(users, "me");
  const at = (...parts: string[]) => join(root, ...parts);
  const put = (path: string, content: string | Buffer = "some text") => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
    return join(root, path);
  };
  put("users/me/work/game/rock.txt", "a rock");
  put("users/me/work/game-keys/rock.txt", "another rock");
  put("users/me/.ssh/id_made_up", "closed");
  put("users/other/notes.txt", "closed");
  put("data/relay.txt", "closed");
  put("checkout/src/main.txt", "closed");
  const places: Places = { system, home, homes: [users], closed: [join(home, "Library"), at("data"), at("checkout")], keys: keyPlaces(system, home, { claude: [], codex: [at("codex")], gemini: [] }, [at("data")]) };
  const disk = (hooks?: Hooks) => openDisk({ places, mounts: ["/"] }, hooks);
  return { root, home, places, at, put, disk, game: join(home, "work", "game") };
}

export function seen(disk: Disk, path: string): Seen {
  const found = disk.see(path);
  if (!found.ok) throw new Error(`${found.code}: ${path}`);
  return found;
}
export const decided = (disk: Disk, path: string, within: string | null, secrets = false): DecidedFile => {
  const { real, print } = seen(disk, path);
  return { real, print, within, secrets };
};
// Reads a decided file to its end, or to the refusal.
export function readAll(disk: Disk, file: DecidedFile, between: (piece: number) => void = () => {}) {
  const open = disk.open(file), pieces: Buffer[] = [];
  if (!open.ok) return { ...open, pieces };
  for (;;) {
    const got = disk.next();
    if (!got.ok || "end" in got) return { ...got, pieces };
    pieces.push(Buffer.from(got.piece));
    between(pieces.length);
  }
}
export const code = (answer: { ok: boolean; code?: string }) => answer.ok ? "ok" : answer.code;
export const inode = (path: string) => statSync(path, { bigint: true }).ino;
