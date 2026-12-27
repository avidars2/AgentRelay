// What the service and the page both know about the received folder: its states, the fixed
// words for each refusal and the names that a chat is told about. No code here reads a file.
// Keep it free of browser, Node and bundler imports.
import { transferRefusals, type NameParts, type TransferRefusalCode } from "./transfer.js";

const GB = 1_000_000_000;
// reserve: what stays free on the drive. checked: how many bytes may come between two looks at
// the free space. kept: how long a part lies there when nothing moves, in milliseconds.
export const receivedLimits = { reserve: 20 * GB, leastReserve: 5 * GB, checked: 256_000_000, kept: 7 * 86_400_000, noticed: 20 } as const;

// off: no place was chosen, or receiving is switched off. waiting: the folder did not answer in time,
// which is what a question of macOS on the screen looks like. blocked: it cannot be used, see problem.
export const receivedStates = ["ready", "off", "waiting", "blocked", "missing", "space"] as const;
export type ReceivedStateName = typeof receivedStates[number];
// Worth a warning in a place that is in use, and a refusal when it is chosen.
export const nearCodes = ["approved", "chats", "project"] as const;
export type NearCode = typeof nearCodes[number];

// The words for the operator and the page. The other computer gets only those of receivedTold().
export const receivedRefusals = {
  path: "This is not a full path that AgentRelay takes. It needs the full path of a folder on a drive of this computer, without . or .. or * in it.",
  name: "The name of this folder cannot be stored on every computer.",
  closed: "This place, or a place in it, is closed to AgentRelay. Examples are folders with keys, the data of programs, folders of the system, and the data and the checkout of AgentRelay.",
  wide: "This is a home folder, holds one, or is the top of a drive. Choose a folder in it.",
  not_local: "This is on a network drive or on another computer. The received folder has to be on a drive of this computer.",
  missing: "The folder or its drive is not there. AgentRelay makes only the last folder of a path.",
  link: "A link is at this place. The received folder has to be a real folder.",
  kind: "A file is at this place.",
  not_own: "This folder belongs to somebody else, or other users of this computer can write to it.",
  filled: "This folder is not empty, and AgentRelay did not make it. It can be used after you say so.",
  approved: "This folder is an approved folder, or lies in one or around one. What arrives could be sent on without you.",
  chats: "A chat works in this folder, or in one inside or around it.",
  project: "This folder lies in a project, or files that belong to one lie in it. A client or a build could pick up what arrives.",
  running: "A transfer is running. End it first.",
  changed: "The folder changed while AgentRelay used it.",
  above: "AgentRelay cannot get to this folder. A folder above it is locked, or it changed while AgentRelay looked.",
  denied: "AgentRelay may not write to this folder.",
  unreadable: "AgentRelay cannot read this folder, or one above it.",
  slow: "The folder did not answer in time. On a Mac the system may be asking whether AgentRelay may use it.",
  space: "There is too little space.",
  reserve: "At least 5 GB have to stay free.",
  off: "No received folder was chosen.",
  list: "The list of files is not complete, or holds a name that cannot be used here.",
  size: "The other computer sent more or less than it had said.",
  unknown: "This transfer is not known here, or it is not in the right state.",
  taken: "The name is taken.",
  held: "Another program holds a file that arrived.",
  unmarked: "The files could not be marked as coming from another computer.",
  differs: "What lies here is no longer what was accepted. A file or folder is missing, was added or has another size.",
  unnamed: "All files of a transfer are here, but its folder has no final name yet. Nothing removes it until you decide.",
  long: "A path in this transfer would be too long for this computer. A received folder nearer to the top of the drive can help.",
  busy: transferRefusals.busy,
  stopped: transferRefusals.stopped,
  unchecked: "Receiving is not available on Windows yet. The check of the folder has not passed on a real Windows computer.",
  no_guard: "Receiving is not available. This system does not refuse links in a path when AgentRelay opens a file.",
  failed: "The part of AgentRelay that writes files ended by itself."
} as const;
export type ReceivedRefusalCode = keyof typeof receivedRefusals;
// missing: how many bytes too few are free. Only with "space", and only when the space could be read.
export type ReceivedRefusal = { ok: false; code: ReceivedRefusalCode; words: string; needed?: number; reserve?: number; missing?: number };
export const receivedRefusal = (code: ReceivedRefusalCode, more: Pick<ReceivedRefusal, "needed" | "reserve" | "missing"> = {}): ReceivedRefusal =>
  ({ ok: false, code, words: receivedRefusals[code], ...more });
