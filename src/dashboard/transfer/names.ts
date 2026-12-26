// Names for the other computer (M11). Both computers use these rules, on every system,
// whatever the other one said. A name is a list of parts and never one text with slashes.
import type { NameParts } from "../../../dashboard/src/shared/transfer.js";
import { transferLimits } from "../../../dashboard/src/shared/transfer.js";
import { isDevice, loose } from "./places.js";

// Characters that Windows cannot store, that nobody can see, or that turn the direction of
// a text. \p{Cs} is half a character, which Node writes as another one without saying so.
const barred = /[/\\:*?"<>|]|[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const badPart = (part: string) => part === "" || part.length > transferLimits.nameLength ||
  barred.test(part) || /[. ]$/.test(part) || isDevice(part);

export const badName = (parts: NameParts): boolean => {
  const { nameParts, treeLength } = transferLimits;
  return parts.length === 0 || parts.length > nameParts || parts.join("/").length > treeLength || parts.some(badPart);
};

// The first two names that would be one on some computer, or null. That holds for the
// folders on the way too, for a file and a folder of one name, and for one row that is there twice.
export function sameName(rows: Iterable<{ kind: "file" | "folder"; parts: NameParts }>): [NameParts, NameParts] | null {
  const seen = new Map<string, { exact: string; parts: NameParts; file: boolean; row: boolean }>();
  for (const { kind, parts } of rows) for (let end = 1; end <= parts.length; end++) {
    const here = parts.slice(0, end), row = end === parts.length, file = kind === "file" && row;
    const exact = JSON.stringify(here), key = JSON.stringify(here.map(loose)), known = seen.get(key);
    if (!known) seen.set(key, { exact, parts: here, file, row });
    else if (known.exact !== exact || known.file || file || known.row && row) return [known.parts, here];
    else known.row ||= row;
  }
  return null;
}

// Files that a system makes for itself. They are left out and counted (M12).
export const leftOut = (name: string) => name === "Icon\r" || name.startsWith("._") || [".ds_store", "thumbs.db"].includes(loose(name));
