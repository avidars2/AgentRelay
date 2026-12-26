// What the service decides from the facts that a child brought back (M4, M6, M7). Pure.
import { basename, win32 } from "node:path";
import type { OutsideReason, TransferRefusal } from "../../../dashboard/src/shared/transfer.js";
import { refusal, type Seen, type SeenFile } from "./contract.js";
import { badName, sameName } from "./names.js";
import { holds, type System } from "./places.js";

// An approved folder as the disk shows it now: its real path and the number of its drive.
export type Approved = { real: string; device: bigint };
export type Standing<T extends Approved> = { inside: T[] } | { outside: OutsideReason } | TransferRefusal;

// The approved folders that cover a file or folder, all of them, or why none does. A file with
// a second name is refused and never a question: nobody can tell the operator where the other name is, and
// it can be in a closed place.
export function standing<T extends Approved>(seen: Seen, folders: readonly T[], system: System): Standing<T> {
  if (seen.kind === "file" && seen.names !== 1) return refusal("second_name");
  const around = folders.filter(({ real }) => holds(real, seen.real, system) || seen.kind === "folder" && real === seen.real);
  const inside = around.filter(({ device }) => device === seen.print.device);
  if (!around.length) return { outside: "place" };
  return inside.length ? { inside } : { outside: "other_device" };
}

// Named files lie side by side on the other computer, under the names that the disk has here.
export function namedRows(seen: readonly Seen[], system: System): { ok: true; rows: SeenFile[] } | TransferRefusal {
  const name = system === "win32" ? win32.basename : basename;
  const rows = seen.map(({ real, print }): SeenFile => ({ kind: "file", parts: [name(real)], print }));
  const bad = rows.findIndex(({ parts }) => badName(parts));
  if (bad >= 0) return refusal("name", { names: [rows[bad]!.parts], ...seen.length > 1 && { at: bad } });
  const twice = sameName(rows);
  return twice ? refusal("same_name", { names: twice }) : { ok: true, rows };
}
