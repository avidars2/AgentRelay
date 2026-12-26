// The only file that opens, resolves or lists a path of the operator (M1). It runs in a
// child process, see child.ts, because a call here can hang for ever. It writes nothing.
// Every doubt ends in a refusal.
//
// The order for a file that is sent:
//   1. the text of the path, before any call to the system
//   2. the closed places, by text
//   3. what the path leads to, step by step and then as the disk writes it, and 1 and 2 again
//   4. the folder that has to hold it
//   5. opening what was found, never what was given, so that no link can come in between
//   6. the open file: plain, on the right drive, with one name, and the one that was decided
//   7. reading from this open file only, and looking at it again at the end
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readlinkSync, readSync, readdirSync, realpathSync, statSync, type BigIntStats } from "node:fs";
import { basename, dirname, join, parse } from "node:path";
import { transferLimits, type NameParts, type TransferRefusal, type TransferRefusalCode } from "../../../dashboard/src/shared/transfer.js";
import { byParts, refusal, samePrint, type DecidedFile, type Fingerprint, type Listed, type Seen, type SeenRow, type SentFile, type Survey } from "./contract.js";
import { badName, leftOut, sameName } from "./names.js";
import { badPath, hidden, holds, isClosed, partsOf, tooWide, type Places } from "./places.js";
import { inName, secretCheck } from "./secrets.js";

// mounts: on macOS the tops of the drives that are part of this computer.
export type DiskRules = { places: Places; mounts: string[] };
// Only for tests: what happens between two steps, and what a look at a file shows.
export type Hooks = { beforeOpen?: () => void; afterOpen?: () => void; stat?: (stats: BigIntStats, path: string | null) => BigIntStats };
export type Piece = { ok: true; piece: Buffer } | { ok: true; end: SentFile };
export type Disk = ReturnType<typeof openDisk>;

// O_NOFOLLOW_ANY of macOS: no link anywhere in the path. O_NOFOLLOW looks at the last part
// only. Node has no name for it and hands the number on.
export const noLinkAnywhere = 0x20000000;
// Whether this flag refuses a link in the middle of a path here. /etc is a link on each Mac.
// Both files are only opened, and nothing is read or written.
export function provesNoLinks(flag: number): boolean {
  const opens = (path: string) => { closeSync(openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | flag)); return true; };
  try {
    if (!lstatSync("/etc").isSymbolicLink() || !opens("/private/etc/hosts")) return false;
  } catch { return false; }
  try { return !opens("/etc/hosts"); } catch (error) { return (error as NodeJS.ErrnoException).code === "ELOOP"; }
}

const codes: Record<string, TransferRefusalCode> = { ENOENT: "missing", ENOTDIR: "missing", ETIMEDOUT: "away", EDEADLK: "away" };
const codeOf = (error: unknown): TransferRefusalCode => codes[(error as NodeJS.ErrnoException).code ?? ""] ?? "unreadable";
const number = ({ dev, ino }: BigIntStats) => `${dev}:${ino}`;
const printOf = (stats: BigIntStats): Fingerprint =>
  ({ device: stats.dev, file: stats.ino, size: stats.size, modified: stats.mtimeNs, changed: stats.ctimeNs });
// As the disk writes it. The form without native keeps what was given.
const real = (path: string) => realpathSync.native(path);
const attempt = <T>(what: () => T): T | undefined => { try { return what(); } catch { return undefined; } };

