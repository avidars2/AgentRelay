// The rules for paths that need no disk: which text is refused, which places are closed,
// and which folder holds a path. The system is an argument, so the rules of Windows are
// tested on a Mac. Nothing here opens, resolves or lists anything. See disk.ts for that.
import { posix, win32 } from "node:path";
import { transferLimits } from "../../../dashboard/src/shared/transfer.js";

export type System = "darwin" | "win32" | "linux";
// home: the home folder of the operator. homes: the folders that hold the homes of all
// users. closed: folders and files that are closed with all that is in them. keys: see keyPlaces().
export type Places = { system: System; home: string; homes: string[]; closed: string[]; keys?: string[] };

// Two names that a disk can take for one. Upper case first, because the letter ſ has s as
// its upper case and is no upper case letter of its own. Fit for forbidding, never for allowing.
export const loose = (name: string) => name.normalize("NFC").toUpperCase().toLowerCase().normalize("NFC");

// Closed by name wherever they are. .git is a file in a worktree and a submodule.
const closedNames = new Set([".ssh", ".gnupg", ".aws", ".git", ".trash", ".trashes", "$recycle.bin", "system volume information"]);
// Closed on each drive of Windows, whatever the environment says.
const windowsFolders = new Set(["windows", "windows.old", "boot", "program files", "program files (x86)", "programdata", "recovery"]);
const systemFolders: Record<System, string[]> = {
  darwin: ["/System", "/Library", "/Applications", "/usr", "/bin", "/sbin", "/opt", "/etc", "/private", "/dev", "/cores", "/tmp", "/var"],
  linux: ["/etc", "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/opt", "/boot", "/dev", "/proc", "/sys", "/run", "/var", "/tmp", "/root", "/snap"],
  win32: []
};

// NUL.txt means the device as well, and so does "NUL .txt".
const device = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(?:\.|:|$)/i;
export const isDevice = (name: string) => device.test(name);

// The folders and the last name of a full path, with the root as the first part.
export function partsOf(path: string, system: System): string[] {
  const parts = path.split(system === "win32" ? /[\\/]/ : "/").filter(Boolean);
  return system === "win32" ? parts : ["/", ...parts];
}

