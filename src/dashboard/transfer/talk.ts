// How two computers of the operator agree on a transfer (AR7, slice 4a): how much would come, who is at
// the other end, the list, and whether it can begin. It ends before the first byte of a file and hands the
// connection on. Who the other computer is comes from its key alone. What it says is checked here before
// the received folder or the record sees it, and no frame asks for a file.
import { stateOfRefusal, type ReceivedRefusal } from "../../../dashboard/src/shared/received.js";
import { toldStates, type SpaceTold, type ToldState, type TransferEnd } from "../../../dashboard/src/shared/progress.js";
import { shownPath, type LeftOut, type TransferKind, type TransferRow, type TransferSize } from "../../../dashboard/src/shared/transfer.js";
import { z } from "zod";
import type { DeviceService, FileSocket } from "../devices/index.js";
import { byParts, leftDigest, leftParts, listDigest, listParts, transferIdShape } from "./contract.js";
import { badName } from "./names.js";
import type { Received } from "./received.js";
import { mostGigabytes, noCodes, openWire, sizeOnWire, sound, spaceShape, WireFault, wireLimits as standardLimits, type Frame, type Named, type NoCode, type Offered, type Op, type Wire } from "./wire.js";

const GB = 1_000_000_000, minute = 60_000, hour = 60 * minute;
// For each other computer, unless it says otherwise. Times are in milliseconds.
export const talkLimits = {
  // Connections that are agreed, in both directions. Received transfers that are not finished, running or paused.
  open: 2, unfinished: 4,
  // New transfers in an hour, also those that are refused. A wish to be dialed for one counts as the transfer.
  opens: 100,
  // Going on after a break and asking how something ended, in an hour.
  returns: 120,
  // Connections in an hour that say a first word, whatever it is.
  visits: 400,
  // Words in a minute that a transfer is over, and answers to such.
  overs: 200,
  // Words in a minute that there is room again. Each one can begin a try.
  rooms: 10,
  // Questions about the size in a minute: of one computer, and of one chat here before the other one is asked.
  sizes: 30, sizesOfChat: 6,
  // Lists that are read at a time, of all computers together. Each computer has one at most, also while it
  // waits for its folders.
  lists: 2, list: 41_943_040, listTime: minute,
  first: 5_000, wish: 30_000,
  // The answer about the size comes in this time, whatever the disk does. A look at the disk counts for a moment.
  look: 10_000, told: 15_000, looked: 5_000, silent: minute,
  // How often the receiver says that it is still at work, and how long the sender waits: for its turn, before and
  // after the list together, then for the work. all: from the offer to the answer, the list included.
  working: 10_000, turn: 15 * minute, work: 330_000, all: 22 * minute,
  // The same for going on. rest: how long the receiver waits there until its own work on the transfer has ended.
  back: minute, rest: 20_000
};
// Over the link that is there anyway. Whoever does not know these drops them.
const said = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("files_size"), n: z.int().positive(), files: z.int().nonnegative(), bytes: z.int().nonnegative() }),
  z.strictObject({ op: z.literal("files_told"), n: z.int().positive(), state: z.enum(["ready", ...toldStates, "limit", "held", "crowded"]), space: spaceShape.optional() }),
  // Please make a connection for this transfer. It holds nothing but the id: where to is known already.
  z.strictObject({ op: z.literal("files_call"), id: transferIdShape }),
  z.strictObject({ op: z.literal("files_not"), id: transferIdShape, code: z.enum(noCodes) }),
  // A transfer between these two is over for whoever says so. failed: nobody cancelled it. The answer is the same whether it was known or not.
  z.strictObject({ op: z.literal("files_over"), id: transferIdShape, failed: z.boolean() }),
  z.strictObject({ op: z.literal("files_over_heard"), id: transferIdShape }),
  // The limit of transfers in a row had stopped something from there, and now there is room again.
  z.strictObject({ op: z.literal("files_room") })
]);
type Said = z.infer<typeof said>;

