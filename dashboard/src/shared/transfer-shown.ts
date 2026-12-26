// The record of transfers as the page Files shows it in the preview (AR7). ASSUMED: the page was built
// against these types before the service had its own, which are in transfer-record.ts. The page is still to be
// moved to those, and then this file goes. Each path here is of this computer, so nothing of this
// file may reach a remote browser. Keep it free of browser, Node and bundler imports.
import type { TransferEnd, TransferProgress } from "./progress.js";
import type { NameParts, TransferKind, TransferState } from "./transfer.js";

// Why something in a sent folder was left out. link: a link to another place. git_pointer: a file
// named .git, which only says where the repository lies on the computer that sent.
export const leftReasons = ["link", "git_pointer"] as const;
export type TransferLeft = { name: NameParts; reason: typeof leftReasons[number] };
// folder: approved folders held all of it. once and added: the operator said yes, and with added he
// approved the folder too.
export const allowedBy = ["folder", "once", "added"] as const;

export type TransferLine = {
  // The place in the record, for the next page. The id counts only together with machine, the computer that sends.
  seq: number; machine: string; id: string; direction: TransferProgress["direction"];
  from: TransferProgress["from"]; to: TransferProgress["to"];
  // name: as in the progress of a transfer, for a line of several files that of the first one.
  kind: TransferKind; name: string; state: TransferState; by: typeof allowedBy[number] | null;
  // When it was first in each state, and when it came into this one.
  times: Partial<Record<TransferState, number>>; since: number;
  files: number; bytes: number;
  reason: TransferEnd | null; saidBy: TransferProgress["saidBy"];
  // Where it lies on this computer. Null: it is not here, or each file has a path of its own.
  path: string | null;
  // The digest of the list of names and sizes, and whether that list is still here.
  digest: string; rows: number; listKept: boolean;
  // What this computer sent or saw arrive, with the digest of the contents. carried: what went over the connection for it.
  done: { files: number; bytes: number; digest: string | null; carried: number | null } | null;
  // What the other computer says came of it. It moves no state here.
  claim: { state: TransferState; files: number; bytes: number; digest: string | null; at: number } | null;
  words: string | null;
  // How many entries were left out, and whether a .git folder goes along. Absent: none.
  notSent?: number; git?: true;
};
export type TransferFile = { n: number; kind: "file" | "folder"; name: NameParts; bytes: number; path: string | null; digest: string | null };

// Newest first, at most 50 lines. next: the seq for the page after it. cleared: the last time that the
// operator cleared the record.
export type TransferRecordPage = { lines: TransferLine[]; next: number | null; cleared: { at: number; lines: number } | null };
// One transfer. Files from the n that was asked for, at most 500, and next for the part after them. left: all that was left out,
// at most 1,000, and only with the first part. A null line: it is not in the record.
export type TransferDetail = { line: TransferLine | null; files: TransferFile[]; next: number | null; left: TransferLeft[] };
// As recordLimits of the service: the most lines and the most files in one answer.
export const recordLimitsShown = { page: 50, rows: 500 } as const;
