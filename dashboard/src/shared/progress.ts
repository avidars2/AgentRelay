// What the service and the page both know about a transfer that goes on between two computers:
// how far it is, why it ended and the fixed words for each end. Keep it free of browser, Node and
// bundler imports.
import { receivedRefusals, receivedTold, stateOfRefusal, type ReceivedRefusalCode, type ReceivedStateName } from "./received.js";
import { transferNotices, transferRefusals, type TransferKind, type TransferNotice, type TransferRefusalCode, type TransferState } from "./transfer.js";

// Ends that come from the talk between the two computers.
export const wireEnds = {
  stalled: "Too little went over the connection for too long.",
  key: "The other computer has a new key. A transfer that was allowed for the old one does not go on.",
  digest: "What arrived is not what was sent, so it was removed.",
  protocol: "The other computer sent something that does not belong to this transfer.",
  route: "The other computer does not let these two chats send files to each other.",
  crowded: "Too many transfers between the two computers are open, or were asked for in the last hour.",
  // Only for a new transfer. One that goes on after a break is never stopped by it.
  limit: "The other computer reached its limit of transfers in a row. Its operator has to act before more can come.",
  // No end: the transfer is tried again later, or with the next link, see needsLink.
  held: "The other computer is stopped for now. The transfer can go on after that.",
  // No end either: the limit of this computer keeps it from its first start. When that ends it is in endsAt.
  limit_here: "This computer reached its limit of transfers in a row. The transfer starts when the operator lets the agents go on.",
  known: "The other computer had a transfer with this number before.",
  list: "The other computer did not take the list of files.",
  lost: "The two computers were not connected for seven days."
} as const;
export type WireEnd = keyof typeof wireEnds;

// What one computer tells the other one about its received folder, and all that a chat hears of it.
export type ToldState = Exclude<ReceivedStateName, "ready">;
export const toldStates = ["off", "waiting", "blocked", "missing", "space"] as const satisfies readonly ToldState[];
// Why a transfer ended. here_: the received folder of this computer, for its page only. there_: what the
// other computer told about its own. The two begin with a word of their own, because "missing" can be a file
// or the folder. "changed" is in two lists. The words of transferRefusals fit both, so they are used.
export type TransferEnd = Exclude<TransferNotice, "allowed"> | TransferRefusalCode | WireEnd | `here_${ReceivedRefusalCode}` | `there_${ToldState}`;
// The same for a chat. Of this computer it hears only what the other computer would hear too.
export type ChatEnd = Exclude<TransferEnd, `here_${ReceivedRefusalCode}`> | `here_${ToldState}`;

const folderOf = (end: string) => end.startsWith("here_") && Object.hasOwn(receivedRefusals, end.slice(5)) ? end.slice(5) as ReceivedRefusalCode : null;
const toldOf = (end: string) => end.startsWith("there_") ? toldStates.find(state => state === end.slice(6)) ?? null : null;
export const isTransferEnd = (end: string): end is TransferEnd => end !== "allowed" &&
  [transferNotices, transferRefusals, wireEnds].some(words => Object.hasOwn(words, end)) || folderOf(end) !== null || toldOf(end) !== null;
export function endForChat(end: TransferEnd): ChatEnd {
  const code = folderOf(end);
  return code === null ? end as ChatEnd : `here_${stateOfRefusal(code) as ToldState}`;
}
// As the end of a transfer these say what he did. The words of the folder alone would name another cause.
const here: Partial<Record<ReceivedRefusalCode, string>> = {
  off: "This computer takes no files from the other one. Receiving was switched off, a mark or the pairing was taken back, or no received folder was chosen.",
  changed: "The received folder is another one now, or it changed while AgentRelay used it."
};
// For the page of the computer whose record it is.
export function endWords(end: TransferEnd): string {
  const code = folderOf(end), told = toldOf(end);
  return code !== null ? here[code] ?? receivedRefusals[code] : told !== null ? receivedTold(told)! : { ...transferNotices, ...transferRefusals, ...wireEnds }[end as Exclude<TransferNotice, "allowed"> | TransferRefusalCode | WireEnd];
}
// For a chat. No sentence has a number, a path or a name in it.
export function endWordsForChat(end: ChatEnd): string {
  const here = toldStates.find(state => end === `here_${state}`);
  return here ? receivedTold(here)!.replace("That computer", "This computer").replace("this one", "the other one") : endWords(end as TransferEnd);
}

// The other computer tells whole GB, rounded up. Here they are in bytes, as receivedTold() takes them.
// Only for the pages of the operator, never for a chat.
export type SpaceTold = { needed: number; reserve: number; missing: number };

// The view changes at most once in this time because of progress, for all transfers together. Progress
// never raises a version that an open dialog compares.
export const progressEvery = 1_000;
// A transfer that was offered and is not over, or ended a moment ago. For the page of this computer.
// asked: it stopped between two pieces, because the rules became stricter, and needs a new yes.
export type TransferProgress = {
  // The id counts only together with the computer that sends.
  machine: string; id: string; direction: "out" | "in";
  from: { chat: string; machine: string }; to: { chat: string; machine: string };
  // name: of the sent folder or the first file, as shownPath() writes it. It can be a word of the other computer.
  kind: TransferKind; name: string;
  state: Extract<TransferState, "asked" | "offered" | "running" | "paused" | "checking" | "arrived" | "cancelled" | "failed" | "outcome_unknown">;
  files: { done: number; all: number }; bytes: { done: number; all: number };
  // What went over the connection for it. Less than the bytes when it is packed.
  carried: number;
  // When it was offered, when something last moved, and when it is tried again while it is paused.
  offeredAt: number; movedAt: number; nextTry: number | null;
  reason: TransferEnd | null; space: SpaceTold | null;
  // Only for one of which nothing was offered yet: when it ends by itself, if it has not started by then.
  endsAt?: number;
  // It is paused, and no try is planned before the two computers have a new link.
  needsLink?: true;
  // Who says how it ended. The sending computer knows of an arrival only what the other one reports.
  saidBy: "this_computer" | "other_computer" | null;
};