// silent: it does not know transfers. away: no connection came about, or it ended. rules: this computer does not
// let it leave any more.
export type FailCode = NoCode | "rules" | "protocol" | "stalled" | "stopped" | "away" | "silent";
export type Failed = { ok: false; code: FailCode; space: SpaceTold | null };
const failed = (code: FailCode, space: SpaceTold | null = null): Failed => ({ ok: false, code, space });
// Why a transfer ends with that. Null: it does not end with it, but is tried again. again: it was going on after a
// break. Then neither a full place nor the limit of new transfers ends it.
// stalled: the answer did not come in time, and nobody knows whether the transfer was taken.
const passing = ["away", "silent", "stopped", "stalled", "unknown", "held"] as const;
export function endOf(code: FailCode, again = false): TransferEnd | null {
  const told = toldStates.find(state => state === code);
  if (told) return `there_${told}`;
  return passing.some(other => other === code) || again && (code === "crowded" || code === "limit") ? null : code as Exclude<FailCode, ToldState | typeof passing[number]>;
}
// Whether a word of the rules ends a transfer for good. The others keep it waiting.
export const isLasting = (code: NoCode) => code !== "held" && code !== "crowded" && code !== "limit";
// What takes() and may() say together. What ends it for good is said first, also when something else only holds it. Otherwise a
// rule that is taken back before a freeze is over would leave no trace, and to let the chats go on would not help either.
export function together(barred: NoCode | null, may: () => NoCode | null): NoCode | null {
  if (barred !== null && isLasting(barred)) return barred;
  const why = may();
  return why !== null && isLasting(why) || barred !== "held" ? why ?? barred : barred;
}
// What the other computer is told when the received folder refuses. Never the code itself.
export const toldOf = ({ code }: ReceivedRefusal): NoCode => {
  const state = stateOfRefusal(code);
  return code === "list" || code === "long" ? "list" : state === "ready" ? "blocked" : state;
};
const gigabytes = (bytes: number) => Math.min(Math.ceil(bytes / GB), mostGigabytes);
const spaceOf = ({ code, reserve, missing }: ReceivedRefusal): { space?: z.infer<typeof spaceShape> } =>
  code === "space" && reserve !== undefined && missing !== undefined ? { space: { reserve: gigabytes(reserve), missing: gigabytes(missing) } } : {};
const toldSpace = (needed: number, space?: z.infer<typeof spaceShape>): SpaceTold | null =>
  space ? { needed, reserve: space.reserve * GB, missing: space.missing * GB } : null;

export type Channel = {
  machine: string; key: string; id: string; direction: "in" | "out"; wire: Wire;
  // The same as those of the wire, but the other end is looked at again each time.
  next: Wire["next"]; piece: Wire["piece"]; send: Wire["send"]; sendPiece: Wire["sendPiece"];
  close(last?: Frame): void;
};
// A transfer that came in before, as this computer stored it. key: the one that it was offered with.
export type Came = { key: string; offered: Offered; state: "paused" | "running" | "arrived" | "over" | "failed"; done: number; digest: string | null };
// What belongs to other parts of the service.
export type Host = {
  // The other computer is one of the operator, both sides have said so, and the link of now confirmed it.
  counts(machine: string): boolean;
  // Whether anything may come from there at all: the switch, a freeze, and for a new transfer the limit of
  // transfers in a row. again: it was accepted before and goes on, so that limit does not count.
  takes(machine: string, again: boolean): ToldState | "limit" | "held" | null;
  // Whether these two chats may have this transfer now, asked after takes(). It has to look at both chats and the
  // role communication limits. A chat that is not known, or is on the wrong side, gets the same answer as two that may not. The first name in offered is as it can be read, not as it came.
  may(machine: string, offered: Offered): NoCode | null;
  // running only while begin() works on it. So it is paused after add(), after a break and after a start of the service.
  came(machine: string, id: string): Came | null;
  // Settles when nothing works on this transfer any more and came() says so. Its connection has ended before.
  rests(machine: string, id: string): Promise<unknown>;
  // Whether a transfer may leave this computer now: its chat, the approved folder that allowed it, a freeze, the tier.
  // Asked before anything goes, also when it goes on after a break, and once more when it was taken.
  leaves(id: string, again: boolean): "rules" | "held" | null;
  // The other computer of a transfer that goes out from here and is running, and the key it had when it was allowed.
  going(id: string): { machine: string; key: string } | null;
  // Writes the accepted transfer in one step. False when its id was used before.
  // Whether a repository comes along is seen in rows (holdsGit), and the other computer is not asked.
  add(machine: string, key: string, offered: Offered, rows: TransferRow[], part: string, left: LeftOut[]): boolean;
  // The connection waits for the next file now, and the other end may stay silent for ever. rows is null when it goes on after a break.
  begin(channel: Channel, offered: Offered, rows: TransferRow[] | null): void;
  // The other computer says that a transfer with this number is over. It counts only for one between it and this computer.
  over(machine: string, id: string, failed: boolean): void;
  // It heard that one is over, so it does not have to be told again.
  overHeard(machine: string, id: string): void;
  // This computer said no to a new offer, or that its limit is reached. offered is null when it was only asked about a size or for a
  // connection, and then nobody knows the chats.
  refused?(machine: string, code: NoCode, offered: Offered | null): void;
  // The limit of the other computer does not keep new transfers back now.
  room?(machine: string): void;
  // A connection that came in, or that this side made because it was asked, is done here, and its place can be free. The bounds of
  // visits, opens and returns hold for these too, so another computer can cause only so many in an hour.
  ended?(machine: string): void;
};
export type Out = { machine: string; id: string; from: string; to: string; kind: TransferKind; first: string; rows: TransferRow[]; left?: LeftOut[]; asked?: boolean };
export type Begun = { ok: true; channel: Channel; done: number } | Failed;
export type TalkOptions = {
  devices: Pick<DeviceService, "takeFiles" | "filesRoute" | "openFiles" | "keyOf" | "send" | "onMessage" | "onChange">;
  received: Pick<Received, "check" | "accept" | "drop" | "rest" | "fits" | "parts">;
  host: Host;
  limits?: Partial<typeof talkLimits>; wire?: Parameters<typeof openWire>[1];
  // A clock that never goes back.
  now?: () => number;
};

