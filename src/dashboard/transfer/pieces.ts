// The files of a transfer over a connection that both computers agreed on (AR7, slice 4b). It knows no
// database and no rule: whoever calls it is asked before each piece and is told what came of it. A file
// counts for the sender only when the other computer says that it is on its disk.
import { createHash } from "node:crypto";
import type { ReceivedRefusal } from "../../../dashboard/src/shared/received.js";
import type { SpaceTold } from "../../../dashboard/src/shared/progress.js";
import { transferLimits, type TransferRefusal, type TransferRow } from "../../../dashboard/src/shared/transfer.js";
import type { DecidedFile, SentFile } from "./contract.js";
import type { Reader } from "./reader.js";
import type { Received, Source } from "./received.js";
import type { Channel } from "./talk.js";
import { WireFault, type FaultCode, type NoCode } from "./wire.js";

export const pieceLimits = {
  // What the sender may have on the way without an answer: whole pieces, and ends of files, so many small ones do not each wait for a way there and back.
  pieces: 2, files: 64,
  // How long nothing may be heard while something is on the way, and how often a side says that it is at work. In milliseconds.
  silence: 90_000, working: 10_000,
  // How long the other end may be at work without a piece: the folder is listed again, or the transfer gets its name.
  last: 420_000,
  // Less than this in so long pauses a transfer, so a slow one does not keep a place from the others (M8).
  least: 64_000_000, leastTime: 300_000
};
export type PieceLimits = typeof pieceLimits;

// Of the contents of all files in the order of the list. Two computers have it alike only when each file is the same.
export function contentsDigest(files: Iterable<string>) {
  const hash = createHash("sha256");
  for (const sha256 of files) hash.update(sha256 + "\n");
  return hash.digest("hex");
}
const digestOf = (data: Buffer) => createHash("sha256").update(data).digest("hex");

// barred: the caller said no before a piece, and knows why. fault: the connection ended or was used wrongly. slow: too
// little came in too long. over: the other computer said that the transfer failed there.
type Stopped<B> = { how: "over" } | { how: "barred"; why: B } | { how: "fault"; code: FaultCode } | { how: "slow" } | { how: "digest" };
export type SendEnd<B> = Stopped<B> | { how: "arrived"; digest: string } | { how: "no"; code: NoCode; space: SpaceTold | null } | { how: "refused"; refusal: TransferRefusal };
export type TakeEnd<B> = Stopped<B> | { how: "whole"; digest: string } | { how: "refused"; refusal: ReceivedRefusal };
type Common<B> = {
  // How many files are complete already, and the digests of those.
  done: number; digests: readonly string[];
  // Asked before each piece and each end of a file. Not null: nothing more goes or comes.
  bar(): B | null;
  // How many files are complete on the other side or here, and the bytes that moved over this connection.
  moved(files: number, bytes: number): void;
  // Ends the work now.
  signal: AbortSignal;
  limits?: Partial<PieceLimits>;
};

// Whether enough moves. Asked at each step, and each step has an end of its own.
function pace({ least, leastTime }: PieceLimits) {
  let since = performance.now(), bytes = 0;
  return { add(more: number) { bytes += more; }, slow() {
    if (performance.now() - since < leastTime) return false;
    const slow = bytes < least;
    since = performance.now();
    bytes = 0;
    return slow;
  } };
}
// The last word of the other end, when it does not go on.
const stopOf = ({ code }: { code: string }) => code === "failed" || code === "protocol" ? { how: "over" as const } : { how: "fault" as const, code: "closed" as const };
const faultOf = (error: unknown): FaultCode => error instanceof WireFault ? error.code : "closed";
// Says that this side is at work until it is over.
export async function busily<T>(channel: Channel, every: number, work: () => Promise<T>): Promise<T> {
  const beat = setInterval(() => { channel.send({ op: "working", turn: true }).catch(() => {}); }, every);
  try { return await work(); } finally { clearInterval(beat); }
}

