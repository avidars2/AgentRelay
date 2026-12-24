// Finds the Codex program that wakes a chat. It reads names in the folders of the
// PATH and in the folder where VS Code keeps its extensions, the owner and the
// permissions of what it found, its first line, and the small file beside a program that names its
// version. It starts nothing, changes nothing and reads no state of Codex.
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { CodexProgram, CodexSearch } from "../../../dashboard/src/contracts.js";

// path: the folders of the PATH that a found program is started with. Its launcher
// takes Node from there.
export type Found = CodexSearch & { path?: string };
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
  runner: "It is a script, and the program that runs it was not found in a safe folder of the PATH."
};
const checkout = fileURLToPath(new URL("../../../..", import.meta.url));

const names = (folder: string) => { try { return readdirSync(folder); } catch { return []; } };
const exists = (file: string) => { try { lstatSync(file); return true; } catch { return false; } };
const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };

// Whether a path is this folder or in it. Without case, as on macOS and Windows.
export function inside(path: string, folder: string) {
  const way = relative(resolve(folder).toLowerCase(), resolve(path).toLowerCase());
  return way !== ".." && !way.startsWith(".." + sep) && !isAbsolute(way);
}
// The folders that this program itself knows. One that holds the whole home folder
// says nothing about one program in it. For the folder of a chat see startOf().
export const inOneOf = (path: string, folders: Iterable<string>, home = homedir()) => [...folders].some(folder =>
  isAbsolute(folder) && [folder, real(folder)].some(place => !inside(home, place) && [path, real(path)].some(item => inside(item, place))));

// Only this user, the system, and on macOS its administrators may write. Windows
// has no such marks, so there nothing is known. shared: a folder such as /tmp may
// be open to all when nobody can replace what others have put there.
function closed(path: string, user: number, platform: NodeJS.Platform, shared = false) {
  const { uid, gid, mode } = statSync(path);
  const group = gid === 0 || (platform === "darwin" && gid === 80) || (gid === user && gid === process.getgid?.());
  return (uid === user || uid === 0) && (shared && !!(mode & 0o1000) || !(mode & 0o002) && (!(mode & 0o020) || group));
}
// Every folder on the way to this one, and of every link on it, as it really is. The
// links are followed one by one, so that nobody else can move any of them.
function closedWay(folder: string, user: number, platform: NodeJS.Platform, links = { left: 20 }): boolean {
  let at = parse(folder).root;
  if (!closed(at, user, platform, true)) return false;
  for (const part of relative(at, folder).split(sep).filter(Boolean)) {
    const next = join(at, part);
    if (!lstatSync(next).isSymbolicLink()) at = next;
    else {
      if (links.left-- <= 0 || !ownLink(next, user)) return false;
      const target = resolve(at, readlinkSync(next));
      if (!closedWay(target, user, platform, links)) return false;
      at = realpathSync(target);
    }
    if (!closed(at, user, platform, true)) return false;
  }
  return true;
}
// In a folder that is open to all, a link can be of somebody else.
const ownLink = (link: string, user: number) => [0, user].includes(lstatSync(link).uid);
const thisUser = (platform: NodeJS.Platform) => platform === "win32" ? undefined : process.getuid?.();

// Why this program is not started, or null. Every link on the way counts too.
// Without a user, as on Windows, nothing is known about who may change it.
export function refusalOf(program: string, platform = process.platform, user = thisUser(platform)): string | null {
  try {
    let at = program;
    for (let links = 0; ; links++) {
      if (user !== undefined && !closedWay(dirname(at), user, platform)) return problems.open;
      const info = lstatSync(at);
      if (!info.isSymbolicLink()) {
        if (!info.isFile()) return problems.file;
        break;
      }
      if (links >= 10) return problems.file;
      if (user !== undefined && !ownLink(at, user)) return problems.open;
      at = resolve(realpathSync(dirname(at)), readlinkSync(at));
    }
    accessSync(at, constants.X_OK);
    return user !== undefined && !closed(at, user, platform) ? problems.open : null;
  } catch { return problems.file; }
}

// The program that a script takes from the PATH to run it, or null. The codex of
// npm is such a script and takes node.
function interpreterOf(program: string): string | null {
  let file: number | undefined;
  try {
    file = openSync(program, "r");
    const start = Buffer.alloc(200);
    const [, name] = /^#!\s*\/usr\/bin\/env\s+(?:-S\s+)?([\w.-]+)/.exec(start.toString("utf8", 0, readSync(file, start))) ?? [];
    return name ?? null;
  } catch { return null; } finally { if (file !== undefined) closeSync(file); }
}

