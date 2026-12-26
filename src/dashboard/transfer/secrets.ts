// The secret check over the bytes that are sent (M13). The shapes and names are those of
// dashboard/src/shared/secret.ts, and there is no second list. It does not see into
// archives and packed files, and it misses what that list says that it misses.
import { secretsIn, secretsInName } from "../../../dashboard/src/shared/secret.js";
import { loose } from "./places.js";

// What two pieces share, so that a secret on their border is seen whole. The longest shape is a
// token with a long middle part. One that is longer than this and lies on a border passes.
export const overlap = 131_072;

export const inName = (file: string) => secretsInName(loose(file));

export function secretCheck() {
  let tail: Buffer = Buffer.alloc(0);
  // The kinds that this piece, or it and the end of the one before, seem to hold.
  return (piece: Buffer): string[] => {
    const bytes = tail.length ? Buffer.concat([tail, piece]) : piece;
    // Every shape is in plain letters. In UTF-8 these are single bytes, so one character for each
    // byte shows them, and no text can be read wrongly. In UTF-16 every second byte of
    // them is zero. The order of the two bytes only moves the start by one.
    // One more zero, because half a character at the end is left out, and it can be the last letter of a secret.
    const wide = bytes.includes(0) ? Buffer.concat([bytes, Buffer.alloc(1)]) : null;
    const texts = [bytes.toString("latin1"), ...wide ? [0, 1].map(from => wide.toString("utf16le", from)) : []];
    // A copy, because the piece is used again for the next bytes.
    tail = Buffer.from(bytes.subarray(-overlap));
    return [...new Set(texts.flatMap(secretsIn))];
  };
}
