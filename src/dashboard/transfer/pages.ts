// The record of transfers in pages, for the page at the machine alone. It only reads. A name or a
// path can become nine times as long once it is cleaned and written as JSON, so each answer is
// measured and ends early when it would be too large for one.
import {
  recordPage, type TransferFile, type TransferFilePage, type TransferFileQuery, type TransferKey, type TransferLine, type TransferLinePage, type TransferLineQuery
} from "../../../dashboard/src/shared/transfer-record.js";
import type { LeftOut } from "../../../dashboard/src/shared/transfer.js";
import type { PastName, TransferPages } from "../../../dashboard/src/contracts.js";

// With all that is around the rows an answer stays below 1 MiB.
export const pageBytes = 900_000;
// How much of that the names of what was left out may take. The line tells how many there were.
export const leftBytes = 262_144;
// The first rows that fit. Always at least one, or the next page would be the same one again.
export function fitting<T>(rows: readonly T[], most: number): T[] {
  let left = most;
  const end = rows.findIndex((row, at) => (left -= Buffer.byteLength(JSON.stringify(row)) + 1) < 0 && at > 0);
  return end < 0 ? [...rows] : rows.slice(0, end);
}

// What the record gives for reading.
type Read = { page(before: number | null, limit: number): TransferLine[]; rows(key: TransferKey, from: number, limit?: number): TransferFile[]; cleared(): TransferLinePage["cleared"]; left(key: TransferKey): LeftOut[]; one(key: TransferKey): TransferLine | null };
// names: what these chats are called. It names a chat that left the list too, and the page shows no bare id.
export function recordPages(record: Read, names: (ids: readonly string[]) => PastName[] = () => []): TransferPages {
  const named = (lines: readonly TransferLine[]) => {
    const all = names([...new Set(lines.flatMap(({ from, to }) => [from.chat, to.chat]))]);
    return all.length ? { names: all } : {};
  };
  return {
    lines({ before, limit = recordPage.lines }: TransferLineQuery): TransferLinePage {
      const lines = fitting(record.page(before ?? null, limit), pageBytes), last = lines.at(-1)?.seq;
      return { lines, next: last !== undefined && record.page(last, 1).length ? last : null, cleared: record.cleared(), ...named(lines) };
    },
    // Without rows when there is no such transfer, or its list is not kept any more.
    files({ machine, id, from = 0 }: TransferFileQuery): TransferFilePage {
      const key = { machine, id }, line = record.one(key), left = from === 0 ? fitting(record.left(key), leftBytes) : [];
      const rows = fitting(record.rows(key, from), pageBytes - Buffer.byteLength(JSON.stringify([line, left]))), next = (rows.at(-1)?.n ?? 0) + 1;
      return { line, rows, next: rows.length && record.rows(key, next, 1).length ? next : null, ...left.length && { left }, ...line && named([line]) };
    }
  };
}
