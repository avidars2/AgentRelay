// The received folder, seen from the service: where it is, whether it can be used, and what
// arrives in it. All work on the disk is done by a child process that may write in this folder
// only. Nothing here knows a connection, a tier or the switch for receiving.
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { setTimeout as pause } from "node:timers/promises";
import {
  asReceived, receivedLimits, receivedRefusal, stateOfRefusal, type ReceivedRefusal, type ReceivedState
} from "../../../dashboard/src/shared/received.js";
import { transferLimits, type NameParts, type TransferRefusal, type TransferRow } from "../../../dashboard/src/shared/transfer.js";
import { holdsGit, listDigest, type SentFile } from "./contract.js";
import { finishedName, markArrivals, partFolder, tooLong, twigs, type Nearby, type Place, type Tidied, type Weight } from "./place.js";
import { touches, type Places } from "./places.js";
import { badOffer, type Offer } from "./received-list.js";
import { markPart } from "./arrival-mark.js";
import { createReader, type ReaderOptions, type Step } from "./reader.js";
import { openReceivedStore, type Part } from "./received-store.js";

// The longest time for one step, in milliseconds. A question of macOS on the screen holds a step
// up as well. Making folders and marking may take long, and nothing else waits for them. erase: how long a
// cleaning removes before others get their turn. held: how long a name is tried again when another program on Windows holds a file.
export const receivedSteps = { look: 10_000, test: 10_000, write: 30_000, folders: 300_000, finish: 60_000, tidy: 60_000, erase: 5_000, mark: 300_000, held: 60_000, again: 2_000 };

// The bytes of one file, in pieces of any size up to the limit. It has to end when the signal says so.
export type Source = (row: Extract<TransferRow, { kind: "file" }>, at: number, signal: AbortSignal) => AsyncIterable<Uint8Array>;
export type ReceivedOptions = Pick<ReaderOptions, "onWindows" | "program" | "mount"> & {
  db: DatabaseSync; places: Places; limits?: Partial<typeof receivedSteps>; clock?: () => number;
  // The approved folders, and the folders where chats said that they work. Asked at each look.
  nearby: () => Nearby;
  // Only for tests: another tool for the mark.
  markTool?: string;
  // Only for tests: how many bytes may come between two looks at the free space.
  checked?: number;
};
type Answer<T> = Promise<T | ReceivedRefusal>;
const GB = 1_000_000_000n;

export type { Offer };

