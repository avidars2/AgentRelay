// The list of an offered transfer, checked again on this computer whatever the other one said (M39).
import { transferLimits, type TransferRow } from "../../../dashboard/src/shared/transfer.js";
import { byParts, transferIdShape } from "./contract.js";
import { badName } from "./names.js";
import { isClosed, isGit, loose, type Places } from "./places.js";

// What the sending computer offered. rows: the whole list, put together from its parts.
// first: the name of the sent folder, or of the first file.
export type Offer = { machine: string; transfer: string; kind: "file" | "folder"; first: string; rows: TransferRow[] };

// Such as an .ssh. An honest computer never sends one, because it is closed there. Only a folder below the sent one may be
// named .git, and what is in it has to pass the same checks.
const closedName = (name: string, { system, ...places }: Places) => isClosed((system === "win32" ? "C:\\x\\" : "/x/") + name, { ...places, system, homes: [], closed: [] });
const goodName = (name: unknown, places: Places) => typeof name === "string" && !badName([name]) && !closedName(name, places);
// A row as the contract has it, and nothing more. It comes from the other computer, so its type says nothing.
const isRow = (row: unknown): row is TransferRow => {
  if (typeof row !== "object" || row === null) return false;
  const { kind, parts, bytes, ...more } = row as Record<string, unknown>;
  return !Object.keys(more).length && Array.isArray(parts) && parts.every(part => typeof part === "string") &&
    (kind === "folder" ? !Object.hasOwn(row, "bytes") : kind === "file" && Number.isSafeInteger(bytes) && (bytes as number) >= 0);
};
// The list is sorted and each folder in it has a row of its own. So one pass is enough, and of each row
// only the last name is new. The service does this itself, so it has to be fast for every list.
export function badOffer({ machine, transfer, kind, first, rows }: Offer, places: Places): boolean {
  if (typeof machine !== "string" || !machine || kind !== "file" && kind !== "folder" || !Array.isArray(rows) || !transferIdShape.safeParse(transfer).success || rows.length > transferLimits.entries || !goodName(first, places)) return true;
  // The folders that the row before lies in, and the names in each of them as loosely as a disk compares them.
  const way: string[] = [], names: Set<string>[] = [new Set()];
  let bytes = 0, before: TransferRow | null = null;
  for (const row of rows) {
    if (!isRow(row)) return true;
    const { parts } = row, name = parts.at(-1);
    if (name === undefined || parts.length > transferLimits.nameParts || !goodName(name, places) && !(row.kind === "folder" && isGit(name)) || before && byParts(before, row) >= 0) return true;
    if (parts.length - 1 > way.length || parts.some((part, at) => at < parts.length - 1 && part !== way[at])) return true;
    way.length = parts.length - 1;
    names.length = parts.length;
    if (parts.reduce((sum, part) => sum + part.length + 1, -1) > transferLimits.treeLength) return true;
    const here = names.at(-1)!, key = loose(name);
    if (here.has(key)) return true;
    here.add(key);
    if (row.kind === "folder") { way.push(name); names.push(new Set()); }
    else bytes += row.bytes;
    before = row;
  }
  // Named files lie side by side, and the first is one of them.
  return !Number.isSafeInteger(bytes) || kind === "file" && (rows.some(row => row.kind !== "file" || row.parts.length !== 1) || !rows.some(({ parts }) => parts[0] === first));
}
