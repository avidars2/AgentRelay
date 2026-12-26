// How two computers of the operator agree on a transfer (AR7, slice 4a): how much would come, who is at
// the other end, the list, and whether it can begin. It ends before the first byte of a file and hands the
// connection on. Who the other computer is comes from its key alone. What it says is checked here before
// the received folder or the record sees it, and no frame asks for a file.
import { stateOfRefusal, type ReceivedRefusal } from "../../../dashboard/src/shared/received.js";
import { toldStates, type SpaceTold, type ToldState, type TransferEnd } from "../../../dashboard/src/shared/progress.js";
import type { TransferKind, TransferRow, TransferSize } from "../../../dashboard/src/shared/transfer.js";
import { z } from "zod";
import type { DeviceService, FileSocket } from "../devices/index.js";
import { listDigest, listParts, transferIdShape } from "./contract.js";
import type { Received } from "./received.js";
import { noCodes, openWire, sizeOnWire, sound, spaceShape, WireFault, type Frame, type Named, type NoCode, type Offered, type Op, type Wire } from "./wire.js";

const GB = 1_000_000_000, minute = 60_000, hour = 60 * minute;
// For each other computer, unless it says otherwise. Times are in milliseconds.
export const talkLimits = {
  // Connections that are agreed, in both directions. Received transfers that are not finished, running or paused.
  open: 2, unfinished: 4,
  // New transfers in an hour, also those that are refused. A wish to be dialed for one counts as the transfer.
  opens: 20,
  // Going on after a break and asking how something ended, in an hour.
  returns: 120,
  // Questions about the size in a minute: of one computer, and of one chat here before the other one is asked.
  sizes: 30, sizesOfChat: 6,
  // Lists that are in memory at a time, of all computers together. One for each.
  lists: 2, list: 41_943_040, listTime: minute,
  first: 5_000, wish: 30_000,
  // The answer about the size comes in this time, whatever the disk does. A look at the disk counts for a moment.
  look: 10_000, told: 15_000, looked: 5_000,
  // How often the receiver says that it is still at work, and how long the sender waits: for its turn, and then.
  working: 10_000, turn: 15 * minute, work: 330_000
};
// Over the link that is there anyway. Whoever does not know these drops them.
const said = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("files_size"), n: z.int().positive(), files: z.int().nonnegative(), bytes: z.int().nonnegative() }),
  z.strictObject({ op: z.literal("files_told"), n: z.int().positive(), state: z.enum(["ready", ...toldStates, "crowded"]), space: spaceShape.optional() }),
  // Please make a connection for this transfer. It holds nothing but the id: where to is known already.
  z.strictObject({ op: z.literal("files_call"), id: transferIdShape }),
  z.strictObject({ op: z.literal("files_not"), id: transferIdShape, code: z.enum(noCodes) })
]);
type Said = z.infer<typeof said>;

// silent: it does not know transfers. away: no connection came about, or it ended.
export type FailCode = NoCode | "protocol" | "stalled" | "stopped" | "away" | "silent";
export type Failed = { ok: false; code: FailCode; space: SpaceTold | null };
const failed = (code: FailCode, space: SpaceTold | null = null): Failed => ({ ok: false, code, space });
// Why a transfer ends with that. Null: it does not end with it, but is tried again.
export function endOf(code: FailCode): TransferEnd | null {
  const told = toldStates.find(state => state === code);
  if (told) return `there_${told}`;
  return code === "away" || code === "silent" || code === "stopped" || code === "unknown" ? null : code as Exclude<FailCode, ToldState | "away" | "silent" | "stopped" | "unknown">;
}
// What the other computer is told when the received folder refuses. Never the code itself.
export const toldOf = ({ code }: ReceivedRefusal): NoCode => {
  const state = stateOfRefusal(code);
  return code === "list" || code === "long" ? "list" : state === "ready" ? "blocked" : state;
};
const gigabytes = (bytes: number) => Math.min(Math.ceil(bytes / GB), GB);
const spaceOf = ({ code, reserve, missing }: ReceivedRefusal): { space?: z.infer<typeof spaceShape> } =>
  code === "space" && reserve !== undefined && missing !== undefined ? { space: { reserve: gigabytes(reserve), missing: gigabytes(missing) } } : {};
