// Transfers that wait, run or are over (AR7), in words. The names of chats and computers may stand
// in a sentence. The name of a file never does, because a chat or another computer chose it.
import type { WorkspaceView } from "../contracts";
import { clockOn, type Tone } from "./format";
import { endWords, type TransferEnd, type TransferProgress } from "./progress";
import type { TransferLine } from "./transfer-record";
import { fileCount, sizeText } from "./questions";
import { receivedTold } from "./received";
import { endedTransfer, transferNotices, transferRefusals, type TransferState } from "./transfer";

type NameOf = (id: string) => string;
export type AnyTransfer = Pick<TransferProgress, "machine" | "id" | "direction" | "from" | "to" | "kind" | "reason" | "saidBy"> & { state: TransferState; name: string | null };
// A line of the record, with the way that the files went. The computer that sends made its number.
export type ShownLine = TransferLine & Pick<TransferProgress, "direction">;
export const shownLine = (line: TransferLine): ShownLine => ({ ...line, direction: line.factsFrom === "this_computer" ? "out" : "in" });

export const keyOf = ({ machine, id }: Pick<AnyTransfer, "machine" | "id">) => `${machine} ${id}`;
export const isOver = ({ state }: Pick<AnyTransfer, "state">) => endedTransfer.includes(state);
export const elsewhereOf = ({ direction, from, to }: AnyTransfer) => direction === "out" ? to.machine : from.machine;

// nameOf() also knows a chat that left the list, and answers with the id when it knows nothing.
const known = (view: WorkspaceView, id: string, nameOf: NameOf, otherwise: string) => {
  if (id === "operator") return "you";
  const name = nameOf(id);
  return name !== id || [...view.agents, ...view.machines].some(item => item.id === id) ? name : otherwise;
};
export const chatName = (view: WorkspaceView, id: string, nameOf: NameOf) => known(view, id, nameOf, "a chat that is not listed any more");
export const machineName = (view: WorkspaceView, transfer: AnyTransfer, nameOf: NameOf) => known(view, elsewhereOf(transfer), nameOf, "another computer");
export function transferTitle(view: WorkspaceView, transfer: AnyTransfer, nameOf: NameOf) {
  const [from, to] = [transfer.from, transfer.to].map(side => chatName(view, side.chat, nameOf));
  const other = machineName(view, transfer, nameOf);
  return transfer.direction === "out" ? `From ${from} to ${to} on ${other}` : `From ${from} on ${other} to ${to}`;
}
export function sizeLine({ kind }: AnyTransfer, files: number, bytes: number) {
  return kind === "file" ? `File, ${sizeText(bytes)}` : kind === "folder" ? `Folder, ${fileCount(files)}, ${sizeText(bytes)}`
    : `The first of ${fileCount(files)}, ${sizeText(bytes)} in all`;
}

export const stateWords: Record<TransferState, [string, Tone]> = {
  asked: ["Waits for you", "warn"], allowed: ["Allowed, not started", "neutral"], offered: ["Offered", "neutral"],
  running: ["Running", "active"], paused: ["Paused", "warn"], checking: ["Checking what arrived", "active"], arrived: ["Arrived", "ok"],
  refused: ["Refused", "neutral"], cancelled: ["Cancelled", "neutral"], failed: ["Failed", "danger"], outcome_unknown: ["Outcome unknown", "unknown"]
};
export function stateLabel(view: WorkspaceView, transfer: AnyTransfer, nameOf: NameOf) {
  const [label] = stateWords[transfer.state];
  return transfer.state === "offered" ? `${label} ${transfer.direction === "out" ? "to" : "by"} ${machineName(view, transfer, nameOf)}` : label;
}