export function createReceived({ db, places, limits, clock = Date.now, nearby, checked = receivedLimits.checked, markTool, ...child }: ReceivedOptions) {
  const store = openReceivedStore(db), most = { ...receivedSteps, ...limits }, { system } = places;
  const program = child.program ?? new URL("./received-child-main.js", import.meta.url);
  const looks = createReader({ ...child, places, program });
  // Of every place that was chosen, because the work in an old one can still go on.
  const readers = [looks];
  let closed = false;
  let writer: { path: string; reader: ReturnType<typeof createReader> } | null = null;
  // The words of this folder, and never those for a file that is sent.
  const no = ({ code, ...more }: { code: string; needed?: number; reserve?: number; missing?: number }): ReceivedRefusal => {
    const { needed, reserve, missing } = more;
    return receivedRefusal(asReceived(code), needed === undefined ? {} : { needed, reserve, missing });
  };
  type Work<T> = (step: Step) => Promise<T | TransferRefusal | ReceivedRefusal>;
  async function run<T extends { ok: true }>(path: string | null, work: Work<T>, signal?: AbortSignal, long: boolean | "folders" = false): Answer<T> {
    if (closed) return receivedRefusal("stopped");
    if (path !== null && writer?.path !== path) {
      writer = { path, reader: createReader({ ...child, places, program, writes: path }) };
      readers.push(writer.reader);
    }
    const said = await (path === null ? looks : writer!.reader).job<T>(signal, work as (step: Step) => Promise<T | TransferRefusal>, long);
    return said.ok ? said : no(said);
  }
  const chosen = () => store.setting().path;

  // What changes the folders is done one after another. So a cleaning never meets a part that is just being made.
  let last: Promise<unknown> = Promise.resolve();
  function inTurn<A extends unknown[], T>(work: (...given: A) => Promise<T>) {
    return (...given: A): Promise<T> => {
      const mine = last.then(() => work(...given));
      last = mine.catch(() => {});
      return mine;
    };
  }

  // The wait for a turn ends at the signal, and its work then never begins. What has begun is not left alone.
  function inTurnUntil<T>(signal: AbortSignal, work: () => Answer<T>): Answer<T> {
    let begun = false;
    const turn = inTurn(async (): Answer<T> => {
      if (signal.aborted) return receivedRefusal("stopped");
      begun = true;
      return work();
    })();
    return new Promise((done, fail) => {
      const stop = () => { if (!begun) done(receivedRefusal("stopped")); };
      signal.addEventListener("abort", stop, { once: true });
      if (signal.aborted) stop();
      turn.then(done, fail).finally(() => signal.removeEventListener("abort", stop));
    });
  }

  // Transfers that write, are marked or get their folders now. got: with the bytes of the file that is coming.
  // moving: another place is being chosen, so nothing may begin to write.
  let moving = false;
  const active = new Map<string, { got: number; stop: AbortController; over: Promise<unknown> }>();
  // Accepted in this run, and their first byte is still to come. Only these and the active ones keep space for
  // themselves. One that is paused is asked about its space again when it goes on.
  const awaited = new Set<string>();
  // Folders of an offer that was refused or stopped may lie there without a record.
  let litter = false;
  // Those that are being dropped, so nothing may begin with them.
  const dropping = new Set<string>();
  // The database can be closed while something still works, and the caller gets an answer all the same.
  const answered = <A extends unknown[], T>(work: (...given: A) => Answer<T>) => (...given: A): Answer<T> => work(...given).catch(() => receivedRefusal("failed"));
  // The long work on one transfer. It is no turn, so the others go on. A cleaning keeps such a part.
  function alone<T>(id: string, got: number, signal: AbortSignal | undefined, work: (both: AbortSignal, now: { got: number }) => Promise<T>): Promise<T> {
    const stop = new AbortController(), now = { got, stop, over: Promise.resolve() as Promise<unknown> };
    active.set(id, now);
    const going = work(signal ? AbortSignal.any([signal, stop.signal]) : stop.signal, now).finally(() => {
      active.delete(id);
      // The seven days begin at the stop, also in the middle of a long file. A try that brought nothing does
      // not begin them anew, or a part could stay for ever.
      if (now.got > got) store.touch(id, clock());
    });
    now.over = going.catch(() => {});
    return going;
  }
  // What is still to come of all transfers that are not paused, with the space that has to stay free (M45).
  // more: what another computer asks about. Then all is compared in whole GB, the needs rounded up and the free
  // space down. So its questions find no border that is finer than that.
  function room(free: bigint, more?: number): ReceivedRefusal | null {
    const { reserve } = store.setting();
    const coming = store.parts().reduce((sum, { id, state, bytes, got }) => state === "open" && (active.has(id) || awaited.has(id)) ? sum + BigInt(bytes - (active.get(id)?.got ?? got)) : sum, 0n);
    const needed = coming + BigInt(more ?? 0), up = (bytes: bigint) => (bytes + GB - 1n) / GB;
    const short = more === undefined ? needed + BigInt(reserve) - free : (up(coming) + up(BigInt(more)) + up(BigInt(reserve)) - free / GB) * GB;
    return short > 0n ? receivedRefusal("space", { needed: Number(needed), reserve, missing: Number(short) }) : null;
  }

  const look = (path: string, signal?: AbortSignal) => run<Place>(null, step => step<Place>({ do: "judge", path, nearby: nearby() }, most.look, "slow"), signal);
  const tried = (step: Step, place: string) => step<{ ok: true; free: bigint }>({ do: "test", place, id: randomUUID() }, most.test, "slow");

  const swept = (place: string, keep: string[], folders: { name: string; mark: string }[]) =>
    run<Tidied>(place, step => step<Tidied>({ do: "tidy", place, keep, folders, spend: most.erase }, most.tidy, "slow"));
  // Until all is removed, with turns of others in between.
  async function untilGone(work: () => Answer<Tidied>): Answer<Tidied> {
    for (;;) {
      const said = await inTurn(work)();
      if (!said.ok || !said.more) return said;
    }
  }
  const nothingToDo: Tidied = { ok: true, strange: [], held: [], here: [], more: false };
  async function tidied(place: string): Answer<Tidied> {
    // It waited, and another place was chosen meanwhile. The rows are of that one now.
    if (chosen() !== place) return nothingToDo;
    const now = clock();
    for (const { id, state, at, place: its, mark } of store.parts()) {
      // Without a mark the service ended while the folder was made. One that came whole is never
      // removed because of its age.
      if (!active.has(id) && (its !== place || !mark || state === "open" && at <= now - receivedLimits.kept)) store.remove(id);
    }
    const parts = store.parts(), keep = parts.filter(({ state }) => state !== "here").map(({ id }) => id);
    const named = parts.filter(({ folder }) => folder !== null);
    const said = await swept(place, keep, named.map(({ folder, mark }) => ({ name: folder!, mark })));
    if (!said.ok) return said;
    named.forEach(({ id, state, at }, index) => {
      if (said.here[index]) { if (state === "placing") store.setState(id, "here", named[index]!.folder, at); }
      else if (state === "here" || !said.held.includes(id)) store.remove(id);
      // The service ended before the last step. The part is whole and can get a name again.
      else store.setState(id, "full", null, at);
    });
    // Somebody removed the folder of these.
    for (const { id, state } of parts) if ((state === "open" || state === "full") && !active.has(id) && !said.held.includes(id)) store.remove(id);
    return said;
  }

  // left: the place before this one, when it was another. Everything is checked first, and the transfers of the
  // old place end last, in one step with the new place. A refusal ends none of them.
  async function move(real: string, filled: boolean, signal?: AbortSignal): Answer<{ ok: true; path: string; left: string | null }> {
    const place = await look(real, signal), old = chosen();
    // Its files would go with the old place. It gets its name first, or is dropped.
    const unnamed = () => real !== old && store.parts().some(({ state }) => state === "full" || state === "placing");
    if (!place.ok) return place;
    if (unnamed()) return receivedRefusal("unnamed");
    if (place.real !== real) return receivedRefusal("changed");
    if (place.near.length) return receivedRefusal(place.near[0]!);
    if (place.filled && !filled && real !== old) return receivedRefusal("filled");
    const made = await run<{ ok: true; free: bigint }>(real, async step => {
      const said = await step<{ ok: true }>({ do: "make", path: real }, most.test, "slow");
      return said.ok ? tried(step, real) : said;
    }, signal);
    if (!made.ok) return made;
    if (signal?.aborted) return receivedRefusal("stopped");
    // What works now stops at once, and what came stays until the last step below.
    const working = [...active.values()];
    for (const { stop } of working) stop.abort();
    await Promise.all(working.map(({ over }) => over));
    // Whoever asked heard that nothing was changed. What was stopped can go on.
    if (signal?.aborted) return receivedRefusal("stopped");
    // A folder was approved meanwhile, or a transfer came whole.
    if (nearby().approved.some(path => touches(path, real, system))) return receivedRefusal("approved");
    if (unnamed()) return receivedRefusal("unnamed");
    store.choose(real);
    return { ok: true, path: real, left: old === real ? null : old };
  }

  const finalName = (number: number, kind: Offer["kind"], first: string, files: number) => finishedName(number, first, kind, kind === "file" ? files - 1 : 0);

  // The short part of accepting, in a turn. going: the folders of it are made after that.
  async function begin(offer: Offer, signal?: AbortSignal): Answer<{ ok: true; going: Answer<{ ok: true; id: string }> }> {
    const place = chosen();
    if (place === null) return receivedRefusal("off");
    if (badOffer(offer, places)) return receivedRefusal("list");
    if (tooLong(place, [partFolder(randomUUID()), finalName(9_999_999, offer.kind, offer.first, offer.rows.length)], offer.rows, system)) return receivedRefusal("long");
    const files = offer.rows.flatMap(row => row.kind === "file" ? [row.bytes] : []), bytes = files.reduce((sum, size) => sum + size, 0);
    const id = randomUUID(), { machine, transfer, kind, first } = offer;
    let added = false;
    const said = await run<{ ok: true; mark: string }>(place, async step => {
      const test = await tried(step, place);
      if (!test.ok) return test;
      const short = room(test.free, bytes);
      if (short) return short;
      awaited.add(id);
      added = store.add({ id, machine, transfer, place, state: files.length ? "open" : "full", first, kind, digest: listDigest(offer.rows), files: files.length, bytes, done: 0, got: 0, mark: "", folder: null, at: clock() });
      return added ? step<{ ok: true; mark: string }>({ do: "begin", place, id }, most.write, "slow") : receivedRefusal("unknown");
    }, signal);
    // What was made of it before a refusal has no record then, so the next cleaning removes it.
    if (!said.ok) { awaited.delete(id); if (added) { litter = true; store.remove(id); } return said; }
    const { mark } = said, folders = twigs(offer.rows.filter(row => row.kind === "folder"));
    return { ok: true, going: alone(id, 0, signal, async both => {
      const made = folders.length ? await run<{ ok: true }>(place, step => step<{ ok: true }>({ do: "folders", place, id, mark, folders }, most.folders, "slow"), both, "folders") : said;
      if (!made.ok) { awaited.delete(id); litter = true; store.remove(id); return made; }
      // Only now, so a part without all its folders has no mark in the record.
      store.setMark(id, mark);
      return { ok: true, id };
    }) };
  }

  // Came whole, has no final name, and nothing works on it now.
  const isUnnamed = ({ id, state }: Part) => (state === "full" || state === "placing") && !active.has(id) && !dropping.has(id);

  return {
    // Whether a place can be chosen, and its real path. The page shows that one.
    look,
    // real: the path that look() gave. filled: the operator said that a folder with something in it is fine.
    // behind: the answer does not wait for the cleaning of the old place. A signal stops it before the place is stored, and never after.
    // running: true ends the transfers that are not complete, false refuses when there is one, and without it only one that works now refuses.
    // first: only when no other place was chosen meanwhile.
    async choose(real: string, filled?: boolean, { signal, behind = false, running, first = false }: { signal?: AbortSignal; behind?: boolean; running?: boolean; first?: boolean } = {}): Answer<{ ok: true; path: string }> {
      const said = await inTurn(async (): ReturnType<typeof move> => {
        const old = chosen(), other = real !== old;
        if (first && other && old !== null) return receivedRefusal("changed");
        if (active.size && !(running && other) || running === false && other && store.parts().some(({ state }) => state === "open")) return receivedRefusal("running");
        moving = true;
        try { return await move(real, filled === true, signal); } finally { moving = false; }
      })();
      if (!said.ok) return said;
      const { path, left } = said;
      // The old drive may be gone. Then the parts stay there. It can also be chosen again meanwhile.
      const cleaned = left === null ? null : untilGone(async () => chosen() === left ? nothingToDo : swept(left, [], []));
      if (behind) cleaned?.catch(() => { /* The parts stay there. No record knows them. */ });
      else await cleaned;
      return { ok: true, path };
    },
    setReserve(bytes: number): { ok: true } | ReceivedRefusal {
      if (!Number.isSafeInteger(bytes) || bytes < receivedLimits.leastReserve) return receivedRefusal("reserve");
      store.setReserve(bytes);
      return { ok: true };
    },
    // Writes the test file and looks at the place again. For each start, and for the page.
    check: inTurn(async (signal?: AbortSignal): Promise<ReceivedState> => {
      const { path, reserve } = store.setting();
      const state = (problem: ReceivedRefusal | null, more: Partial<ReceivedState> = {}): ReceivedState =>
        ({ state: problem ? stateOfRefusal(problem.code) : "ready", path, problem, near: [], cloud: false, reserve, free: null, ...more });
      if (path === null) return state(receivedRefusal("off"));
      const place = await look(path, signal);
      if (!place.ok) return state(place);
      const seen = { near: place.near, cloud: place.cloud };
      if (!place.there) return state(receivedRefusal("missing"), seen);
      if (place.real !== path) return state(receivedRefusal("changed"), seen);
      const said = await run(path, step => tried(step, path), signal);
      return said.ok ? state(room(said.free), { ...seen, free: Number(said.free) }) : state(said, seen);
    }),
    // Takes an offered transfer: the list, the folder, the space, and a folder for its parts.
    // git: the checked list holds a repository, see holdsGit(). The word of the other computer does not count for that.
    accept: answered(async (offer: Offer, signal?: AbortSignal): Answer<{ ok: true; id: string; git?: true }> => {
      const offerPlace = chosen()!, begun = await inTurn(() => begin(offer, signal))();
      const said = begun.ok ? await begun.going : begun;
      // Before the answer, so whoever breaks off again and again waits for it each time.
      // Another folder can be chosen between two turns. choose() cleans this one then, and a transfer that was accepted there is none of its own.
      if (!said.ok && litter) { litter = false; await untilGone(async () => chosen() === offerPlace ? tidied(offerPlace) : { ok: true, strange: [], held: [], here: [], more: false }); }
      return said.ok && holdsGit(offer.rows) ? { ...said, git: true } : said;
    }),
    // Writes the files that are missing, one after another. After a stop it goes on with the first
    // file that is not complete, from its beginning. rows has to be the accepted list. whole: asked for each file when all its
    // bytes are on the disk, before it counts. After a no it does not count, and nothing more is written.
    write: answered(async (id: string, rows: TransferRow[], source: Source, signal?: AbortSignal, whole: (at: number, end: SentFile) => boolean = () => true): Answer<{ ok: true; files: { parts: NameParts; bytes: number; sha256: string }[] }> => {
      const part = store.part(id), place = chosen();
      if (part?.state !== "open" || !part.mark || active.has(id) || dropping.has(id) || part.place !== place) return receivedRefusal("unknown");
      if (moving) return receivedRefusal("busy");
      if (listDigest(rows) !== part.digest) return receivedRefusal("list");
      const files = rows.filter(row => row.kind === "file"), came: { parts: NameParts; bytes: number; sha256: string }[] = [];
      awaited.delete(id);
      return alone(id, part.got, signal, (both, now) => run<{ ok: true; files: typeof came }>(place, async step => {
        for (const [at, row] of files.entries()) {
          if (at < part.done) continue;
          const open = await step<{ ok: true; free: bigint }>({ do: "create", place, id, mark: part.mark, parts: row.parts, bytes: row.bytes, again: at === part.done }, most.write, "slow");
          if (!open.ok) return open;
          const none = room(open.free);
          if (none) return none;
          let since = 0;
          for await (const piece of source(row, at, both)) {
            if (both.aborted) return receivedRefusal("stopped");
            // An empty one would hold a place without an end.
            if (!piece.length || piece.length > transferLimits.piece) return receivedRefusal("size");
            since += piece.length;
            if (since > checked) {
              since = piece.length;
              store.touch(id, clock());
              const space = await step<{ ok: true; free: bigint }>({ do: "space", place }, most.write, "slow"), short = space.ok ? room(space.free) : space;
              if (short) return short;
            }
            const put = await step<{ ok: true }>({ do: "put", piece }, most.write, "slow");
            if (!put.ok) return put;
            now.got += piece.length;
          }
          const end = await step<{ ok: true; end: SentFile }>({ do: "end" }, most.write, "slow");
          if (!end.ok) return end;
          if (!whole(at, end.end)) return receivedRefusal("stopped");
          store.came(id, row.bytes, clock());
          came.push({ parts: row.parts, ...end.end });
        }
        store.setState(id, "full", null, clock());
        return { ok: true, files: came };
        // The connection broke. What came stays.
      }, both, true).catch(() => receivedRefusal("stopped")));
    }),
    // Gives a transfer that came whole its final name, in one step. rows has to be the accepted list. What
    // lies there is compared with it just before. The signal ends each step at once. Before the last one the transfer
    // then has no name and is whole as before. In the last one only the disk knows, so it stays "placing" until a cleaning looks.
    // still: asked right before each try of the last step. After a no it has no name and is whole as before.
    finish: answered(async (id: string, rows: TransferRow[], signal?: AbortSignal, still: () => boolean = () => true): Answer<{ ok: true; path: string; folder: string }> => {
      const part = store.part(id), place = chosen();
      if (part?.state !== "full" || !part.mark || active.has(id) || dropping.has(id) || part.place !== place) return receivedRefusal("unknown");
      if (moving) return receivedRefusal("busy");
      if (listDigest(rows) !== part.digest) return receivedRefusal("list");
      return alone(id, part.got, signal, async (both): Answer<{ ok: true; path: string; folder: string }> => {
        const list = twigs(rows);
        // Before the final name, so nothing ever has its name without the mark. A move keeps it. What does not
        // belong there is found before it could be marked.
        if (markArrivals && system === "darwin") {
          const same = await run(place, step => step<{ ok: true }>({ do: "compare", place, id, mark: part.mark, list }, most.finish, "slow"), both);
          if (!same.ok) return same;
          if (!await markPart(`${place}/${partFolder(id)}`, part.mark, clock(), most.mark, both, markTool)) return receivedRefusal(both.aborted ? "stopped" : "unmarked");
        }
        const until = Date.now() + most.held;
        let folder = "";
        const named = () => inTurnUntil(both, async (): Answer<{ ok: true; path: string; folder: string }> => {
          if (!still()) return receivedRefusal("stopped");
          folder ||= finalName(store.nextNumber(), part.kind, part.first, part.files);
          store.setState(id, "placing", folder, clock());
          // A drop waits for this step. Only the caller can end it.
          const said = await run(place, step => step<{ ok: true }>({ do: "finish", place, id, mark: part.mark, name: folder, list }, most.finish, "slow"), signal);
          if (said.ok) {
            store.setState(id, "here", folder, clock());
            return { ok: true, path: place + (system === "win32" ? "\\" : "/") + folder, folder };
          }
          // Without an answer nobody knows whether it has the name. The next cleaning looks.
          if (!["slow", "stopped", "failed"].includes(said.code)) store.setState(id, "full", null, clock());
          return said;
        });
        for (let tries = 0; ;) {
          const said = await named();
          if (said.ok) return said;
          if (said.code === "taken" && ++tries < 5) folder = "";
          else if (said.code === "held" && Date.now() < until) await pause(most.again, undefined, { signal: both }).catch(() => {});
          else return said;
        }
      });
    }),
    // The connection ended before the first byte came. The part stays, but keeps no space for itself.
    rest(id: string) { awaited.delete(id); },
    // Whether so many more bytes would fit now, in whole GB. free: what check() said.
    fits: (bytes: number, free: number) => room(BigInt(free), bytes),
    // Ends a transfer and removes its parts: cancelled, revoked, switched off, or the original changed.
    // strange: what could not be removed.
    async drop(id: string): Answer<{ ok: true; strange: string[] }> {
      const part = store.part(id), now = active.get(id);
      if (!part || part.state === "here" || chosen() === null || dropping.has(id)) return receivedRefusal("unknown");
      dropping.add(id);
      try {
        now?.stop.abort();
        await now?.over;
        // Nobody heard how the last step ended, so the disk is asked. Without an answer the record stays, and
        // a drop can be tried again. A place that is gone holds nothing back.
        if (store.part(id)?.state === "placing") {
          const seen = await inTurn(() => tidied(chosen()!))();
          if (!seen.ok && seen.code !== "missing") return seen;
        }
        // It got its name before it could be stopped.
        if (store.part(id)?.state === "here") return receivedRefusal("unknown");
        const said = await untilGone(async () => {
          awaited.delete(id);
          store.remove(id);
          return tidied(chosen()!);
        });
        return said.ok ? { ok: true, strange: said.strange } : said;
      } finally { dropping.delete(id); }
    },
    // At each start, and now and then. It removes parts that no record knows or where nothing moved
    // for seven days, and folders of finished transfers that are empty. A finished file is never removed.
    // unnamed: the transfers that came whole and have no final name. They stay, see that word in receivedRefusals.
    async clean(): Answer<{ ok: true; strange: string[]; unnamed: string[] }> {
      if (chosen() === null) return receivedRefusal("off");
      const said = await untilGone(() => tidied(chosen()!));
      return said.ok ? { ok: true, strange: said.strange, unnamed: store.parts().flatMap(({ id, state }) => state === "full" ? [id] : []) } : said;
    },
    // At the stop of the service. What works on a transfer or on the folder ends, and no step begins any more. It is done when all children are gone.
    async close(): Promise<void> {
      closed = true;
      for (const { stop } of active.values()) stop.abort();
      await Promise.all(readers.map(reader => reader.close()));
    },
    // For the page and for going on after a break.
    parts: (): Part[] => store.parts(),
    // Those that came whole, have no final name, and nothing works on them now.
    unnamed: (): Part[] => store.parts().filter(isUnnamed),
    setting: () => store.setting(),
    // For the view alone: the place, and the transfers without a name.
    shown() { const { setting, parts } = store.shown(); return { ...setting, unnamed: parts.filter(isUnnamed) }; },
    // How much of all finished transfers still lies there, the oldest first. whole: false when there are more of
    // them, when one is too large to count, or when the time was over. One child does all of it.
    async weighAll(count: number, spend: number): Answer<{ ok: true; transfers: number; bytes: number; oldest: number; whole: boolean }> {
      const place = chosen(), here = store.parts().filter(part => part.state === "here" && part.place === place), end = Date.now() + spend;
      const all = { ok: true as const, transfers: 0, bytes: 0, oldest: 0, whole: here.length <= count };
      if (place === null || !here.length) return all;
      return run(place, async step => {
        for (const part of here.slice(0, count)) {
          const left = end - Date.now(), said = left > 0 ? await step<Weight>({ do: "weigh", place, name: part.folder!, mark: part.mark }, Math.min(left, most.look), "slow") : null;
          // Without an answer the child is held up, and it would answer the next question late.
          if (!said || !said.ok && ["slow", "stopped", "failed"].includes(said.code)) return { ...all, whole: false };
          // Somebody removed it or put another folder there. Then nothing of it lies there.
          if (!said.ok) { all.whole &&= said.code === "missing" || said.code === "changed"; continue; }
          if (!all.transfers++) all.oldest = part.at;
          all.bytes += Number(said.bytes);
          all.whole &&= said.whole;
        }
        return all;
      });
    },
    // How much of a finished transfer still lies there.
    async weigh(id: string, signal?: AbortSignal): Answer<Weight> {
      const part = store.part(id), place = chosen();
      if (part?.state !== "here" || part.place !== place) return receivedRefusal("unknown");
      return run(place, step => step<Weight>({ do: "weigh", place, name: part.folder!, mark: part.mark }, most.look, "slow"), signal);
    }
  };
}
export type Received = ReturnType<typeof createReceived>;