export function openDisk({ places, mounts }: DiskRules, hooks: Hooks = {}) {
  const { system } = places, windows = system === "win32";
  if (system !== process.platform) throw new Error("The rules of another system");
  const look = (path: string) => { const stats = lstatSync(path, { bigint: true }); return hooks.stat?.(stats, path) ?? stats; };
  const lookAt = (file: number) => { const stats = fstatSync(file, { bigint: true }); return hooks.stat?.(stats, null) ?? stats; };
  const guard = system !== "darwin" || provesNoLinks(noLinkAnywhere);

  // The closed places once more as the disk writes them, and by the numbers of their
  // folders. The numbers hold for each way to a folder, also for a link that leads out of
  // the home folder, such as a .ssh that is kept somewhere else.
  const follow = (path: string) => attempt(() => statSync(path, { bigint: true }));
  const forms = (paths: string[]) => [...new Set(paths.flatMap(path => [path, attempt(() => real(path)) ?? path]))];
  const numbers = (paths: string[]) => new Set(paths.flatMap(path => { const stats = follow(path); return stats ? [number(stats)] : []; }));
  const inside = (folder: string) => attempt(() => readdirSync(folder)) ?? [];
  const wide = { homes: forms(places.homes), closed: forms(places.closed) };
  const all = forms([places.home]).map(home => ({ system, home, ...wide }));
  const homeNumbers = numbers([places.home]), homesNumbers = numbers(places.homes);
  const closedNumbers = numbers([...places.closed, ...inside(places.home).filter(hidden).map(name => join(places.home, name))]);
  const drives = new Set(mounts.flatMap(mount => { const stats = follow(mount); return stats ? [stats.dev] : []; }));

  const closedText = (path: string) => all.some(one => isClosed(path, one));
  // above: the number of the folder that holds it.
  const closedNumber = (above: string | null, name: string, here: string) => closedNumbers.has(here) ||
    above !== null && (homeNumbers.has(above) && hidden(name) || homesNumbers.has(above) && !homeNumbers.has(here));
  const elsewhere = (stats: BigIntStats) => system === "darwin" && !drives.has(stats.dev);

  // Where a path leads, one step at a time. It stops at the first closed place, by its text
  // before the disk is asked, so the answer is the same whether something is there. On
  // Windows it also stops before a link to a network path is followed.
  function trail(given: string): TransferRefusalCode | null {
    let at = parse(given).root, above: string | null = null, links = 0;
    const parts = (path: string) => path.split(windows ? /[\\/]/ : "/").filter(Boolean);
    const todo = parts(given.slice(at.length));
    while (todo.length) {
      const name = todo.shift()!;
      if (name === ".") continue;
      if (name === "..") {
        at = dirname(at);
        above = number(look(at));
        continue;
      }
      const next = join(at, name), back = todo.indexOf("..");
      if (closedText(join(next, ...back < 0 ? todo : todo.slice(0, back)))) return "closed";
      if (badPath(next, system)) return "path";
      const stats = look(next), here = number(stats);
      if (closedNumber(above, name, here)) return "closed";
      if (!stats.isSymbolicLink()) { at = next; above = here; continue; }
      if (++links > 40) return "unreadable";
      const target = readlinkSync(next), { root } = parse(target);
      if (windows && root && !/^[a-z]:[\\/]$/i.test(root)) return "not_local";
      if (root) { at = root; above = null; }
      todo.unshift(...parts(target.slice(root.length)));
    }
    return null;
  }
  // Each folder of a real path and the path itself. Null when a link is in it after all.
  function steps(path: string): BigIntStats[] | null {
    const [root, ...names] = partsOf(path, system), seen: BigIntStats[] = [];
    let at = windows ? root + "\\" : root!;
    for (const name of [null, ...names]) {
      if (name !== null) at = join(at, name);
      const stats = look(at);
      if (stats.isSymbolicLink()) return null;
      seen.push(stats);
    }
    return seen;
  }
  function closedSteps(path: string, seen: BigIntStats[]) {
    const names = partsOf(path, system);
    return seen.some((stats, at) => closedNumber(at ? number(seen[at - 1]!) : null, names[at]!, number(stats)));
  }
  // Steps 1 to 3 for a path that is known to be real.
  function found(path: string): BigIntStats[] | TransferRefusalCode {
    if (badPath(path, system)) return windows && /^[\\/]{2}/.test(path) ? "not_local" : "path";
    if (closedText(path)) return "closed";
    const seen = steps(path);
    if (!seen) return "changed";
    return closedSteps(path, seen) ? "closed" : elsewhere(seen.at(-1)!) ? "not_local" : seen;
  }

  // The facts about one path. It opens nothing, because the operator may not have said yes yet.
  function see(given: string): Seen | TransferRefusal {
    if (!guard) return refusal("no_guard");
    if (badPath(given, system)) return refusal("path");
    if (closedText(given)) return refusal("closed");
    try {
      const stop = trail(given);
      if (stop) return refusal(stop);
      const path = real(given), seen = found(path);
      if (typeof seen === "string") return refusal(seen);
      const stats = seen.at(-1)!, kind = stats.isFile() ? "file" : stats.isDirectory() ? "folder" : null;
      if (!kind) return refusal("not_plain");
      return { ok: true, given, real: path, kind, print: printOf(stats), names: Number(stats.nlink),
        volume: seen.length < 2 || seen.at(-2)!.dev !== stats.dev };
    } catch (error) { return refusal(codeOf(error)); }
  }

  // The names, sizes and times in a folder. It opens no file. A folder is sent whole or not
  // at all, so each thing that cannot be sent refuses all of it.
  function list(folder: string, secrets: boolean): Listed | TransferRefusal {
    const top = see(folder);
    if (!top.ok) return top;
    if (top.kind !== "folder") return refusal("kind");
    if (top.real !== folder) return refusal("changed");
    if (all.some(one => tooWide(folder, one, top.volume))) return refusal("closed");
    const rows: SeenRow[] = [], problems: { code: TransferRefusalCode; parts: NameParts; secrets: string[] }[] = [];
    const todo: { path: string; parts: NameParts }[] = [{ path: folder, parts: [] }];
    let bytes = 0n, count = 0, left = 0;
    const problem = (code: TransferRefusalCode, parts: NameParts, kinds: string[] = []) => { problems.push({ code, parts, secrets: kinds }); };
    try {
      for (let here = todo.pop(); here; here = todo.pop()) {
        const before = look(here.path), open = opendirSync(here.path);
        try {
          for (let entry = open.readSync(); entry; entry = open.readSync()) {
            if (++count > transferLimits.entries) return refusal("too_many");
            const path = join(here.path, entry.name), parts = [...here.parts, entry.name];
            if (closedText(path)) return refusal("closed");
            const stats = look(path), mark = number(stats);
            if (closedNumber(number(before), entry.name, mark) || homeNumbers.has(mark) || homesNumbers.has(mark)) return refusal("closed");
            if (stats.isSymbolicLink()) problem("link", parts);
            else if (stats.isFile() && leftOut(entry.name)) left++;
            else if (!stats.isFile() && !stats.isDirectory()) problem("not_plain", parts);
            else if (stats.dev !== top.print.device) problem("other_device", parts);
            else if (badName(parts) || badPath(path, system)) problem("name", parts);
            else if (stats.isDirectory()) {
              rows.push({ kind: "folder", parts });
              todo.push({ path, parts });
            } else if (stats.nlink !== 1n) problem("second_name", parts);
            else {
              const kinds = secrets ? inName(entry.name) : [];
              if (kinds.length) problem("secret", parts, kinds);
              rows.push({ kind: "file", parts, print: printOf(stats) });
              bytes += stats.size;
            }
          }
        } finally { open.closeSync(); }
        // A folder that was put in the place of this one, or that got another file meanwhile.
        if (real(here.path) !== here.path || !samePrint(printOf(before), printOf(look(here.path)))) return refusal("changed");
      }
    } catch (error) {
      const code = codeOf(error);
      return refusal(code === "missing" ? "changed" : code);
    }
    const [first] = problems;
    if (first) {
      const same = problems.filter(({ code }) => code === first.code).slice(0, 5);
      return refusal(first.code, { names: same.map(({ parts }) => parts), ...first.code === "secret" && { secrets: [...new Set(same.flatMap(({ secrets }) => secrets))] } });
    }
    rows.sort(byParts);
    const twice = sameName(rows);
    return twice ? refusal("same_name", { names: twice }) : { ok: true, real: folder, rows, bytes, leftOut: left };
  }

  // A short look at a folder that may be approved. It opens no file, follows no link, goes into
  // no closed place and not onto another drive. It ends early instead of refusing.
  function survey(given: string, time: number, most: number = transferLimits.entries): Survey | TransferRefusal {
    const top = see(given), end = Date.now() + time;
    if (!top.ok) return top;
    if (top.kind !== "folder") return refusal("kind");
    if (all.some(one => tooWide(top.real, one, top.volume))) return refusal("closed");
    const found: Survey = { ok: true, real: top.real, volume: top.volume, files: 0, bytes: 0n, whole: true, closed: [], moreClosed: 0 };
    const todo: { path: string; parts: NameParts; number: string }[] = [{ path: top.real, parts: [], number: `${top.print.device}:${top.print.file}` }];
    let count = 0;
    for (let here = todo.pop(); here; here = todo.pop()) {
      const folder = here;
      try {
        const open = opendirSync(folder.path);
        try {
          for (let entry = open.readSync(); entry; entry = open.readSync()) {
            if (++count > most || Date.now() > end) return { ...found, whole: false };
            const path = join(folder.path, entry.name), parts = [...folder.parts, entry.name], byText = closedText(path);
            const stats = byText ? null : look(path), mark = stats && number(stats);
            if (!stats || closedNumber(folder.number, entry.name, mark!) || homeNumbers.has(mark!) || homesNumbers.has(mark!)) {
              if (found.closed.length < 20) found.closed.push(parts); else found.moreClosed++;
            } else if (stats.isDirectory() && stats.dev === top.print.device) todo.push({ path, parts, number: mark! });
            else if (stats.isFile()) { found.files++; found.bytes += stats.size; }
          }
        } finally { open.closeSync(); }
      } catch {
        // The operator is asked about the folder itself. One that cannot be read at all is refused.
        if (!folder.parts.length) return refusal("unreadable");
        found.whole = false;
      }
    }
    return found;
  }

  let file: { handle: number; decided: DecidedFile; read: number; hash: ReturnType<typeof createHash>; check: ReturnType<typeof secretCheck> | null } | null = null;
  // One place in memory for all pieces. A piece holds until the next one is read.
  let space: Buffer | null = null;
  function close() {
    const last = file;
    file = null;
    if (last) attempt(() => closeSync(last.handle));
  }
  const failed = (code: TransferRefusalCode, more?: Parameters<typeof refusal>[1]) => { close(); return refusal(code, more); };

  // Whether the open file is the one at this path, with no link on the way. macOS has
  // promised that at the opening. Linux tells the path of an open file. On Windows a small
  // gap stays for somebody who can change the approved folder at the right moment.
  function sameWay(handle: number, path: string): boolean {
    if (system === "darwin") return true;
    if (system === "linux") return readlinkSync(`/proc/self/fd/${handle}`) === path;
    const seen = real(path) === path ? steps(path) : null;
    return !!seen && number(seen.at(-1)!) === number(lookAt(handle));
  }
  const flags = constants.O_RDONLY | (windows ? 0 : constants.O_NONBLOCK | (system === "darwin" ? noLinkAnywhere : constants.O_NOFOLLOW));

  function open(decided: DecidedFile): { ok: true } | TransferRefusal {
    close();
    if (!guard) return refusal("no_guard");
    const { real: path, within, secrets, print } = decided;
    if (badPath(path, system)) return refusal("path");
    if (closedText(path)) return refusal("closed");
    try {
      if (real(path) !== path) return refusal("changed");
      const seen = found(path);
      if (typeof seen === "string") return refusal(seen);
      let device = null;
      if (within !== null) {
        if (!holds(within, path, system) || real(within) !== within) return refusal("changed");
        device = look(within).dev;
      }
      const kinds = secrets ? inName(basename(path)) : [];
      if (kinds.length) return refusal("secret", { names: [[basename(path)]], secrets: kinds });
      hooks.beforeOpen?.();
      const handle = openSync(path, flags);
      file = { handle, decided, read: 0, hash: createHash("sha256"), check: secrets ? secretCheck() : null };
      hooks.afterOpen?.();
      const stats = lookAt(handle);
      if (!stats.isFile()) return failed("not_plain");
      if (!sameWay(handle, path)) return failed("changed");
      if (device !== null && stats.dev !== device) return failed("other_device");
      if (device !== null && stats.nlink !== 1n) return failed("second_name");
      return samePrint(printOf(stats), print) ? { ok: true } : failed("changed");
    } catch (error) {
      const code = codeOf(error);
      // It was there when the service decided. ELOOP: a link came in between.
      return failed(code === "missing" || (error as NodeJS.ErrnoException).code === "ELOOP" ? "changed" : code);
    }
  }

  // The next bytes of the open file, checked before they are handed on.
  function next(): Piece | TransferRefusal {
    if (!file) return refusal("failed");
    const { handle, decided, hash, check } = file, size = Number(decided.print.size);
    try {
      space ??= Buffer.allocUnsafe(transferLimits.piece);
      let got = 0;
      for (let more = 1; more && got < space.length; got += more) more = readSync(handle, space, got, space.length - got, null);
      if (got) {
        const piece = space.subarray(0, got), kinds = check?.(piece) ?? [];
        if (kinds.length) return failed("secret", { names: [[basename(decided.real)]], secrets: kinds });
        hash.update(piece);
        file.read += got;
        return file.read > size ? failed("changed") : { ok: true, piece };
      }
      if (file.read !== size || !samePrint(printOf(lookAt(handle)), decided.print) || !sameWay(handle, decided.real)) return failed("changed");
      const end = { bytes: file.read, sha256: hash.digest("hex") };
      close();
      return { ok: true, end };
    } catch (error) {
      const code = codeOf(error);
      return failed(code === "missing" ? "changed" : code);
    }
  }
  return { guard, see, list, survey, open, next, close };
}