const toldSpace = (needed: number, space?: z.infer<typeof spaceShape>): SpaceTold | null =>
  space ? { needed, reserve: space.reserve * GB, missing: space.missing * GB } : null;

export type Channel = {
  machine: string; key: string; id: string; direction: "in" | "out"; wire: Wire;
  // The same as those of the wire, but the other end is looked at again each time.
  next: Wire["next"]; piece: Wire["piece"]; send: Wire["send"];
  close(last?: Frame): void;
};
// A transfer that came in before, as this computer stored it. key: the one that it was offered with.
export type Came = { key: string; offered: Offered; state: "paused" | "running" | "arrived" | "over"; done: number; digest: string | null };
// What belongs to other parts of the service.
export type Host = {
  // The other computer is one of the operator, both sides have said so, and the link of now confirmed it.
  counts(machine: string): boolean;
  // Whether anything may come from there at all: the switch, a freeze, the limits.
  takes(machine: string): ToldState | null;
  // Whether these two chats may have this transfer now, asked after takes(). It has to look at both chats and the role communication limits.
  may(machine: string, offered: Offered): NoCode | null;
  came(machine: string, id: string): Came | null;
  // The other computer of a transfer that goes out from here and is running, and the key it had when it was allowed.
  going(id: string): { machine: string; key: string } | null;
  // Writes the accepted transfer in one step. False when its id was used before.
  add(machine: string, key: string, offered: Offered, rows: TransferRow[], part: string): boolean;
  // The connection waits for the first file now. rows is null when it goes on after a break.
  begin(channel: Channel, offered: Offered, rows: TransferRow[] | null): void;
};
export type Out = { machine: string; id: string; from: string; to: string; kind: TransferKind; first: string; rows: TransferRow[] };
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
const same = (one: Offered, other: Offered) => (Object.keys(one) as (keyof Offered)[]).every(field => one[field] === other[field]);
export const offeredOf = ({ id, from, to, kind, first, rows }: Out): Offered => {
  const files = rows.flatMap(row => row.kind === "file" ? [row.bytes] : []);
  return { id, from, to, kind, first, files: files.length, bytes: files.reduce((sum, size) => sum + size, 0), rows: rows.length, digest: listDigest(rows) };
};