// So many of one name in a time. Refused ones are not counted, or a flood would keep itself out for ever.
function pace(most: number, ms: number, now: () => number) {
  const all = new Map<string, number[]>();
  return (who: string) => {
    for (const [name, times] of all) {
      const left = times.filter(at => now() - at < ms);
      if (left.length) all.set(name, left); else all.delete(name);
    }
    const mine = all.get(who) ?? [];
    if (mine.length >= most) return false;
    all.set(who, [...mine, now()]);
    return true;
  };
}
// Places for work, one for each computer and so many in all. Whoever waited longest is next.
function turns(most: number) {
  const busy = new Set<string>(), queue: { who: string; go: () => void }[] = [];
  const free = (who: string) => busy.size < most && !busy.has(who);
  const call = () => {
    for (const next of [...queue]) if (free(next.who)) { queue.splice(queue.indexOf(next), 1); busy.add(next.who); next.go(); }
  };
  return (who: string, signal: AbortSignal) => new Promise<() => void>((done, fail) => {
    const mine = { who, go: () => {
      signal.removeEventListener("abort", away);
      done(() => { if (busy.delete(who)) call(); });
    } };
    const away = () => {
      const at = queue.indexOf(mine);
      if (at >= 0) queue.splice(at, 1);
      fail(new WireFault("closed"));
    };
    if (signal.aborted) return away();
    signal.addEventListener("abort", away, { once: true });
    queue.push(mine);
    call();
  });
}
// asked can change: the rules became stricter in between, and the operator was asked then.
const same = (one: Offered, other: Offered) => (Object.keys(one) as (keyof Offered)[]).every(field => field === "asked" || one[field] === other[field]);
export const offeredOf = ({ id, from, to, kind, first, rows, left = [], asked = false }: Out): Offered => {
  const files = rows.flatMap(row => row.kind === "file" ? [row.bytes] : []);
  return { id, from, to, kind, first, files: files.length, bytes: files.reduce((sum, size) => sum + size, 0), rows: rows.length, digest: listDigest(rows), left: left.length, asked };
};