// What the reading side of a transfer calls by another name here.
const others: Partial<Record<TransferRefusalCode, ReceivedRefusalCode>> = { not_plain: "kind", other_device: "changed", same_name: "list", too_many: "list", away: "slow" };
export const asReceived = (code: string): ReceivedRefusalCode =>
  Object.hasOwn(receivedRefusals, code) ? code as ReceivedRefusalCode : Object.hasOwn(others, code) ? others[code as TransferRefusalCode]! : "failed";

// path: for the page of this computer only. near: see nearCodes. cloud: the place looks like it is in a cloud folder.
export type ReceivedState = {
  state: ReceivedStateName; path: string | null; problem: ReceivedRefusal | null; near: NearCode[]; cloud: boolean; reserve: number; free: number | null;
};

const size = (bytes: number) => `${Math.ceil(bytes / GB * 10) / 10} GB`;
// All that the computer which sends is told. It never learns the path or a reason of this computer.
export function receivedTold(state: ReceivedStateName, space?: Pick<ReceivedRefusal, "needed" | "reserve" | "missing">): string | null {
  switch (state) {
    case "ready": return null;
    case "off": return "That computer does not take files from this one.";
    case "waiting": return "That computer cannot write to its received folder yet.";
    case "blocked": case "missing": return "That computer cannot write to its received folder.";
    case "space": return space?.needed === undefined || space.reserve === undefined || space.missing === undefined
      ? "That computer has too little space."
      : `${size(space.needed)} and a reserve of ${size(space.reserve)} are needed. ${size(space.missing)} are missing.`;
  }
}
export const stateOfRefusal = (code: ReceivedRefusalCode): ReceivedStateName =>
  code === "off" || code === "missing" || code === "space" ? code : code === "slow" ? "waiting" : "blocked";

// Files that a client, an editor or the system picks up by their name (M44). They are not refused.
// A chat hears of AGENTS.md, CLAUDE.md, GEMINI.md and of names that begin with a dot, see holdsOf() in src/dashboard/transfer/news.ts.
// Nothing tells it of the others, such as run.command or Setup.lnk.
const known = new Set(["agents.md", "claude.md", "gemini.md", "desktop.ini", "autorun.inf"]);
const endings = /\.(?:lnk|url|scf|library-ms|command|terminal|webloc|inetloc)$/;
// As loosely as a disk can compare names. The same as loose() of the service, see there.
export const foldName = (name: string) => name.normalize("NFC").toUpperCase().toLowerCase().normalize("NFC");
export const isNoticed = (name: string) => name.startsWith(".") || known.has(foldName(name)) || endings.test(foldName(name));
// The first names of that kind, and how many more there are. A folder such as .vscode stands for what is in it.
// The names are words of the other computer. Whoever shows them quotes them as data.
export function noticed(rows: Iterable<{ parts: NameParts }>): { names: NameParts[]; more: number } {
  const found = new Map<string, NameParts>();
  for (const { parts } of rows) {
    const at = parts.findIndex(isNoticed);
    if (at >= 0) { const name = parts.slice(0, at + 1); found.set(JSON.stringify(name), name); }
  }
  const names = [...found.values()];
  return { names: names.slice(0, receivedLimits.noticed), more: Math.max(0, names.length - receivedLimits.noticed) };
}
