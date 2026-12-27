// The only file that opens, resolves or lists a path of the operator (M1). It runs in a
// child process, see child.ts, because a call here can hang for ever. openDisk() writes nothing.
// openReceived() at the end writes, and only in the received folder. It has a child of its own.
// Every doubt ends in a refusal.
//
// The order for a file that is sent:
//   1. the text of the path, before any call to the system
//   2. the closed places, by text
//   3. what the path leads to, step by step and then as the disk writes it, and 1 and 2 again
//   4. the folder that has to hold it
//   5. opening what was found, never what was given, so that no link can come in between
//   6. the open file: plain, on the right drive, and the one that was decided
//   7. reading from this open file only, and looking at it again at the end
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readlinkSync, readSync, readdirSync, realpathSync, statSync, type BigIntStats } from "node:fs";
import { mkdirSync, renameSync, rmdirSync, statfsSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { basename, dirname, join, parse, posix, win32 } from "node:path";
import { transferLimits, type LeftOut, type NameParts, type TransferRefusal, type TransferRefusalCode } from "../../../dashboard/src/shared/transfer.js";
import { byParts, refusal, samePrint, type DecidedFile, type Fingerprint, type Listed, type Seen, type SeenRow, type SentFile, type Survey } from "./contract.js";
import { badName, leftOut, sameName } from "./names.js";
import { badPath, hidden, holds, isClosed, isGit, isIn, isLink, loose, partsOf, tooWide, type Places, type System } from "./places.js";
import { inName, secretCheck } from "./secrets.js";
import { asReceived, receivedRefusal, type NearCode, type ReceivedRefusal, type ReceivedRefusalCode } from "../../../dashboard/src/shared/received.js";
import { cloudMark, inCloud, isPartId, isTestFile, markArrivals, partFolder, partIdOf, projectMark, systemFile, testFile, windowsMark, type Nearby, type Place, type Tidied, type Twig, type Weight } from "./place.js";

// mounts: on macOS the tops of the drives that are part of this computer.
export type DiskRules = { places: Places; mounts: string[] };
// Only for tests: what happens between two steps, and what a look at a file shows.
// resolved: between following a path and walking the real one. folder: before a folder is listed. entries: another limit for a list. keys: other limits than keyLimits.
// likeWindows: takes the steps that only Windows needs, for a test that gives this process a cwd(), short names and numbers as Windows has them.
export type Hooks = { likeWindows?: boolean; beforeOpen?: () => void; afterOpen?: () => void; resolved?: () => void; folder?: (path: string) => void; entries?: number; keys?: Partial<typeof keyLimits>; stat?: (stats: BigIntStats, path: string | null) => BigIntStats };
export type Piece = { ok: true; piece: Buffer } | { ok: true; end: SentFile };
export type Disk = ReturnType<typeof openDisk>;

// How much is read of the places of keys when a child starts: entries of each place, folders below each other, and
// milliseconds for all of them. What lies directly in a place comes first. What is over a limit is not known by its number.
export const keyLimits = { entries: 2_000, depth: 4, time: 500 };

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

// Where a way ended, as the disk writes it, or null when it is not where this process stands. at: what cwd() says.
// mark: the number of the folder that was entered. name: what was looked at in it, or null for the folder itself.
// On Windows cwd() only repeats the text of chdir(), in the capitals that were typed. So there the disk is asked for the folder too,
// and what lies at its answer has to be the folder that was entered. Two texts are never compared more loosely than exactly.
// The system and the disk are arguments, so the rule for Windows is tested on a Mac.
export function endOf(system: System, at: string, mark: string, name: string | null, disk: { real: (path: string) => string; number: (path: string) => string }): string | null {
  const { basename, join } = system === "win32" ? win32 : posix, folder = system === "win32" ? disk.real(at) : at;
  if (system === "win32" && disk.number(folder) !== mark) return null;
  if (name === null) return folder;
  const path = disk.real("./" + name);
  return path === join(folder, basename(path)) ? path : null;
}

export function openDisk({ places, mounts }: DiskRules, hooks: Hooks = {}) {
  const { system } = places, windows = system === "win32";
  if (system !== process.platform) throw new Error("The rules of another system");
  const asWindows = windows || hooks.likeWindows === true;
  // Some drives on Windows give every file the number 0. There no number tells one from another, so nothing there is taken.
  const numbered = (stats: BigIntStats) => { if (asWindows && stats.ino === 0n) throw Object.assign(new Error("A drive without numbers"), { code: "ENOTSUP" }); return stats; };
  const look = (path: string) => { const stats = lstatSync(path, { bigint: true }); return numbered(hooks.stat?.(stats, path) ?? stats); };
  const lookAt = (file: number) => { const stats = fstatSync(file, { bigint: true }); return numbered(hooks.stat?.(stats, null) ?? stats); };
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
  // The two sets of numbers are read once. That is enough because each job has a child process of its own: what a list missed, because
  // the file there was made or replaced meanwhile, the next child sees at the opening. Whoever keeps one of these for longer has to read them again.
  const keyFiles = keyNumbers(places.keys ?? []);
  // A file with one name has it at the place where it was named, so only the others are compared.
  const isKey = (stats: BigIntStats) => stats.nlink > 1n && stats.isFile() && keyFiles.has(number(stats));
  // The numbers of the files in these places, by their names alone. No file is opened, and a link in one is not followed.
  function keyNumbers(places: readonly string[]) {
    const { entries, depth, time } = { ...keyLimits, ...hooks.keys }, end = Date.now() + time, found = new Set<string>();
    for (const place of places) {
      const top = follow(place), todo = top?.isDirectory() ? [{ path: place, deep: 1 }] : [];
      if (top?.isFile()) found.add(number(top));
      let count = 0;
      for (let here = todo.shift(); here; here = todo.shift()) {
        const { path, deep } = here, open = attempt(() => opendirSync(path));
        if (!open) continue;
        attempt(() => {
          for (let entry = open.readSync(); entry; entry = open.readSync()) {
            if (++count > entries || Date.now() > end) { todo.length = 0; break; }
            const inner = join(path, entry.name), stats = attempt(() => lstatSync(inner, { bigint: true }));
            if (stats?.isFile()) found.add(number(stats));
            else if (stats?.isDirectory() && deep < depth) todo.push({ path: inner, deep: deep + 1 });
          }
        });
        attempt(() => open.closeSync());
      }
    }
    return found;
  }
  const drives = new Set(mounts.flatMap(mount => { const stats = follow(mount); return stats ? [stats.dev] : []; }));

  // A home can have two forms, when a link leads to it. What lies in one of them is judged by that
  // one alone. For the other form it would lie in the home of somebody else.
  // sent: see isClosed().
  function closedText(path: string, sent: string | null = null) {
    const mine = all.filter(({ home }) => isIn(path, home, system));
    return (mine.length ? mine : all).some(one => isClosed(path, one, sent));
  }
  // above: the number of the folder that holds it.
  const closedNumber = (above: string | null, name: string, here: string) => closedNumbers.has(here) ||
    above !== null && (homeNumbers.has(above) && hidden(name) || homesNumbers.has(above) && !homeNumbers.has(here));
  const elsewhere = (stats: BigIntStats) => system === "darwin" && !drives.has(stats.dev);

  // This process stands in each folder on the way and looks at the next name from there. By a
  // whole path a folder can be another one for a moment, when somebody swaps a folder above it. From
  // inside, such a swap changes nothing on macOS and Linux. On Windows Node probably puts the text of cwd() in front of "./name", so
  // it is a whole path again. What helps there is that Windows does not rename a folder that a process stands in, nor one above it,
  // and that standing() asks the disk. chdir() opens no file. Node keeps the answer of cwd() until the next chdir().
  const lookHere = (name: string, full: string) => { const stats = lstatSync("./" + name, { bigint: true }); return numbered(hooks.stat?.(stats, full) ?? stats); };
  const changed = () => Object.assign(new Error("A folder changed"), { code: "ESTALE" });
  // Where this process stands. On Windows cwd() only repeats the text of chdir(). It says nothing when the folder there was moved away or
  // became a link, and an empty folder that is made a link keeps its number. So the disk is asked where that text leads, and the folder
  // there has to be the one that "./" is.
  function standing(): string {
    process.chdir(".");
    const text = process.cwd();
    if (!asWindows) return text;
    const place = attempt(() => { const path = real(text); return number(lstatSync(path, { bigint: true })) === number(lstatSync("./", { bigint: true })) ? path : null; });
    if (!place) throw changed();
    return place;
  }
  // It was looked at a moment ago. So whatever stops the step counts as a change. The real reason would
  // tell what a link in its place leads to. A folder that is really locked says "changed" too.
  const goTo = (path: string) => { try { process.chdir(path); } catch { throw changed(); } };
  // mark: the number that the folder had when it was looked at.
  function enter(name: string, full: string, mark: string) {
    goTo("./" + name);
    if (number(lookHere("", full)) !== mark) throw changed();
    if (asWindows) standing();
  }
  // The name as the folder lists it, when this one is only its short form on Windows, such as GIT~1 for .git. Null: it is one, and the
  // long name is not known, as for a link. All short names that Windows makes have this sign.
  function longName(name: string, stats: BigIntStats): string | null {
    if (!asWindows || !name.includes("~") || inside(".").some(entry => loose(entry) === loose(name))) return name;
    return stats.isSymbolicLink() ? null : attempt(() => basename(real("./" + name))) || null;
  }

  const within = (folders: readonly string[], path: string) => folders.some(folder => folder === path || holds(folder, path, system));
  // Where a path leads, one step at a time. It stops at the first closed place, by its text
  // before the disk is asked, so the answer is the same whether something is there. On
  // Windows it also stops before a link to a network path is followed.
  // approved: with them, no link leads out of these folders. That is decided by the text of the way that is left,
  // before anything there is looked at, so the answer is the same whether something is there.
  function trail(given: string, approved: readonly string[] | null): { real: string; mark: string } | TransferRefusalCode {
    const outOf = (path: string) => approved !== null && !within(approved, path), leadsOut = (path: string) => links > 0 && outOf(path);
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
      const back = todo.indexOf(".."), rest = back < 0 ? todo : todo.slice(0, back), way = join(at, name, ...rest);
      let next = join(at, name);
      if (leadsOut(way)) return "leads_out";
      if (closedText(way)) return "closed";
      if (badPath(next, system)) return "path";
      const stats = lookHere(name, next), mark = number(stats), long = longName(name, stats);
      if (long !== name) {
        // The text of a short name does not say that it is closed. So the answer is the one for a name that is not there.
        if (long === null || closedText(join(at, long, ...rest)) || closedNumber(here, long, mark)) return "missing";
        next = join(at, long);
      }
      if (closedNumber(here, name, mark)) return "closed";
      if (!stats.isSymbolicLink()) { at = next; last = { name, mark, folder: stats.isDirectory() }; continue; }
      if (++links > 40) return "unreadable";
      const target = readlinkSync("./" + name), { root } = parse(target), behind = parts(target.slice(root.length)), up = behind.indexOf("..");
      // Before a drive is asked for, because that tells whether it is there.
      if (root && leadsOut(join(root, ...up < 0 ? [...behind, ...todo] : behind.slice(0, up)))) return "leads_out";
      if (windows && root && !/^[a-z]:[\\/]$/i.test(root)) return "not_local";
      todo.unshift(...behind);
      const no = root ? begin(root) : null;
      if (no) return no;
    }
    hooks.resolved?.();
    const folder = standing(), path = attempt(() => endOf(system, folder, here, last && last.name, { real, number: path => number(look(path)) }));
    if (!path) throw changed();
    // Also without a link: a folder on the way can have been moved out of the approved ones meanwhile.
    return outOf(path) ? "leads_out" : { real: path, mark: last ? last.mark : here };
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
      if (standing() !== at || number(lookHere("", at)) !== number(stats)) return null;
    }
    return seen;
  }
  function closedSteps(path: string, seen: BigIntStats[]) {
    const names = partsOf(path, system);
    return isKey(seen.at(-1)!) || seen.some((stats, at) => closedNumber(at ? number(seen[at - 1]!) : null, names[at]!, number(stats)));
  }
  // Steps 1 to 3 for a path that is known to be real.
  function found(path: string, sent: string | null = null): BigIntStats[] | TransferRefusalCode {
    if (badPath(path, system)) return windows && /^[\\/]{2}/.test(path) ? "not_local" : "path";
    if (closedText(path, sent)) return "closed";
    const seen = steps(path);
    if (!seen) return "changed";
    return closedSteps(path, seen) ? "closed" : elsewhere(seen.at(-1)!) ? "not_local" : seen;
  }

  // The facts about one path. It opens nothing, because the operator may not have said yes yet.
  // approved: a path in one of these folders may not lead out of them, by a link or because a folder on it was moved.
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
  function standIn<T>(path: string, mark: string, each: (name: string, stats: () => BigIntStats, entry: { isSymbolicLink(): boolean }) => T | undefined): T | null | undefined {
    hooks.folder?.(path);
    goTo(path);
    const before = lookHere("", path);
    if (standing() !== path || number(before) !== mark) return null;
    const open = opendirSync(".");
    let end: T | undefined;
    try {
      for (let entry = open.readSync(); entry && end === undefined; entry = open.readSync()) {
        const { name } = entry;
        end = each(name, () => lookHere(name, join(path, name)), entry);
      }
    } finally { open.closeSync(); }
    return samePrint(printOf(before), printOf(lookHere("", path))) && standing() === path ? end : null;
  }

  // The names, sizes and times in a folder. It opens no file. A link and a .git that is a file are left out and named, and no link is followed.
  // Everything else that cannot be sent refuses the whole folder.
  function list(folder: string, secrets: boolean): Listed | TransferRefusal {
    const top = see(folder);
    if (!top.ok) return top;
    if (top.kind !== "folder") return refusal("kind");
    if (top.real !== folder) return refusal("changed");
    if (all.some(one => tooWide(folder, one, top.volume))) return refusal("closed");
    const rows: SeenRow[] = [], notSent: LeftOut[] = [], problems: { code: TransferRefusalCode; parts: NameParts; secrets: string[] }[] = [];
    const todo: { path: string; parts: NameParts; mark: string }[] = [{ path: folder, parts: [], mark: `${top.print.device}:${top.print.file}` }];
    let bytes = 0n, count = 0, left = 0;
    const problem = (code: TransferRefusalCode, parts: NameParts, kinds: string[] = []) => { problems.push({ code, parts, secrets: kinds }); };
    try {
      for (let here = todo.pop(); here; here = todo.pop()) {
        const folder = here;
        const end = standIn(folder.path, folder.mark, (name, stand, entry): TransferRefusal | undefined => {
          if (++count > (hooks.entries ?? transferLimits.entries)) return refusal("too_many");
          const path = join(folder.path, name), parts = [...folder.parts, name];
          if (closedText(path, top.real)) return refusal("closed");
          const stats = stand(), mark = number(stats), link = isLink(system, stats, entry);
          if (isKey(stats) || closedNumber(folder.mark, name, mark) || homeNumbers.has(mark) || homesNumbers.has(mark)) return refusal("closed");
          // A .git of a worktree or a submodule is a file. To refuse the folder instead, return refusal("closed") for it here.
          const reason = link ? "link" : isGit(name) && stats.isFile() ? "git_pointer" : null;
          if (reason) {
            if (badName(parts) || badPath(path, system)) problem("name", parts);
            else if (notSent.push({ parts, reason }) > transferLimits.left) return refusal("too_many_left");
          }
          else if (stats.isFile() && leftOut(name)) left++;
          else if (!stats.isFile() && !stats.isDirectory()) problem("not_plain", parts);
          else if (stats.dev !== top.print.device) problem("other_device", parts);
          else if (badName(parts) || badPath(path, system)) problem("name", parts);
          else if (stats.isDirectory()) {
            rows.push({ kind: "folder", parts });
            todo.push({ path, parts, mark });
          } else {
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
    return twice ? refusal("same_name", { names: twice }) : { ok: true, real: folder, rows, bytes, leftOut: left, left: notSent.sort(byParts) };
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
          if (!stats || isKey(stats) || closedNumber(folder.mark, name, mark!) || homeNumbers.has(mark!) || homesNumbers.has(mark!)) closed.push(parts);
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
      if (found.bytes > Number.MAX_SAFE_INTEGER) return refusal("too_big");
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
    const { real: path, within, secrets, print } = decided, sent = decided.git ? within : null;
    if (badPath(path, system)) return refusal("path");
    if (closedText(path, sent) || isGit(basename(path))) return refusal("closed");
    try {
      if (real(path) !== path) return refusal("changed");
      const seen = attempt(() => found(path, sent)) ?? "changed";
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
  // For openReceived(), which goes the same ways.
  const ways = { asWindows, all, forms, found, changed, lookHere, standing, closedText, closedNumber };
  return { ways, andBack, guard, see: andBack(see), list: andBack(list), survey: andBack(survey), open: andBack(open), fetch: andBack(fetch), hand, next: andBack(next), close };
}

// The received folder (M33 to M42). It sends no file, so it does not read the places of keys. Each work begins at the top of the drive and walks to the
// folder again, without following a link, and all that it makes, opens, moves and removes
// has a name of one part in the folder that this process stands in then. The number of a folder
// tells that it is the same one, and its path that it is still in its place. Both are compared,
// because a folder that is moved away keeps its number. None of this relies on what Node lets the child do.
// Only for tests. top: the look for a project above ends there. between: just before a folder is made, a file is
// opened, a part gets its name or is removed. free: in place of the space that the system tells.
// makes: the system whose own files are let in beside the accepted ones. Only tests name another one.
export type ReceivedHooks = Hooks & { top?: string; makes?: System; between?: (moment: "make" | "open" | "name" | "erase") => void; free?: () => bigint };
const wrong: Record<string, ReceivedRefusalCode> = {
  ENOENT: "missing", ENOTDIR: "missing", ENXIO: "missing", ENODEV: "missing", ENOSPC: "space", EDQUOT: "space", EACCES: "denied", EPERM: "denied", EROFS: "denied",
  ERR_ACCESS_DENIED: "denied", EEXIST: "taken", ESTALE: "changed", ELOOP: "changed"
};
class Stop extends Error { constructor(readonly code: ReceivedRefusalCode) { super(code); } }

export function openReceived(rules: DiskRules, hooks: ReceivedHooks = {}) {
  const { system } = rules.places, windows = system === "win32", { ways, ...disk } = openDisk({ ...rules, places: { ...rules.places, keys: [] } }, hooks);
  const { asWindows, all, forms, found, changed, lookHere, standing, closedText, closedNumber } = ways;
  // Like enter() above, but a folder that is locked says so. Only the operator of this computer reads it here,
  // and no chat. One that is gone was there a moment ago, so it was changed.
  function enter(name: string, full: string, mark: string) {
    try { process.chdir("./" + name); } catch (error) { throw ["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "") ? changed() : error; }
    if (number(lookHere("", full)) !== mark) throw changed();
    if (asWindows) standing();
  }
  const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
  const there = (name: string, full: string) => { try { return lookHere(name, full); } catch (error) { if (missing(error)) return null; throw error; } };
  const own = ({ uid, mode }: BigIntStats) => windows || uid === BigInt(process.getuid!()) && (mode & 0o022n) === 0n;
  // Every refusal of a work ends here, and the file that was open is closed.
  const guarded = <A extends unknown[], R>(work: (...given: A) => R) => disk.andBack((...given: A): R | ReceivedRefusal => {
    if (!disk.guard) return receivedRefusal("no_guard");
    try { return work(...given); } catch (error) {
      shut();
      return receivedRefusal(error instanceof Stop ? error.code : wrong[(error as NodeJS.ErrnoException).code ?? ""] ?? "failed");
    }
  });

  // Whether this process stands at this path. HFS+ writes an accent in another form than the list has it.
  const same = (one: string, other: string) => one === other || one.normalize("NFC") === other.normalize("NFC");
  const stay = (at: string) => { if (!same(standing(), at)) throw new Stop("changed"); };
  // One step down into a real folder of this drive. mark: the number that it has to have.
  function into(name: string, at: string, device: bigint, mark?: string) {
    const stats = lookHere(name, at);
    if (stats.isSymbolicLink()) throw new Stop("link");
    if (!stats.isDirectory()) throw new Stop("kind");
    if (stats.dev !== device || mark !== undefined && String(stats.ino) !== mark) throw new Stop("changed");
    enter(name, at, number(stats));
    stay(at);
    return stats;
  }
  function out(at: string, mark: string) {
    process.chdir("..");
    if (number(lookHere("", at)) !== mark) throw new Stop("changed");
    stay(at);
  }
  // Stands in the folder of this path. The path has to be the real one, with no link in it, and still allowed.
  function stand(path: string): BigIntStats {
    const seen = found(path);
    if (typeof seen === "string") throw new Stop(asReceived(seen));
    const stats = seen.at(-1)!;
    if (!stats.isDirectory()) throw new Stop("kind");
    enter(basename(path), path, number(stats));
    if (standing() !== path) throw new Stop("changed");
    return stats;
  }
  function standPlace(place: string): BigIntStats {
    const stats = stand(place);
    if (!own(stats)) throw new Stop("not_own");
    return stats;
  }
  // The part that this child works on. The whole way is walked once. After that it goes there at once
  // and looks whether it is the same folder and still in the same place.
  let part: { at: string; number: string; dev: bigint } | null = null;
  function standPart(place: string, id: string, mark: string): { at: string; dev: bigint } {
    if (!isPartId(id)) throw new Stop("unknown");
    const at = join(place, partFolder(id));
    if (part?.at === at && part.number === `${part.dev}:${mark}`) {
      process.chdir(at);
      if (number(lookHere("", at)) !== part.number) throw new Stop("changed");
      stay(at);
      return part;
    }
    const { dev } = into(partFolder(id), at, standPlace(place).dev, mark);
    part = { at, number: `${dev}:${mark}`, dev };
    return part;
  }
  const free = () => { if (hooks.free) return hooks.free(); const { bavail, bsize } = statfsSync(".", { bigint: true }); return bavail * bsize; };

  // What is said about a place before it is chosen, and again at each start. It changes nothing.
  function judge(given: string, { approved, chats }: Nearby): Place | ReceivedRefusal {
    if (badPath(given, system) || given.includes("*")) return receivedRefusal("path");
    if (closedText(given)) return receivedRefusal("closed");
    const name = basename(given), above = disk.see(dirname(given));
    // see() gives one answer for a folder on the way that is locked and for one that changed.
    if (!above.ok) return receivedRefusal(above.code === "changed" ? "above" : asReceived(above.code));
    if (!name) return receivedRefusal("wide");
    if (above.kind !== "folder") return receivedRefusal("missing");
    const typed = join(above.real, name), stats = attempt(() => lstatSync(typed, { bigint: true }));
    if (stats?.isSymbolicLink()) return receivedRefusal("link");
    if (stats && !stats.isDirectory()) return receivedRefusal("kind");
    const path = stats ? real(typed) : typed, seen = found(stats ? path : above.real);
    if (typeof seen === "string") return receivedRefusal(asReceived(seen));
    const numbers = seen.map(number), mark = stats ? numbers.at(-1)! : null, last = seen.at(-1)!;
    if (dirname(path) !== above.real || stats && mark !== number(stats)) return receivedRefusal("changed");
    if (closedText(path) || !stats && closedNumber(numbers.at(-1)!, name, "")) return receivedRefusal("closed");
    if (all.some(one => tooWide(path, one, !!stats && seen.at(-2)?.dev !== last.dev))) return receivedRefusal("wide");
    if (badName([basename(path)])) return receivedRefusal("name");
    // Whether one of the two holds the other, by the text and by the numbers of the folders. The numbers
    // also count for the second way of macOS to each folder, /System/Volumes/Data.
    const numberOf = (other: string) => { const stats = attempt(() => statSync(other, { bigint: true })); return stats ? number(stats) : null; };
    const upwards = (other: string): string[] => dirname(other) === other ? [other] : [other, ...upwards(dirname(other))];
    const holdsIt = (other: string) => isIn(other, path, system) || mark !== null && upwards(other).some(at => numberOf(at) === mark);
    const inIt = (other: string) => isIn(path, other, system) || numbers.includes(numberOf(other) ?? "");
    const touching = (other: string) => badPath(other, system) ? isIn(other, path, system) || isIn(path, other, system) : forms([other]).some(form => holdsIt(form) || inIt(form));
    if ([...all[0]!.closed, ...all.map(({ home }) => home)].some(holdsIt)) return receivedRefusal("closed");
    if (stats && !own(last)) return receivedRefusal("not_own");

    let cloud = inCloud(path, rules.places), project = false, filled = false;
    for (let at = stats ? path : above.real; ; at = dirname(at)) {
      if (hooks.top && isIn(hooks.top, at, system)) break;
      let names: string[];
      try { names = readdirSync(at); } catch (error) { return receivedRefusal(wrong[(error as NodeJS.ErrnoException).code ?? ""] === "missing" ? "changed" : "unreadable"); }
      if (stats && at === path) filled = names.some(name => !leftOut(name));
      project ||= names.some(projectMark);
      cloud ||= names.some(cloudMark);
      if (dirname(at) === at) break;
    }
    const near: NearCode[] = [...approved.some(touching) ? ["approved" as const] : [], ...chats.some(touching) ? ["chats" as const] : [], ...project ? ["project" as const] : []];
    return { ok: true, real: path, there: !!stats, filled, cloud, near };
  }
  // Only the last folder. A folder above that is missing is never made.
  function make(path: string): { ok: true } {
    const seen = found(dirname(path)), name = basename(path);
    if (typeof seen === "string") throw new Stop(asReceived(seen));
    if (closedText(path)) throw new Stop("closed");
    if (seen.length > 1) enter(basename(dirname(path)), dirname(path), number(seen.at(-1)!)); else process.chdir(dirname(path));
    if (asWindows) stay(dirname(path));
    if (!there(name, path)) mkdirSync("./" + name, 0o700);
    if (!own(stand(path))) throw new Stop("not_own");
    return { ok: true };
  }

  const writing = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (windows ? 0 : constants.O_SYNC | (system === "darwin" ? noLinkAnywhere : constants.O_NOFOLLOW));
  const reading = constants.O_RDONLY | (windows ? 0 : constants.O_NONBLOCK | (system === "darwin" ? noLinkAnywhere : constants.O_NOFOLLOW));
  // The test file (M35). It is new, written, read again and removed.
  function test(place: string, id: string): { ok: true; free: bigint } {
    standPlace(place);
    const name = testFile(id), text = Buffer.from(name), back = Buffer.alloc(text.length + 1), file = "./" + name;
    if (badName([name])) throw new Stop("name");
    let handle = openSync(file, writing, 0o600);
    try {
      try { writeSync(handle, text); } finally { closeSync(handle); }
      handle = openSync(file, reading);
      try { if (readSync(handle, back) !== text.length || !back.subarray(0, text.length).equals(text)) throw new Stop("failed"); } finally { closeSync(handle); }
    } finally { unlinkSync(file); }
    stay(place);
    return { ok: true, free: free() };
  }

  function makeHere(name: string, above: string) {
    hooks.between?.("make");
    mkdirSync("./" + name, 0o700);
    try { stay(above); } catch (error) { attempt(() => rmdirSync("./" + name)); throw error; }
  }
  // The folder of one transfer, still empty.
  function begin(place: string, id: string): { ok: true; mark: string } {
    if (!isPartId(id)) throw new Stop("unknown");
    const { dev } = standPlace(place);
    makeHere(partFolder(id), place);
    return { ok: true, mark: String(into(partFolder(id), join(place, partFolder(id)), dev).ino) };
  }
  // All folders in it, one by one from the checked list. It goes through the list once and is in each folder once.
  function folders(place: string, id: string, mark: string, folders: Twig[]): { ok: true } {
    const { at: top, dev } = standPart(place, id, mark);
    // The folders that it stands in, and the one that was made last.
    const way = [{ at: top, number: `${dev}:${mark}` }];
    let last: string | null = null;
    for (const [depth, name] of folders) {
      if (badName([name]) || closedText(join(top, name), top) || !(depth >= 1 && depth <= way.length + (last === null ? 0 : 1))) throw new Stop("list");
      if (depth > way.length) {
        const at = join(way.at(-1)!.at, last!);
        way.push({ at, number: number(into(last!, at, dev)) });
      }
      while (way.length > depth) { way.pop(); out(way.at(-1)!.at, way.at(-1)!.number); }
      makeHere(name, way.at(-1)!.at);
      last = name;
    }
    return { ok: true };
  }
  let file: { handle: number; at: string; number: string; bytes: number; got: number; hash: ReturnType<typeof createHash> } | null = null;
  function shut() {
    const last = file;
    file = null;
    if (last) attempt(() => closeSync(last.handle));
  }
  // again: a file that an earlier try left there half is removed first. Every other one has to be new.
  function create(place: string, id: string, mark: string, parts: NameParts, bytes: number, again: boolean): { ok: true; free: bigint } {
    shut();
    const top = join(place, partFolder(id)), full = join(top, ...parts), name = "./" + parts.at(-1)!;
    // A .git is only let in as a folder.
    if (badName(parts) || closedText(full, top) || isGit(parts.at(-1)!)) throw new Stop("list");
    const { dev } = standPart(place, id, mark);
    parts.slice(0, -1).forEach((name, at) => into(name, join(top, ...parts.slice(0, at + 1)), dev));
    if (again && there(parts.at(-1)!, full)?.isFile()) {
      // Like erase() below: a file of the same name elsewhere is not the half one.
      if (asWindows) stay(dirname(full));
      unlinkSync(name);
    }
    hooks.between?.("open");
    const handle = openSync(name, writing, 0o600);
    const stats = fstatSync(handle, { bigint: true });
    file = { handle, at: full, number: number(stats), bytes, got: 0, hash: createHash("sha256") };
    // Moved away at the last moment. No byte is written there, and the empty file goes again.
    try { stay(dirname(full)); } catch (error) {
      if (number(lookHere(parts.at(-1)!, full)) === number(stats)) unlinkSync(name);
      throw error;
    }
    if (!stats.isFile() || stats.dev !== dev || stats.nlink !== 1n || !windows && (stats.mode & 0o777n) !== 0o600n) throw new Stop("changed");
    if (windows && markArrivals) writeFileSync(name + windowsMark.stream, windowsMark.text);
    return { ok: true, free: free() };
  }
  // Whether the open file is still where it was made. It can be moved while it is open.
  function inPlace({ at, number: mark }: { at: string; number: string }) {
    if (!same(real(at), at) || number(lstatSync(at, { bigint: true })) !== mark) throw new Stop("changed");
  }
  function put(piece: Uint8Array): { ok: true } {
    if (!file) throw new Stop("unknown");
    if (!piece.length || file.got + piece.length > file.bytes) throw new Stop("size");
    inPlace(file);
    for (let done = 0; done < piece.length;) done += writeSync(file.handle, piece, done);
    file.got += piece.length;
    file.hash.update(piece);
    return { ok: true };
  }
  function end(): { ok: true; end: SentFile } {
    if (!file) throw new Stop("unknown");
    const { bytes, got, hash } = file;
    if (got !== bytes) throw new Stop("size");
    inPlace(file);
    shut();
    return { ok: true, end: { bytes, sha256: hash.digest("hex") } };
  }
  // Whether the part holds the accepted list and nothing else: names, kinds and sizes. No file may have a second
  // name, or what is done with it here would reach a file elsewhere. Files that the system makes for itself do not count.
  function whole(place: string, id: string, mark: string, list: Twig[]) {
    type Tree = Map<string, number | Tree>;
    const { at: top, dev } = standPart(place, id, mark), way: Tree[] = [new Map()];
    for (const [depth, name, bytes] of list) {
      const above = way[depth - 1], inner: number | Tree = bytes ?? new Map();
      if (!above) throw new Stop("list");
      way.length = depth;
      above.set(name.normalize("NFC"), inner);
      if (typeof inner !== "number") way.push(inner);
    }
    const walk = (tree: Tree, at: string, here: string) => {
      let count = 0;
      for (const name of readdirSync(".")) {
        const full = join(at, name), stats = lookHere(name, full), wanted = tree.get(name.normalize("NFC"));
        const plain = stats.isFile() && stats.nlink === 1n && stats.dev === dev;
        if (wanted === undefined && plain && systemFile(name, other => tree.has(other.normalize("NFC")), hooks.makes ?? system)) continue;
        const fits = typeof wanted === "number" ? plain && stats.size === BigInt(wanted) : wanted !== undefined && stats.isDirectory();
        if (!fits || stats.dev !== dev) throw new Stop("differs");
        count++;
        if (typeof wanted !== "object") continue;
        into(name, full, dev, String(stats.ino));
        walk(wanted, full, number(stats));
        out(at, here);
      }
      if (count !== tree.size) throw new Stop("differs");
    };
    walk(way[0]!, top, `${dev}:${mark}`);
  }
  // Before the mark is set. The last step compares again.
  function compare(place: string, id: string, mark: string, list: Twig[]): { ok: true } {
    whole(place, id, mark, list);
    return { ok: true };
  }
  // The last step. Both names are in the folder that it stands in, so no link and no moved folder on a
  // way can lead the move elsewhere. Onto an empty folder a move would succeed and replace it, so it looks first (M40).
  function finish(place: string, id: string, mark: string, name: string, list: Twig[]): { ok: true } {
    shut();
    if (!isPartId(id) || badName([name]) || name.startsWith(".")) throw new Stop("name");
    whole(place, id, mark, list);
    const { dev } = standPlace(place), from = partFolder(id), stats = lookHere(from, join(place, from));
    if (!stats.isDirectory() || stats.dev !== dev || String(stats.ino) !== mark) throw new Stop("changed");
    if (there(name, join(place, name))) throw new Stop("taken");
    hooks.between?.("name");
    stay(place);
    try { renameSync("./" + from, "./" + name); } catch (error) {
      if (windows && ["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw new Stop("held");
      if (["ENOTEMPTY", "EEXIST", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw new Stop("taken");
      throw error;
    }
    if (String(lookHere(name, join(place, name)).ino) !== mark) throw new Stop("changed");
    stay(place);
    return { ok: true };
  }

  const late = new Error("The time to remove is over");
  // Removes one name with all that is in it. A link is removed and not followed.
  // On Windows "./" can lead elsewhere from one moment to the next. So it asks where it stands once the names are read, because they
  // can be those of another folder, and again before each file goes.
  function erase(name: string, at: string, above: BigIntStats, until: number) {
    if (Date.now() > until) throw late;
    const stats = lookHere(name, at);
    if (!stats.isDirectory()) {
      if (asWindows) stay(dirname(at));
      return unlinkSync("./" + name);
    }
    into(name, at, above.dev, String(stats.ino));
    const names = readdirSync(".");
    if (asWindows) stay(at);
    for (const inner of names) erase(inner, join(at, inner), stats, until);
    out(dirname(at), number(above));
    rmdirSync("./" + name);
  }
  // keep: the parts that go on. folders: those of finished transfers. One is removed only when it is empty.
  // One that cannot be removed is told and does not stop the others. spend: how many milliseconds it may
  // remove. What is left then waits for the next time, but everything is looked at.
  function tidy(place: string, keep: string[], folders: { name: string; mark: string }[], spend = Infinity): Tidied {
    const top = standPlace(place), kept = new Set(keep), strange: string[] = [], held: string[] = [], here: boolean[] = [];
    let until: number | null = null, more = false;
    for (const name of readdirSync(".")) {
      if (!loose(name).startsWith(".incoming")) continue;
      const full = join(place, name), id = partIdOf(name);
      let gone = false;
      try {
        const stats = lookHere(name, full), folder = stats.isDirectory();
        // A cleaning and a test never run at once. A file with this name that is larger is not ours.
        if (isTestFile(name) && stats.isFile() && stats.nlink === 1n && stats.size <= BigInt(name.length)) { unlinkSync("./" + name); continue; }
        if (id !== null && folder && kept.has(id)) { held.push(id); continue; }
        if (id !== null && folder) {
          if (more) continue;
          until ??= Date.now() + spend;
          hooks.between?.("erase");
          erase(name, full, top, until);
          gone = true;
        }
      } catch (error) {
        if (error === late) gone = more = true;
        // It may stand somewhere in that part.
        stand(place);
      }
      if (!gone) strange.push(name);
    }
    for (const { name, mark } of folders) {
      try {
        const stats = badName([name]) ? null : there(name, join(place, name));
        if (!stats?.isDirectory() || String(stats.ino) !== mark) { here.push(false); continue; }
      } catch { here.push(true); continue; }
      try { rmdirSync("./" + name); here.push(false); } catch { here.push(true); }
    }
    return { ok: true, strange: strange.slice(0, 20), held, here, more };
  }
  // How much lies in a finished folder, for the page. It opens nothing and follows no link.
  function weigh(place: string, name: string, mark: string): Weight {
    const { dev } = stand(place), sum: Weight = { ok: true, files: 0, bytes: 0n, whole: true }, until = Date.now() + 5_000;
    let count = 0;
    if (badName([name])) throw new Stop("name");
    const walk = (name: string, at: string, above: string, mark?: string) => {
      const here = number(into(name, at, dev, mark));
      for (const inner of readdirSync(".")) {
        if (++count > transferLimits.entries || Date.now() > until) { sum.whole = false; break; }
        const stats = lookHere(inner, join(at, inner));
        if (stats.isDirectory() && stats.dev === dev) walk(inner, join(at, inner), here);
        else if (stats.isFile()) { sum.files++; sum.bytes += stats.size; }
      }
      out(dirname(at), above);
    };
    walk(name, join(place, name), number(lookHere("", place)), mark);
    return sum;
  }
  return {
    guard: disk.guard, judge: guarded(judge), make: guarded(make), test: guarded(test), begin: guarded(begin), folders: guarded(folders),
    space: guarded((place: string) => { standPlace(place); return { ok: true as const, free: free() }; }), create: guarded(create),
    put: guarded(put), end: guarded(end), compare: guarded(compare), finish: guarded(finish), tidy: guarded(tidy), weigh: guarded(weigh), close: shut
  };
}
export type ReceivedDisk = ReturnType<typeof openReceived>;
