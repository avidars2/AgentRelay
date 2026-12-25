// Finds the Codex program that wakes a chat. It reads names in the folders of the
// PATH and in the folder where VS Code keeps its extensions, the owner and the
// permissions of what it found, its first line, and the small file beside a program that names its
// version. It starts nothing, changes nothing and reads no state of Codex.
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import type { CodexProgram, CodexSearch } from "../../../dashboard/src/contracts.js";

// path: the folders of the PATH that a found program is started with. Its launcher
// takes Node from there. written: only for tests. See Rules.
export type Found = CodexSearch & { path?: string; written?: string[] };
export type FindCodex = () => Found;

// Where VS Code documents that it keeps extensions, for one user. No other editor,
// no portable VS Code, no folder on a remote machine.
const editors = [["vscode", ".vscode"], ["vscode-insiders", ".vscode-insiders"]] as const;
const extension = /^openai\.chatgpt-(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?:-([a-z0-9]+-[a-z0-9]+))?$/;
const systems: Partial<Record<NodeJS.Platform, string>> = { darwin: "macos", linux: "linux", win32: "windows" };
const machines: Partial<Record<NodeJS.Architecture, string>> = { arm64: "aarch64", x64: "x86_64" };
const problems = {
  missing: "The Codex extension is there, but not its program where AgentRelay looks for it. An update may have moved it.",
  file: "It is no program file that can be started.",
  open: "Somebody else could change it, because of the owner or the permissions of the file or of a folder above it.",
  workspace: "It is in a folder where chats or temporary files are written.",
  runner: "It is a script, and the program that runs it was not found in a safe folder of the PATH.",
  runnerOpen: "It is a script, and the program that runs it could be changed by somebody else, or is where chats or temporary files are written.",
  script: "It is a script, and AgentRelay cannot tell from its first line which program runs it.",
  read: "AgentRelay cannot read it, or a program that runs it, so it cannot tell what would run.",
  launcher: "It is the launcher of npm. It needs a shell, and AgentRelay uses none.",
  path: "No safe folder is left where it could look for other programs."
};
const checkout = fileURLToPath(new URL("../../../..", import.meta.url));

const names = (folder: string) => { try { return readdirSync(folder); } catch { return []; } };
const exists = (file: string) => { try { lstatSync(file); return true; } catch { return false; } };
// As the disk writes it. The other form of this function keeps what it was given.
const real = (path: string) => { try { return realpathSync.native(path); } catch { return path; } };

// macOS has two forms of a name with an accent, does not tell upper case from lower
// case, and has a second way to the same disk.
export const plain = (path: string) => resolve(path).normalize("NFC").toLowerCase().normalize("NFC").replace(/^\/system\/volumes\/data(?=\/|$)/, "") || "/";
// Whether a path is this folder or in it. Without case, as on macOS and Windows.
export const inside = (path: string, folder: string) => holds(plain(folder), plain(path));
function holds(folder: string, path: string) {
  const way = relative(folder, path);
  return way !== ".." && !way.startsWith(".." + sep) && !isAbsolute(way);
}
// Everything that the system goes through to reach a path: each folder, each link
// and what the links lead to, one by one. The last one is no link, unless there are too many.
export function trail(path: string): string[] {
  const split = (text: string) => text.split(sep === "/" ? "/" : /[\\/]/).filter(Boolean);
  let at = parse(path).root;
  const parts = split(path.slice(at.length)), seen: string[] = [];
  for (let links = 0; parts.length && links <= 40;) {
    const part = parts.shift()!;
    if (part === ".") continue;
    if (part === "..") { at = dirname(at); continue; }
    const next = join(at, part);
    seen.push(next);
    let target: string;
    try { target = readlinkSync(next); } catch { at = next; continue; }
    links++;
    const { root } = parse(target);
    if (root) at = root;
    parts.unshift(...split(target.slice(root.length)));
  }
  return seen;
}
// One name for a folder where a chat says that it works: where it is now, as the disk
// writes it, so a link that is changed later hides nothing. Null: it names no place.
// Two such names are one folder when they are equal in plain().
export function placeOf(folder: string) {
  if (!isAbsolute(folder)) return null;
  let place = resolve(folder);
  // One that is not there, or a link to such a one, still has a place.
  try { place = realpathSync.native(folder); } catch { place = trail(place).at(-1) ?? place; }
  return place.replace(/^\/system\/volumes\/data(?=\/|$)/i, "") || "/";
}
// Every place where something could be changed to make this path lead elsewhere. A
// link in the middle shows in neither the path nor the real one.
const placesOf = (path: string) => [path, real(path), ...trail(path)];
// The folders that this program itself knows. One that holds the whole home folder
// says nothing about one program in it. For the folder of a chat see startOf().
export function inOneOf(path: string, folders: Iterable<string>, home = homedir()) {
  const items = placesOf(path);
  return [...folders].some(folder => isAbsolute(folder) &&
    [folder, real(folder)].some(place => !inside(home, place) && items.some(item => inside(item, place))));
}