// Whether a program is in the folder where a chat says that it works. A chat in the
// home folder, or above it, counts for everything in the home folder.
function worksAt(program: string, folder: string, home: string) {
  return isAbsolute(folder) && [folder, real(folder)].some(place =>
    [program, real(program)].some(item => inside(item, inside(home, place) ? home : place)));
}
export type Place = { agent: string; folder: string };
// What a program is started with, or the agents whose folders keep it from being
// started: it is in one, or the program that runs it is found only there. path: the
// folders of the PATH. Those where a chat works are left out, or a chat could have
// a program of its own run in the place of node.
export function startOf(program: string, path: string, places: readonly Place[], named = false, home = homedir()): { path: string } | { agents: string[] } {
  const at = (file: string) => places.filter(({ folder }) => worksAt(file, folder, home)).map(({ agent }) => agent);
  const own = named ? [] : at(program);
  if (own.length) return { agents: [...new Set(own)] };
  const needs = interpreterOf(program);
  const folders = path.split(delimiter).filter(isAbsolute).map(folder => {
    const has = ["node", ...needs ? [needs] : []].map(name => join(folder, name)).filter(exists);
    return { folder, runs: needs !== null && has.includes(join(folder, needs)), agents: [folder, ...has].flatMap(at) };
  });
  const free = folders.filter(({ agents }) => !agents.length);
  const running = folders.filter(({ runs }) => runs);
  if (running.length && !free.some(({ runs }) => runs)) return { agents: [...new Set(running.flatMap(({ agents }) => agents))] };
  return { path: free.map(({ folder }) => folder).join(delimiter) };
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
  name = "codex", onlyPath = false, user = thisUser(platform), written = [checkout, process.cwd(), tmpdir(), ...platform === "win32" ? [] : ["/tmp", "/var/tmp"]] }: {
  env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform; arch?: NodeJS.Architecture;
  // The program to look for on the PATH, and whether only there. See codexNamed().
  name?: string; onlyPath?: boolean;
  user?: number;
  // Folders where chats and other programs write, so no program is taken from there.
  written?: string[];
} = {}): Found {
  const programs: CodexProgram[] = [], refused: CodexSearch["refused"] = [];
  const barred = (path: string) => inOneOf(path, written, home) || /[\\/]node_modules[\\/]\.bin$/.test(resolve(path));
  // npm puts folders of the checkout in front. Another folder can be relative.
  const folders = (env.PATH ?? "").split(delimiter).filter(folder => isAbsolute(folder) && !barred(folder));
  function add(program: string, from: CodexProgram["from"]) {
    const why = !exists(program) ? problems.missing : inOneOf(program, written, home) ? problems.workspace : refusalOf(program, platform, user)
      ?? (interpreterOf(program) !== null && !safe.some(folder => exists(join(folder, interpreterOf(program)!))) ? problems.runner : null);
    if (why) refused.push({ program, from, why });
    else programs.push({ program, from, version: versionOf(program) });
    return !why;
  }
  // A program there that runs scripts must be as safe as the script.
  const safe = folders.filter(folder => {
    try {
      const node = join(folder, platform === "win32" ? "node.exe" : "node");
      return (user === undefined || closed(folder, user, platform) && closedWay(folder, user, platform))
        && (!exists(node) || !inOneOf(node, written, home) && refusalOf(node, platform, user) === null);
    } catch { return false; }
  });
  // A .cmd file of Windows needs a shell, and none is used.
  const file = platform === "win32" && !/\.exe$/i.test(name) ? `${name}.exe` : name;
  for (const folder of folders) if (exists(join(folder, file)) && add(join(folder, file), "path")) break;
  if (!onlyPath) for (const [from, place] of editors) {
    const program = inExtensions(join(home, place, "extensions"), platform, arch);
    if (program) add(program, from);
  }
  return { programs, refused, path: safe.join(delimiter), ...platform === "win32" && { unchecked: true as const } };
}

// What --codex says. A full path is the word of the operator. A plain name is looked
// for on the PATH, with the checks of a program that was found.
export const codexNamed = (codex: string | undefined): string | FindCodex =>
  codex === undefined ? () => findCodex() : isAbsolute(codex) ? codex : () => findCodex({ name: codex, onlyPath: true });
