// What leaves the store: only the fields of the shared contract. No request
// identity, operation, digest or anything else of a transport is copied out.
import type { Address, Delivery, HistoryEntry, Message } from "../../../dashboard/src/contracts.js";
import { isNextPrimary, messageId, MessageRefused } from "./input.js";
import { redact } from "./redact.js";
import { originOf, type DeliveryRow, type MessageRow } from "./store.js";

export const idOf = (seq: number) => `m-${seq}`;

export function seqOf(id: string) {
  const seq = Number(messageId.exec(id)?.[1]);
  if (!seq) throw new MessageRefused("unknown_target", "That message is not in this workspace.");
  return seq;
}

// Opaque to a client. It names the last row of a page.
export const cursorOf = (seq: number) => `m.${seq.toString(36)}`;

export function cursorSeq(cursor: string | undefined) {
  if (cursor === undefined) return null;
  const seq = parseInt(/^m\.([0-9a-z]{1,11})$/.exec(cursor)?.[1] ?? "", 36);
  if (Number.isNaN(seq)) throw new MessageRefused("invalid", "That page is not available any more. Search again.");
  return seq;
}

// Sent has left but is not confirmed, so the operator still sees it waiting.
// Withdrawn never left and never will.
export function visible(row: DeliveryRow): Delivery {
  const state = row.state === "sent" ? "queued" : row.state === "withdrawn" ? "failed" : row.state;
  const notes = [row.copy ? "Copy for the orchestrator." : null,
    row.moved_from === null || isNextPrimary(row.moved_from) ? null : `Moved from ${row.moved_from} when the role changed its primary session.`,
    row.reason].filter(note => note !== null);
  return { agent: row.agent, state, reason: notes.length ? notes.join(" ") : null };
}

// The operator wrote it on this other computer of his.
function writtenOn({ operation }: MessageRow) {
  const machine = originOf(operation);
  return machine === null ? {} : { writtenOn: machine };
}

// Text is masked again when read, so a shape that is added later also covers older rows.
export function toMessage(row: MessageRow, deliveries: DeliveryRow[]): Message {
  return {
    id: idOf(row.seq), sender: row.sender, kind: row.kind as Message["kind"],
    to: JSON.parse(row.address) as Address, text: redact(row.body), at: row.at, taskId: row.task,
    replyTo: row.reply_to === null ? null : idOf(row.reply_to), ackRequested: !!row.ack,
    deliveries: deliveries.map(visible), ...writtenOn(row)
  };
}

export function toEntry(row: MessageRow, deliveries: DeliveryRow[]): HistoryEntry {
  return {
    id: idOf(row.seq), at: row.at, actor: row.sender, category: "message", action: row.kind,
    summary: redact(row.body), taskId: row.task, revision: null, taskVersion: null,
    evidence: row.superseded_by === null ? null : `Superseded by correction ${idOf(row.superseded_by)}.`,
    deliveries: deliveries.map(visible),
    // A text that a correction or a role change withdrew is no failure.
    important: deliveries.some(item => ["failed", "unsupported", "unknown"].includes(item.state)),
    ...writtenOn(row)
  };
}