// Only this user, the system, and on macOS its administrators may write. Windows
// has no such marks, so there nothing is known. shared: a folder such as /tmp may
// be open to all when nobody can replace what others have put there.
function closed(path: string, user: number, platform: NodeJS.Platform, shared = false) {
  const { uid, gid, mode } = statSync(path);
  const group = gid === 0 || (platform === "darwin" && gid === 80) || (gid === user && gid === process.getgid?.());
  return (uid === user || uid === 0) && (shared && !!(mode & 0o1000) || !(mode & 0o002) && (!(mode & 0o020) || group));
}
// In a folder that is open to all, a link can be of somebody else.
const ownLink = (link: string, user: number) => [0, user].includes(lstatSync(link).uid);
// Whether nobody else can change any folder or link of a trail.
const closedWay = (steps: string[], user: number, platform: NodeJS.Platform) => steps.every(step =>
  closed(parse(step).root, user, platform, true) && (lstatSync(step).isSymbolicLink() ? ownLink(step, user) : closed(step, user, platform, true)));
const thisUser = (platform: NodeJS.Platform) => platform === "win32" ? undefined : process.getuid?.();

// Why this program is not started, or null. Every link on the way counts too.
// Without a user, as on Windows, nothing is known about who may change it.
export function refusalOf(program: string, platform = process.platform, user = thisUser(platform)): string | null {
  try {
    const steps = trail(program), last = steps.at(-1)!;
    if (user !== undefined && !closedWay(steps.slice(0, -1), user, platform)) return problems.open;
    if (!lstatSync(last).isFile()) return problems.file;
    accessSync(last, constants.X_OK);
    return user !== undefined && !closed(last, user, platform) ? problems.open : null;
  } catch { return problems.file; }
}

// What the first line of a script names to run it. path: the program there. name: the
// one that env then takes from the PATH, as for the codex of npm, which takes node.
// Null: no script. "read": it cannot be read. "script": its line is written in another way.
type Runner = { path: string; name: string | null };
function runnerOf(program: string): Runner | null | "read" | "script" {
  let file: number | undefined;
  try {
    file = openSync(program, "r");
    const start = Buffer.alloc(1_024);
    const text = start.toString("utf8", 0, readSync(file, start));
    if (!text.startsWith("#!")) return null;
    // Some systems cut a longer line off, which then names something else.
    const [line] = text.split("\n") as [string];
    const [, path, rest = ""] = Buffer.byteLength(line) > 255 || /[\r\0\ufffd]/.test(line) ? [] : /^#![ \t]*(\S+)(?:[ \t]+(.*))?$/.exec(line) ?? [];
    if (!path || !isAbsolute(path)) return "script";
    // More words could name another program, or a file that is loaded first. The letters
    // e, u and x are let through for every runner, because shell scripts often have them.
    const words = rest.replace(/(^|[ \t])-[eux]+[ \t]*$/, "").trim();
    if (basename(path) !== "env") return words ? "script" : { path, name: null };
    const [, name] = /^(?:-S[ \t]*)?(\w[\w.+-]*)$/.exec(words) ?? [];
    return name && name.toLowerCase() !== "env" && runnerOf(path) === null ? { path, name } : "script";
  } catch (error) {
    // One that is not there cannot be started either, and that is said then.
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "read";
  } finally { if (file !== undefined) closeSync(file); }
}

