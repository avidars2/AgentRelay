// Transfers between this computer and others, from the yes to the end (AR7, slice 4b): what waits, what runs,
// going on after a break at the next whole file, stopping, and what is left after a crash. talk.ts agrees with the other
// computer, pieces.ts moves the files, and this decides when. What may go or come is for the rules to say.
//
// A crash can come at any moment, so what is stored never says that something runs. A row without work is
// paused. After "all files went" only the other computer knows the end, so it is asked and nothing is assumed.
import type { DatabaseSync } from "node:sqlite";
import type { DenialCode } from "../../../dashboard/src/contracts.js";
import { progressEvery, type SpaceTold, type TransferEnd, type TransferProgress } from "../../../dashboard/src/shared/progress.js";
import { shownPath, type TransferRefusal, type TransferRow } from "../../../dashboard/src/shared/transfer.js";
import { receivedRefusal, type ReceivedRefusal, type ReceivedRefusalCode } from "../../../dashboard/src/shared/received.js";
import type { TaskService } from "../../task-service.js";
import { byParts, holdsGit, listDigest, refusal, sentRows, transferPrint } from "./contract.js";
import type { TransferLimits } from "./limit.js";
import type { Denied, TransferPort, TransferWays } from "./desk.js";
import { contentsDigest, sendFiles, takeFiles, busily, pieceLimits, type PieceLimits } from "./pieces.js";
import type { News } from "./news.js";
import type { Reader } from "./reader.js";
import type { Received } from "./received.js";
import type { UnnamedTransfers } from "./received-desk.js";
import { openRunning, runningLimits, type Running, type RunningKey } from "./running-store.js";
import { createTalk, endOf, isLasting, together, toldOf, type Channel, type FailCode, type Host, type Out, type TalkOptions } from "./talk.js";
import type { NoCode, Offered } from "./wire.js";

const minute = 60_000;
export const runLimits = {
  // Transfers with one computer at a time, in both directions. The other two of its four wait.
  running: 2,
  // Transfers that go to one computer and are not over, whatever they wait for. The next one is not made before one of them ends, or a
  // computer that takes back each yes could let them pile up without end.
  outgoing: 20,
  // A transfer that was not offered in this time is over, like a yes that nothing started on.
  start: 10 * minute,
  // After a break: half the time to the first new try, which doubles each time, and the longest time between two.
  again: 5_000, longest: 5 * minute,
  // So many tries in a row without one new file. Then only a new link begins another.
  tries: 3,
  // A word that a transfer is over and that nobody answered: when it goes once more, and how often at most on one link.
  word: 5 * minute, words: 12,
  // For the page: how long one that is over stays among those that go on, and how many.
  shown: 10 * minute, mostShown: 20,
  // How long a stop of the service waits for the work. Whatever a child process does, it goes on after that.
  stop: 5_000
};
export type RunningOptions = {
  db: DatabaseSync; tasks: Pick<TaskService, "batch">; clock: () => number; machine: () => string;
  devices: TalkOptions["devices"]; received: Received; disk: Pick<Reader, "read" | "list"> & Partial<Pick<Reader, "close">>;
  // The desk is made with the port of this, so it is asked for later.
  ways: () => TransferWays;
  // may gets the two chats by their working sessions here, because the names count only on the link. whole: all files came already.
  rules: Pick<Host, "counts" | "takes"> & { may(from: string, offered: Offered, chats: { from: string; to: string; whole?: boolean }): NoCode | null };
  // The one limit of this computer, the same as that of the desk.
  limit: Pick<TransferLimits, "isFull" | "stop" | "stoppedHere" | "goesOn" | "onRoom">;
  // How the two computers name a chat to each other, because a working session is known only where it is. there: the name
  // of a session for that computer. mine: the session of such a name for a chat of this computer and no other. theirs: the
  // same for a chat of exactly that computer. Null: there is none on that side.
  names: { there(session: string, machine: string): string | null; mine(name: string, machine: string): string | null; theirs(name: string, machine: string): string | null };
  // Whether the mark that the operator gave that computer here is still stored, also while it is away and while nothing confirms its key.
  isOwn?(machine: string): boolean;
  // What the chats of this computer are to hear. Absent: nothing is stored for them.
  news?: Pick<News, "add" | "sweep">;
  // Something that the page shows is another one now. progress: only how far it is.
  changed(): void; progress?(): void;
  // A place is free or a link is there, so what the desk has allowed can start.
  free?(machine: string): void;
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
  limits?: Partial<typeof runLimits>; talk?: TalkOptions["limits"]; wire?: TalkOptions["wire"]; pieces?: Partial<PieceLimits>;
};
// base: the bytes of the files that were complete when it began. bytes: what moved since then.
type Work = { stop: AbortController; over: Promise<unknown>; base: number; bytes: number; done: number; noted: number };
type How = { reason?: TransferEnd | null; space?: SpaceTold | null };
const nameOf = ({ machine, id }: RunningKey) => `${machine} ${id}`;
// What can be better at the next try. Everything else of the disk ends a transfer.
const passing = ["slow", "busy", "stopped", "failed", "away"];
const deny = (code: DenialCode, words: string): Denied => ({ code, words });

