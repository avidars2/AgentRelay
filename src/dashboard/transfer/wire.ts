// The talk about one transfer between two computers: frames in, checked values out. Nothing else reads
// a byte of such a connection. Each frame is one byte for its kind, four for its length and the body.
// The length is compared with what the kind may have here before memory is taken for it. A frame that
// is not expected now ends the connection.
import type { TLSSocket } from "node:tls";
import { z } from "zod";
import { toldStates } from "../../../dashboard/src/shared/progress.js";
import { transferKinds, transferLimits } from "../../../dashboard/src/shared/transfer.js";
import { leftPartShape, listPartShape, transferIdShape } from "./contract.js";

export const wireLimits = {
  control: 32_768,
  // For one whole frame, however slowly its bytes come, and for the other end to take what was sent. In milliseconds.
  frame: 30_000, piece: 60_000,
  // How long a last word may take to leave.
  farewell: 2_000
};
const kinds = { control: 1, piece: 2 } as const;
// SHA-256 of the plain bytes, number of the file, number of the piece in it, plain length, whether it is packed.
const pieceHead = 32 + 4 + 4 + 4 + 1;

const chat = z.string().regex(/^[0-9a-f]{32}$/), digest = z.string().regex(/^[0-9a-f]{64}$/), count = z.int().nonnegative();
const offered = {
  id: transferIdShape, from: chat, to: chat, kind: z.enum(transferKinds), first: z.string().min(1).max(transferLimits.nameLength),
  files: count, bytes: count, rows: count.max(transferLimits.entries), digest,
  // How many links and the like stay out, whose names follow the list. asked: the sender says that its operator was asked
  // about exactly this. Nothing proves it.
  left: count.max(transferLimits.left), asked: z.boolean()
};
export type Offered = z.infer<z.ZodObject<typeof offered>>;
// Whether the numbers of an offer can belong together at all. The list is compared with them later.
export const sound = ({ kind, files, bytes, rows, left }: Offered) =>
  files <= rows && (left === 0 || kind === "folder") && (files > 0 || bytes === 0) && (kind === "folder" || rows === files && (kind === "file" ? files === 1 : files > 0 && files <= transferLimits.files));

// What a computer says no with. Of its received folder it tells one of the five states and never the finer code.
// limit: only for a new transfer. held: that computer is stopped for now. unknown: the same answer whether there is no such transfer or it is one with another computer.
export const noCodes = [...toldStates, "limit", "held", "route", "crowded", "known", "list", "key", "unknown"] as const;
export type NoCode = typeof noCodes[number];
export const mostGigabytes = 1_000_000;
const gigabytes = z.int().nonnegative().max(mostGigabytes);
// In whole GB, rounded up.
export const spaceShape = z.strictObject({ reserve: gigabytes, missing: gigabytes });
const frames = [
  // The first word of whoever made the connection: it has something to send, or it was asked to come.
  z.strictObject({ op: z.literal("bring") }),
  z.strictObject({ op: z.literal("fetch"), id: transferIdShape }),
  // From the sender. open: a new transfer. again: one that was interrupted. ask: how it ended.
  z.strictObject({ op: z.literal("open"), ...offered }),
  z.strictObject({ op: z.literal("again"), ...offered }),
  z.strictObject({ op: z.literal("ask"), id: transferIdShape }),
  z.strictObject({ op: z.literal("list"), part: listPartShape }),
  z.strictObject({ op: z.literal("left"), part: leftPartShape }),
  // After the pieces of a file, also of an empty one, and only when the file was compared once more after its last byte.
  // Without it the file does not count. all: every file went, with the digest of all their contents.
  z.strictObject({ op: z.literal("file"), bytes: count, sha256: digest }),
  z.strictObject({ op: z.literal("all"), digest }),
  // From the receiver. working: the sender has to wait. turn: until others are done (false), or for the work itself.
  z.strictObject({ op: z.literal("go") }),
  z.strictObject({ op: z.literal("working"), turn: z.boolean() }),
  // done: complete files. at and digest: the place in the next one and what lies there. Not used yet.
  z.strictObject({ op: z.literal("take"), done: count, at: count, digest: digest.nullable() }),
  // n: how many pieces and ends of files are on the disk, counted since the take of this connection.
  z.strictObject({ op: z.literal("got"), n: count }),
  z.strictObject({ op: z.literal("arrived"), digest }),
  // Only what arrived has a digest, and it always has one. failed: it is over and was not cancelled.
  z.strictObject({ op: z.literal("ended"), state: z.enum(["open", "arrived", "over", "failed", "unknown"]), digest: digest.nullable() })
    .refine(({ state, digest: its }) => (state === "arrived") === (its !== null)),
  z.strictObject({ op: z.literal("no"), code: z.enum(noCodes), space: spaceShape.optional() }),
  // failed: the transfer is over for whoever says so, and what came of it is worth nothing. It does not say why.
  z.strictObject({ op: z.literal("stop"), code: z.enum(["protocol", "stalled", "stopped", "failed"]) })
] as const;
const frameShape = z.discriminatedUnion("op", frames);
export type Frame = z.infer<typeof frameShape>;
export type Op = Frame["op"];
export type Named<O extends Op> = Extract<Frame, { op: O }>;
export type Piece = { sha256: string; data: Buffer };
// What the next piece has to be. There is only one that is right.
export type NextPiece = { file: number; number: number; length: number };

export type FaultCode = "protocol" | "stalled" | "closed";
export class WireFault extends Error {
  constructor(readonly code: FaultCode) { super(code); }
}
const encoded = (said: Frame) => Buffer.from(JSON.stringify(said));
export const sizeOnWire = (said: Frame) => 5 + Buffer.byteLength(JSON.stringify(said));
const text = new TextDecoder("utf-8", { fatal: true });