// Which chats say that they work where a file is. A chat in the home folder, or above
// it, counts for everything in the home folder. Folders add up over the years, so
// the disk is asked once for each folder and once for each file.
function whoWorksAt(places: readonly Place[], home: string): (file: string) => Place[] {
  const homes = [home, real(home)].map(plain), found = new Map<string, Place[]>();
  const folders = new Map<string, { wide: string[]; theirs: Place[] }>();
  for (const place of places) if (isAbsolute(place.folder)) {
    const key = plain(place.folder), known = folders.get(key);
    if (known) { known.theirs.push(place); continue; }
    const wide = [key, plain(real(place.folder))].flatMap(folder => homes.some(item => holds(folder, item)) ? homes : [folder]);
    folders.set(key, { wide: [...new Set(wide)], theirs: [place] });
  }
  return file => {
    let theirs = found.get(file);
    if (!theirs) {
      const items = folders.size ? [...new Set(placesOf(file).map(plain))] : [];
      found.set(file, theirs = [...folders.values()].flatMap(({ wide, theirs }) => wide.some(folder => items.some(item => holds(folder, item))) ? theirs : []));
    }
    return theirs;
  };
}
// written: folders where chats and other programs write, so nothing is started from
// there. named: the operator chose the program with its full path.
export type Rules = { named?: boolean; home?: string; written?: string[]; platform?: NodeJS.Platform; user?: number };
const writtenHere = (platform: NodeJS.Platform) => [checkout, process.cwd(), tmpdir(), ...platform === "win32" ? [] : ["/tmp", "/var/tmp"]];
// npm puts such folders of the checkout in front.
const barred = (folder: string, written: string[], home: string) => inOneOf(folder, written, home) || /[\\/]node_modules[\\/]\.bin$/.test(resolve(folder));
// The folders of a PATH where nobody else can put a program, and whose programs of
// these names are safe too.
function safeFolders(path: string, needs: string[], { home, written, platform, user }: Omit<Required<Rules>, "named" | "user"> & { user: number | undefined }) {
  return path.split(delimiter).filter(folder => {
    try {
      return isAbsolute(folder) && !barred(folder, written, home)
        && (user === undefined || closed(folder, user, platform) && closedWay(trail(folder), user, platform))
        && needs.map(name => join(folder, name)).filter(exists).every(file => !inOneOf(file, written, home) && refusalOf(file, platform, user) === null);
    } catch { return false; }
  });
}
export type Place = { agent: string; folder: string };
type Start = { path: string } | { places: Place[] } | { why: string };
// Never an empty PATH. That one means the folder where the program is started.
const system = (platform: NodeJS.Platform) => platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32") : "/usr/bin:/bin";
// What a program is started with, or the folders of chats that keep it from being
// started, or why else it is not. The word of the operator covers the program that he
// named, not what runs it. path: the folders of the PATH that are safe and where no
// chat works, or a chat could have a program of its own run in the place of node. When
// none is left, those of the system, with the same checks.
export function startOf(program: string, path: string, places: readonly Place[], { named = false, platform = process.platform,
  home = homedir(), written = writtenHere(platform), user = thisUser(platform) }: Rules = {}): Start {
  const at = whoWorksAt(places, home);
  const blocked = (found: Place[]) => ({ places: [...new Set(found)] });
  const own = named ? [] : at(program);
  if (own.length) return blocked(own);
  // from: the folder where the last runner was found, or null.
  function follow(path: string): { start: Start; from: string | null } {
    const needs = [platform === "win32" ? "node.exe" : "node"];
    const safe = (path: string) => safeFolders(path, needs, { home, written, platform, user })
      .map(folder => ({ folder, theirs: [folder, ...needs.map(name => join(folder, name)).filter(exists)].flatMap(at) }));
    const free = (fit: ReturnType<typeof safe>) => fit.filter(({ theirs }) => !theirs.length).map(({ folder }) => folder);
    let file = program, from: string | null = null;
    // A runner can be a script itself. Each new name can take folders out, so it begins again.
    for (let step = 0; step < 8; step++) {
      const fit = safe(path), runner = runnerOf(file);
      if (runner === null) {
        const left = free(fit).join(delimiter) || free(safe(system(platform))).join(delimiter);
        return { start: left ? { path: left } : { why: problems.path }, from };
      }
      if (typeof runner === "string") return { start: { why: problems[runner] }, from };
      if (inOneOf(runner.path, written, home) || refusalOf(runner.path, platform, user) !== null) return { start: { why: problems.runnerOpen }, from };
      const theirs = at(runner.path);
      if (theirs.length) return { start: blocked(theirs), from };
      const { name } = runner;
      if (name === null) file = runner.path;
      else if (!needs.includes(name)) { needs.push(name); file = program; from = null; }
      else {
        const has = (folder: string) => exists(join(folder, name));
        const first = free(fit).find(has), others = fit.filter(({ folder }) => has(folder));
        if (first === undefined) return { start: others.length ? blocked(others.flatMap(({ theirs }) => theirs)) : { why: problems.runner }, from };
        file = join(first, name);
        from = first;
      }
    }
    return { start: { why: problems.script }, from };
  }
  // A folder whose runner is a script that cannot be started safely is left out too.
  const left = new Set(path.split(delimiter)), failed: Start[] = [];
  for (;;) {
    const { start, from } = follow([...left].join(delimiter));
    if ("path" in start) return start;
    failed.push(start);
    if (from === null) return failed.find(item => "places" in item) ?? failed[0]!;
    left.delete(from);
  }
}