// The side that sends. files: all of the transfer, in the order of the list.
export async function sendFiles<B>(channel: Channel, { files, done, digests, bar, moved, signal, limits, read, again, sent, all }: Common<B> & {
  files: readonly DecidedFile[]; read: Reader["read"];
  // Looks once more whether the folder is the one that was allowed, after its last file.
  again(): Promise<TransferRefusal | null>;
  // Stores the digest of a file before the other computer can have it whole.
  sent(at: number, sha256: string): void;
  // Everything went, and only the other computer knows how it ends.
  all(): void;
}): Promise<SendEnd<B>> {
  const most = { ...pieceLimits, ...limits }, speed = pace(most), stop = new AbortController();
  // What went and was not answered yet, the oldest first. A file ends with one that has no bytes.
  const open: { bytes: number; file: boolean }[] = [], hashes = [...digests.slice(0, done)];
  let counted = 0, whole = done, bytes = 0, end: SendEnd<B> | null = null, last = performance.now(), finished = false, wake = () => {};
  const finish = (how: SendEnd<B>) => { end ??= how; stop.abort(); wake(); };
  const over = () => finish({ how: "fault", code: "closed" });
  const ends = AbortSignal.any([signal, channel.wire.closed]);
  if (ends.aborted) over(); else ends.addEventListener("abort", over, { once: true });

  // Hears the answers beside the sending. It ends with the connection, and nothing it hears after the end counts.
  void (async () => {
    try {
      while (!end) {
        const said = await channel.next(["got", "working", "no", "stop", "arrived"], 2_000_000_000);
        if (end) return;
        last = performance.now();
        if (said.op === "no") return finish({ how: "no", code: said.code, space: said.space ? { needed: 0, reserve: said.space.reserve * 1e9, missing: said.space.missing * 1e9 } : null });
        if (said.op === "stop") return finish(stopOf(said));
        if (said.op === "arrived") {
          if (!finished || open.length) throw new WireFault("protocol");
          return finish(said.digest === contentsDigest(hashes) ? { how: "arrived", digest: said.digest } : { how: "digest" });
        }
        if (said.op === "working") { if (!finished) throw new WireFault("protocol"); continue; }
        if (said.n <= counted || said.n > counted + open.length) throw new WireFault("protocol");
        for (const { bytes: more, file } of open.splice(0, said.n - counted)) { bytes += more; speed.add(more); if (file) whole++; }
        counted = said.n;
        moved(whole, bytes);
        wake();
      }
    } catch (error) { finish({ how: "fault", code: faultOf(error) }); }
  })();
  // Waits until one of the conditions holds, as long as the other end is heard.
  async function until(ready: () => boolean, longest = Infinity) {
    const from = performance.now();
    while (!end && !ready()) {
      const left = Math.min(last + most.silence, from + longest) - performance.now();
      if (left <= 0) return finish({ how: "fault", code: "stalled" });
      let timer: NodeJS.Timeout | undefined;
      await new Promise<void>(go => { wake = go; timer = setTimeout(go, left); });
      clearTimeout(timer);
    }
  }
  // Before each thing that goes. False: nothing goes any more.
  async function may() {
    const pieces = () => open.filter(({ file }) => !file).length;
    if (!open.length) last = performance.now();
    await until(() => pieces() < most.pieces && open.length < most.files);
    if (end) return false;
    const why = bar();
    if (why !== null) finish({ how: "barred", why });
    else if (speed.slow()) finish({ how: "slow" });
    return end === null;
  }

  try {
    let number = 0;
    const said = await read(files.slice(done), async (piece, at) => {
      if (!await may()) return;
      open.push({ bytes: piece.length, file: false });
      await channel.sendPiece({ file: done + at, number: number++ }, { sha256: digestOf(piece), data: piece });
    }, AbortSignal.any([stop.signal, signal]), async ({ bytes, sha256 }, at) => {
      number = 0;
      if (!await may()) return;
      hashes[done + at] = sha256;
      sent(done + at, sha256);
      open.push({ bytes: 0, file: true });
      await channel.send({ op: "file", bytes, sha256 });
    });
    if (!end && !said.ok) finish({ how: "refused", refusal: said });
    if (!end) {
      const changed = await busily(channel, most.working, again);
      if (changed) finish({ how: "refused", refusal: changed });
    }
    await until(() => !open.length);
    if (!end && await may()) {
      finished = true;
      last = performance.now();
      all();
      await channel.send({ op: "all", digest: contentsDigest(hashes) });
      await until(() => false, most.last);
    }
  } catch (error) { finish({ how: "fault", code: faultOf(error) }); }
  ends.removeEventListener("abort", over);
  // After a refusal the caller has the last word, because only that one knows whether it is tried again.
  if (end!.how !== "refused") close(channel, end!);
  return end!;
}
// The last word of a side that ends it. After a no, a failure or an arrival the other one has said its own.
function close(channel: Channel, { how, ...more }: SendEnd<unknown> | TakeEnd<unknown>) {
  if (how === "arrived" || how === "no" || how === "over") return channel.close();
  const code = how === "fault" ? (more as { code: FaultCode }).code : how === "slow" ? "stalled" : "stopped";
  channel.close({ op: "stop", code: code === "closed" ? "stopped" : code });
}