export function openWire(socket: TLSSocket, limits = wireLimits) {
  const closed = new AbortController();
  // Reading and writing can wait at the same time.
  const waiting = new Set<() => void>(), wake = () => { for (const go of [...waiting]) go(); };
  let bytes = 0;
  // The connection reads only a little ahead, so whoever sends too much waits.
  for (const event of ["readable", "end", "drain"]) socket.on(event, wake);
  socket.on("error", () => socket.destroy());
  socket.once("close", () => { closed.abort(); wake(); });
  if (socket.destroyed) closed.abort();

  async function stirred(until: number) {
    const left = until - performance.now();
    if (left <= 0) throw new WireFault("stalled");
    await new Promise<void>(done => {
      const go = () => { clearTimeout(timer); waiting.delete(go); done(); }, timer = setTimeout(go, left);
      waiting.add(go);
    });
  }
  async function exactly(length: number, until: number): Promise<Buffer> {
    for (;;) {
      const got = socket.read(length) as Buffer | null;
      if (got?.length === length) return bytes += length, got;
      if (got || socket.readableEnded || socket.destroyed) throw new WireFault("closed");
      await stirred(until);
    }
  }
  // silence: how long the first bytes of it may take.
  async function frame(ms: number, most: { control: number; piece: number }, silence = ms) {
    const until = performance.now() + ms, head = await exactly(5, Math.min(until, performance.now() + silence)), kind = head[0], length = head.readUInt32BE(1);
    const piece = kind === kinds.piece;
    if (!piece && kind !== kinds.control || length < (piece ? pieceHead + 1 : 2) || length > (piece ? most.piece : most.control)) throw new WireFault("protocol");
    return { piece, body: await exactly(length, until) };
  }
  function checked<O extends Op>(body: Buffer, ops: readonly O[]): Named<O> {
    try {
      const said = frameShape.parse(JSON.parse(text.decode(body)));
      if ((ops as readonly Op[]).includes(said.op)) return said as Named<O>;
    } catch { /* No such frame. */ }
    throw new WireFault("protocol");
  }
  async function write(kind: number, ...parts: Buffer[]) {
    if (socket.destroyed || socket.writableEnded) throw new WireFault("closed");
    const head = Buffer.alloc(5);
    head[0] = kind;
    head.writeUInt32BE(parts.reduce((sum, part) => sum + part.length, 0), 1);
    socket.cork();
    for (const part of [head, ...parts]) socket.write(part);
    socket.uncork();
    const until = performance.now() + limits.frame;
    // A connection that is gone needs no drain either, so it is looked at last.
    while (socket.writableNeedDrain && !socket.destroyed) await stirred(until);
    if (socket.destroyed) throw new WireFault("closed");
  }

  return {
    // Aborted when the connection is gone.
    closed: closed.signal,
    // At once when this side ended it, before closed says so.
    get gone() { return socket.destroyed || socket.writableEnded; },
    // The other end takes nothing now.
    get stuck() { return socket.writableNeedDrain; },
    // All bytes that came so far.
    get bytes() { return bytes; },
    // Something came that nobody has read.
    get unread() { return socket.readableLength > 0; },
    onUnread(look: () => void) {
      socket.on("readable", look);
      return () => { socket.off("readable", look); };
    },
    // The next frame, which has to be one of these.
    async next<O extends Op>(ops: readonly O[], ms: number = limits.frame): Promise<Named<O>> {
      return checked((await frame(ms, { control: limits.control, piece: 0 })).body, ops);
    },
    // The next piece, or a control frame that may come in its place. A packed piece is not taken yet.
    async piece<O extends Op>(want: NextPiece, ops: readonly O[]): Promise<Piece | Named<O>> {
      const { piece, body } = await frame(limits.piece, { control: limits.control, piece: pieceHead + want.length }, limits.frame);
      if (!piece) return checked(body, ops);
      const [file, number, plain, packed] = [body.readUInt32BE(32), body.readUInt32BE(36), body.readUInt32BE(40), body[44]];
      if (file !== want.file || number !== want.number || plain !== want.length || packed !== 0 || body.length !== pieceHead + plain) throw new WireFault("protocol");
      return { sha256: body.toString("hex", 0, 32), data: body.subarray(pieceHead) };
    },
    send: (said: Frame) => write(kinds.control, encoded(said)),
    sendPiece({ file, number }: Omit<NextPiece, "length">, { sha256, data }: Piece) {
      if (!data.length || data.length > transferLimits.piece) throw new Error("No piece");
      const head = Buffer.alloc(pieceHead);
      head.write(sha256, 0, 32, "hex");
      [file, number, data.length].forEach((value, at) => head.writeUInt32BE(value, 32 + 4 * at));
      return write(kinds.piece, head, data);
    },
    // Ends the connection, after a last word if there is one and the other end still takes it.
    close(last?: Frame) {
      if (socket.destroyed) return;
      if (!last || socket.writableEnded) return void socket.destroy();
      const body = encoded(last), head = Buffer.alloc(5);
      head[0] = kinds.control;
      head.writeUInt32BE(body.length, 1);
      socket.end(Buffer.concat([head, body]));
      const timer = setTimeout(() => socket.destroy(), limits.farewell).unref();
      socket.once("close", () => clearTimeout(timer));
      // What still comes is not kept.
      socket.resume();
    }
  };
}
export type Wire = ReturnType<typeof openWire>;