// What the file beside the program says, for the program of the extension, a
// plain download and the package of npm. Null when none is there.
function versionOf(program: string): string | null {
  const folder = dirname(real(program));
  for (const [file, name] of [["codex-package.json", null], ["../codex-package.json", null], ["../package.json", "@openai/codex"]] as const) {
    try {
      const path = join(folder, file);
      const info = lstatSync(path);
      if (!info.isFile() || info.size > 65_536) continue;
      const { version, name: said } = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown; name?: unknown };
      if ((name === null || said === name) && typeof version === "string" && /^[0-9A-Za-z.+-]{1,64}$/.test(version)) return version;
    } catch { /* Not there, or something else. */ }
  }
  return null;
}

// The program of the newest Codex extension in this folder.
function inExtensions(folder: string, platform: NodeJS.Platform, arch: NodeJS.Architecture) {
  const [newest] = names(folder).flatMap(name => {
    const [, ...parts] = extension.exec(name) ?? [];
    return parts.length && (parts[3] === undefined || parts[3] === `${platform}-${arch}`) ? [{ name, version: parts.slice(0, 3).map(Number) }] : [];
  }).sort((a, b) => b.version[0]! - a.version[0]! || b.version[1]! - a.version[1]! || b.version[2]! - a.version[2]!);
  return newest && join(folder, newest.name, "bin", `${systems[platform]}-${machines[arch]}`, platform === "win32" ? "codex.exe" : "codex");
}

export function findCodex({ env = process.env, home = homedir(), platform = process.platform, arch = process.arch,
  name = "codex", onlyPath = false, user = thisUser(platform), written = writtenHere(platform) }: {
  env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform; arch?: NodeJS.Architecture;
  // The program to look for on the PATH, and whether only there. See codexNamed().
  name?: string; onlyPath?: boolean;
  user?: number;
  written?: string[];
} = {}): Found {
  const programs: CodexProgram[] = [], refused: CodexSearch["refused"] = [];
  const rules = { home, written, platform, ...user !== undefined && { user } };
  // A folder of the PATH can be relative.
  const folders = (env.PATH ?? "").split(delimiter).filter(folder => isAbsolute(folder) && !barred(folder, written, home));
  function add(program: string, from: CodexProgram["from"]) {
    let why = !exists(program) ? problems.missing : inOneOf(program, written, home) ? problems.workspace : refusalOf(program, platform, user);
    if (!why) {
      const start = startOf(program, env.PATH ?? "", [], rules);
      if ("why" in start) why = start.why;
    }
    if (why) refused.push({ program, from, why });
    else programs.push({ program, from, version: versionOf(program) });
    return !why;
  }
  // A .cmd file of Windows needs a shell, and none is used.
  const file = platform === "win32" && !/\.exe$/i.test(name) ? `${name}.exe` : name;
  for (const folder of folders) if (exists(join(folder, file)) && add(join(folder, file), "path")) break;
  if (!onlyPath) for (const [from, place] of editors) {
    const program = inExtensions(join(home, place, "extensions"), platform, arch);
    if (program) add(program, from);
  }
  // The launcher that npm writes is named where nothing else can be started, so that nobody
  // is told to install what is there.
  if (platform === "win32" && !programs.length) {
    const launcher = folders.map(folder => join(folder, name.replace(/\.(exe|cmd)$/i, "") + ".cmd")).find(exists);
    if (launcher) refused.push({ program: launcher, from: "path", why: problems.launcher, launcher: true });
  }
  return { programs, refused, path: safeFolders(env.PATH ?? "", [platform === "win32" ? "node.exe" : "node"], { home, written, platform, user }).join(delimiter), ...platform === "win32" && { unchecked: true as const } };
}

// Why a full path cannot be what --codex names, or null. Without a shell Windows starts
// no .cmd or .ps1, and the wake would fail only when a message waits. A name with a colon
// is a part of another file, and a path without a drive depends on where this runs.
export const badName = (codex: string, platform = process.platform): string | null =>
  platform === "win32" && win32.isAbsolute(codex) && (!/\.exe$/i.test(codex) || win32.basename(codex).includes(":") || !/^([a-z]:|[\\/])[\\/]/i.test(codex))
    ? "On Windows --codex needs the full path of a program, with its drive, that ends in .exe. AgentRelay uses no shell, so it cannot start a file such as codex.cmd. " +
      "The package of npm may hold a codex.exe that you can name."
    : null;

// What --codex says. A full path is the word of the operator. A plain name is looked
// for on the PATH, with the checks of a program that was found.
// options: only for tests.
export const codexNamed = (codex: string | undefined, options: Parameters<typeof findCodex>[0] = {}): string | FindCodex =>
  codex === undefined ? () => findCodex(options) : isAbsolute(codex) ? codex : () => findCodex({ ...options, name: codex, onlyPath: true });
