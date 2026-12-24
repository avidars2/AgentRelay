// Finds the Codex program that wakes a chat. It reads names in the folders of the
// PATH and in the folder where VS Code keeps its extensions, the owner and the
// permissions of what it found, and the small file beside a program that names its
// version. It starts nothing, changes nothing and reads no state of Codex.
import { accessSync, constants, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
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
  workspace: "It is in a folder where chats or temporary files are written."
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
// A folder that holds the whole home folder says nothing about one program in it.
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
function closedAbove(folder: string, user: number, platform: NodeJS.Platform): boolean {
  const above = dirname(folder);
  return closed(folder, user, platform, true) && (above === folder || closedAbove(above, user, platform));
}
// As it is written and as it really is, because a folder can be a link too.
const closedWay = (folder: string, user: number, platform: NodeJS.Platform) =>
  closedAbove(folder, user, platform) && closedAbove(realpathSync(folder), user, platform);

// Why this program is not started, or null. Every link on the way counts too.
export function refusalOf(program: string, platform = process.platform): string | null {
  const user = platform === "win32" ? undefined : process.getuid?.();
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
      at = resolve(realpathSync(dirname(at)), readlinkSync(at));
    }
    accessSync(at, constants.X_OK);
    return user !== undefined && !closed(at, user, platform) ? problems.open : null;
  } catch { return problems.file; }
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
  written = [checkout, process.cwd(), tmpdir(), ...platform === "win32" ? [] : ["/tmp", "/var/tmp"]] }: {
  env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform; arch?: NodeJS.Architecture;
  // Folders where chats and other programs write, so no program is taken from there.
  written?: string[];
} = {}): Found {
  const programs: CodexProgram[] = [], refused: CodexSearch["refused"] = [];
  const barred = (path: string) => inOneOf(path, written, home) || path.split(/[\\/]/).includes("node_modules") && path.endsWith(".bin");
  // npm puts folders of the checkout in front. Another folder can be relative.
  const folders = (env.PATH ?? "").split(delimiter).filter(folder => isAbsolute(folder) && !barred(folder));
  function add(program: string, from: CodexProgram["from"]) {
    const why = !exists(program) ? problems.missing : inOneOf(program, written, home) ? problems.workspace : refusalOf(program, platform);
    if (why) refused.push({ program, from, why });
    else programs.push({ program, from, version: versionOf(program) });
    return !why;
  }
  // A .cmd file of Windows needs a shell, and none is used.
  const name = platform === "win32" ? "codex.exe" : "codex";
  for (const folder of folders) if (exists(join(folder, name)) && add(join(folder, name), "path")) break;
  for (const [from, place] of editors) {
    const program = inExtensions(join(home, place, "extensions"), platform, arch);
    if (program) add(program, from);
  }
  const user = platform === "win32" ? undefined : process.getuid?.();
  const safe = folders.filter(folder => {
    try { return user === undefined || closed(folder, user, platform) && closedWay(folder, user, platform); } catch { return false; }
  });
  return { programs, refused, path: safe.join(delimiter) };
}
