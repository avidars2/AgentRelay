// What the parts of a transfer hand to each other: a request, what the disk showed, a
// decided file and the list for the other computer. The words and limits that the page
// needs as well are in dashboard/src/shared/transfer.ts.
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  leftReasons, transferLimits, transferRefusals, type LeftOut, type NameParts, type TransferLeftPart, type TransferListPart, type TransferRefusal, type TransferRefusalCode, type TransferRow
} from "../../../dashboard/src/shared/transfer.js";
import { badName } from "./names.js";
import { isGit, loose } from "./places.js";

// The rules for the text of a path depend on the system. badPath() has them.
const path = z.string().min(1).max(transferLimits.pathLength);
export const askShape = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("file"), path }),
  z.strictObject({ kind: z.literal("files"), paths: z.array(path).min(1).max(transferLimits.files) }),
  z.strictObject({ kind: z.literal("folder"), path })
]);
// Made at random by the sending service. Use it only together with the machine it came from.
export const transferIdShape = z.uuidv4();
export const partsShape = z.array(z.string()).refine(parts => !badName(parts));

// Which state of a file was looked at (M14). An ordinary number cannot hold all of these.
// A device number can change at a restart of the computer.
export const fingerprintShape = z.strictObject({
  device: z.bigint().nonnegative(), file: z.bigint().nonnegative(), size: z.bigint().nonnegative(),
  modified: z.bigint(), changed: z.bigint()
});
export type Fingerprint = z.infer<typeof fingerprintShape>;
const fields = ["device", "file", "size", "modified", "changed"] as const;
// As text, for a store or for a digest.
export const printText = (print: Fingerprint) => fields.map(field => String(print[field])).join(":");
export function printFrom(text: string): Fingerprint {
  const values = text.split(":");
  if (values.length !== fields.length || values.some(value => !/^-?\d{1,20}$/.test(value))) throw new Error("No fingerprint of a file");
  return fingerprintShape.parse(Object.fromEntries(fields.map((field, at) => [field, BigInt(values[at]!)])));
}
export const samePrint = (one: Fingerprint, other: Fingerprint) => printText(one) === printText(other);

// What the disk showed of one path. real: as the disk writes it. names: how many names a file has on
// the disk. Only a fact for the question to the operator. No file is refused because of it.
// volume: it is the top of a drive.
export type Seen = { ok: true; given: string; real: string; kind: "file" | "folder"; print: Fingerprint; names: number; volume: boolean };
export type SeenFile = { kind: "file"; parts: NameParts; print: Fingerprint };
export type SeenRow = SeenFile | { kind: "folder"; parts: NameParts };
// What a folder holds, sorted. A folder that is not empty is a row too. leftOut: files that the system made for itself.
// left: what is not sent and named to everybody, sorted.
export type Listed = { ok: true; real: string; rows: SeenRow[]; bytes: bigint; leftOut: number; left: LeftOut[] };
// What a folder holds, for the operator before he approves it. Closed places are named here,
// because only he sees them. whole: everything was looked at in the time that a look may take.
// mark: the numbers of its drive and of the folder itself, so another one in its place is seen.
export type Survey = { ok: true; real: string; mark: string; volume: boolean; files: number; bytes: bigint; whole: boolean; closed: NameParts[]; moreClosed: number };
// One file that may be read, as the service decided it. within: a folder that must hold
// it, on the same drive. That is an approved folder or the sent one.
// Null only for a named file that the operator allowed once. secrets: whether the check is on.
// git: within is a folder that is sent as a whole, and the file lies in a .git folder of it. Without this it is closed.
export type DecidedFile = { real: string; print: Fingerprint; within: string | null; secrets: boolean; git?: true };
export type SentFile = { bytes: number; sha256: string };

// A closed place is never named, whatever the caller hands over.
export function refusal(code: TransferRefusalCode, more: Pick<TransferRefusal, "names" | "secrets" | "at"> = {}): TransferRefusal {
  const { names, ...rest } = more;
  return { ok: false, code, words: transferRefusals[code], ...rest, ...names && code !== "closed" && { names } };
}

// By the units of the text and part by part, so both computers sort alike in every language.
export function byParts({ parts: one }: { parts: NameParts }, { parts: other }: { parts: NameParts }) {
  for (let at = 0; at < one.length && at < other.length; at++) if (one[at] !== other[at]) return one[at]! < other[at]! ? -1 : 1;
  return one.length - other.length;
}
const digest = (rows: Iterable<unknown>) => {
  const hash = createHash("sha256");
  for (const row of rows) hash.update(JSON.stringify(row) + "\n");
  return hash.digest("hex");
};
const leftFields = (left: readonly LeftOut[]) => [...left].sort(byParts).map(({ parts, reason }) => ["left", parts, reason]);
// The fingerprint of a transfer. One file, several files and a folder have the same form.
export const transferPrint = (rows: readonly SeenRow[], left: readonly LeftOut[] = []) =>
  digest([...[...rows].sort(byParts).map(row => row.kind === "file" ? [row.kind, row.parts, printText(row.print)] : [row.kind, row.parts]), ...leftFields(left)]);