// The side that receives. It ends with all files on the disk and the same digest, before the transfer gets its name.
// The connection stays open then, and for a refusal too, because the caller has the last word.
export async function takeFiles<B>(channel: Channel, { rows, done, digests, bar, moved, signal, limits, write, came }: Common<B> & {
  rows: TransferRow[];
  write(source: Source, signal: AbortSignal, whole: (at: number, end: SentFile) => boolean): ReturnType<Received["write"]>;
  // Stores the digest of a file before it counts.
  came(at: number, sha256: string): void;
}): Promise<TakeEnd<B>> {
  const most = { ...pieceLimits, ...limits }, speed = pace(most), files = rows.flatMap(row => row.kind === "file" ? [row] : []), hashes = [...digests.slice(0, done)];
  let end: TakeEnd<B> | null = null, count = 0, told = 0, bytes = 0, expected: SentFile | null = null, whole = done;
  const over = () => { end ??= { how: "fault", code: "closed" }; channel.wire.close({ op: "stop", code: "stopped" }); };
  if (signal.aborted) over(); else signal.addEventListener("abort", over, { once: true });
  // Ends the writing from inside the source.
  const halt = (how: TakeEnd<B>): never => { end ??= how; throw new WireFault("closed"); };
  function look() {
    if (end) halt(end);
    const why = bar();
    if (why !== null) halt({ how: "barred", why });
    if (speed.slow()) halt({ how: "slow" });
  }
  // Only what is on the disk and stored is told.
  async function tell() {
    if (told === count) return;
    told = count;
    moved(whole, bytes);
    await channel.send({ op: "got", n: count });
  }
  const source: Source = async function* (row, at) {
    await tell();
    for (let number = 0, left = row.bytes; left > 0; number++) {
      look();
      const said = await channel.piece({ file: at, number, length: Math.min(transferLimits.piece, left) }, ["stop"]);
      if ("op" in said) return halt(stopOf(said));
      if (digestOf(said.data) !== said.sha256) return halt({ how: "digest" });
      yield said.data;
      left -= said.data.length;
      bytes += said.data.length;
      speed.add(said.data.length);
      count++;
      await tell();
    }
    look();
    const said = await channel.next(["file", "stop"]);
    if (said.op === "stop") return halt(stopOf(said));
    if (said.bytes !== row.bytes) return halt({ how: "fault", code: "protocol" });
    expected = said;
  };
  try {
    if (done < files.length) {
      const said = await write((row, at, both) => caught(source(row, at, both)), signal, (at, { bytes, sha256 }) => {
        if (expected?.sha256 !== sha256 || expected.bytes !== bytes) { end ??= { how: "digest" }; return false; }
        expected = null;
        hashes[at] = sha256;
        came(at, sha256);
        whole++;
        count++;
        return true;
      });
      if (!end && !said.ok) end = { how: "refused", refusal: said };
    }
    if (!end) {
      await tell();
      for (const from = performance.now(); ;) {
        const left = from + most.last - performance.now();
        if (left <= 0) throw new WireFault("stalled");
        const said = await channel.next(["all", "working", "stop"], Math.min(left, most.silence));
        if (said.op === "working") continue;
        if (said.op === "stop") { end ??= stopOf(said); break; }
        const digest = contentsDigest(hashes);
        end ??= said.digest === digest ? { how: "whole", digest } : { how: "digest" };
        break;
      }
    }
  } catch (error) { end ??= { how: "fault", code: faultOf(error) }; }
  signal.removeEventListener("abort", over);
  const ended = end as TakeEnd<B> | null;
  if (ended!.how === "fault" || ended!.how === "slow") close(channel, ended!);
  return ended!;

  // write() tells only that something stopped, so what went wrong on the connection is kept here.
  async function* caught(pieces: AsyncIterable<Uint8Array>) {
    try { yield* pieces; } catch (error) { end ??= { how: "fault", code: faultOf(error) }; throw error; }
  }
}
