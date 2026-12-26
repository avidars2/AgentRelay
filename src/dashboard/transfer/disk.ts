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
import { basename, join, parse } from "node:path";
import { transferLimits, type NameParts, type TransferRefusal, type TransferRefusalCode } from "../../../dashboard/src/shared/transfer.js";
import { byParts, refusal, samePrint, type DecidedFile, type Fingerprint, type Listed, type Seen, type SeenRow, type SentFile, type Survey } from "./contract.js";
import { badName, leftOut, sameName } from "./names.js";
import { badPath, hidden, holds, isClosed, isIn, partsOf, tooWide, type Places } from "./places.js";
import { inName, secretCheck } from "./secrets.js";

// mounts: on macOS the tops of the drives that are part of this computer.
export type DiskRules = { places: Places; mounts: string[] };
// Only for tests: what happens between two steps, and what a look at a file shows.
// resolved: between following a path and walking the real one. folder: before a folder is listed. entries: another limit for a list.
export type Hooks = { beforeOpen?: () => void; afterOpen?: () => void; resolved?: () => void; folder?: (path: string) => void; entries?: number; stat?: (stats: BigIntStats, path: string | null) => BigIntStats };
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

const codes: Record<string, TransferRefusalCode> = { ENOENT: "missing", ENOTDIR: "missing", ETIMEDOUT: "away", EDEADLK: "away", ESTALE: "changed" };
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
  // With the number of a link that is the home, because the way to it goes through that link.
  const linkNumber = attempt(() => number(lstatSync(places.home, { bigint: true })));
  const homeNumbers = new Set([...numbers([places.home]), ...linkNumber ? [linkNumber] : []]), homesNumbers = numbers(places.homes);
  const closedNumbers = numbers([...places.closed, ...inside(places.home).filter(hidden).map(name => join(places.home, name))]);
  const drives = new Set(mounts.flatMap(mount => { const stats = follow(mount); return stats ? [stats.dev] : []; }));

  // A home can have two forms, when a link leads to it. What lies in one of them is judged by that
  // one alone. For the other form it would lie in the home of somebody else.
  function closedText(path: string) {
    const mine = all.filter(({ home }) => isIn(path, home, system));
    return (mine.length ? mine : all).some(one => isClosed(path, one));
  }
  // above: the number of the folder that holds it.
  const closedNumber = (above: string | null, name: string, here: string) => closedNumbers.has(here) ||
    above !== null && (homeNumbers.has(above) && hidden(name) || homesNumbers.has(above) && !homeNumbers.has(here));
  const elsewhere = (stats: BigIntStats) => system === "darwin" && !drives.has(stats.dev);

  // This process stands in each folder on the way and looks at the next name from there. By a
  // whole path a folder can be another one for a moment, when somebody swaps a folder above it. From
  // inside, such a swap changes nothing. chdir() opens no file. Node keeps the answer of cwd() until the next chdir().
  const lookHere = (name: string, full: string) => { const stats = lstatSync("./" + name, { bigint: true }); return hooks.stat?.(stats, full) ?? stats; };
  const standing = () => { process.chdir("."); return process.cwd(); };
  const changed = () => Object.assign(new Error("A folder changed"), { code: "ESTALE" });
  // It was looked at a moment ago. So whatever stops the step counts as a change. The real reason would
  // tell what a link in its place leads to. A folder that is really locked says "changed" too.
  const goTo = (path: string) => { try { process.chdir(path); } catch { throw changed(); } };
  // mark: the number that the folder had when it was looked at.
  function enter(name: string, full: string, mark: string) {
    goTo("./" + name);
    if (number(lookHere("", full)) !== mark) throw changed();
  }

  const within = (folders: readonly string[], path: string) => folders.some(folder => folder === path || holds(folder, path, system));
  // Where a path leads, one step at a time. It stops at the first closed place, by its text
  // before the disk is asked, so the answer is the same whether something is there. On
  // Windows it also stops before a link to a network path is followed.
  // approved: with them, no link leads out of these folders. That is decided by the text of the way that is left,
  // before anything there is looked at, so the answer is the same whether something is there.
  function trail(given: string, approved: readonly string[] | null): { real: string; mark: string } | TransferRefusalCode {
    const leadsOut = (path: string) => approved !== null && links > 0 && !within(approved, path);
    const parts = (path: string) => path.split(windows ? /[\\/]/ : "/").filter(Boolean);
    const todo = parts(given.slice(parse(given).root.length));
    // here: the number of the folder it stands in. last: what it looked at there and did not enter.
    let at = "", here = "", last: { name: string; mark: string; folder: boolean } | null = null, links = 0;
    // A drive letter on Windows can stand for a folder. Then it is followed like a link.
    function begin(root: string): TransferRefusalCode | null {
      const top = windows ? real(root) : root, { root: drive } = parse(top);
      if (windows && !/^[a-z]:[\\/]$/i.test(drive)) return "not_local";
      at = drive;
      todo.unshift(...parts(top.slice(drive.length)));
      process.chdir(drive);
      here = number(lookHere("", drive));
      return closedNumbers.has(here) ? "closed" : null;
    }
    const stop = begin(parse(given).root);
    if (stop) return stop;
    while (todo.length) {
      const name = todo.shift()!;
      if (name === ".") continue;
      if (last && !last.folder) return "missing";
      if (last) { enter(last.name, at, last.mark); here = last.mark; last = null; }
      if (name === "..") {
        goTo("..");
        // From the system, because the folder can have been moved to another place meanwhile.
        at = standing();
        here = number(lookHere("", at));
        continue;
      }
      const next = join(at, name), back = todo.indexOf("..");
      const way = join(next, ...back < 0 ? todo : todo.slice(0, back));
      if (leadsOut(way)) return "leads_out";
      if (closedText(way)) return "closed";
      if (badPath(next, system)) return "path";
      const stats = lookHere(name, next), mark = number(stats);
      if (closedNumber(here, name, mark)) return "closed";
      if (!stats.isSymbolicLink()) { at = next; last = { name, mark, folder: stats.isDirectory() }; continue; }
      if (++links > 40) return "unreadable";
      const target = readlinkSync("./" + name), { root } = parse(target), rest = parts(target.slice(root.length)), up = rest.indexOf("..");
      // Before a drive is asked for, because that tells whether it is there.
      if (root && leadsOut(join(root, ...up < 0 ? [...rest, ...todo] : rest.slice(0, up)))) return "leads_out";
      if (windows && root && !/^[a-z]:[\\/]$/i.test(root)) return "not_local";
      todo.unshift(...rest);
      const no = root ? begin(root) : null;
      if (no) return no;
    }
    hooks.resolved?.();
    const folder = standing();
    if (!last) return leadsOut(folder) ? "leads_out" : { real: folder, mark: here };
    // As the disk writes it. Its folder has to be the one that this process stands in.
    const { name, mark } = last, path = attempt(() => real("./" + name));
    if (path === undefined || path !== join(folder, basename(path))) throw changed();
    return leadsOut(path) ? "leads_out" : { real: path, mark };
  }
  // Each folder of a real path and the path itself. Each has to be where the path says, so a
  // link on the way shows. It ends in the folder that holds the last one.
  function steps(path: string): BigIntStats[] | null {
    const [root, ...names] = partsOf(path, system), top = windows ? root + "\\" : root!;
    process.chdir(top);
    const seen = [lookHere("", top)];
    let at = top;
    for (const [index, name] of names.entries()) {
      at = join(at, name);
      const stats = lookHere(name, at);
      if (stats.isSymbolicLink()) return null;
      seen.push(stats);
      if (index === names.length - 1) break;
      process.chdir("./" + name);
      if (process.cwd() !== at || number(lookHere("", at)) !== number(stats)) return null;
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
  // approved: a path in one of these folders may not lead out of them by a link.
  function see(given: string, approved: readonly string[] = []): Seen | TransferRefusal {
    if (!guard) return refusal("no_guard");
    if (badPath(given, system)) return refusal("path");
    if (closedText(given)) return refusal("closed");
    try {
      const end = trail(given, within(approved, given) ? approved : null);
      if (typeof end === "string") return refusal(end);
      let seen: ReturnType<typeof found>;
      // It was there a moment ago. An answer that tells more would tell about another place.
      try { seen = found(end.real); } catch { return refusal("changed"); }
      if (typeof seen === "string") return refusal(seen);
      const path = end.real, stats = seen.at(-1)!;
      if (number(stats) !== end.mark) return refusal("changed");
      const kind = stats.isFile() ? "file" : stats.isDirectory() ? "folder" : null;
      if (!kind) return refusal("not_plain");
      return { ok: true, given, real: path, kind, print: printOf(stats), names: Number(stats.nlink),
        volume: seen.length < 2 || seen.at(-2)!.dev !== stats.dev };
    } catch (error) { return refusal(codeOf(error)); }
  }

  // Does something with each name in a folder while this process stands in it. mark: the number
  // that the folder had when it was found. Null: it is not that one, or it changed meanwhile.
  function standIn<T>(path: string, mark: string, each: (name: string, stats: () => BigIntStats) => T | undefined): T | null | undefined {
    hooks.folder?.(path);
    goTo(path);
    const before = lookHere("", path);
    if (process.cwd() !== path || number(before) !== mark) return null;
    const open = opendirSync(".");
    let end: T | undefined;
    try {
      for (let entry = open.readSync(); entry && end === undefined; entry = open.readSync()) {
        const { name } = entry;
        end = each(name, () => lookHere(name, join(path, name)));
      }
    } finally { open.closeSync(); }
    return samePrint(printOf(before), printOf(lookHere("", path))) && standing() === path ? end : null;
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
    const todo: { path: string; parts: NameParts; mark: string }[] = [{ path: folder, parts: [], mark: `${top.print.device}:${top.print.file}` }];
    let bytes = 0n, count = 0, left = 0;
    const problem = (code: TransferRefusalCode, parts: NameParts, kinds: string[] = []) => { problems.push({ code, parts, secrets: kinds }); };
    try {
      for (let here = todo.pop(); here; here = todo.pop()) {
        const folder = here;
        const end = standIn(folder.path, folder.mark, (name, stand): TransferRefusal | undefined => {
          if (++count > (hooks.entries ?? transferLimits.entries)) return refusal("too_many");
          const path = join(folder.path, name), parts = [...folder.parts, name];
          if (closedText(path)) return refusal("closed");
          const stats = stand(), mark = number(stats);
          if (closedNumber(folder.mark, name, mark) || homeNumbers.has(mark) || homesNumbers.has(mark)) return refusal("closed");
          if (stats.isSymbolicLink()) problem("link", parts);
          else if (stats.isFile() && leftOut(name)) left++;
          else if (!stats.isFile() && !stats.isDirectory()) problem("not_plain", parts);
          else if (stats.dev !== top.print.device) problem("other_device", parts);
          else if (badName(parts) || badPath(path, system)) problem("name", parts);
          else if (stats.isDirectory()) {
            rows.push({ kind: "folder", parts });
            todo.push({ path, parts, mark });
          } else if (stats.nlink !== 1n) problem("second_name", parts);
          else {
            const kinds = secrets ? inName(name) : [];
            if (kinds.length) problem("secret", parts, kinds);
            rows.push({ kind: "file", parts, print: printOf(stats) });
            bytes += stats.size;
          }
          return undefined;
        });
        if (end !== undefined) return end ?? refusal("changed");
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
    const found: Survey = { ok: true, real: top.real, mark: `${top.print.device}:${top.print.file}`, volume: top.volume, files: 0, bytes: 0n, whole: true, closed: [], moreClosed: 0 };
    const todo: { path: string; parts: NameParts; mark: string }[] = [{ path: top.real, parts: [], mark: `${top.print.device}:${top.print.file}` }];
    let count = 0;
    for (let here = todo.pop(); here; here = todo.pop()) {
      const folder = here, sizes: bigint[] = [], closed: NameParts[] = [], folders: typeof todo = [];
      let over: true | null | undefined, drive = false;
      try {
        over = standIn(folder.path, folder.mark, (name, stand) => {
          if (++count > most || Date.now() > end) return true;
          const path = join(folder.path, name), parts = [...folder.parts, name], stats = closedText(path) ? null : stand(), mark = stats && number(stats);
          if (!stats || closedNumber(folder.mark, name, mark!) || homeNumbers.has(mark!) || homesNumbers.has(mark!)) closed.push(parts);
          // Another drive in it is not looked at, so this was not all of the folder.
          else if (stats.isDirectory() && stats.dev !== top.print.device) drive = true;
          else if (stats.isDirectory()) folders.push({ path, parts, mark: mark! });
          else if (stats.isFile()) sizes.push(stats.size);
          return undefined;
        });
      } catch { over = null; }
      // Nothing is told from a folder that changed or cannot be read. When it is the folder itself, nothing is left to tell.
      if (over === null) {
        if (!folder.parts.length) return refusal("unreadable");
        found.whole = false;
        continue;
      }
      if (drive) found.whole = false;
      found.files += sizes.length;
      found.bytes += sizes.reduce((sum, size) => sum + size, 0n);
      const room = 20 - found.closed.length;
      found.closed.push(...closed.slice(0, room));
      found.moreClosed += Math.max(0, closed.length - room);
      if (over) return { ...found, whole: false };
      todo.push(...folders);
    }
    return found;
  }

  let file: { handle: number; decided: DecidedFile; read: number; got: number; hash: ReturnType<typeof createHash>; check: ReturnType<typeof secretCheck> | null } | null = null;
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
      const seen = attempt(() => found(path)) ?? "changed";
      if (typeof seen === "string") return refusal(seen);
      let device = null;
      if (within !== null) {
        if (!holds(within, path, system) || real(within) !== within) return refusal("changed");
        device = look(within).dev;
      }
      const kinds = secrets ? inName(basename(path)) : [];
      if (kinds.length) return refusal("secret", { names: [[basename(path)]], secrets: kinds });
      hooks.beforeOpen?.();
      // On Windows from the folder that found() stands in, because no flag there refuses a link on the way.
      const handle = openSync(windows ? "./" + basename(path) : path, flags);
      file = { handle, decided, read: 0, got: 0, hash: createHash("sha256"), check: secrets ? secretCheck() : null };
      hooks.afterOpen?.();
      const stats = lookAt(handle);
      if (!stats.isFile()) return failed("not_plain");
      if (!sameWay(handle, path)) return failed("changed");
      if (device !== null && stats.dev !== device) return failed("other_device");
      // Also when the operator allowed it once. Nobody can show him where the other name is.
      if (stats.nlink !== 1n) return failed("second_name");
      return samePrint(printOf(stats), print) ? { ok: true } : failed("changed");
    } catch (error) {
      const code = codeOf(error);
      // It was there when the service decided. ELOOP: a link came in between.
      return failed(code === "missing" || (error as NodeJS.ErrnoException).code === "ELOOP" ? "changed" : code);
    }
  }

  // The next bytes of the open file, in two steps: reading them, and checking them before they
  // are handed on. So a check that takes too long is not taken for a file that does not answer.
  function fetch(): { ok: true } | Piece | TransferRefusal {
    if (!file) return refusal("failed");
    const { handle, decided, hash } = file, size = Number(decided.print.size);
    file.got = 0;
    try {
      space ??= Buffer.allocUnsafe(transferLimits.piece);
      let got = 0;
      for (let more = 1; more && got < space.length; got += more) more = readSync(handle, space, got, space.length - got, null);
      if (got) {
        file.got = got;
        file.read += got;
        return file.read > size ? failed("changed") : { ok: true };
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
  function hand(): Piece | TransferRefusal {
    if (!file?.got || !space) return refusal("failed");
    const { decided, hash, check } = file, piece = space.subarray(0, file.got), kinds = check?.(piece) ?? [];
    file.got = 0;
    if (kinds.length) return failed("secret", { names: [[basename(decided.real)]], secrets: kinds });
    hash.update(piece);
    return { ok: true, piece };
  }
  // Both at once.
  function next(): Piece | TransferRefusal {
    const got = fetch();
    return !got.ok || "end" in got || "piece" in got ? got : hand();
  }
  // Whoever runs this in a process with other work gets the working folder back. The child has no other work.
  const start = process.cwd();
  const andBack = <A extends unknown[], R>(work: (...given: A) => R) => (...given: A): R => {
    try { return work(...given); } finally { process.chdir(start); }
  };
  return { guard, see: andBack(see), list: andBack(list), survey: andBack(survey), open: andBack(open), fetch: andBack(fetch), hand, next: andBack(next), close };
}