export function createRunning({ db, tasks, clock, machine, devices, received, disk, ways, rules, limit, names: chats, isOwn = () => true, news, changed, progress = changed, free = () => {}, timers, ...given }: RunningOptions) {
  const store = openRunning(db), most = { ...runLimits, ...given.limits }, pieces = { ...pieceLimits, ...given.pieces };
  const working = new Map<string, Work>();
  // Computers to which a connection is being made, with the transfer that waits for it, and those whose link was there at the last look.
  const connecting = new Map<string, string>(), linked = new Set<string>();
  // The words that a transfer is over, for each computer on its link of now: when each goes again, and how often it went. hushed:
  // those that wait until a connection has ended.
  const spoken = new Map<string, Map<string, { next: number; times: number }>>(), hushed = new Set<string>();
  // Computers that heard of the limit of this one: when each hears that there is room again, and how often still. Like each word it can
  // be lost while a link comes up, so it goes twice.
  const rooms = new Map<string, { next: number; left: number }>(), unsure = (other: string) => { rooms.set(other, { next: 0, left: 2 }); };
  // The received folder at the last look, and the transfers that were coming in when he chose another one.
  let place = received.setting().path;
  const moved = new Set<string>();
  // Those that came whole and that the rules ended before they had their name. The work on the name stops, the disk is asked, and a
  // rule that is taken back meanwhile changes nothing.
  const ruled = new Map<string, NoCode>();
  // Those whose work ended when the store could not be written, with the time of the next try. The store still says that they run or wait, and
  // nothing works on them. Their pause is stored as soon as that works again, and the next start of the service does it in any case.
  const unsaved = new Map<string, number>();
  // Those whose try to give the name ended with an error, as when the store cannot be written: how often, and when the next one is due. The store
  // cannot say it, and each try compares all files again.
  const stuck = new Map<string, { times: number; next: number }>();
  let failing = false;
  let closed = false, opened = false, timer: unknown, retry: unknown, telling: NodeJS.Timeout | undefined, swept = -Infinity;
  const isOpen = () => !closed && db.isOpen;
  const key = ({ machine, id }: RunningKey): RunningKey => ({ machine, id });
  // No other computer counts before open() is done and after close(), whatever is started first. So nothing comes, goes or ends then.
  const counts = (other: string) => opened && !closed && rules.counts(other);

  const host: Host = {
    ...rules, counts,
    // It says who writes and who gets it, so each name is looked up on its own side only.
    may(from, offered) {
      const to = chats.mine(offered.to, from), writer = chats.theirs(offered.from, from);
      return to === null || writer === null ? "route" : mayCome(from, offered, { from: writer, to });
    },
    came(from, id) {
      const row = store.get({ machine: from, id });
      if (!row || row.out) return null;
      const state = row.over !== null ? row.state === "arrived" ? "arrived" as const : row.state === "cancelled" ? "over" as const : "failed" as const : working.has(nameOf(row)) ? "running" as const : "paused" as const;
      return { key: row.key, offered: row.offered, state, done: doneIn(row), digest: row.digest };
    },
    rests: (from, id) => {
      const line = { machine: from, id }, work = working.get(nameOf(line));
      // One that came whole gets its name first. A step that is broken off there leaves nobody who knows whether it has it.
      if (!store.get(line)?.checking) work?.stop.abort();
      return work?.over ?? Promise.resolve();
    },
    leaves(id) {
      const row = store.get({ machine: machine(), id }), why = !row || row.over !== null ? "rules" : barOf(row);
      return why === null ? null : why === "held" || why === "ask" ? "held" : "rules";
    },
    going(id) {
      const row = store.get({ machine: machine(), id });
      return row && row.over === null ? { machine: row.other, key: row.key } : null;
    },
    add(from, peerKey, offered, rows, part, left) {
      if (closed) return false;
      const now = clock(), line = { machine: from, id: offered.id };
      const to = chats.mine(offered.to, from), writer = chats.theirs(offered.from, from);
      if (to === null || writer === null) return false;
      try {
        return tasks.batch(() => {
          const made = store.add({ ...line, ...blank(now), out: false, other: from, key: peerKey, offered, from: writer, to, part, opened: true, state: "offered" }, { rows, left, files: [] }) &&
            ways().add({ ...line, from: writer, to: { chat: to, machine: machine() }, kind: offered.kind, state: "offered", by: null, path: null, files: offered.files, bytes: offered.bytes,
              digest: offered.digest, words: null, askedThere: offered.asked, ...offered.kind === "folder" && { name: offered.first }, ...left.length && { notSent: left.length }, ...holdsGit(rows) && { git: true } }, now);
          if (!made) throw new Error("used before");
          ways().list(line, rows, null, left);
          return true;
        });
      } catch { return false; } finally { changed(); }
    },
    begin(channel, offered) {
      const line = { machine: channel.machine, id: offered.id }, row = store.get(line);
      // A new yes over there makes it one that was asked about.
      if (row && row.offered.asked !== offered.asked) tasks.batch(() => { store.set(line, { offered: { ...row.offered, asked: offered.asked } }); ways().saidAsked(line, offered.asked); });
      void takes(channel, line).catch(() => channel.close()).then(() => freed(line.machine));
    },
    refused(from, code, offered) {
      if (!isOpen()) return;
      const writer = offered && chats.theirs(offered.from, from), to = offered && chats.mine(offered.to, from), both = writer !== null && to !== null;
      let news = false;
      // The answer is given by now. A store that is locked for too long loses a word on the page and nothing else.
      try { news = tasks.batch(tx => {
        if (offered) ways().refusedOffer(from, tx.now);
        if (code !== "limit") return false;
        unsure(from);
        // Without the two chats only the other computer is named. He sees that it wanted to send something.
        return limit.stop({ at: tx.now, where: "here", machine: from, from: both ? writer : null, to: both ? to : null, kind: both ? offered!.kind : null });
      }); } catch { /* See above. */ }
      if (news) changed();
    },
    room(other) {
      if (!isOpen() || !opened) return;
      const now = clock(), news = limit.goesOn(other), waiting = store.live().filter(row => row.out && row.other === other && row.reason === "limit" && row.nextTry !== null && row.nextTry > now);
      for (const row of waiting) store.set(row, { nextTry: 0 });
      if (news) changed();
      if (waiting.length) pump();
    },
    // Also when the offer on it was refused, or it broke off before that. Then no work here ends that would tell it.
    ended: freed,
    over(from, id, failed) {
      if (!isOpen()) return;
      // The number of its own transfer or of one that goes there. It ends nothing between other computers.
      for (const row of [store.get({ machine: from, id }), store.get({ machine: machine(), id })]) {
        // What came whole is being completed and gets its name, whatever the other computer says now. A question can only be cancelled.
        if (row && row.over === null && row.other === from && (row.out || !row.checking)) stop(row, failed && !row.asking ? "failed" : "cancelled", { by: "other_computer" });
      }
    },
    overHeard(from, id) {
      if (!isOpen()) return;
      store.told(from, id);
      spoken.get(from)?.delete(id);
    }
  };
  const talk = createTalk({ devices, received, host, limits: { open: most.running, ...given.talk }, wire: given.wire });
  const blank = (now: number): Omit<Running, "machine" | "id" | "out" | "other" | "key" | "offered" | "from" | "to" | "state"> => ({
    part: null, root: null, print: null, opened: false, checking: false, asking: false, there: 0, tries: 0, waits: 0, doneFiles: 0, doneBytes: 0, made: now, queued: now, offeredAt: now, moved: now,
    nextTry: 0, carried: 0, reason: null, space: null, over: null, saidBy: null, digest: null
  });

  // Files of a transfer that came in and count. A digest is stored just before its file does, so a crash can leave one too many.
  function doneIn(row: Running) {
    const known = store.digests(row).length, part = received.parts().find(({ id }) => id === row.part);
    return part?.state === "open" ? Math.min(known, part.done) : known;
  }
  const bytesOf = (row: Running, files: number) => store.lists(row)?.rows.flatMap(item => item.kind === "file" ? [item.bytes] : []).slice(0, files).reduce((sum, bytes) => sum + bytes, 0) ?? 0;
  const numbersOf = (rows: readonly TransferRow[]) => rows.flatMap((item, n) => item.kind === "file" ? [n] : []);
  const doneOf = (row: Running, mine?: Work) => mine ? { files: mine.done, bytes: mine.base + mine.bytes } : { files: row.doneFiles, bytes: row.doneBytes };

  // What the rules say of one that goes out. When everything went, no content leaves any more, so only a freeze counts.
  function barOf(row: Running) {
    const why = ways().leaves(row.id), away = counts(row.other) ? null : "held";
    // What he took back ends it also while the other computer is away.
    return row.checking ? why === "held" ? why : away : why ?? away;
  }
  // Before anything goes, so that no piece is sent again and again for one that may not begin here.
  const mayCome = (from: string, offered: Offered, both: { from: string; to: string; whole?: boolean }): NoCode | null =>
    rules.may(from, offered, both) ?? (ways().limited({ machine: from, id: offered.id }) ? "limit" : null);
  // For one that comes in. The codes of the other computer.
  const ruledOut = (row: Running): NoCode | null => together(rules.takes(row.other, true),
    () => mayCome(row.other, { ...row.offered, first: shownPath(row.offered.first) }, { from: row.from, to: row.to, whole: row.checking }));
  // What ends it for good ends it also while the other computer is away or is not his any more.
  function closedFor(row: Running): NoCode | null {
    const why = ruledOut(row);
    return why !== null && endHere(why) !== null || counts(row.other) ? why : "held";
  }
  // Why it ends here, when this computer does not take it any more. Null: it only waits.
  const endHere = (code: NoCode): TransferEnd | null => !isLasting(code) ? null : code === "off" || code === "missing" || code === "space" ? `here_${code}` : "rules";

  // The end of a transfer. In one step with its line, and what follows outside is done after it.
  function finish(row: Running, state: Running["state"], { reason = null, space = null, by = "this_computer", path, digest = null }: How & { by?: Running["saidBy"]; path?: string; digest?: string | null } = {}, now = clock()) {
    const line = key(row), stored = store.get(line);
    if (!stored || stored.over !== null) return false;
    const mine = working.get(nameOf(row)), done = { ...state === "arrived" ? { files: row.offered.files, bytes: row.offered.bytes } : doneOf(stored, mine), digest };
    // A line that never ran cannot say that it is being checked or unknown.
    ways().move(line, state, now, { ...reason && { reason }, ...by && { saidBy: by }, done, ...path !== undefined && { path } });
    if (by === "other_computer") ways().claim(line, { state, files: done.files, bytes: done.bytes, digest }, now);
    // In the same step, and only for the chat of this computer. When it cannot be stored, the end is stored all the same. The list goes with
    // the end, so its names are looked at now. What was offered and never ran had not begun for the one that gets it.
    news?.add({ ...line, chat: stored.out ? stored.from : stored.to, direction: stored.out ? "out" : "in", state: reason === "refused" ? "refused" : state as "arrived" | "cancelled" | "failed" | "outcome_unknown", reason,
      begun: stored.state !== "offered", path, files: stored.offered.files, bytes: stored.offered.bytes,
      names: () => [...stored.offered.kind === "folder" ? [[stored.offered.first]] : [], ...store.lists(line)?.rows.map(({ parts }) => parts) ?? []] }, now);
    store.end(line, { over: now, state, reason, space, saidBy: by, digest, doneFiles: done.files, doneBytes: done.bytes, carried: stored.carried + (mine?.bytes ?? 0), nextTry: null, checking: false, asking: false });
    // The other computer is told when it cannot know.
    if (stored.opened && by === "this_computer" && state !== "arrived") store.tell(row.other, row.id, now, state !== "cancelled");
    if (stored.asking) ways().over(row.id, now, reason === "late" ? "late" : "over");
    ruled.delete(nameOf(row));
    return true;
  }
  // over: the connection on which the other computer was told how it ended. The word over the link comes after that.
  function stop(row: Running, state: Running["state"], how: Parameters<typeof finish>[2] = {}, over?: AbortSignal) {
    // Before the step, because a look at everything can follow it at once.
    if (over && !over.aborted) hushed.add(wordOf(row));
    if (db.isOpen && tasks.batch(tx => finish(row, state, how, tx.now))) after(row, over); else hushed.delete(wordOf(row));
  }
  // The work ends, the part goes, and the other computer hears of it when it is there.
  function after(row: Running, over?: AbortSignal) {
    working.get(nameOf(row))?.stop.abort();
    void drop(row);
    if (row.asking) ways().asked();
    const tell = () => { hushed.delete(wordOf(row)); if (isOpen()) { say(row.other); plan(); } };
    if (over && !over.aborted) over.addEventListener("abort", tell, { once: true }); else tell();
    changed();
    pump();
    free(row.other);
  }
  const wordOf = ({ other, id }: Pick<Running, "other" | "id">) => `${other} ${id}`;
  // Each word goes once on a new link. It can be lost there: it comes before the other computer counts this one, or on a link that
  // is just being replaced. So one that was not answered goes again after a while, some times for each link and as long as it is stored.
  function say(other: string) {
    if (!linkedNow(other)) return;
    const now = clock(), before = spoken.get(other), after = new Map<string, { next: number; times: number }>();
    for (const { id, failed } of store.toTell(other)) {
      let last = before?.get(id);
      if (!hushed.has(wordOf({ other, id })) && (!last || last.times < most.words && last.next <= now)) {
        talk.over(other, id, failed);
        last = { next: now + most.word, times: (last?.times ?? 0) + 1 };
      }
      if (last) after.set(id, last);
    }
    spoken.set(other, after);
  }
  async function drop({ part, state }: Pick<Running, "part" | "state">) {
    // What it cannot remove now is removed at the next start, or after seven days.
    if (part !== null && state !== "arrived" && received.parts().some(({ id, state }) => id === part && state !== "here")) await received.drop(part).catch(() => {});
  }

  // How long the next try waits: twice as long each time, and never longer than the longest.
  const waitOf = (times: number) => Math.min(most.again * 2 ** Math.min(times, 10), most.longest);
  // Stands still. new: a file more is complete than before this try.
  function pause(row: Running, { reason = null, space = null, again = false, slow = false, bytes = 0, held = false }: How & { again?: boolean; slow?: boolean; bytes?: number; held?: boolean } = {}) {
    // The service has ended meanwhile. At the next start every row without work is paused.
    if (!db.isOpen) return;
    const line = key(row), now = clock();
    tasks.batch(() => {
      const stored = store.get(line);
      if (!stored || stored.over !== null) return;
      ways().move(line, "paused", now, { ...reason && { reason } });
      const tries = again ? 0 : held ? stored.tries : stored.tries + 1, waits = again ? 0 : stored.waits + 1;
      const files = working.get(nameOf(row))?.done ?? stored.doneFiles;
      store.set(line, { reason, space, tries, doneFiles: files, doneBytes: bytesOf(row, files), waits, carried: stored.carried + bytes, ...bytes > 0 && { moved: now }, ...slow && { queued: now }, state: stored.checking ? "checking" : stored.state === "offered" ? "offered" : "paused",
        // Asking how it ended costs little, so that goes on.
        nextTry: tries >= most.tries && !stored.checking ? null : now + waitOf(waits) });
    });
    // It is stored now, and the work ends only a moment later. Until then the page would count these bytes twice.
    const mine = working.get(nameOf(row));
    if (mine) Object.assign(mine, { base: bytesOf(row, mine.done), bytes: 0 });
    changed();
    plan();
  }
  // The same, for work that ended in an unknown way. Nobody waits for this, so it never throws.
  function rests(row: Running) {
    try {
      pause(row);
      unsaved.delete(nameOf(row));
    } catch {
      unsaved.set(nameOf(row), clock() + most.again);
      soon();
    }
  }
  // A look at everything after a while, when the store could not be read or written now.
  function soon() {
    if (isOpen()) retry ??= timers?.set(() => { retry = undefined; look(); }, most.again);
  }
  const look = () => { try { review(); failing = false; } catch (error) { fails(error); } };
  // One line for the operator until a look succeeds again. Only the kind of the error, because its words can name a file.
  function fails(error: unknown) {
    if (isOpen() && !failing) {
      failing = true;
      const { name, code } = Object(error) as { name?: unknown; code?: unknown }, kind = [name, code].filter(word => typeof word === "string" && /^\w{1,40}$/.test(word)).join(" ");
      console.error(`AgentRelay could not look after its file transfers and tries it again (${kind || "unknown"}).`);
    }
    soon();
  }
  // The operator lowered a tier. A transfer that nobody asked about becomes a question, between two pieces.
  function question(row: Running) {
    const line = key(row), now = clock();
    const asked = tasks.batch(() => {
      const stored = store.get(line);
      if (!stored || stored.over !== null) return true;
      // It was offered and never ran, so there is nothing to go on with, and it can be asked for again.
      if (stored.state !== "paused" || !ways().ask(row.id, now)) return false;
      store.set(line, { asking: true, state: "asked", reason: null, space: null });
      return true;
    });
    if (!asked) return stop(row, "cancelled", { reason: "rules" });
    ways().asked();
    changed();
  }

  // Runs one piece of work on a transfer. There is never more than one.
  function work<T>(row: Running, run: (mine: Work) => Promise<T>): Promise<T> {
    const mine: Work = { stop: new AbortController(), over: Promise.resolve(), base: row.doneBytes, bytes: 0, done: row.doneFiles, noted: clock() };
    working.set(nameOf(row), mine);
    const going = run(mine).finally(() => {
      if (working.get(nameOf(row)) === mine) working.delete(nameOf(row));
      // While there was work, no time was set for its next try.
      plan();
      // The page offers a name and a delete only for one that nothing works on, so it looks once more.
      if (isOpen() && !row.out && store.get(row)?.checking) changed();
    });
    // The store may not know how it ended, and nothing else may look here for a long time.
    mine.over = going.catch(soon);
    return going;
  }
  const moves = (row: Running, mine: Work, files: number, bytes: number) => {
    Object.assign(mine, { done: files, bytes });
    // One large file can take days, and a crash in it must not count from its beginning.
    if (clock() - mine.noted >= minute) { mine.noted = clock(); store.set(row, { moved: mine.noted }); }
    telling ??= setTimeout(() => { telling = undefined; if (isOpen()) progress(); }, progressEvery).unref();
  };
  // begins: true when it may run now. In one step with the line, and only the first time counts.
  function runs(row: Running): "running" | "limit" | "unknown" {
    return tasks.batch(tx => {
      const stored = store.get(key(row));
      if (!stored || stored.over !== null) return "unknown";
      // Everything went or came before, and it stays so.
      if (stored.checking) return store.set(key(row), { reason: null, space: null }), "running";
      // After a new yes the line says "allowed" until it goes on.
      ways().move(key(row), "offered", tx.now);
      const said = ways().run(key(row), tx.now);
      if (said === "running") store.set(key(row), { state: "running", reason: null, space: null });
      return said;
    });
  }

  // The side that sends ---------------------------------------------------------------------------------

  // Those that may be tried now, one connection after another for each computer.
  function pump() {
    if (!isOpen() || !opened) return;
    for (const row of store.live()) {
      if (!row.out || row.asking || working.has(nameOf(row)) || unsaved.has(nameOf(row)) || !linked.has(row.other) || !isDue(row)) continue;
      if (connecting.has(row.other) || talk.busy(row.other) >= most.running) continue;
      const why = barOf(row);
      if (why === "held") continue;
      if (why === null && ways().limited(key(row))) { halted(row); continue; }
      if (why === "ask") { question(row); continue; }
      if (why !== null) { stop(row, "cancelled", { reason: why }); continue; }
      connecting.set(row.other, row.id);
      void work(row, mine => sends(row, mine)).catch(() => { rests(row); }).then(() => { connected(row); pump(); freed(row.other); }).catch(soon);
    }
    plan();
  }
  // A connection ended, and its transfer may go on later. A wish that found no free place may start now. Only the end
  // of a connection and new room under the limit call this, and a wish that finds no place makes none, so it comes to rest. Nobody waits for it, so it never throws.
  function freed(other: string) { try { if (isOpen()) free(other); } catch (error) { fails(error); } }
  // One that only the limit of this computer kept back does not wait for its time.
  const isDue = (row: Running) => row.nextTry !== null && (row.nextTry <= clock() || row.reason === "limit_here" && !ways().limited(key(row)));
  // Nothing of it goes out, and the page says whom the limit stopped.
  function halted(row: Running) {
    tasks.batch(tx => ways().stopped(key(row), "here", tx.now));
    pause(row, { reason: "limit_here", held: true });
  }
  const connected = ({ other, id }: Running) => { if (connecting.get(other) === id) connecting.delete(other); };
  const outOf = (row: Running, { rows, left }: NonNullable<ReturnType<typeof store.lists>>): Out =>
    ({ machine: row.other, id: row.id, from: row.offered.from, to: row.offered.to, kind: row.offered.kind, first: row.offered.first, rows, left, asked: row.offered.asked });

  async function sends(before: Running, mine: Work): Promise<void> {
    const { signal } = mine.stop, lists = store.lists(before);
    // Each answer takes time, and the transfer can be over by then. What is over does not change any more.
    const now = () => { const row = store.get(key(before)); return row?.over === null && !signal.aborted ? row : null; };
    let row = now();
    if (!row || !lists) return;
    const out = outOf(row, lists), fails = (row: Running, code: FailCode, space: SpaceTold | null, again: boolean) => {
      if (code === "rules") return barred(row, barOf(row) ?? "rules");
      // Everything went, a tier fell to A after that, and the other computer does not have it all or does not take it. No file is
      // left that a no could keep here, so nobody is asked and it ends. Only the other computer knows whether the files get their name.
      if (code === "held" && row.checking && ways().leaves(row.id) === "ask") return stop(row, "outcome_unknown", { reason: "rules" });
      // Two computers can begin at the same moment. Only after some tries it is an end.
      if (code === "limit") tasks.batch(tx => ways().stopped(key(row), "there", tx.now));
      const end = code === "crowded" && !again && row.tries + 1 < most.tries ? null : endOf(code, again);
      if (end) stop(row, row.checking ? "outcome_unknown" : "failed", { reason: end, space, ...code !== "protocol" && { by: "other_computer" as const } });
      else pause(row, { reason: code === "held" || code === "crowded" || code === "limit" ? code : null, held: code === "held" || code === "away" || code === "limit" });
    };
    // Everything went before. How it ended is asked first.
    if (row.checking && !await asks(row, signal)) return;
    let begun: Awaited<ReturnType<typeof talk.open>> | null = null;
    // Whoever may have it is asked to go on. Only an answer that it knows nothing makes this a new offer.
    if (row.opened) {
      begun = await talk.again(out, { sent: store.digests(row).length, there: row.there }, signal);
      row = now();
      if (row && !begun.ok) {
        if (begun.code === "known") return await asks(row, signal) ? pause(row) : undefined;
        if (begun.code !== "unknown") return fails(row, begun.code, begun.space, true);
        // It had files of it before. A new offer would send those again, and once more after each such answer.
        if (row.checking || row.there > 0) return stop(row, row.checking ? "outcome_unknown" : "failed", { by: "other_computer" });
        store.forget(row);
        store.set(row, { opened: false });
      }
    }
    if (row && !begun?.ok) {
      const line = row;
      tasks.batch(tx => { store.set(line, { opened: true, offeredAt: tx.now, state: "offered" }); ways().move(key(line), "offered", tx.now); });
      changed();
      begun = await talk.open(out, signal);
      row = now();
      if (row && !begun.ok) return fails(row, begun.code, begun.space, false);
    }
    if (!begun?.ok) return;
    const { channel, done } = begun, close = () => channel.close({ op: "stop", code: "stopped" });
    if (!row) return close();
    // Only when no file is left to send, the rules for content do not count any more.
    row.checking &&= done === row.offered.files;
    const why = barOf(row);
    if (why !== null) { close(); return barred(row, why); }
    const begins = runs(row);
    if (begins !== "running") { close(); return pause(row, { ...begins === "limit" && { reason: "limit_here" }, held: true }); }
    store.set(row, { there: Math.max(row.there, done) });
    Object.assign(mine, { done, base: bytesOf(row, done) });
    connected(row);
    changed();
    pump();
    const line = row, was = done, numbers = numbersOf(lists.rows);
    const end = await sendFiles(channel, {
      files: lists.files, done, digests: store.digests(row), signal: mine.stop.signal, limits: pieces, read: disk.read, bar: () => barOf(line),
      moved(files, bytes) { if (files > mine.done) store.set(line, { there: files }); moves(line, mine, files, bytes); },
      sent(at, sha256) { tasks.batch(() => { store.setDigest(line, at, sha256); ways().fileDone(key(line), numbers[at]!, sha256); }); },
      // Once it was said that everything went, the folder of now does not matter any more.
      again: async () => line.checking ? null : sameFolder(line, signal),
      all() { tasks.batch(tx => { store.set(line, { checking: true, state: "checking" }); ways().move(key(line), "checking", tx.now); }); changed(); }
    });
    const after = store.get(line), more = { bytes: mine.bytes, again: mine.done > was };
    if (!after || after.over !== null) return close();
    switch (end.how) {
      case "arrived": return stop(after, "arrived", { by: "other_computer", digest: end.digest });
      case "digest": return stop(after, "failed", { reason: "digest" });
      case "over": return stop(after, "failed", { by: "other_computer" });
      case "no": {
        const why = endOf(end.code, true);
        if (end.code === "limit") tasks.batch(tx => ways().stopped(key(after), "there", tx.now));
        // It had taken the transfer, so pieces can have gone. Without a new file that is a try like any other, or the same file would be read without an end.
        return why ? stop(after, "failed", { reason: why, space: end.space && { ...end.space, needed: after.offered.bytes }, by: "other_computer" }) : pause(after, { ...more, reason: end.code === "held" || end.code === "limit" ? end.code : null });
      }
      case "refused": {
        const { code } = end.refusal;
        channel.close({ op: "stop", code: passing.includes(code) ? "stopped" : "failed" });
        return passing.includes(code) ? pause(after, more) : stop(after, "failed", { reason: code }, channel.wire.closed);
      }
      case "barred": return barred(after, end.why, more);
      case "slow": return pause(after, { ...more, reason: "stalled", slow: true });
      case "fault": return end.code === "protocol" ? stop(after, after.checking ? "outcome_unknown" : "failed", { reason: "protocol" }, channel.wire.closed) : pause(after, { ...more, reason: end.code === "stalled" ? "stalled" : null, held: !linkedNow(after.other) });
    }
  }
  // The rules of now stop it before the next thing that would go.
  function barred(row: Running, why: NonNullable<ReturnType<typeof barOf>>, more: Parameters<typeof pause>[1] = {}) {
    if (why !== "held" && why !== "ask") return stop(row, "cancelled", { reason: why });
    pause(row, { ...more, held: true });
    if (why === "ask") question(store.get(row)!);
  }
  const linkedNow = (other: string) => devices.filesRoute(other) !== null && counts(other);
  async function sameFolder(row: Running, signal: AbortSignal): Promise<TransferRefusal | null> {
    if (row.root === null) return null;
    const listed = await disk.list(row.root, false, signal);
    return !listed.ok ? listed : transferPrint(listed.rows, listed.left) === row.print ? null : refusal("changed");
  }
  // How it ended there. True: it did not, so it goes on.
  async function asks(row: Running, signal: AbortSignal): Promise<boolean> {
    const said = await talk.ask(row.other, row.id, signal), mine = contentsDigest(store.digests(row));
    const now = store.get(row);
    if (!now || now.over !== null || signal.aborted) return false;
    if (!said.ok) { pause(now, { held: said.code === "away" }); return false; }
    if (said.state === "open") return true;
    const whole = store.digests(row).length === row.offered.files;
    // It cannot have come whole before this side said that everything went.
    if (said.state === "arrived") {
      if (row.checking && whole && said.digest === mine) stop(now, "arrived", { by: "other_computer", digest: mine });
      else stop(now, "failed", { reason: row.checking ? "digest" : "known" });
    }
    else if (said.state === "over" || said.state === "failed") stop(now, said.state === "over" ? "cancelled" : "failed", { by: "other_computer" });
    // It knows nothing of a transfer of which everything went.
    else if (row.checking) stop(now, "outcome_unknown", { by: "other_computer" });
    else return true;
    return false;
  }

  // The side that receives -------------------------------------------------------------------------------

  async function takes(channel: Channel, line: RunningKey): Promise<void> {
    const row = store.get(line), lists = row && store.lists(row);
    if (!row || row.over !== null || row.part === null || !lists) return channel.close({ op: "no", code: "unknown" });
    if (working.has(nameOf(row))) return channel.close({ op: "no", code: "crowded" });
    if (unsaved.has(nameOf(row))) {
      rests(row);
      if (unsaved.has(nameOf(row))) return channel.close({ op: "no", code: "held" });
    }
    await work(row, async mine => {
      const begins = runs(row);
      if (begins === "limit") unsure(row.other);
      if (begins !== "running") { channel.close({ op: "no", code: begins === "limit" ? "limit" : "held" }); return pause(row, { ...begins === "limit" && { reason: "limit_here" }, held: true }); }
      changed();
      const { part } = row, was = doneIn(row), numbers = numbersOf(lists.rows);
      Object.assign(mine, { done: was, base: bytesOf(row, was) });
      const end = await takeFiles(channel, {
        rows: lists.rows, done: was, digests: store.digests(row), signal: mine.stop.signal, limits: pieces, bar: () => closedFor(row),
        write: (source, signal, whole) => received.write(part!, lists.rows, source, signal, whole),
        came(at, sha256) { tasks.batch(() => { store.setDigest(row, at, sha256); ways().fileDone(line, numbers[at]!, sha256); }); },
        moved: (files, bytes) => moves(row, mine, files, bytes)
      });
      const now = store.get(line), more = { bytes: mine.bytes, again: mine.done > was };
      if (!now || now.over !== null) return channel.close({ op: "stop", code: "stopped" });
      // It had come whole before this connection. Nothing that is said now takes that back.
      if (now.checking) {
        // Ended by the rules, it goes on to names(), which asks the disk and ends it there.
        if (mine.stop.signal.aborted && !ruled.has(nameOf(now))) return pause(now);
        if (end.how !== "whole") channel.close();
        return void await names(now, end.how === "whole" ? channel : null, mine.stop.signal);
      }
      switch (end.how) {
        case "whole":
          tasks.batch(tx => { store.set(line, { checking: true, state: "checking", digest: end.digest, carried: now.carried + mine.bytes, moved: tx.now }); ways().move(line, "checking", tx.now); });
          // Stored now, so it is not added once more at the end.
          Object.assign(mine, { base: mine.base + mine.bytes, bytes: 0 });
          changed();
          return void await names(store.get(line)!, channel, mine.stop.signal);
        case "digest":
          channel.close({ op: "stop", code: "failed" });
          return stop(now, "failed", { reason: "digest" }, channel.wire.closed);
        case "over":
          // Before the connection ends, so the word over the link finds it ended.
          stop(now, "failed", { by: "other_computer" });
          return channel.close();
        case "barred": {
          const why = endHere(end.why);
          channel.close({ op: "no", code: end.why });
          return why ? stop(now, "cancelled", { reason: why }, channel.wire.closed) : pause(now, { ...more, held: true });
        }
        case "refused": return refused(now, end.refusal, channel, more);
        case "slow": return pause(now, { ...more, reason: "stalled" });
        case "fault": return end.code === "protocol" ? stop(now, "failed", { reason: "protocol" }, channel.wire.closed) : pause(now, { ...more, reason: end.code === "stalled" ? "stalled" : null });
      }
    }).catch(() => { channel.close(); rests(row); });
  }
  function refused(row: Running, refusal: ReceivedRefusal, channel: Channel | null, more: { bytes: number; again: boolean }) {
    const { code, needed, reserve, missing } = refusal;
    if (passing.includes(code)) { channel?.close({ op: "stop", code: "stopped" }); return pause(row, more); }
    const said = toldOf(refusal), space = code === "space" && needed !== undefined && reserve !== undefined && missing !== undefined ? { needed: row.offered.bytes, reserve, missing } : null;
    channel?.close({ op: "no", code: said, ...space && { space: { reserve: Math.min(1e6, Math.ceil(reserve! / 1e9)), missing: Math.min(1e6, Math.ceil(missing! / 1e9)) } } });
    stop(row, "failed", { reason: `here_${code satisfies ReceivedRefusalCode}`, space });
  }
  // Everything is here and is what was sent. It gets its name, also when the connection is gone by now.
  // What comes of it is for the operator who asked for the name.
  async function names(row: Running, channel: Channel | null, signal: AbortSignal): Promise<{ ok: true } | ReceivedRefusal | Denied> {
    const lists = store.lists(row);
    if (!lists || row.part === null || row.digest === null) return channel?.close({ op: "stop", code: "stopped" }), ended;
    const { part, digest } = row;
    const finishing = async (): Promise<{ ok: true; path: string } | ReceivedRefusal | { ok: false; barred: NoCode }> => {
      const its = () => received.parts().find(({ id }) => id === part);
      // Nobody heard how the last try ended, so the disk is asked first.
      if (its()?.state === "placing") await received.clean();
      const now = its();
      if (now?.state === "here") return { ok: true, path: placed(now.place, now.folder!) };
      // Once more before the name, also when the other computer is away. Without an answer of the disk nothing ends it.
      const over = () => ruled.get(nameOf(row)) ?? null, barred = now?.state === "full" ? over() ?? ruledOut(row) : null;
      if (barred) return { ok: false, barred };
      // Comparing and marking can take minutes. So the rules are asked again right before the change of the name.
      let late: NoCode | null = null;
      const said = await received.finish(part, lists.rows, signal, () => (late = over() ?? ruledOut(row)) === null), since = over();
      if (!said.ok && late) return { ok: false, barred: late };
      if (said.ok || !since) return said;
      // The rules ended it meanwhile, and that stopped the work. Only the last step can have given the name all the same, so the disk
      // is asked at once. If it does not answer, the next try asks it. Meanwhile the page shows it without a name.
      if (its()?.state === "placing") { changed(); await received.clean(); }
      const then = its();
      return then?.state === "here" ? { ok: true, path: placed(then.place, then.folder!) } : then?.state === "full" ? { ok: false, barred: since } : said;
    };
    const said = channel ? await busily(channel, pieces.working, finishing) : await finishing();
    if (said.ok) {
      stop(row, "arrived", { path: said.path, digest });
      channel?.close({ op: "arrived", digest });
      return { ok: true };
    }
    if ("barred" in said) {
      const why = endHere(said.barred);
      channel?.close({ op: "no", code: said.barred });
      if (!why) return settle("held"), deny("held", "This computer or one of the two chats is stopped for now. The transfer gets its name by itself when that is over.");
      stop(row, "cancelled", { reason: why }, channel?.wire.closed);
      return deny("unavailable", "The rules of now do not allow this transfer any more. So it ended, and what came is deleted.");
    }
    // Nothing of it is lost: the files stay, and the other computer hears that it is not over. The operator sees the reason.
    channel?.close({ op: "stop", code: "stopped" });
    settle(`here_${said.code}`);
    return said;
    // It is tried again by itself, also when the other computer never comes back.
    function settle(reason: TransferEnd) {
      const stored = store.get(row);
      if (!stored || stored.over !== null) return;
      const tries = stored.tries + 1;
      store.set(row, { reason, tries, nextTry: clock() + waitOf(tries) });
      changed();
    }
  }

  const ended = deny("unavailable", "This transfer ended here, so it gets no final name any more. It can only be deleted.");
  // For the page of the received folder: what came whole and has no final name. The name and the end go through here, so the record
  // and the disk say the same.
  const ofPart = ({ machine, transfer }: { machine: string; transfer: string }) => store.get({ machine, id: transfer });
  const unnamed: UnnamedTransfers = {
    // Not before the other computer said its last word, and not while it gets its name.
    isFree(part) { const row = ofPart(part); return !row || row.over !== null || row.checking && !working.has(nameOf(row)); },
    // Null: nothing is known of it here but the files.
    name(part) {
      const row = ofPart(part);
      return row && (row.over !== null ? Promise.resolve(ended) : work(row, mine => names(row, null, mine.stop.signal)));
    },
    async remove(part) {
      const row = ofPart(part);
      if (!row || row.over !== null) return received.drop(part.id);
      return work(row, async () => {
        const its = () => received.parts().find(({ id }) => id === part.id);
        // Nobody heard how the last try to name it ended, so the disk is asked first.
        if (its()?.state === "placing") await received.clean();
        const now = its();
        if (now?.state === "here") {
          stop(row, "arrived", { path: placed(now.place, now.folder!), digest: row.digest });
          return deny("conflict", "This transfer got its final name meanwhile, so it was not deleted.");
        }
        if (now?.state !== "full") return receivedRefusal("slow");
        // It begins before the end is stored, so its own answer comes back.
        const gone = received.drop(part.id);
        stop(row, "cancelled", { reason: "stopped" });
        return gone;
      });
    }
  };

  // What changed around a transfer that came in: its part has its name, or is gone.
  function lookAtParts(live: Running[]) {
    const now = received.setting().path;
    // Also those that are at work. Their work ends a moment later.
    if (now !== place) for (const row of live) if (!row.out && !row.checking) moved.add(nameOf(row));
    place = now;
    for (const name of moved) if (!live.some(row => nameOf(row) === name)) moved.delete(name);
    const coming = live.filter(row => !row.out && !working.has(nameOf(row)));
    if (!coming.length) return;
    const parts = new Map(received.parts().map(part => [part.id, part]));
    for (const row of coming) {
      const part = parts.get(row.part!);
      if (part?.state === "here") stop(row, "arrived", { path: placed(part.place, part.folder!), digest: row.digest });
      // He chose another received folder, and that ended what was not complete.
      else if (!part && moved.has(nameOf(row)) && !row.checking) stop(row, "cancelled", { reason: "here_changed" });
      // Nobody can tell whether it had come whole.
      else if (!part) stop(row, row.checking ? "outcome_unknown" : "failed", { reason: row.checking ? null : "here_missing" });
      else if (part.state !== "open" && row.checking && row.nextTry !== null && row.nextTry <= clock() && (stuck.get(nameOf(row))?.next ?? 0) <= clock()) void work(row, mine => namesAgain(row, mine)).catch(() => {});
    }
  }
  async function namesAgain(row: Running, mine: Work) {
    const name = nameOf(row);
    try {
      await names(row, null, mine.stop.signal);
      stuck.delete(name);
    } catch (error) {
      const times = stuck.get(name)?.times ?? 0;
      stuck.set(name, { times: times + 1, next: clock() + waitOf(times) });
      throw error;
    }
  }
  const placed = (place: string, folder: string) => place + (place.includes("\\") ? "\\" : "/") + folder;

  // ------------------------------------------------------------------------------------------------------

  // One clock for all that waits for a time.
  function plan() {
    if (timer !== undefined) timers?.clear(timer);
    timer = undefined;
    if (!isOpen() || !timers) return;
    const now = clock(), next = Math.min(...store.live().filter(row => !working.has(nameOf(row))).flatMap(row => [
      row.moved + runningLimits.kept, ...row.out && !row.opened ? [row.made + most.start] : [], ...row.nextTry !== null && row.nextTry > now && (!row.out || linked.has(row.other)) ? [row.nextTry] : []]),
      ...[...spoken.values()].flatMap(words => [...words.values()].flatMap(({ next, times }) => times < most.words ? [next] : [])),
      ...limit.isFull() ? [] : [...rooms].flatMap(([other, { next }]) => next > now && linked.has(other) ? [next] : []));
    if (next !== Infinity) timer = timers.set(look, Math.max(0, Math.min(next - now, 2_000_000_000)));
  }
  // After each commit on sessions, rules, machines and folders, and after each change of a link.
  function review() {
    if (!isOpen() || !opened) return;
    if (db.isTransaction) return queueMicrotask(look);
    talk.review();
    const now = clock(), live = store.live();
    news?.sweep(now);
    for (const other of new Set([...linked, ...live.map(row => row.other), ...store.others(), ...spoken.keys(), ...rooms.keys()])) {
      if (!linkedNow(other)) { linked.delete(other); spoken.delete(other); continue; }
      if (linked.has(other)) { say(other); tellRoom(other); continue; }
      // A new link: whoever waited for one may try again, and each word that a transfer is over goes.
      linked.add(other);
      for (const row of live) if (row.other === other) store.set(row, { tries: 0, waits: 0, nextTry: 0 });
      say(other);
      if (rooms.has(other)) unsure(other);
      tellRoom(other);
      free(other);
    }
    for (const [name, until] of [...unsaved]) if (until <= now) {
      const row = live.find(row => nameOf(row) === name);
      if (row && !working.has(name)) rests(row); else unsaved.delete(name);
    }
    for (const name of stuck.keys()) if (!live.some(row => row.checking && nameOf(row) === name)) stuck.delete(name);
    // The timer can have come before the time of one of these, because a store that is held answers late. So there is a next look as long as there is one.
    if (unsaved.size || stuck.size) soon();
    for (const row of store.live()) {
      const mine = working.get(nameOf(row));
      // Everything went, and he took the pairing or the mark back here. That computer will not say any more how it ended.
      const key = devices.keyOf(row.other);
      if (row.out && row.checking && (key !== null && key !== row.key || !isOwn(row.other))) { stop(row, "outcome_unknown", { reason: "rules" }); continue; }
      // One that waits for a new yes ends as a question that nobody answered in time. The record has no way from there to "failed".
      if (!mine && row.asking && row.moved + runningLimits.kept <= now) stop(row, "cancelled", { reason: "late" });
      else if (!mine && row.moved + runningLimits.kept <= now) stop(row, row.checking ? "outcome_unknown" : "failed", { reason: row.checking ? null : "lost" });
      else if (!mine && row.out && !row.opened && row.made + most.start <= now) stop(row, "cancelled", { reason: "late" });
      // What runs stops at once, and not only at its next piece.
      else if (row.out && !row.asking) { const why = barOf(row); if (why !== null && why !== "held" && why !== "ask") stop(row, "cancelled", { reason: why }); }
      else if (row.out && row.asking) { const why = ways().leaves(row.id); if (why === "over" || why === "refused") stop(row, "cancelled", { reason: why === "over" ? "rules" : why }); }
      else if (!row.out) {
        const code = closedFor(row), why = code && endHere(code);
        if (!code || !why) continue;
        if (!row.checking) stop(row, "cancelled", { reason: why });
        // It can have its name on the disk already, so names() looks first, and at once. What works on the name stops.
        else if (!ruled.has(nameOf(row))) { ruled.set(nameOf(row), code); stuck.delete(nameOf(row)); if (mine) mine.stop.abort(); else store.set(row, { nextTry: 0 }); }
      }
    }
    if (now - swept >= 3_600_000) { swept = now; store.sweep(now); }
    lookAtParts(store.live());
    pump();
  }
  function tellRoom(other: string) {
    const its = rooms.get(other), now = clock();
    if (!its || its.next > now || !linkedNow(other) || limit.isFull() || !talk.room(other)) return;
    if (--its.left) its.next = now + most.word; else rooms.delete(other);
  }
  // The operator lets the chats go on, or allows more. The step of that is over first.
  const roomAgain = () => queueMicrotask(() => {
    if (!isOpen() || !opened) return;
    if (db.isTransaction) return roomAgain();
    look();
    for (const other of [...linked]) freed(other);
  });
  const forgetting = [devices.onChange(review), limit.onRoom(roomAgain)];

  const port: Required<TransferPort> = {
    async offer(to, size, chat) {
      // He keeps this chat on this computer, so the other one does not know it.
      if (chats.there(chat, to.machine) === null) return false;
      const said = await talk.size(to.machine, chat, size);
      return said.ok || said.code === "limit" && "limit";
    },
    ready: (to, id) => opened && !closed &&
      // One that is there already and got a new yes takes no new place.
      (id !== undefined && store.get({ machine: machine(), id }) !== null || store.live().filter(row => row.out && row.other === to.machine).length < most.outgoing) && linkedNow(to.machine) && devices.keyOf(to.machine) !== null && !connecting.has(to.machine) && talk.busy(to.machine) < most.running &&
      // One that the limit of this computer keeps back takes no turn, so one that was counted passes it.
      !store.live().some(row => row.out && row.other === to.machine && !row.opened && !(row.reason === "limit_here" && ways().limited(key(row)))),
    make({ id, from, to, files, rows, left, print, asked, root }) {
      const now = clock(), line = { machine: machine(), id };
      // Named files lie anywhere, and the list has them in its own order.
      const all = rows.filter(row => row.kind === "file").map((row, at) => ({ parts: row.parts, file: files[at]! })).sort(byParts), sent = sentRows(rows);
      const lists = { rows: sent, left, files: all.map(({ file }) => file) }, old = store.get(line);
      // The new yes for one that stood still. It is the same transfer, because the desk compared its fingerprint.
      if (old) {
        if (old.over !== null || !old.asking || old.print !== print) throw new Error("This transfer is another one");
        store.setLists(line, lists);
        store.set(line, { asking: false, offered: { ...old.offered, asked: true }, state: "paused", queued: now, moved: now, tries: 0, waits: 0, nextTry: 0 });
      } else {
        const peerKey = devices.keyOf(to.machine), bytes = sent.reduce((sum, row) => row.kind === "file" ? sum + row.bytes : sum, 0);
        const writer = chats.there(from, to.machine), reader = chats.there(to.session, to.machine);
        if (peerKey === null || writer === null || reader === null) throw new Error("This computer is not there");
        const first = root === null ? sent[0]!.parts[0]! : root.split(/[\\/]/).filter(Boolean).at(-1)!;
        store.add({ ...line, ...blank(now), out: true, other: to.machine, key: peerKey, from, to: to.session, root, print, state: "offered",
          offered: { id, from: writer, to: reader, kind: root !== null ? "folder" : files.length === 1 ? "file" : "files", first, files: files.length, bytes, rows: sent.length, digest: listDigest(sent), left: left.length, asked } }, lists);
      }
      queueMicrotask(look);
    },
    going: () => store.live().filter(row => row.out).map(({ id }) => id),
    chats: () => store.live().map(row => ({ ...key(row), chats: [row.from, row.to] }))
  };

  return {
    port, review, talk, unnamed,
    // For the start of the service. What came whole gets its name, and no row says that it runs. Until it is done no other computer counts here.
    async open(): Promise<void> {
      await received.clean().catch(() => {});
      if (!isOpen()) return;
      opened = true;
      for (const other of limit.stoppedHere()) unsure(other);
      for (const row of store.live()) tasks.batch(tx => {
        if (row.state === "running") { store.set(row, { state: "paused" }); ways().move(key(row), "paused", tx.now); }
        const files = row.out ? row.there : doneIn(row);
        store.set(row, { nextTry: 0, tries: 0, doneFiles: files, doneBytes: bytesOf(row, files) });
      });
      for (const part of received.parts()) if (part.state !== "here") {
        const row = store.get({ machine: part.machine, id: part.transfer });
        // Without a row it was made just before a crash, and nobody goes on with it. One with files that came whole is never removed for that.
        if (row ? row.over !== null : part.state === "open" || part.files === 0) void drop({ part: part.id, state: row?.state ?? "failed" });
      }
      // The page showed them as they were stored before.
      changed();
      review();
    },
    // The operator ends one, in the step of his action. after(): what follows once it is stored.
    cancel: {
      check(from: string, id: string): Denied | null {
        const row = store.get({ machine: from, id });
        if (!row || row.over !== null) return deny("unknown_target", "This transfer is over or is not known here.");
        if (row.asking) return deny("held", "This transfer waits for your answer under Approvals. Refuse it there.");
        // Here it can be deleted as long as it has no name. One that went out ends without an answer about how it ended.
        return row.checking && !row.out ? deny("held", `All files are there already, and the transfer is being completed. ${!working.has(nameOf(row)) ? "To end it, delete it under the received folder." : "It cannot be cancelled any more."}`) : null;
      },
      // Whether it goes out and everything of it was sent. Then only the other computer knows whether the files have their name there.
      isSent(from: string, id: string): boolean { const row = store.get({ machine: from, id }); return !!row?.out && row.checking; },
      run(from: string, id: string, now: number): Denied | null {
        const denied = this.check(from, id);
        if (!denied) finish(store.get({ machine: from, id })!, this.isSent(from, id) ? "outcome_unknown" : "cancelled", { reason: "stopped" }, now);
        return denied;
      },
      after(from: string, id: string) { const row = store.get({ machine: from, id }); if (row?.over != null) after(row); }
    },
    // For the view. It reads no disk.
    view(): TransferProgress[] {
      const now = clock();
      return [...store.live(), ...store.since(now - most.shown, most.mostShown)].map(row => {
        // Of one that is over everything is stored, also while its work still ends.
        const mine = row.over === null ? working.get(nameOf(row)) : undefined, done = doneOf(row, mine), whole = row.state === "arrived";
        return {
          machine: row.machine, id: row.id, direction: row.out ? "out" : "in", from: { chat: row.from, machine: row.machine }, to: { chat: row.to, machine: row.out ? row.other : machine() },
          kind: row.offered.kind, name: shownPath(row.offered.first), state: row.state, files: { done: whole ? row.offered.files : done.files, all: row.offered.files },
          bytes: { done: whole ? row.offered.bytes : done.bytes, all: row.offered.bytes }, carried: row.carried + (mine?.bytes ?? 0), offeredAt: row.offeredAt, movedAt: row.over ?? row.moved,
          nextTry: row.state === "paused" && row.nextTry ? row.nextTry : null, reason: row.reason, space: row.space, saidBy: row.saidBy,
          ...row.out && !row.opened && row.over === null && { endsAt: row.made + most.start }, ...row.out && row.state === "paused" && row.nextTry === null && { needsLink: true as const }
        };
      });
    },
    async close() {
      closed = true;
      for (const stop of forgetting) stop();
      if (timer !== undefined) timers?.clear(timer);
      if (retry !== undefined) timers?.clear(retry);
      clearTimeout(telling);
      talk.close();
      const all = [...working.values()];
      for (const mine of all) mine.stop.abort();
      // Every child process is ended, also those that clean or test the received folder and that no work here waits for. That takes a moment. Even
      // one that is ended can stay for as long as the system holds it, and the stop goes on without it after a while.
      let late: NodeJS.Timeout | undefined;
      await Promise.race([Promise.all([...all.map(mine => mine.over), received.close(), disk.close?.()]), new Promise(done => { late = setTimeout(done, most.stop); })]);
      clearTimeout(late);
    }
  };
}
export type RunningTransfers = ReturnType<typeof createRunning>;