// Whether a repository goes along. Each computer sees that in its own checked list, and none believes the other one.
// Git also takes a folder of any name for one when these three are in it, the sent folder itself too.
// The same with a file HEAD and a file commondir, which says where the other two are.
const inRepository = { head: { bit: 1, kind: "file" }, objects: { bit: 2, kind: "folder" }, refs: { bit: 4, kind: "folder" }, commondir: { bit: 8, kind: "file" } } as const;
export const holdsGit = (rows: Iterable<{ kind: "file" | "folder"; parts: NameParts }>) => {
  const found = new Map<string, number>();
  for (const { kind, parts } of rows) {
    const name = parts.at(-1)!, plain = loose(name);
    if (kind === "folder" && isGit(name)) return true;
    const part = Object.hasOwn(inRepository, plain) ? inRepository[plain as keyof typeof inRepository] : null;
    if (part?.kind !== kind) continue;
    const folder = JSON.stringify(parts.slice(0, -1)), all = (found.get(folder) ?? 0) | part.bit;
    if ((all & 7) === 7 || (all & 9) === 9) return true;
    found.set(folder, all);
  }
  return false;
};

export const rowShape = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("file"), parts: partsShape, bytes: z.int().nonnegative() }),
  z.strictObject({ kind: z.literal("folder"), parts: partsShape })
]);
export const listPartShape = z.strictObject({
  from: z.int().nonnegative(), total: z.int().nonnegative().max(transferLimits.entries), digest: z.string().regex(/^[0-9a-f]{64}$/),
  rows: z.array(rowShape)
});
// Only names below the sent folder and sizes. No path, no number of a file and no time.
export const sentRows = (rows: readonly SeenRow[]): TransferRow[] => [...rows].sort(byParts).map(row =>
  row.kind === "file" ? { kind: row.kind, parts: row.parts, bytes: Number(row.print.size) } : { kind: row.kind, parts: row.parts });
export const listDigest = (rows: readonly TransferRow[]) =>
  digest(rows.map(row => row.kind === "file" ? [row.kind, row.parts, row.bytes] : [row.kind, row.parts]));
// The list in parts that each fit into a frame. The receiver puts the rows together,
// compares the digest and looks at sameName() of all of them.
export function listParts(rows: readonly TransferRow[], most: number = transferLimits.listPart): TransferListPart[] {
  const whole = listDigest(rows), parts: TransferListPart[] = [];
  let size = 0;
  // An empty folder has a list as well.
  if (!rows.length) return [{ from: 0, total: 0, digest: whole, rows: [] }];
  rows.forEach((row, at) => {
    const bytes = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (!parts.length || size + bytes > most) {
      parts.push({ from: at, total: rows.length, digest: whole, rows: [] });
      size = 0;
    }
    parts.at(-1)!.rows.push(row);
    size += bytes;
  });
  return parts;
}

// What is left out, beside the list and in the same form of parts. The names come from another computer, so
// they get the same checks as those of files, and nothing is ever made from them.
export const leftShape = z.strictObject({ parts: partsShape, reason: z.enum(leftReasons) });
export const leftPartShape = z.strictObject({
  from: z.int().nonnegative(), total: z.int().nonnegative().max(transferLimits.left), digest: z.string().regex(/^[0-9a-f]{64}$/),
  left: z.array(leftShape).max(transferLimits.left)
});
export const leftDigest = (left: readonly LeftOut[]) => digest(leftFields(left));
// None when nothing was left out.
export function leftParts(left: readonly LeftOut[], most: number = transferLimits.listPart): TransferLeftPart[] {
  if (!left.length) return [];
  const all = [...left].sort(byParts), whole = leftDigest(all), part = (from: number): TransferLeftPart => ({ from, total: all.length, digest: whole, left: [] });
  const parts = [part(0)];
  let size = 0;
  all.forEach((one, at) => {
    const bytes = Buffer.byteLength(JSON.stringify(one)) + 1;
    if (size && size + bytes > most) { parts.push(part(at)); size = 0; }
    parts.at(-1)!.left.push(one);
    size += bytes;
  });
  return parts;
}
