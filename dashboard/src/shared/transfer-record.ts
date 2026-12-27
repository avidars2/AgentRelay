// The record of transfers as the page at the machine reads it. record.ts of the service writes and
// reads the tables. Every path and name is cleaned with shownPath() before it leaves the service.
// Keep it free of browser, Node and bundler imports.
import type { PastName } from "../contracts.js";
import type { TransferEnd } from "./progress.js";
import type { LeftOut, NameParts, TransferKind, TransferState } from "./transfer.js";

// The sending service makes the id at random. Two computers can have the same one, also on
// purpose, so it means nothing without the machine that sends.
export type TransferKey = { machine: string; id: string };
export type TransferSide = { chat: string; machine: string };
// folder: approved folders held all of it. once and added: the operator said yes, and with
// added he approved the folder too.
export type AllowedBy = "folder" | "once" | "added";
// What the other computer says came of it. Kept beside the line, and it moves no state.
export type TransferClaim = { state: TransferState; files: number; bytes: number; digest: string | null };

export type TransferLine = TransferKey & {
  // The place in the record, for the next page.
  seq: number;
  // Where the numbers and the list come from. other_computer: they are its claim.
  factsFrom: "this_computer" | "other_computer";
  from: TransferSide; to: TransferSide; kind: TransferKind; by: AllowedBy | null; state: TransferState;
  // The sent file or folder, or the first of several. Never a path. Null: nothing here names it any more, see listKept.
  name: string | null;
  // Which computer said that it is in this state now. other_computer: it is the word of that one.
  saidBy: "this_computer" | "other_computer";
  // Of one that came in: whether the other computer says that the operator said yes there. Its claim, and no yes that this
  // computer knows of. Absent: nothing is recorded.
  askedThere?: boolean;
  // When it was first in each state, and when it came into this one.
  times: Partial<Record<TransferState, number>>; since: number;
  // When it was counted for the limit. Null: it never ran.
  counted: number | null;
  path: string | null; files: number; bytes: number; digest: string;
  // The rows of the list, and whether they are still here.
  rows: number; listKept: boolean;
  // How many entries were left out and named, and whether a repository went along. Absent: none.
  notSent?: number; git?: true;
  // What this computer saw arrive or be sent, with the digest of the contents.
  done: { files: number; bytes: number; digest: string | null } | null;
  reason: TransferEnd | null;
  wordsOfChat: string | null;
  claimOfOther: (TransferClaim & { at: number }) | null;
};
export type TransferFile = { n: number; kind: "file" | "folder"; name: NameParts; bytes: number; path: string | null; digest: string | null };

// Lines and files in one answer.
export const recordPage = { lines: 50, files: 500 } as const;
// before: the seq of the last line shown. Newest first.
export type TransferLineQuery = { before?: number; limit?: number };
// names: what the chats of these lines are called, because one can have left the list. Absent: nobody knows them.
// next: what to send as before for the next page, or null at the end. cleared: when he cleared the record, newest first, at most 50.
export type TransferLinePage = { lines: TransferLine[]; next: number | null; cleared: { at: number; lines: number }[]; names?: PastName[] };
export type TransferFileQuery = TransferKey & { from?: number };
// next: what to send as from. An answer can have fewer rows than recordPage and still have a next.
// line: the transfer itself, also when it is on no page of lines yet. Null: there is no such transfer.
// left: what was left out of the sent folder. Only with the first page, and absent when nothing was.
export type TransferFilePage = { line: TransferLine | null; rows: TransferFile[]; next: number | null; left?: LeftOut[]; names?: PastName[] };