export function createTalk({ devices, received, host, limits, wire: wireLimits, now = () => performance.now() }: TalkOptions) {
  const most = { ...talkLimits, ...limits }, frameTime = (wireLimits ?? standardLimits).frame;
  const opens = pace(most.opens, hour, now), returns = pace(most.returns, hour, now), sizes = pace(most.sizes, minute, now), sizesOfChat = pace(most.sizesOfChat, minute, now);
  const own = turns(Infinity), reading = turns(most.lists), making = turns(1), visits = pace(most.visits, hour, now), overs = pace(most.overs, minute, now), rooms = pace(most.rooms, minute, now);
  const channels = new Set<Channel>();
  // Connections of this side that are on their way.
  const coming = new Map<string, number>();
  // One wish for each computer that waits for its connection.
  const wishes = new Map<string, { id: string; until: number; done: (channel: Channel | NoCode | "away") => void }>();
  // Computers that this one goes to because they asked.
  const called = new Set<string>();
  // What is known about the link of now: that the other computer answered about sizes, or when it did not. A silence counts only
  // for a while: the other end can see the link a moment later than this one, and drops what comes before that.
  const speaks = new Map<string, true | number>();
  const asked = new Map<number, { machine: string; done: (told: Extract<Said, { op: "files_told" }> | null) => void }>();
  let number = 0, over = false, looked: { at: number; state: ReturnType<Received["check"]> } | null = null;

  // Asked again at each frame. The key is that of the connection, so one from before a new key counts no more.
  const stands = (machine: string, key: string) => !over && devices.keyOf(machine) === key && devices.filesRoute(machine) !== null && host.counts(machine);
  const may = (machine: string, offered: Offered, again: boolean) => together(host.takes(machine, again), () => host.may(machine, { ...offered, first: shownPath(offered.first) }));
  // again: a transfer that came in and goes on. Its older connection is closed for the new one, so it does not count.
  const openWith = (machine: string, again?: string) =>
    [...channels].filter(channel => channel.machine === machine && !(channel.id === again && channel.direction === "in")).length + (coming.get(machine) ?? 0);

  function channelOf({ machine, key }: FileSocket, wire: Wire, id: string, direction: Channel["direction"]): Channel {
    const still = async <T>(work: Promise<T>) => {
      const done = await work;
      if (stands(machine, key)) return done;
      wire.close();
      throw new WireFault("closed");
    };
    const channel: Channel = { machine, key, id, direction, wire,
      next: (ops, ms) => still(wire.next(ops, ms)), piece: (want, ops) => still(wire.piece(want, ops)),
      // It gives its place back with its last word, also when the other end does not let go.
      send: async frame => { await still(Promise.resolve()); await wire.send(frame); },
      sendPiece: async (at, piece) => { await still(Promise.resolve()); await wire.sendPiece(at, piece); }, close: last => { channels.delete(channel); wire.close(last); } };
    channels.add(channel);
    if (wire.closed.aborted) channels.delete(channel);
    else wire.closed.addEventListener("abort", () => channels.delete(channel), { once: true });
    return channel;
  }
  // Ends the connection after something went wrong and says what it was.
  function fault(error: unknown, wire: Wire): FailCode {
    const code = error instanceof WireFault ? error.code : "stopped";
    for (const channel of channels) if (channel.wire === wire) channels.delete(channel);
    wire.close(code === "closed" ? undefined : { op: "stop", code });
    return code === "closed" ? "away" : code;
  }

  const onEnd = (wire: Wire, run: () => void) => { if (wire.closed.aborted) run(); else wire.closed.addEventListener("abort", run, { once: true }); };
  // Ends the connection when the work on it takes longer than this, whatever it waits for.
  async function within<T>(ms: number, wire: Wire, work: () => Promise<T>): Promise<T> {
    let late = false;
    const timer = setTimeout(() => { late = true; wire.close({ op: "stop", code: "stalled" }); }, ms);
    try {
      const done = await work();
      if (!late) return done;
    } catch (error) { if (!late) throw error; } finally { clearTimeout(timer); }
    throw new WireFault("stalled");
  }

  // The side that receives ------------------------------------------------------------------------------

  // Runs the work while the other end can only wait or stop, and says now and then that it goes on.
  async function during<T>(channel: Channel, turn: boolean, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const stop = new AbortController(), look = () => { if (channel.wire.unread) stop.abort(); }, off = channel.wire.onUnread(look);
    const say = () => { channel.send({ op: "working", turn }).catch(() => channel.close()); };
    const beat = setInterval(say, most.working);
    look();
    try { return await work(AbortSignal.any([stop.signal, channel.wire.closed])); } finally {
      clearInterval(beat);
      off();
    }
  }
  // After it: whether the other end is still there and waits.
  const waits = (channel: Channel) => !channel.wire.unread && !channel.wire.gone && stands(channel.machine, channel.key);

  async function rowsOf(channel: Channel, offered: Offered): Promise<{ rows: TransferRow[]; left: LeftOut[] } | null> {
    const rows: TransferRow[] = [], left: LeftOut[] = [], until = performance.now() + most.listTime, before = channel.wire.bytes;
    async function part<O extends "list" | "left">(op: O) {
      const time = until - performance.now();
      if (time <= 0) throw new WireFault("stalled");
      const { part } = await channel.next([op], Math.min(time, frameTime)) as { part: Named<O>["part"] };
      if (channel.wire.bytes - before > most.list) throw new WireFault("protocol");
      return part;
    }
    do {
      const next = await part("list");
      if (next.from !== rows.length || next.total !== offered.rows || next.digest !== offered.digest ||
        !next.rows.length && offered.rows > 0 || rows.length + next.rows.length > offered.rows) throw new WireFault("protocol");
      rows.push(...next.rows);
    } while (rows.length < offered.rows);
    for (let whole: string | null = null; left.length < offered.left;) {
      const next = await part("left");
      if (next.from !== left.length || next.total !== offered.left || next.digest !== (whole ??= next.digest) || !next.left.length || left.length + next.left.length > offered.left) throw new WireFault("protocol");
      left.push(...next.left);
      if (left.length === offered.left && leftDigest(left) !== whole) return null;
    }
    // Each name is there once, in the order of the list, and is none of those that come.
    const names = new Set(rows.map(row => JSON.stringify(row.parts)));
    if (left.some((one, at) => at > 0 && byParts(left[at - 1]!, one) >= 0 || names.has(JSON.stringify(one.parts)))) return null;
    const files = rows.flatMap(row => row.kind === "file" ? [row.bytes] : []);
    return files.length === offered.files && files.reduce((sum, size) => sum + size, 0) === offered.bytes && listDigest(rows) === offered.digest ? { rows, left } : null;
  }
  const unfinished = (machine: string) => received.parts().filter(part => part.machine === machine && part.state !== "here").length;

  async function taken(channel: Channel, offered: Offered): Promise<void> {
    const { machine, key, id } = channel;
    const no = (code: NoCode, more: ReturnType<typeof spaceOf> = {}) => { channel.close({ op: "no", code, ...more }); host.refused?.(machine, code, offered); };
    if (host.came(machine, id)) return no("known");
    // It goes no further with a name that no list could have.
    if (badName([offered.first])) return no("list");
    const barred = may(machine, offered, false);
    if (barred) return no(barred);
    const done = await during(channel, false, signal => own(machine, signal));
    try {
      const read = await during(channel, false, signal => reading(machine, signal));
      let list: Awaited<ReturnType<typeof rowsOf>>;
      try {
        // One offer after another for each computer, so both answers are exact here.
        if (host.came(machine, id)) return no("known");
        if (unfinished(machine) >= most.unfinished) return no("crowded");
        if (!waits(channel)) throw new WireFault("protocol");
        await channel.send({ op: "go" });
        list = await rowsOf(channel, offered);
        // A slow computer that waits for its folders keeps nobody else from a list.
      } finally { read(); }
      if (!list) return no("list");
      const { rows, left } = list;
      // Making many folders takes long. One list after another, so the time of each begins with its turn.
      const made = rows.some(row => row.kind === "folder") ? await during(channel, false, signal => making("all", signal)) : () => {};
      let part: Awaited<ReturnType<Received["accept"]>>;
      try {
        const changed = may(machine, offered, false);
        if (changed) return no(changed);
        // The sender learns that its turn has come before the work begins.
        await channel.send({ op: "working", turn: true });
        const { kind, first } = offered;
        part = await during(channel, true, signal => received.accept({ machine, transfer: id, kind: kind === "folder" ? "folder" : "file", first, rows }, signal));
      } finally { made(); }
      if (!part.ok) {
        if (!waits(channel)) throw new WireFault(channel.wire.unread ? "protocol" : "closed");
        return no(toldOf(part), spaceOf(part));
      }
      // From here on something lies on the disk. It stays only when the record has it too.
      let kept = false;
      try {
        const last = waits(channel) ? may(machine, offered, false) : "unknown";
        kept = last === null && host.add(machine, key, offered, rows, part.id, left);
        if (!kept) return no(last ?? "known");
      } finally { if (!kept) await received.drop(part.id); }
      try { await channel.send({ op: "take", done: 0, at: 0, digest: null }); } catch (error) { received.rest(part.id); throw error; }
      const its = part.id;
      onEnd(channel.wire, () => received.rest(its));
      if (channel.wire.gone) return;
      host.begin(channel, offered, rows);
    } finally { done(); }
  }

  async function resumed(channel: Channel, offered: Offered): Promise<void> {
    const { machine, key, id } = channel;
    const no = (code: NoCode) => channel.close({ op: "no", code });
    let came = host.came(machine, id);
    if (!came) return no("unknown");
    if (came.key !== key) return no("key");
    if (!same(came.offered, offered)) return no("list");
    // The other end knows best that the connection before this one is gone.
    const older = [...channels].filter(other => other !== channel && other.machine === machine && other.id === id && other.direction === "in");
    for (const { wire } of older) wire.close();
    // Its end is not the end of the work: a child may still write the last piece.
    let timer: NodeJS.Timeout | undefined;
    await during(channel, false, signal => Promise.race([
      Promise.all([...older.map(({ wire }) => new Promise<void>(done => onEnd(wire, done))), host.rests(machine, id)]),
      new Promise(done => { timer = setTimeout(done, most.rest); signal.addEventListener("abort", done, { once: true }); })
    ])).finally(() => clearTimeout(timer));
    if (!waits(channel)) throw new WireFault(channel.wire.unread ? "protocol" : "closed");
    came = host.came(machine, id);
    if (came?.state !== "paused") return no(came?.state === "running" ? "crowded" : "known");
    const barred = may(machine, offered, true);
    if (barred) return no(barred);
    await channel.send({ op: "take", done: came.done, at: 0, digest: null });
    // A newer connection for the same transfer may have closed this one just now.
    if (!channel.wire.gone) host.begin(channel, offered, null);
  }

  // The other end has something to send. expected: this side came because of that transfer, and it was counted.
  async function receives(opened: FileSocket, wire: Wire, expected: string | null, there = () => {}) {
    const { machine, key } = opened;
    const head = await wire.next(["open", "again", "ask"], most.first);
    if (!stands(machine, key)) return wire.close();
    if (expected !== null && head.id !== expected || head.op !== "ask" && !sound(head)) throw new WireFault("protocol");
    if (expected === null && !(head.op === "open" ? opens : returns)(machine)) return wire.close({ op: "no", code: "crowded" });
    // From here on it counts as open and not as on its way.
    there();
    if (openWith(machine, head.op === "again" ? head.id : undefined) >= most.open) return wire.close({ op: "no", code: "crowded" });
    opened.agreed();
    const channel = channelOf(opened, wire, head.id, "in");
    if (head.op === "ask") {
      const came = host.came(machine, head.id), state = came?.key !== key || came.state === "arrived" && came.digest === null ? "unknown" : came.state === "paused" || came.state === "running" ? "open" : came.state;
      return channel.close({ op: "ended", state, digest: state === "arrived" ? came!.digest : null });
    }
    const { op, ...offered } = head;
    await (op === "open" ? taken : resumed)(channel, offered);
  }

  // Somebody made a connection to here. Its key is that of a machine whose link is up.
  async function arrived(opened: FileSocket) {
    const { machine, key, socket } = opened;
    if (!stands(machine, key) || !visits(machine)) return void socket.destroy();
    const wire = openWire(socket, wireLimits);
    try {
      const first = await wire.next(["bring", "fetch"], most.first);
      if (!stands(machine, key)) return wire.close();
      if (first.op === "bring") return await receives(opened, wire, null);
      // It says that it was asked to come. That holds once, for a wish of this side and a transfer that is its own.
      const wish = wishes.get(machine), going = wish?.id === first.id && now() <= wish.until ? host.going(first.id) : null;
      if (!wish || going?.machine !== machine || going.key !== key) return wire.close({ op: "no", code: "unknown" });
      wishes.delete(machine);
      opened.agreed();
      wish.done(channelOf(opened, wire, first.id, "out"));
    } catch (error) { fault(error, wire); } finally { host.ended?.(machine); }
  }
  devices.takeFiles(opened => void arrived(opened));

  // It asks this side to come, because it cannot reach it. One at a time.
  async function comes(machine: string, id: string) {
    const no = (code: NoCode) => void tell(machine, { op: "files_not", id, code });
    // One from before a new key does not go on.
    const again = host.came(machine, id)?.key === devices.keyOf(machine);
    if (!(again ? returns : opens)(machine)) return no("crowded");
    const barred = host.takes(machine, again);
    if (barred === "limit") host.refused?.(machine, barred, null);
    if (barred) return no(barred);
    if (called.has(machine) || openWith(machine, again ? id : undefined) >= most.open || devices.filesRoute(machine) !== "dial") return no("crowded");
    called.add(machine);
    coming.set(machine, (coming.get(machine) ?? 0) + 1);
    // Until the other end has said what it wants, so silent ones do not add up.
    let away = true;
    const there = () => { if (away) { away = false; called.delete(machine); left(machine); } };
    try {
      const opened = await devices.openFiles(machine);
      if (!opened) return;
      if (!stands(machine, opened.key)) return void opened.socket.destroy();
      const wire = openWire(opened.socket, wireLimits);
      try {
        await wire.send({ op: "fetch", id });
        await receives(opened, wire, id, there);
      } catch (error) { fault(error, wire); }
    } finally { there(); host.ended?.(machine); }
  }
  const left = (machine: string) => {
    const still = (coming.get(machine) ?? 1) - 1;
    if (still > 0) coming.set(machine, still); else coming.delete(machine);
  };

  // The side that sends --------------------------------------------------------------------------------

  const tell = (machine: string, body: Said) => devices.send(machine, body);
  // signal: nobody needs it any more. Then it comes to nothing at once, also while the other computer is asked to come.
  async function connected(machine: string, id: string, signal?: AbortSignal): Promise<Channel | FailCode> {
    const channel = await connecting(machine, id, signal);
    if (typeof channel === "string") return channel;
    const stop = () => channel.close({ op: "stop", code: "stopped" });
    if (signal?.aborted) return stop(), "stopped";
    signal?.addEventListener("abort", stop, { once: true });
    return channel;
  }
  async function connecting(machine: string, id: string, signal?: AbortSignal): Promise<Channel | FailCode> {
    // An older version never answers the question about the size, so it is not dialed. When nobody has asked it on
    // this link, such as after a break, this asks for nothing. Any answer will do, also that the limit is reached.
    if (speaks.get(machine) !== true) await question(machine, { files: 0, bytes: 0 }, signal);
    if (signal?.aborted) return "stopped";
    if (speaks.get(machine) !== true) return speaks.has(machine) ? "silent" : "away";
    const route = devices.filesRoute(machine), key = devices.keyOf(machine);
    if (!route || key === null || !stands(machine, key)) return "away";
    if (host.going(id)?.key !== key) return "key";
    if (openWith(machine) >= most.open || route === "wait" && wishes.has(machine)) return "crowded";
    coming.set(machine, (coming.get(machine) ?? 0) + 1);
    try {
      if (route === "wait") {
        let timer: NodeJS.Timeout | undefined;
        const got = await new Promise<Channel | NoCode | "away">(done => {
          wishes.set(machine, { id, until: now() + most.wish, done });
          timer = setTimeout(() => done("away"), most.wish);
          signal?.addEventListener("abort", () => done("away"), { once: true });
          if (!tell(machine, { op: "files_call", id })) done("away");
        });
        clearTimeout(timer);
        if (wishes.get(machine)?.id === id) wishes.delete(machine);
        return got;
      }
      const opened = await devices.openFiles(machine);
      if (!opened) return "away";
      if (!stands(machine, opened.key)) return opened.socket.destroy(), "away";
      opened.agreed();
      const channel = channelOf(opened, openWire(opened.socket, wireLimits), id, "out");
      channel.send({ op: "bring" }).catch(() => channel.close());
      return channel;
    } finally { left(machine); }
  }
  // Waits until one of these comes, as long as the other end says that it is at work. queue: when its patience
  // for a turn ends, the same for the whole offer. Without a list there is no work to wait for.
  async function answer<O extends Op>(channel: Channel, op: O, queue: number): Promise<Named<O> | Named<"no">> {
    let turn = false, until = queue;
    for (;;) {
      const left = until - performance.now();
      if (left <= 0) throw new WireFault("stalled");
      const next = await channel.next<O | "working" | "no" | "stop">([op, "working", "no", "stop"], Math.min(left, frameTime));
      if (next.op === "stop") throw new WireFault("closed");
      if (next.op !== "working") return next as Named<O> | Named<"no">;
      const { turn: its } = next as Named<"working">;
      if (turn && !its || its && op !== "take") throw new WireFault("protocol");
      if (its && !turn) { turn = true; until = performance.now() + most.work; }
    }
  }
  // before: for one that goes on. sent: how many files have ever left this computer for it, and the other end cannot
  // have more. there: how many the other end has said that it has, and it cannot go back behind that.
  async function offer(out: Out, before: { sent: number; there: number } | null, signal?: AbortSignal): Promise<Begun> {
    const again = before !== null, barred = host.leaves(out.id, again);
    if (barred) return failed(barred);
    const list: Frame[] = again ? [] : [...listParts(out.rows).map(part => ({ op: "list" as const, part })), ...leftParts(out.left ?? []).map(part => ({ op: "left" as const, part }))];
    // 20,000 very long names can be more than a computer takes. The transfer is refused here, before a connection.
    if (list.reduce((sum, part) => sum + sizeOnWire(part), 0) > most.list) return failed("list");
    const channel = await connected(out.machine, out.id, signal), offered = offeredOf(out);
    if (typeof channel === "string") return failed(channel);
    const no = ({ code, space }: Named<"no">) => {
      channel.close();
      return failed(code, code === "space" ? toldSpace(offered.bytes, space) : null);
    };
    const { wire } = channel, queue = performance.now() + Math.min(most.turn, again ? most.back : most.all);
    // The other computer can take long for its word, and the rules can be others by then.
    const barredNow = () => {
      const code = signal?.aborted ? "stopped" as const : host.leaves(out.id, again);
      if (code) channel.close({ op: "stop", code: "stopped" });
      return code;
    };
    try {
      // The connection can have taken long too, and the first word names the first file, the number, the size and the digest.
      const barred = barredNow();
      if (barred) return failed(barred);
      const take = await within(again ? most.back : most.all, wire, async () => {
        await channel.send({ op: again ? "again" : "open", ...offered });
        if (!again) {
          const go = await answer(channel, "go", queue);
          if (go.op === "no") return go;
          const changed = barredNow();
          if (changed) return changed;
          // The list has the names of all files, so the rules are asked before each part of it. For the first one they just were.
          const stopped = await within(most.listTime, wire, async () => {
            for (const [at, part] of list.entries()) {
              const barred = at > 0 ? barredNow() : null;
              if (barred) return barred;
              await channel.send(part);
            }
            return null;
          });
          if (stopped) return stopped;
        }
        return answer(channel, "take", queue);
      });
      if (typeof take === "string") return failed(take);
      if (take.op === "no") return no(take);
      const changed = barredNow();
      if (changed) return failed(changed);
      if (take.done > Math.min(before?.sent ?? 0, offered.files) || take.done < (before?.there ?? 0) || take.at !== 0 || take.digest !== null) throw new WireFault("protocol");
      return { ok: true, channel, done: take.done };
    } catch (error) { return failed(fault(error, channel.wire)); }
  }

  // Over the link --------------------------------------------------------------------------------------

  // What the disk shows counts for a moment, so many questions are one look.
  function look() {
    if (!looked || now() - looked.at > most.looked) {
      // The moment begins when the answer is there. Until then everybody waits for this look.
      const mine = { at: Infinity, state: received.check() };
      looked = mine;
      mine.state.then(() => { mine.at = now(); }, () => { if (looked === mine) looked = null; });
    }
    return looked.state;
  }
  async function sizeOf(machine: string, bytes: number): Promise<Omit<Extract<Said, { op: "files_told" }>, "op" | "n">> {
    if (!sizes(machine)) return { state: "crowded" };
    const barred = host.takes(machine, false);
    if (barred === "limit") host.refused?.(machine, barred, null);
    if (barred) return { state: barred };
    let timer: NodeJS.Timeout | undefined;
    const state = await Promise.race([look().catch(() => null), new Promise<"late">(done => { timer = setTimeout(() => done("late"), most.look); })]);
    clearTimeout(timer);
    if (state === "late") return { state: "waiting" };
    if (!state) return { state: "blocked" };
    if (state.free === null || state.state !== "ready" && state.state !== "space") return { state: state.state === "ready" ? "blocked" : state.state };
    const short = received.fits(bytes, state.free);
    return short ? { state: "space", ...spaceOf(short) } : { state: "ready" };
  }
  const stopListening = [devices.onMessage((machine, body) => {
    const parsed = said.safeParse(body), key = devices.keyOf(machine);
    if (!parsed.success || key === null || !stands(machine, key)) return;
    const frame = parsed.data;
    if (frame.op === "files_size") return void sizeOf(machine, frame.bytes).then(told => { if (stands(machine, key)) tell(machine, { op: "files_told", n: frame.n, ...told }); });
    if (frame.op === "files_call") return void comes(machine, frame.id);
    if (frame.op === "files_not") {
      const wish = wishes.get(machine);
      return wish?.id === frame.id ? wish.done(frame.code) : undefined;
    }
    if (frame.op === "files_room") return rooms(machine) ? host.room?.(machine) : undefined;
    if (frame.op === "files_over" || frame.op === "files_over_heard") {
      if (!overs(machine)) return;
      if (frame.op === "files_over_heard") return host.overHeard(machine, frame.id);
      // It can be on its way here and not be stored yet. Then it is not stored any more.
      if (!host.came(machine, frame.id)) for (const channel of [...channels]) if (channel.machine === machine && channel.id === frame.id && channel.direction === "in") channel.close();
      host.over(machine, frame.id, frame.failed);
      return void tell(machine, { op: "files_over_heard", id: frame.id });
    }
    const waiting = asked.get(frame.n);
    if (waiting?.machine === machine) waiting.done(frame);
  }), devices.onChange(review)];

  // After each change of trust, the mark, the link or the rules.
  function review() {
    for (const channel of [...channels]) if (!stands(channel.machine, channel.key)) channel.close();
    for (const machine of [...speaks.keys()]) if (devices.filesRoute(machine) === null) speaks.delete(machine);
    const gone = (machine: string) => devices.filesRoute(machine) === null || !host.counts(machine);
    for (const [machine, wish] of [...wishes]) if (gone(machine)) wish.done("away");
    for (const { machine, done } of [...asked.values()]) if (gone(machine)) done(null);
  }

  async function question(machine: string, { files, bytes }: TransferSize, signal?: AbortSignal): Promise<{ ok: true } | Failed> {
    const key = devices.keyOf(machine);
    if (key === null || !stands(machine, key)) return failed("away");
    const n = ++number;
    let timer: NodeJS.Timeout | undefined;
    const told = await new Promise<Extract<Said, { op: "files_told" }> | null | "silent">(done => {
      asked.set(n, { machine, done });
      timer = setTimeout(() => done("silent"), most.told);
      signal?.addEventListener("abort", () => done(null), { once: true });
      if (!tell(machine, { op: "files_size", n, files, bytes })) done(null);
    });
    clearTimeout(timer);
    asked.delete(n);
    if (told === null || !stands(machine, key)) return failed("away");
    if (told === "silent") { if (speaks.get(machine) !== true) speaks.set(machine, now()); return failed("silent"); }
    speaks.set(machine, true);
    // That computer looks at its limit before its folder.
    if (told.state === "ready" || toldStates.some(state => state === told.state && state !== "off")) host.room?.(machine);
    return told.state === "ready" ? { ok: true } : failed(told.state, told.state === "space" ? toldSpace(bytes, told.space) : null);
  }

  return {
    // Whether the other computer can take so much now. This is all that it hears before the yes. chat: of this computer, so one chat does not use up the questions of all.
    async size(machine: string, chat: string, size: TransferSize): Promise<{ ok: true } | Failed> {
      const key = devices.keyOf(machine);
      if (key === null || !stands(machine, key)) return failed("away");
      const known = speaks.get(machine);
      if (typeof known === "number" && now() - known < most.silent) return failed("silent");
      return sizesOfChat(chat) ? question(machine, size) : failed("crowded");
    },
    // Offers a new transfer. When it is taken, the connection waits for the first file. signal: ends the connection.
    open: (out: Out, signal?: AbortSignal) => offer(out, null, signal),
    // Goes on with one that was interrupted.
    again: (out: Out, before: { sent: number; there: number }, signal?: AbortSignal) => offer(out, before, signal),
    // How a transfer ended there. The other computer says so, and nothing here proves it.
    async ask(machine: string, id: string, signal?: AbortSignal): Promise<{ ok: true; state: Named<"ended">["state"]; digest: string | null } | Failed> {
      const channel = await connected(machine, id, signal);
      if (typeof channel === "string") return failed(channel);
      try {
        await channel.send({ op: "ask", id });
        const said = await channel.next(["ended", "no"]);
        channel.close();
        return said.op === "no" ? failed(said.code) : { ok: true, state: said.state, digest: said.digest };
      } catch (error) { return failed(fault(error, channel.wire)); }
    },
    // Tells over the link that a transfer is over. False when there is no link.
    over: (machine: string, id: string, failed: boolean): boolean => devices.filesRoute(machine) !== null && host.counts(machine) && tell(machine, { op: "files_over", id, failed }),
    // Tells over the link that new transfers can come again. False when there is no link.
    room: (machine: string): boolean => devices.filesRoute(machine) !== null && host.counts(machine) && tell(machine, { op: "files_room" }),
    // Connections with it that are open or on their way.
    busy: openWith,
    review,
    channels: (): readonly Channel[] => [...channels],
    close() {
      over = true;
      for (const stop of stopListening) stop();
      for (const channel of [...channels]) channel.close();
      for (const wish of wishes.values()) wish.done("away");
      for (const { done } of asked.values()) done(null);
    }
  };
}
export type Talk = ReturnType<typeof createTalk>;
