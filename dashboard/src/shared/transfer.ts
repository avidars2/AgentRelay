// What the service and the page both know about a transfer: its kinds, its states, its
// limits and the fixed words for each refusal. No code here reads a file. Keep it free of
// browser, Node and bundler imports.

export const transferKinds = ["file", "files", "folder"] as const;
export type TransferKind = typeof transferKinds[number];
// What a chat asks to send, with full paths of its own computer.
export type TransferAsk =
  | { kind: "file"; path: string }
  | { kind: "files"; paths: string[] }
  | { kind: "folder"; path: string };

export const transferLimits = {
  // Of a path as it is given.
  pathLength: 4_096, pathParts: 64,
  // Of a name for the other computer. nameLength is for one part, treeLength for the
  // whole with one separator between two parts. All in UTF-16 units.
  nameLength: 255, nameParts: 64, treeLength: 1_024,
  // Named files in one transfer, and files and folders of one sent folder.
  files: 100, entries: 20_000,
  // Bytes in one piece, and of one part of the list for the other computer.
  piece: 4_194_304, listPart: 24_576
} as const;

// A name for the other computer: the folders and the file, each a part of its own.
// It is never put together to one text with slashes.
export type NameParts = string[];

export const transferStates = ["asked", "allowed", "offered", "running", "paused", "checking",
  "arrived", "refused", "cancelled", "failed", "outcome_unknown"] as const;
export type TransferState = typeof transferStates[number];
// Nothing follows on these.
export const endedTransfer: readonly TransferState[] = ["arrived", "refused", "cancelled", "failed", "outcome_unknown"];

// What the chat is told, word for word. No sentence holds a path or a name, and that of a
// closed place is the same whether something is there or not.
export const transferRefusals = {
  path: "This is not a full path that AgentRelay takes. It needs the full path of a file or folder on a drive of this computer, without . or .. in it.",
  closed: "This place, or a place in it, is closed to AgentRelay. Examples are folders with keys, a .git folder, the data of programs and folders of the system.",
  missing: "There is no file or folder with this path.",
  unreadable: "AgentRelay cannot read this file or folder.",
  not_plain: "This is neither a plain file nor a folder.",
  kind: "A folder was named where a file is needed, or a file where a folder is needed.",
  not_local: "This is on a network drive or on another computer. AgentRelay sends only from drives of this computer.",
  away: "The content of this file is not on this computer yet.",
  slow: "This took too long. The place did not answer, or its content could not be checked for secrets in time.",
  changed: "The file or folder changed while AgentRelay looked at it. Try again when nothing writes to it.",
  link: "The folder holds a link. AgentRelay sends a folder complete or not at all.",
  second_name: "A file here has a second name elsewhere on the disk, so it is not sent. A copy of the file has one name only.",
  other_device: "Something here is on another drive than its folder.",
  name: "This name cannot be stored on every computer. It holds a character that is not allowed, or it is too long or too deep.",
  same_name: "Two names would be the same on the other computer.",
  too_many: "These are too many files for one transfer.",
  secret: "This looks like it holds a secret.",
  busy: "AgentRelay looks at many other files now. Try again in a moment.",
  stopped: "This was stopped.",
  unchecked: "Sending is not available on Windows yet. The check of the paths has not passed on a real Windows computer.",
  no_guard: "Sending is not available. This system does not refuse links in a path when AgentRelay opens a file.",
  failed: "The part of AgentRelay that reads files ended by itself."
} as const;
export type TransferRefusalCode = keyof typeof transferRefusals;
// names: below the sent folder, or of the named file. They come from the disk, so they are
// data and are cleaned before they are shown. Never with "closed". secrets: the kinds.
// at: which of several named files, counted from 0.
export type TransferRefusal = {
  ok: false; code: TransferRefusalCode; words: string; names?: NameParts[]; secrets?: string[]; at?: number;
};

// Why the operator is asked about a file that no approved folder covers.
export const outsideReasons = {
  place: "It is in no approved folder.",
  other_device: "This file is on another drive than its approved folder."
} as const;
export type OutsideReason = keyof typeof outsideReasons;

// All that the other computer is told before the operator said yes, beside the receiver.
export type TransferSize = { files: number; bytes: number };
// What it is told only after his yes.
export type TransferRow = { kind: "file"; parts: NameParts; bytes: number } | { kind: "folder"; parts: NameParts };
// One part of the list. from: the place of its first row. rows of all parts together have
// one digest, so that a part that is missing or changed is seen.
export type TransferListPart = { from: number; total: number; digest: string; rows: TransferRow[] };