export function createTalk({ devices, received, host, limits, wire: wireLimits, now = () => performance.now() }: TalkOptions) {
  const most = { ...talkLimits, ...limits };
  const opens = pace(most.opens, hour, now), returns = pace(most.returns, hour, now), sizes = pace(most.sizes, minute, now), sizesOfChat = pace(most.sizesOfChat, minute, now);
  const reading = turns(most.lists), making = turns(1);
  const channels = new Set<Channel>();
  // Connections of this side that are on their way.
  const coming = new Map<string, number>();
  // One wish for each computer that waits for its connection.
  const wishes = new Map<string, { id: string; until: number; done: (channel: Channel | NoCode | "away") => void }>();
  // Computers that this one goes to because they asked.
  const called = new Set<string>();
  // What is known about the link of now: that the other computer answered about sizes, or that it did not.
  const speaks = new Map<string, boolean>();
  const asked = new Map<number, { machine: string; done: (told: Extract<Said, { op: "files_told" }> | null) => void }>();
  let number = 0, over = false, looked: { at: number; state: ReturnType<Received["check"]> } | null = null;

  // Asked again at each frame. The key is that of the connection, so one from before a new key counts no more.
  const stands = (machine: string, key: string) => !over && devices.keyOf(machine) === key && devices.filesRoute(machine) !== null && host.counts(machine);
  const may = (machine: string, offered: Offered) => host.takes(machine) ?? host.may(machine, offered);
  const openWith = (machine: string) => [...channels].filter(channel => channel.machine === machine).length + (coming.get(machine) ?? 0);

  function channelOf({ machine, key }: FileSocket, wire: Wire, id: string, direction: Channel["direction"]): Channel {
    const still = async <T>(work: Promise<T>) => {
      const done = await work;
      if (stands(machine, key)) return done;
      wire.close();
      throw new WireFault("closed");
    };
    const channel: Channel = { machine, key, id, direction, wire,
      next: (ops, ms) => still(wire.next(ops, ms)), piece: (want, ops) => still(wire.piece(want, ops)),
      send: async frame => { await still(Promise.resolve()); await wire.send(frame); }, close: last => wire.close(last) };
    channels.add(channel);
    if (wire.closed.aborted) channels.delete(channel);
    else wire.closed.addEventListener("abort", () => channels.delete(channel), { once: true });
    return channel;
  }
  // Ends the connection after something went wrong and says what it was.
  function fault(error: unknown, wire: Wire): FailCode {
    const code = error instanceof WireFault ? error.code : "stopped";
    wire.close(code === "closed" ? undefined : { op: "stop", code });
    return code === "closed" ? "away" : code;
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
  const waits = (channel: Channel) => !channel.wire.unread && !channel.wire.closed.aborted && stands(channel.machine, channel.key);

  async function rowsOf(channel: Channel, offered: Offered): Promise<TransferRow[] | null> {
    const rows: TransferRow[] = [], until = performance.now() + most.listTime, before = channel.wire.bytes;
    do {
      const { part } = await channel.next(["list"], Math.max(1, until - performance.now()));
      if (channel.wire.bytes - before > most.list || part.from !== rows.length || part.total !== offered.rows || part.digest !== offered.digest ||
        !part.rows.length && offered.rows > 0 || rows.length + part.rows.length > offered.rows) throw new WireFault("protocol");
      rows.push(...part.rows);
    } while (rows.length < offered.rows);
    const files = rows.flatMap(row => row.kind === "file" ? [row.bytes] : []);
    return files.length === offered.files && files.reduce((sum, size) => sum + size, 0) === offered.bytes && listDigest(rows) === offered.digest ? rows : null;
  }
  const unfinished = (machine: string) => received.parts().filter(part => part.machine === machine && part.state !== "here").length;

  async function taken(channel: Channel, offered: Offered): Promise<void> {
    const { machine, key, id } = channel;
    const no = (code: NoCode, more: ReturnType<typeof spaceOf> = {}) => channel.close({ op: "no", code, ...more });
    if (host.came(machine, id)) return no("known");
    const barred = may(machine, offered);
    if (barred) return no(barred);
    const done = await during(channel, false, signal => reading(machine, signal));
    try {
      // One list after another for each computer, so this number is exact here.
      if (unfinished(machine) >= most.unfinished) return no("crowded");
      if (!waits(channel)) throw new WireFault("protocol");
      await channel.send({ op: "go" });
      const rows = await rowsOf(channel, offered);
      if (!rows) return no("list");
      // Making many folders takes long. One list after another, so the time of each begins with its turn.
      const made = rows.some(row => row.kind === "folder") ? await during(channel, false, signal => making("all", signal)) : () => {};
      let part: Awaited<ReturnType<Received["accept"]>>;
      try {
        const changed = may(machine, offered);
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
        const last = waits(channel) ? may(machine, offered) : "unknown";
        kept = last === null && host.add(machine, key, offered, rows, part.id);
        if (!kept) return no(last ?? "known");
      } finally { if (!kept) await received.drop(part.id); }
      try { await channel.send({ op: "take", done: 0, at: 0, digest: null }); } catch (error) { received.rest(part.id); throw error; }
      const its = part.id;
      channel.wire.closed.addEventListener("abort", () => received.rest(its), { once: true });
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
    await Promise.all(older.map(({ wire }) => wire.closed.aborted || new Promise(done => wire.closed.addEventListener("abort", done, { once: true }))));
    came = host.came(machine, id);
    if (came?.state !== "paused") return no(came?.state === "running" ? "crowded" : "known");
    const barred = may(machine, offered);
    if (barred) return no(barred);
    await channel.send({ op: "take", done: came.done, at: 0, digest: null });
    host.begin(channel, offered, null);
  }

  // The other end has something to send. expected: this side came because of that transfer, and it was counted.
  async function receives(opened: FileSocket, wire: Wire, expected: string | null) {
    const { machine, key } = opened;
    const head = await wire.next(["open", "again", "ask"], most.first);
    if (!stands(machine, key)) return wire.close();
    if (expected !== null && head.id !== expected || head.op !== "ask" && !sound(head)) throw new WireFault("protocol");
    if (expected === null && !(head.op === "open" ? opens : returns)(machine)) return wire.close({ op: "no", code: "crowded" });
    // An older connection for the same transfer is closed below, so it does not count.
    const others = [...channels].filter(other => other.machine === machine && !(head.op === "again" && other.id === head.id && other.direction === "in")).length + (coming.get(machine) ?? 0);
    if (others >= most.open) return wire.close({ op: "no", code: "crowded" });
    opened.agreed();
    const channel = channelOf(opened, wire, head.id, "in");
    if (head.op === "ask") {
      const came = host.came(machine, head.id), state = came?.key !== key ? "unknown" : came.state === "arrived" || came.state === "over" ? came.state : "open";
      return channel.close({ op: "ended", state, digest: state === "arrived" ? came!.digest : null });
    }
    const { op, ...offered } = head;
    await (op === "open" ? taken : resumed)(channel, offered);
  }

  // Somebody made a connection to here. Its key is that of a machine whose link is up.
  async function arrived(opened: FileSocket) {
    const { machine, key, socket } = opened;
    if (!stands(machine, key)) return void socket.destroy();
    const wire = openWire(socket, wireLimits);
    try {
      const first = await wire.next(["bring", "fetch"], most.first);
      if (!stands(machine, key)) return wire.close();
      if (first.op === "bring") return await receives(opened, wire, null);
      // It says that it was asked to come. That holds once, for a wish of this side and a transfer that is its own.
      const wish = wishes.get(machine), going = host.going(first.id);
      if (wish?.id !== first.id || now() > wish.until || going?.machine !== machine || going.key !== key) return wire.close({ op: "no", code: "unknown" });
      wishes.delete(machine);
      opened.agreed();
      wish.done(channelOf(opened, wire, first.id, "out"));
    } catch (error) { fault(error, wire); }
  }
  devices.takeFiles(opened => void arrived(opened));

  // It asks this side to come, because it cannot reach it. One at a time.
  async function comes(machine: string, id: string) {
    const no = (code: NoCode) => void tell(machine, { op: "files_not", id, code });
    if (!(host.came(machine, id) ? returns : opens)(machine)) return no("crowded");
    const barred = host.takes(machine);
    if (barred) return no(barred);
    if (called.has(machine) || openWith(machine) >= most.open || devices.filesRoute(machine) !== "dial") return no("crowded");
    called.add(machine);
    coming.set(machine, (coming.get(machine) ?? 0) + 1);
    let opened: FileSocket | null;
    try { opened = await devices.openFiles(machine); } finally { called.delete(machine); left(machine); }
    if (!opened) return;
    if (!stands(machine, opened.key)) return void opened.socket.destroy();
    const wire = openWire(opened.socket, wireLimits);
    try {
      await wire.send({ op: "fetch", id });
      await receives(opened, wire, id);
    } catch (error) { fault(error, wire); }
  }
  const left = (machine: string) => {
    const still = (coming.get(machine) ?? 1) - 1;
    if (still > 0) coming.set(machine, still); else coming.delete(machine);
  };

  // The side that sends --------------------------------------------------------------------------------

  const tell = (machine: string, body: Said) => devices.send(machine, body);
  async function connected(machine: string, id: string): Promise<Channel | FailCode> {
    // The question about the size went before this. An older version never answers it, so it is not dialed.
    if (speaks.get(machine) !== true) return "silent";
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
  // Waits until one of these comes, as long as the other end says that it is at work.
  async function answer<O extends Op>(channel: Channel, op: O): Promise<Named<O> | Named<"no">> {
    let turn = false, until = performance.now() + most.turn;
    for (;;) {
      const next = await channel.next<O | "working" | "no" | "stop">([op, "working", "no", "stop"]);
      if (next.op === "stop") throw new WireFault("closed");
      if (next.op !== "working") return next as Named<O> | Named<"no">;
      const { turn: its } = next as Named<"working">;
      if (turn && !its) throw new WireFault("protocol");
      if (its && !turn) { turn = true; until = performance.now() + most.work; }
      if (performance.now() > until) throw new WireFault("stalled");
    }
  }
  // sent: how many files have ever left this computer for this transfer. The other end cannot have more.
  async function offer(out: Out, sent: number | null): Promise<Begun> {
    const list = sent === null ? listParts(out.rows).map(part => ({ op: "list" as const, part })) : [];
    // 20,000 very long names can be more than a computer takes. The transfer is refused here, before a connection.
    if (list.reduce((sum, part) => sum + sizeOnWire(part), 0) > most.list) return failed("list");
    const channel = await connected(out.machine, out.id), offered = offeredOf(out);
    if (typeof channel === "string") return failed(channel);
    const no = ({ code, space }: Named<"no">) => {
      channel.close();
      return failed(code, code === "space" ? toldSpace(offered.bytes, space) : null);
    };
    try {
      await channel.send({ op: sent === null ? "open" : "again", ...offered });
      if (sent === null) {
        const go = await answer(channel, "go");
        if (go.op === "no") return no(go);
        for (const part of list) await channel.send(part);
      }
      const take = await answer(channel, "take");
      if (take.op === "no") return no(take);
      if (take.done > Math.min(sent ?? 0, offered.files) || take.at !== 0 || take.digest !== null) throw new WireFault("protocol");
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
    const barred = host.takes(machine);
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
    const waiting = asked.get(frame.n);
    if (waiting?.machine === machine) waiting.done(frame);
  }), devices.onChange(review)];

  // After each change of trust, the mark, the link or the rules.
  function review() {
    for (const channel of [...channels]) if (!stands(channel.machine, channel.key)) channel.close();
    for (const machine of [...speaks.keys()]) if (devices.filesRoute(machine) === null) speaks.delete(machine);
    for (const [machine, wish] of [...wishes]) if (devices.filesRoute(machine) === null) wish.done("away");
    for (const { machine, done } of [...asked.values()]) if (devices.filesRoute(machine) === null) done(null);
  }

  return {
    // Whether the other computer can take so much now. This is all that it hears before the yes, and it comes first
    // on each link. chat: of this computer, so one chat does not use up the questions of all.
    async size(machine: string, chat: string, { files, bytes }: TransferSize): Promise<{ ok: true } | Failed> {
      const key = devices.keyOf(machine);
      if (key === null || !stands(machine, key)) return failed("away");
      if (speaks.get(machine) === false) return failed("silent");
      if (!sizesOfChat(chat)) return failed("crowded");
      const n = ++number;
      let timer: NodeJS.Timeout | undefined;
      const told = await new Promise<Extract<Said, { op: "files_told" }> | null | "silent">(done => {
        asked.set(n, { machine, done });
        timer = setTimeout(() => done("silent"), most.told);
        if (!tell(machine, { op: "files_size", n, files, bytes })) done(null);
      });
      clearTimeout(timer);
      asked.delete(n);
      if (told === null || !stands(machine, key)) return failed("away");
      if (told === "silent") { if (!speaks.has(machine)) speaks.set(machine, false); return failed("silent"); }
      speaks.set(machine, true);
      return told.state === "ready" ? { ok: true } : failed(told.state, told.state === "space" ? toldSpace(bytes, told.space) : null);
    },
    // Offers a new transfer. When it is taken, the connection waits for the first file.
    open: (out: Out) => offer(out, null),
    // Goes on with one that was interrupted.
    again: (out: Out, sent: number) => offer(out, sent),
    // How a transfer ended there. The other computer says so, and nothing here proves it.
    async ask(machine: string, id: string): Promise<{ ok: true; state: Named<"ended">["state"]; digest: string | null } | Failed> {
      const channel = await connected(machine, id);
      if (typeof channel === "string") return failed(channel);
      try {
        await channel.send({ op: "ask", id });
        const said = await channel.next(["ended", "no"]);
        channel.close();
        return said.op === "no" ? failed(said.code) : { ok: true, state: said.state, digest: said.digest };
      } catch (error) { return failed(fault(error, channel.wire)); }
    },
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