// Step 1. Whether this text is no path that may even be looked at. On Windows a look at a
// network path can already send the sign-in of the user to that computer.
export function badPath(path: string, system: System): boolean {
  const { pathLength, pathParts } = transferLimits;
  if (path.length > pathLength || /[\p{Cc}\p{Cs}]/u.test(path)) return true;
  if (system === "win32" ? !/^[a-z]:[\\/]/i.test(path) : !path.startsWith("/")) return true;
  const rest = path.slice(system === "win32" ? 3 : 1), parts = rest.split(system === "win32" ? /[\\/]/ : "/");
  // One separator at the end is common for a folder, and the root has nothing behind it.
  if (parts.at(-1) === "") parts.pop();
  if (parts.length > pathParts || parts.some(part => part === "" || part === "." || part === "..")) return true;
  if (system === "win32") return parts.some(part => /[:*?"<>|]|[. ]$/.test(part) || isDevice(part));
  if (system !== "darwin") return false;
  // .vol opens a file by its number, and .nofollow and .resolve change how a path is read.
  const [first = "", ...others] = parts;
  return first.startsWith(".") || ["net", "network", "dev"].includes(loose(first)) || [first, ...others].some(part => loose(part) === "..namedfork");
}

// Whether a path is this folder or in it, compared as loosely as a disk could. Only for forbidding.
function looselyIn(path: string[], folder: string[]) {
  return folder.length <= path.length && folder.every((part, at) => loose(part) === loose(path[at]!));
}
export const isIn = (path: string, folder: string, system: System) => looselyIn(partsOf(path, system), partsOf(folder, system));
// Directly in a home folder, everything that starts with a dot is closed.
export const hidden = (name: string) => name.startsWith(".");

// Whether this is a home, or the folder of all homes, on another drive of a Mac, or lies in such a home.
function awayHome(names: string[], system: System): "home" | "in" | null {
  if (system !== "darwin" || names.length < 3 || loose(names[0]!) !== "volumes" || loose(names[2]!) !== "users") return null;
  return names.length > 4 ? "in" : "home";
}

// The data of a repository. As a folder it goes along in a folder that is sent or arrives, and stays closed by itself.
// It compares loosely, though it also lets something through: a folder that is only named alike, such as one with a dotless i,
// goes along with the mark. That is harmless, because any other folder goes along too.
export const isGit = (name: string) => loose(name) === ".git";
// Whether an entry of a folder is a link. The type in the list of a folder on Windows shows each kind of
// reparse point, and lstat() of Node only a link and a junction.
export const isLink = (system: System, stats: { isSymbolicLink(): boolean }, entry: { isSymbolicLink(): boolean }) =>
  stats.isSymbolicLink() || system === "win32" && entry.isSymbolicLink();

// Step 2. Whether a path is in a closed place, by its text alone. disk.ts compares the
// numbers of the folders as well, because one folder can have several names.
// sent: the folder that is sent as a whole, or in which one arrives. Below it, and nowhere else, the name .git closes nothing.
export function isClosed(path: string, places: Places, sent: string | null = null): boolean {
  const { system } = places, parts = partsOf(path, system), home = partsOf(places.home, system);
  const names = parts.slice(1), inHome = looselyIn(parts, home);
  const below = sent !== null && holds(sent, path, system) ? partsOf(sent, system).length - 1 : Infinity;
  if (names.some((name, at) => closedNames.has(loose(name)) && !(at >= below && isGit(name)) || system === "linux" && /^\.trash-/i.test(name))) return true;
  if (system === "win32" && windowsFolders.has(loose(names[0] ?? ""))) return true;
  // A home can lie in a folder of the system, such as /var/home. That does not close the home.
  const around = (folder: string) => inHome && systemFolders[system].includes(folder) && isIn(places.home, folder, system);
  if (places.closed.some(folder => looselyIn(parts, partsOf(folder, system)) && !around(folder))) return true;
  if (inHome) return hidden(parts[home.length] ?? "") || system === "win32" && loose(parts[home.length] ?? "").startsWith("ntuser.dat");
  // A copy of a home on another drive of a Mac.
  if (awayHome(names, system) === "in" && (hidden(names[4]!) || loose(names[4]!) === "library")) return true;
  // The homes on another drive of Windows.
  if (system === "win32" && names.length > 1 && loose(names[0]!) === "users") return true;
  // The folder of all homes itself is no home. tooWide() is for that one.
  return places.homes.some(folder => {
    const homes = partsOf(folder, system);
    return parts.length > homes.length && looselyIn(parts, homes) && !looselyIn(home, parts);
  });
}

// Whether a folder can neither be approved nor sent as a whole because it is a home
// folder, holds one, or is the root of a drive. volume: it is the top of a drive, which
// only the disk can tell.
export function tooWide(folder: string, places: Places, volume: boolean): boolean {
  const { system } = places, parts = partsOf(folder, system);
  return volume || parts.length === 1 || system === "darwin" && parts.length === 2 && loose(parts[1]!) === "volumes" || awayHome(parts.slice(1), system) === "home" ||
    [places.home, ...places.homes].some(home => looselyIn(partsOf(home, system), parts));
}

// Step 4. Whether an approved folder holds a path. Both have to come from the disk. Part
// by part and exact, so /work/game does not hold /work/game-keys, and nothing is folded.
export function holds(folder: string, path: string, system: System): boolean {
  const outer = partsOf(folder, system), inner = partsOf(path, system);
  return outer.length < inner.length && outer.every((part, at) => part === inner[at]);
}
// Whether one of two places is the other or lies in it, as loosely as a disk could compare
// them. Only for forbidding: what the operator refused is not asked again by another way in.
export function touches(one: string, other: string, system: System): boolean {
  const a = partsOf(one, system), b = partsOf(other, system);
  return looselyIn(a, b) || looselyIn(b, a);
}
// Folders that hold a bit of everything. A chat chooses the file, so the folder of the file is
// not offered to be approved when it is one of these (M28). By name wherever it is, because
// they can be moved. A cloud folder with a name of its own is not known here.
const broadNames = new Set(["documents", "my documents", "desktop", "downloads", "pictures", "movies", "videos", "music", "public", "shared drives"]);
const cloudName = /^(?:onedrive|google ?drive|my drive|dropbox|icloud ?drive|box(?: sync)?$|nextcloud|owncloud|pcloud|proton ?drive|mega(?:sync)?$|creative cloud files)/;
export function broad(folder: string, places: Places, volume: boolean): boolean {
  const name = loose(partsOf(folder, places.system).at(-1)!);
  return tooWide(folder, places, volume) || broadNames.has(name) || cloudName.test(name);
}
// The parts of a path below a folder that holds it.
export const below = (folder: string, path: string, system: System) =>
  partsOf(path, system).slice(partsOf(folder, system).length);

// Where keys and sign-ins lie. Their files are closed by number as well, so also by a second name in another place. A short
// list on purpose: all of ~/Library or ~/.cache holds the stores of package managers, whose files have second names
// in each project. The most important ones come first, because the time to read them has a limit.
const signIns = { claude: [".credentials.json", ".claude.json"], codex: ["auth.json", ".credentials.json"], gemini: ["oauth_creds.json", "mcp-oauth-tokens.json", "gemini-credentials.json"] };
export type ClientFolders = Record<keyof typeof signIns, string[]>;
// clients: the folders that hold the data of each client, beside those in the home. data: that of AgentRelay.
export function keyPlaces(system: System, home: string, clients: ClientFolders, data: string[]): string[] {
  const { join } = system === "win32" ? win32 : posix, all: ClientFolders = { claude: [join(home, ".claude"), ...clients.claude], codex: [join(home, ".codex"), ...clients.codex], gemini: [join(home, ".gemini"), ...clients.gemini] };
  const files = (Object.keys(signIns) as (keyof typeof signIns)[]).flatMap(client => all[client].flatMap(folder => signIns[client].map(name => join(folder, name))));
  return [...new Set([...files, ...data, ...[[".ssh"], [".gnupg"], [".aws"], ...system === "darwin" ? [["Library", "Keychains"]] : [],
    [".config", "gh"], [".azure"], [".kube"], [".docker"], [".config", "gcloud"]].map(names => join(home, ...names))])];
}

type Environment = Record<string, string | undefined>;
// own: the data of AgentRelay and the checkout that the service runs from. data: only the first of them.
export function closedPlaces({ system, home, env, own, data = [] }: { system: System; home: string; env: Environment; own: string[]; data?: string[] }): Places {
  const { join, isAbsolute, normalize, parse } = system === "win32" ? win32 : posix;
  // As it is given and without . and .. in it. A path on Windows without a drive is on the drive of whoever uses it.
  const drives = system === "win32" ? [...new Set([parse(home).root, "C:\\"])] : [];
  const given = (...names: string[]) => names.flatMap(name => {
    const value = system === "win32" ? env[name]?.replace(/^\\\\\?\\(?=[a-z]:)/i, "") : env[name];
    if (value === undefined || !isAbsolute(value)) return [];
    return [value, ...system === "win32" && /^[\\/](?![\\/])/.test(value) ? drives.map(drive => win32.normalize(drive + value)) : [normalize(value)]];
  });
  // A client can keep its data elsewhere when one of these names a folder.
  const clients = given("CLAUDE_CONFIG_DIR", "CODEX_HOME", "GEMINI_CLI_HOME");
  // The last one names a home, and the data lies in a folder of it.
  const keys = keyPlaces(system, home, { claude: given("CLAUDE_CONFIG_DIR"), codex: given("CODEX_HOME"), gemini: given("GEMINI_CLI_HOME").map(folder => join(folder, ".gemini")) }, data);
  if (system !== "win32") return { system, home, homes: [system === "darwin" ? "/Users" : "/home"], keys,
    closed: [...systemFolders[system], ...system === "darwin" ? [join(home, "Library")] : [], ...clients, ...own] };
  return { system, home, homes: [...new Set([join(parse(home).root, "Users"), "C:\\Users"])], keys,
    closed: [join(home, "AppData"), ...given("SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData", "APPDATA", "LOCALAPPDATA"), ...clients, ...own] };
}