// The words of the service for these two are for the chat.
const ownAnswer: Partial<Record<TransferEnd, string>> = {
  refused: "You refused this transfer.",
  silenced: "You refused this transfer and want no more questions about files from this chat in its working session."
};
const spaceEnds: readonly (TransferEnd | null)[] = ["here_space", "there_space"];
// The numbers of missing space are for this page only. No chat and no other computer gets them from here.
function reasonWords(reason: TransferEnd, space: TransferProgress["space"], other: string) {
  return space && spaceEnds.includes(reason) ? `${reason === "here_space" ? "This computer" : other} has too little space. ${receivedTold("space", space)!}` : ownAnswer[reason] ?? endWords(reason);
}
// These sentences say that a transfer ended, so they are wrong for one that only stands still.
export const onlyEnds = (reason: TransferEnd) => reason === "lost" || Object.hasOwn(transferNotices, reason) && !Object.hasOwn(transferRefusals, reason);
function whyPaused(view: WorkspaceView, transfer: AnyTransfer, space: TransferProgress["space"], nameOf: NameOf) {
  const { reason, direction, from, to } = transfer, other = machineName(view, transfer, nameOf);
  if (reason && !onlyEnds(reason)) return reasonWords(reason, space, other);
  // No code says these three, so the page looks at what else it knows now.
  if (view.frozen) return "Everything is frozen.";
  if (view.machines.find(machine => machine.id === elsewhereOf(transfer))?.connected === false) return `${other} is not connected now.`;
  const chat = view.agents.find(agent => agent.id === (direction === "out" ? from : to).chat);
  return chat?.session?.paused ? `${nameOf(chat.id)} is paused.` : "The workspace service did not say why.";
}

export const partGoes = "After seven days without progress the part is deleted.";
export const nextLink = "It goes on with the next link between the two computers.";
const noReason = "The workspace service gave no reason.";
// What stands below the state. stopped: it ran already, so "asked" means that it needs a new yes.
export function stateNotes(view: WorkspaceView, transfer: AnyTransfer & Partial<Pick<TransferProgress, "space" | "endsAt" | "needsLink">>, nameOf: NameOf, stopped: boolean): string[] {
  const { state, direction, reason, saidBy, space = null, endsAt, needsLink } = transfer, other = machineName(view, transfer, nameOf);
  const why = reason && reasonWords(reason, space, other);
  switch (state) {
    case "asked": return [stopped ? "It stopped, because your rules became stricter. It goes on after your yes under Approvals." : "Your answer to it is still open under Approvals."];
    case "allowed": return [`It starts when ${other} is ready.`];
    // It never ran, or it only has to get its final name. Usually nothing keeps it back. The computer that gives the name can be held itself.
    case "offered": case "checking": return !reason || onlyEnds(reason) ? [] : [state === "checking" && reason === "held" && direction === "in" ? "This computer or one of the two chats is stopped for now." : why!,
      ...reason === "limit_here" && endsAt !== undefined ? [`If it has not started by ${clockOn(view, endsAt)}, it ends.`] : []];
    case "running": return [];
    case "paused": return [whyPaused(view, transfer, space, nameOf), ...needsLink ? [nextLink] : [], partGoes];
    // The sending computer knows of an arrival only what the other one reports.
    case "arrived": return direction === "in" ? [] : [saidBy === "other_computer" ? `${other} says that everything arrived.` : `${other} did not confirm this.`];
    // Many reasons end one here that nobody cancelled. The other computer is always named.
    case "cancelled": return [...saidBy === "other_computer" ? [`It was cancelled on ${other}.`] : saidBy && (!reason || reason === "stopped") ? ["It was cancelled on this computer."] : [],
      ...why && !(saidBy && reason === "stopped") ? [why] : saidBy ? [] : [noReason]];
    case "refused": return [why ?? noReason];
    // The word that it is over comes without a reason.
    case "failed": return [why ?? (saidBy === "other_computer" ? `It ended on ${other}, and no reason came with that.` : noReason)];
    case "outcome_unknown": return [`Nobody can tell whether it arrived. Look into the received folder${direction === "out" ? ` on ${other}` : ""} before ${direction === "out" ? "you send it again" : "it is sent again"}.`];
  }
}

// In whole percent, rounded down, so that 100 stands there only when nothing is left.
export function percent({ files, bytes }: Pick<TransferProgress, "files" | "bytes">) {
  const { done, all } = bytes.all > 0 ? bytes : files;
  return all > 0 ? Math.min(100, Math.floor(done / all * 100)) : 0;
}
export const soFar = ({ files, bytes }: Pick<TransferProgress, "files" | "bytes">) =>
  `${files.done.toLocaleString("en-GB")} of ${fileCount(files.all)}, ${sizeText(bytes.done)} of ${sizeText(bytes.all)}`;
