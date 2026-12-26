// The rules for the received folder that need no disk: where it is by default, what marks a
// project or a cloud folder, and how a finished transfer is called. disk.ts uses them.
import { posix, win32 } from "node:path";
import type { NearCode } from "../../../dashboard/src/shared/received.js";
import type { TransferRow } from "../../../dashboard/src/shared/transfer.js";
import { transferIdShape } from "./contract.js";
import { badName } from "./names.js";
import { isIn, loose, partsOf, type Places, type System } from "./places.js";

// Until all of a transfer has come, it lies in the received folder as .incoming-<id>, with a random id
// made on this computer. So its final name is one move from one name to another in the same folder.
export const incoming = ".incoming-";
export const partFolder = (id: string) => incoming + id;
export const isPartId = (name: string) => transferIdShape.safeParse(name).success && name === name.toLowerCase();
// The id of a part by the name of its folder, or null.
export const partIdOf = (name: string) => name.startsWith(incoming) && isPartId(name.slice(incoming.length)) ? name.slice(incoming.length) : null;

// The test file, which is written and removed again in one step. A child that was ended in that moment leaves it there.
export const testFile = (id: string) => `${incoming}test-${id}`;
export const isTestFile = (name: string) => name.startsWith(testFile("")) && isPartId(name.slice(testFile("").length));

// The folders that may not lie in, around or at the received one. chats: where chats said that they work.
export type Nearby = { approved: string[]; chats: string[] };
// there: the folder exists. filled: something is in it.
export type Place = { ok: true; real: string; there: boolean; filled: boolean; cloud: boolean; near: NearCode[] };
// strange: what else has a name with .incoming in front, and parts that could not be removed, at most 20 names. held: the kept parts that are there. here: for each finished folder, whether it is still there.
// more: the time was over before all was removed.
export type Tidied = { ok: true; strange: string[]; held: string[]; here: boolean[]; more: boolean };
export type Weight = { ok: true; files: number; bytes: bigint; whole: boolean };

const marks = new Set([".git", ".hg", ".svn", ".p4config", "package.json", "agents.md", "claude.md", "gemini.md"]);
export const projectMark = (name: string) => marks.has(loose(name));

// Not every cloud program can be known. The page has to say so.
const cloudName = /^(?:onedrive|google ?drive|my drive|dropbox|icloud ?drive|cloudstorage|mobile documents|box(?: sync)?$|nextcloud|owncloud|pcloud|proton ?drive|mega(?:sync)?$|creative cloud files)/;
const cloudMarks = /^(?:\.dropbox(?:\.cache|\.device)?|\.tmp\.drive(?:download|upload)|\.(?:nextcloud|owncloud)sync\.log|\.sync_[0-9a-f]+\.db)$/;
export const cloudMark = (name: string) => cloudMarks.test(loose(name));
export function inCloud(path: string, { system, home }: Places): boolean {
  if (partsOf(path, system).some(name => cloudName.test(loose(name)))) return true;
  // macOS can keep both of these in iCloud, and the path does not show it.
  return system === "darwin" && ["Documents", "Desktop"].some(name => isIn(path, posix.join(home, name), system));
}

// Only a text. Nothing is made or looked at.
export const standardPlace = (downloads: string, system: System) => (system === "win32" ? win32 : posix).join(downloads, "AgentRelay");
export const downloadsBelow = (home: string) => posix.join(home, "Downloads");
// Windows lets a user move Downloads, and then the path in the profile is wrong. The script is
// a constant. ask runs it and gives what it printed, or null.
export const downloadsScript = "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
  "[Console]::Out.Write((New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path)";
export async function downloadsOf(system: System, home: string, ask: (script: string) => Promise<string | null>): Promise<string | null> {
  if (system !== "win32") return downloadsBelow(home);
  const said = (await ask(downloadsScript))?.trim();
  return said && /^[a-z]:[\\/]/i.test(said) ? said : null;
}

// The folder of a finished transfer, such as "0012 Rock" or "0013 Rock and 2 more" (M40).
// first: the sent folder, or the first file. The files in it keep their exact names.
const longest = 60;
export function finishedName(number: number, first: string, kind: "file" | "folder", more: number): string {
  const stem = kind === "file" ? first.replace(/(?<=.)\.[^.]*$/, "") : first;
  let short = "";
  for (const letter of stem.replace(/^[. ]+/, "")) { if (short.length + letter.length > longest) break; short += letter; }
  short = short.replace(/[. ]+$/, "");
  const name = `${String(number).padStart(4, "0")} ${short || "transfer"}${more ? ` and ${more} more` : ""}`;
  if (badName([name])) throw new Error("No name for a finished transfer");
  return name;
}
// A checked list for the child: how deep a row lies, its own name, and its size, or null for a folder. The
// list is sorted and each folder has its row, so the rows in a folder follow on it.
export type Twig = [depth: number, name: string, bytes: number | null];
export const twigs = (rows: readonly TransferRow[]): Twig[] => rows.map(row => [row.parts.length, row.parts.at(-1)!, row.kind === "file" ? row.bytes : null]);

// A file that the system of this computer makes for itself and may put beside what arrived. It counts for
// nothing in the comparison with the accepted list. isListed: whether that name is in the list, in the same folder.
export const systemFile = (name: string, isListed: (name: string) => boolean, system: System) =>
  system === "darwin" ? name === ".DS_Store" || name.startsWith("._") && isListed(name.slice(2))
  : system === "win32" && (name === "Thumbs.db" || name === "desktop.ini");

// The longest path that each system takes. macOS and Linux count bytes, Windows counts characters.
const longestPath: Record<System, number> = { darwin: 1_023, linux: 4_095, win32: 259 };
// Whether a transfer would get a path that is too long, under its first name or under its final one.
export function tooLong(place: string, names: string[], rows: readonly TransferRow[], system: System): boolean {
  const size = (text: string) => system === "win32" ? text.length : Buffer.byteLength(text);
  const most = (texts: string[]) => texts.reduce((longest, text) => Math.max(longest, size(text)), 0);
  return size(place) + 1 + most(names) + 1 + most(rows.map(({ parts }) => parts.join("/"))) > longestPath[system];
}

// The mark that a file came from another computer (M43). With it macOS and Windows check a program
// before it runs for the first time. The cost: the system can hold back a program or a plug-in for
// an engine until the operator allows it. This is the strict choice until the owner has decided.
// false leaves every arriving file without a mark.
export const markArrivals = true;
// On Windows the mark is a second stream of the file, and the child writes it with the file.
export const windowsMark = { stream: ":Zone.Identifier", text: "[ZoneTransfer]\r\nZoneId=3\r\n" } as const;
