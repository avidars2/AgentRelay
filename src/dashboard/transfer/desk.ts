// Approved folders and the question to the operator (AR7, slice 2). It takes the wish of a
// chat, looks at what the disk shows, and decides: refuse, ask the operator, or let it go.
// Nothing is sent here. TransferPort stands for the other computer and for the transfer itself.
//
// Each decision is made twice: once before the work with the disk, which takes time, and
// again in the database step that acts on it. Before the operator said yes no outside file
// is opened, and the other computer hears only how much would come.
import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, join, win32 } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { ApprovedFolder, DenialCode, FolderLook, FolderUsers, PastName, Role, Tier, TransferQuestion } from "../../../dashboard/src/contracts.js";
import {
  askLimits, askRefusals, endedTransfer, shownPath, transferNotices, type AddBar, type AskRefusalCode, type AskState, type LeftOut, type TransferAsk, type TransferNotice,
  noRoomWords, transferLimitWords, type TransferKind, type TransferRefusal, type TransferSize
} from "../../../dashboard/src/shared/transfer.js";
import type { TaskService } from "../../task-service.js";
import { redact } from "../messages/redact.js";
import { askShape, holdsGit, listDigest, refusal, sentRows, transferPrint, type DecidedFile, type Seen, type SeenRow } from "./contract.js";
import { namedRows, standing, type Standing } from "./decide.js";
import { lends, openFolders, type Chat, type FolderEntry } from "./folders.js";
import { createGate, tooFast } from "./gate.js";
import { openTransferLimit, type TransferLimits } from "./limit.js";
import type { News } from "./news.js";
import { broad, isGit, touches, type Places } from "./places.js";
import { recordPages } from "./pages.js";
import type { Reader as Disk } from "./reader.js";
import { openRecord, type AllowedBy, type ChatLine, type TransferKey } from "./record.js";
import { openRequests, questionBytes, shownQuestion, type AskedAs, type Place, type Reader, type RequestFacts, type StoredRequest } from "./requests.js";
import { inName } from "./secrets.js";

// What the sessions and rules say now. Asked each time and never kept.
export type People = {
  // The working session of a chat that joined on this computer, or null: it has none that
  // runs, it is a guest, or it is a chat of another computer (M23).
  chat(session: string): Chat | null;
  // Why it cannot take part now. other: its usage is used up, or its machine is not trusted.
  held(session: string): "paused" | "frozen" | "other" | null;
  // A chat with a running working session on another computer of the operator, both marks being there.
  reader(session: string): (Reader & Chat) | null;
  holder(role: Role): string | null;
  // Whether the operator keeps this chat on this computer, so that nothing of it goes to another one.
  isKept?(session: string): boolean;
  // The strictest of both tiers and the role communication limit. Null without such a limit.
  limit(from: string, to: string): Tier | null;
};
// All that slice 4 gets. It has everything that was decided, and nothing in it is a wish.
export type DecidedTransfer = { id: string; from: string; to: Reader; files: DecidedFile[]; rows: SeenRow[]; left: LeftOut[]; git: boolean; print: string; under: Tier;
  // asked: the operator said yes to exactly this. root: the folder that is sent.
  asked: boolean; root: string | null };
export type TransferPort = {
  // Whether the other computer can take so much. This is all that it learns before the yes (M27).
  // chat: who asks, so that one does not use up the questions of all. limit: its limit of transfers in a row is reached.
  offer(to: Reader, size: TransferSize, chat: string): Promise<boolean | "limit">;
  // Whether this transfer to it can start now.
  ready(to: Reader, id?: string): boolean;
  // Runs in the database step that uses up the yes, so it writes to the database only.
  make(transfer: DecidedTransfer): void;
  // The numbers of those that were made and are not over.
  going?(): string[];
  // The chats of each one that was made or came in and is not over, by their working sessions here. Only for reading.
  chats?(): (TransferKey & { chats: string[] })[];
};
export type Refused = { ok: false; code: AskRefusalCode; words: string } | TransferRefusal;
// What a chat may read of a line. The calls of chats take it from here, so they need nothing of the record itself.
export type { ChatLine };
// over: only for a repeated opId, when the transfer that it made has ended.
export type Asked = { ok: true; id: string; state: Exclude<AskState, "looking"> } | Refused;
// The wish of a chat. what comes from the chat and is checked here.
export type Wish = { what: unknown; to: { kind: "agent"; id: string } | { kind: "role"; role: Role }; reason: string | null;
  // The number of the message that the chat acts on.
  message?: string | null;
  // The name that the chat gave to this wish. For a day a repeat with it makes no second transfer. The call of a chat always has one.
  opId?: string };
export type Denied = { code: DenialCode; words: string };

export type DeskOptions = {
  db: DatabaseSync; tasks: Pick<TaskService, "batch">; clock: () => number;
  // The number of this computer, as the other ones know it.
  machine: () => string;
  places: Places; disk: Pick<Disk, "look" | "list" | "survey">; people: People;
  port: TransferPort;
  // Hands a fixed text to the chat. False when it has to be tried again. Slice 7 fills it.
  tell?(session: string, id: string, words: string): boolean;
  // The same as a stored line for the chat, and that its transfer waits for the operator now. Absent: nothing is stored.
  news?: Pick<News, "add">;
  // The limit of transfers in a row. The messages of the operator start the same one again.
  limit?: TransferLimits;
  // Who wrote this message, when it was handed to this chat. Null: it never was.
  heard?(session: string, message: string): string | null;
  // The received folder. No approved folder may hold it or lie in it.
  received?(): string | null;
  // What these chats are called, also those that left the list. For the pages of the record.
  names?(ids: readonly string[]): PastName[];
  // Something that the page shows is another one now.
  changed(): void;
  timers?: { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };
};
const no = (code: AskRefusalCode): Refused => ({ ok: false, code, words: askRefusals[code] });
const deny = (code: DenialCode, words: string): Denied => ({ code, words });
const strictest = (one: Tier, other: Tier) => one < other ? one : other;
// A place as the disk showed it now, with what holds it.
type Found = { places: Place[]; print: string; size: TransferSize; modified: number | null; leftOut: number; left: LeftOut[]; git: boolean; rows: SeenRow[]; files: DecidedFile[]; used: FolderEntry[] };
const lookHolds = 600_000;
// How long a chat waits at least for the answer that not all of a group could be asked. A look that stops at the first missing file takes
// less than one after which the other computer is asked, and the chat could tell the two apart.
const groupTime = 3_000;
// How long after the beginning of such a look the chat gets no other one. How many looks and questions about a size it has left for this
// minute would tell it how far that one came. Longer than a minute by more than the other computer may take to answer.
const groupQuiet = 90_000;
// When the disk did not answer at a start. The yes holds for longer.
const diskAgain = 15_000;
// These say nothing about the place, only that nobody could look now.
const unseen = (code: string) => ["slow", "busy", "stopped", "failed"].includes(code);

export function createDesk({ db, tasks, clock, machine, places, disk, people, port, tell = () => true, news: chatNews, limit = openTransferLimit(db), heard = () => null, received, names, changed: announce, timers }: DeskOptions) {
  const { system } = places, folders = openFolders(db, system), requests = openRequests(db, system, covering), record = openRecord(db, machine), gate = createGate(clock);
  // Which record the page was told of last.
  let toldOf = record.version();
  const changed = () => { toldOf = record.version(); announce(); };
  function covering(session: string) {
    let mine: Map<string, FolderEntry> | null = null;
    return (folder: string, path: string) => {
      if (!mine) {
        const chat = people.chat(session);
        mine = new Map(chat ? folders.all().filter(entry => lends(entry, chat)).map(entry => [entry.id, entry]) : []);
      }
      const entry = mine.get(folder);
      return entry !== undefined && folders.has(entry, path);
    };
  }
  // What the last look at each approved folder showed. In memory, because only a new look counts.
  const looks = new Map<string, { state: NonNullable<ApprovedFolder["state"]>; at: number }>();
  let look: (FolderLook & { typed: string; mark: string }) | null = null;
  let timer: unknown, closed = false, swept = -Infinity;

  // Whether the stored path of an entry still leads to itself (M22). It is never followed. A refusal when nobody could look now.
  async function works(path: string): Promise<bigint | null | TransferRefusal> {
    const seen = await disk.look({ kind: "folder", path });
    if (closed || !db.isOpen) return refusal("stopped");
    const found = seen.ok ? seen.seen[0]! : null, itself = found?.real === path && !found.volume;
    for (const entry of folders.all()) if (entry.path === path) looks.set(entry.id, { state: itself ? "works" : found ? "moved" : "away", at: clock() });
    changed();
    return itself ? found!.print.device : !seen.ok && unseen(seen.code) ? refusal(seen.code) : null;
  }

  // What the disk shows of a request, and which approved folders of this chat cover it. It
  // opens no file. step: asked before each child process that is started for a chat.
  // kept: for each place, whether its secret check was on when it was asked for.
  async function examine(chat: Chat, what: TransferAsk, step: () => void, kept: readonly boolean[] = []): Promise<{ ok: true; found: Found } | TransferRefusal> {
    step();
    // A link in an approved folder that leads out gets one answer. What lies there is not looked at.
    const first = await disk.look(what, undefined, folders.all().filter(entry => lends(entry, chat)).map(entry => entry.path));
    if (!first.ok) {
      // It can be the approved folder itself that is a link now, and the page has to say so.
      if (first.code === "leads_out") for (const path of new Set((what.kind === "files" ? what.paths : [what.path]).flatMap(path => folders.around(chat, path)).map(entry => entry.path))) {
        step();
        await works(path);
      }
      return first;
    }
    const { seen } = first, near = seen.map(({ real }) => folders.around(chat, real)), device = new Map<string, bigint>();
    // Also one that holds what was typed only: it leads elsewhere now, and the page has to say so.
    const typed = seen.flatMap(({ given }) => folders.around(chat, given));
    for (const path of new Set([...near.flat(), ...typed].map(entry => entry.path))) {
      step();
      const drive = await works(path);
      // Without this look the folder would count as one that does not work, and a wish that waits would end.
      if (drive !== null && typeof drive === "object") return drive;
      if (drive !== null) device.set(path, drive);
    }
    const stands: Standing<{ real: string; device: bigint; entry: FolderEntry }>[] = seen.map((one, at) =>
      standing(one, near[at]!.flatMap(entry => device.has(entry.path) ? [{ real: entry.path, device: device.get(entry.path)!, entry }] : []), system));
    // The check is off only where each entry of this chat that holds the file has it off, also one that does not
    // work now. For a folder those in it count too. For a file outside it is on (M24).
    // It stays on where it was on at the question, so a yes gets no looser. For a file outside it always was.
    const secrets = seen.map((one, at) => "outside" in stands[at]! || kept[at] === true || checked(chat, one.real));
    let rows: SeenRow[], leftOut = 0, left: LeftOut[] = [];
    if (what.kind === "folder") {
      step();
      const listed = await disk.list(seen[0]!.real, secrets[0]!);
      if (!listed.ok) return listed;
      ({ rows, leftOut, left } = listed);
      // Another drive can have come to this place since the look.
      if (rows.some(row => row.kind === "file" && row.print.device !== seen[0]!.print.device)) return refusal("other_device");
    } else {
      const at = seen.findIndex((one, index) => secrets[index] && inName(basename(one.real)).length > 0);
      if (at >= 0) return refusal("secret", { names: [[basename(seen[at]!.real)]], secrets: inName(basename(seen[at]!.real)), ...what.kind === "files" && { at } });
      const named = namedRows(seen, system);
      if (!named.ok) return named;
      rows = named.rows;
    }
    // A sum above this is no longer exact, and the store would not give it back. Files that take no room on the disk reach it easily.
    if (rows.reduce((sum, row) => row.kind === "file" ? sum + row.print.size : sum, 0n) > Number.MAX_SAFE_INTEGER) return refusal("too_big");
    const milliseconds = (time: bigint) => Number(time / 1_000_000n);
    const all = rows.flatMap(row => row.kind === "file" ? [row] : []), bytes = Number(all.reduce((sum, { print }) => sum + print.size, 0n));
    // Two names of one file that are both named are no name elsewhere.
    const other = (one: Seen) => one.kind === "file" && one.names > new Set(seen.filter(({ print }) => print.file === one.print.file && print.device === one.print.device).map(({ real }) => real)).size;
    const inside = stands.map(stand => "inside" in stand ? stand.inside : null);
    return { ok: true, found: {
      rows, leftOut, left, git: what.kind === "folder" && holdsGit(rows), print: transferPrint(rows, left), size: { files: all.length, bytes }, used: [...new Map(inside.flatMap(list => list ?? []).map(({ entry }) => [entry.id, entry])).values()],
      modified: all.length ? all.reduce((last, { print }) => Math.max(last, milliseconds(print.modified)), -Infinity) : null,
      places: seen.map((one, at) => ({ given: one.given, real: one.real, file: String(one.print.file), outside: "outside" in stands[at]! ? (stands[at] as { outside: Place["outside"] }).outside : null,
        bytes: one.kind === "folder" ? bytes : Number(one.print.size), modified: milliseconds(one.print.modified), secrets: secrets[at]!, ...other(one) && { otherName: true as const } })),
      files: what.kind === "folder" ? all.map(({ parts, print }) => ({ real: join(seen[0]!.real, ...parts), print, within: seen[0]!.real, secrets: secrets[0]!, ...parts.slice(0, -1).some(isGit) && { git: true as const } }))
        : seen.map((one, at) => ({ real: one.real, print: one.print, within: inside[at]?.[0]!.real ?? null, secrets: secrets[at]! }))
    } };
  }

  // Whether an entry of this chat with the check on holds a place or lies in it. Compared as loosely as a
  // disk could, because this only forbids: a folder whose name got another spelling keeps its check.
  const checked = (chat: Chat, path: string) => folders.all().some(entry => entry.secrets && lends(entry, chat) && touches(entry.path, path, system));

  // As they are stored with a question: a check that came on since the look counts too.
  const withChecks = (chat: Chat, named: readonly Place[]) => named.map(place => ({ ...place, secrets: place.secrets || checked(chat, place.real) }));

  // The folder that can be approved together with the yes (M28). A chat chooses the file, so it
  // is the real folder of the file and nothing above it.
  async function offerFolder(what: TransferAsk, found: Found, step: () => void): Promise<{ add: RequestFacts["add"]; noAdd: AddBar | null }> {
    const bar = (noAdd: AddBar) => ({ add: null, noAdd }), outside = found.places.filter(place => place.outside);
    if (!outside.length) return bar("tier");
    if (outside.some(place => place.outside !== "place")) return bar("reason");
    const parents = new Set(outside.map(({ real }) => what.kind === "folder" ? real : (system === "win32" ? win32.dirname : dirname)(real)));
    const [folder] = parents;
    if (parents.size !== 1) return bar("several");
    if (!storable(folder!)) return bar("name");
    if (broad(folder!, places, false)) return bar("wide");
    if (nearReceived(folder!)) return bar("received");
    step();
    const inIt = await disk.survey(folder!);
    if (!inIt.ok) return bar(inIt.code === "closed" ? "closed" : "unknown");
    if (inIt.real !== folder) return bar("unknown");
    if (inIt.volume) return bar("wide");
    return inIt.closed.length ? bar("closed") : inIt.whole ? { add: { path: folder!, files: inIt.files }, noAdd: null } : bar("unknown");
  }
  // What is shown has to be what is stored, and it has to fit on the page.
  const storable = (path: string) => shownPath(path) === path && path.length <= 1_024;

  // Whom the limit stopped, for the page. It is told after the step, because the view reads what is stored.
  let news = false;
  const stopped = (from: string, to: Reader, kind: TransferKind, at: number) => { news = limit.stop({ at, where: "here", machine: to.machine, from, to: to.session, kind }) || news; };

  // Whether the limit keeps a transfer from its first run. One that was counted goes on, also after a new yes.
  const limited = (key: TransferKey) => record.wasCounted(key) !== true && limit.isFull();
  // The same list for a transfer that has its line already. there: the other computer reached its limit.
  function stoppedNow(key: TransferKey, where: "here" | "there", at: number) {
    const line = record.one(key);
    if (line) limit.stop({ at, where, machine: line.from.machine === machine() ? line.to.machine : line.from.machine, from: line.from.chat, to: line.to.chat, kind: line.kind });
  }

  // Whether a request still stands under the rules of now. Null: it does. It needs no disk.
  function barred(row: StoredRequest): TransferNotice | null {
    const chat = people.chat(row.session), to = people.reader(row.to.session);
    if (!chat || !to || to.key !== row.to.key || to.machine !== row.to.machine) return "over";
    if (row.ends <= clock()) return "late";
    if (row.state === "allowed" && [row.session, row.to.session].some(session => people.held(session) === "paused")) return "over";
    if (people.limit(row.session, row.to.session) === null) return "rules";
    // A folder that was taken off the list, or is for others now.
    return row.places.some(place => !place.outside && !folders.around(chat, place.real).length) ? "rules" : null;
  }

  // Every step of a line but its start goes through here, those of running.ts too. One that ends and never ran counts for the limit now, in the
  // same database step. So a chat whose transfers fail before they run cannot go on without the operator. One that ran was counted by
  // run(), and an end is the last step of a line, so nothing counts twice. What he ended himself here does not count: his no and his cancel.
  function moveLine(key: TransferKey, state: Parameters<typeof record.move>[1], at: number, more: Parameters<typeof record.move>[3] = {}): boolean {
    const counts = endedTransfer.includes(state) && state !== "refused" && more.reason !== "refused" && more.reason !== "stopped" && record.wasCounted(key) === false;
    if (!record.move(key, state, at, more)) return false;
    if (counts) countEnd();
    return true;
  }
  let failing = false;
  // The end counts more than its place in the row, so an error here does not undo it. Only when the database gave up the whole step the error goes on.
  function countEnd() {
    try {
      limit.count();
      failing = false;
    } catch (error) {
      if (!db.isTransaction) throw error;
      // One line for the operator until it works again. Only the code of the error, because its words can name a file.
      const { code } = Object(error) as { code?: unknown };
      if (!failing) console.error(`AgentRelay could not count a transfer for the limit (${typeof code === "string" && /^\w{1,40}$/.test(code) ? code : "unknown"}).`);
      failing = true;
    }
  }

  // Each step of a request, together with its line in the record. A yes that is used up stays
  // "allowed" there until the transfer itself goes on.
  function move(row: StoredRequest, to: Parameters<typeof requests.move>[1] & { by?: AllowedBy }): boolean {
    if (!requests.move(row, to)) return false;
    // A tier fell to A, before it started or while it ran. No notice says so, and question() of running.ts comes through here too.
    if (to.state === "open" && row.state !== "open") chatNews?.add({ chat: row.session, machine: machine(), id: row.id, direction: "out", state: "asked", reason: null }, to.at);
    const state = to.state === "open" ? "asked" : to.state === "ended" ? "cancelled" : to.state, over = state === "refused" || state === "cancelled";
    if (to.state !== row.state && state !== "used" && state !== "clear")
      moveLine({ machine: machine(), id: row.id }, state, to.at, { ...to.by && { by: to.by }, ...over && to.notice && { reason: to.notice as Exclude<TransferNotice, "allowed"> } });
    return true;
  }
  // Ends what the rules or the time have ended, and keeps the strictest tier. It runs after each
  // commit, so a pause ends a yes also when the agent is resumed at once, and in the step that acts.
  function judge(now: number) {
    let moved = false, full: boolean | null = null;
    // An end counts, so the limit can be full after it.
    const end = (row: StoredRequest, notice: TransferNotice, under = row.under) => { moved = move(row, { state: "ended", at: now, notice, under }) || moved; full = null; };
    for (const row of requests.live()) {
      const notice = barred(row);
      if (notice) { end(row, notice); continue; }
      // What he refused does not go out by a wish that waited beside it.
      if (row.state === "clear" && requests.refused(row.session, row.places)) { end(row, "rules"); continue; }
      // One that needed no answer does not wait for the operator to let the chats go on.
      if (row.state === "clear" && (full ??= limit.isFull())) {
        stopped(row.session, row.to, row.kind, now);
        end(row, "own_limit");
        continue;
      }
      const under = strictest(row.under, people.limit(row.session, row.to.session)!);
      // A yes names exactly this transfer, so a lower tier takes nothing from it. What went
      // without a question asks now. Raising a tier answers nothing.
      const asks = row.state === "clear" && under === "A";
      if (under === row.under && !asks) continue;
      if (!asks) { moved = move(row, { state: row.state, at: now, under }) || moved; continue; }
      const stop = requests.silent(row.session) || requests.refused(row.session, row.places) || requests.full(row.session, now) || !fits(row);
      if (stop) { end(row, "rules", under); continue; }
      moved = move(row, { state: "open", at: now, under, ends: now + askLimits.waits, places: withChecks(people.chat(row.session)!, row.places) }) || moved;
    }
    return moved;
  }
  const questions = () => requests.live().filter(row => row.asked !== null && row.state !== "clear");
  // He sees each file that he says yes to, so nothing of a question is cut. One chat has a third of
  // the room, so it takes none from the others.
  function fits(row: StoredRequest, beside: readonly StoredRequest[] = questions()) {
    const all = [...beside, { ...row, asked: row.asked ?? 0 }];
    return row.places.length <= askLimits.shown && questionBytes(all) <= askLimits.questionBytes &&
      questionBytes(all.filter(one => one.session === row.session)) <= askLimits.chatBytes;
  }

  const tooLarge = (row: StoredRequest): Refused | null => fits(row) ? null : fits(row, []) ? { ...no("too_large"), words: noRoomWords } : no("too_large");

  // The line for a notice. The notice stays stored until this went well, and the same one makes no second line.
  const heardOf = (chat: string, id: string, notice: TransferNotice) => chatNews?.add({ chat, machine: machine(), id, direction: "out",
    ...notice === "allowed" ? { state: notice, reason: null } : { state: notice === "refused" || notice === "silenced" ? "refused" : "cancelled", reason: notice } }, clock()) ?? true;
  function follow() {
    if (closed || !db.isOpen) return;
    for (const { id, session, notice } of requests.notices()) {
      try { if (heardOf(session, id, notice) && tell(session, id, transferNotices[notice])) requests.told(id); } catch { /* It is told after the next change. */ }
    }
    if (timer !== undefined) timers!.clear(timer);
    timer = undefined;
    const rows = requests.live(), next = Math.min(...rows.map(row => Math.min(row.ends, later.get(row.id) ?? Infinity)));
    if (timers && next !== Infinity) timer = timers.set(() => { review(); if (later.size) goOn(); }, Math.max(0, next - clock()));
  }
  // After each commit on sessions, rules, machines and folders.
  function review() {
    if (closed || !db.isOpen || requests.empty) return;
    // Told in the middle of other work. What that stores has to be there first.
    if (db.isTransaction) return queueMicrotask(review);
    const now = clock(), due = now - swept >= 3_600_000;
    // Old rows go once an hour. Without them and without a waiting transfer nothing is written.
    const moved = (due || requests.live().length > 0) && tasks.batch(tx => { const any = judge(tx.now); if (due) requests.sweep(tx.now, port.going?.()); return any; });
    if (due) swept = now;
    follow();
    if (moved) { news = false; changed(); }
  }

  const starting = new Map<string, Promise<"started" | "waiting" | "over">>();
  // Those that only the disk kept back, and when each is tried again.
  const later = new Map<string, number>();
  // Those that goOn() asked for while a try was not over yet. That try can have judged before the change that goOn() was called for,
  // and nothing else may come after it.
  const again = new Set<string>();
  // Starts what may start: looks at the disk once more, and uses up the yes in the same step
  // that makes the transfer (M29). Call it again when the other computer comes back.
  function begin(id: string) {
    const known = starting.get(id);
    if (known) return known;
    const work = start(id).catch(() => "waiting" as const).then(end => {
      starting.delete(id);
      // Once, however often it was asked for, and only now, so there is never more than one try. It asks every rule again.
      if (again.delete(id) && end === "waiting" && !closed && (later.get(id) ?? 0) <= clock()) void begin(id);
      return end;
    });
    starting.set(id, work);
    return work;
  }
  const inFolder = ({ files }: Found, kind: TransferAsk["kind"]) => kind === "folder" ? files.map(({ real, print }) => ({ real, file: String(print.file) })) : [];
  // Everything that may start now. Call it when the other computer is there, a place is free, a freeze or a pause ended, or the limit has room again.
  function goOn() {
    if (closed || !db.isOpen || requests.empty) return;
    if (db.isTransaction) return queueMicrotask(goOn);
    const rows = requests.live(), now = clock();
    for (const id of later.keys()) if (!rows.some(row => row.id === id)) later.delete(id);
    for (const row of rows) if (isStarting(row) && (later.get(row.id) ?? 0) <= now) {
      if (starting.has(row.id)) { again.add(row.id); continue; }
      later.delete(row.id);
      void begin(row.id);
    }
  }
  const isStarting = (row: StoredRequest) => row.state === "allowed" || row.state === "clear";
  async function start(id: string, tries = 3): Promise<"started" | "waiting" | "over"> {
    review();
    const row = requests.get(id);
    if (!row || !isStarting(row)) return row?.state === "open" ? "waiting" : "over";
    const free = () => ![row.session, row.to.session].some(session => people.held(session)) && !limited({ machine: machine(), id }) && port.ready(row.to, id);
    if (!free()) return "waiting";
    const chat = people.chat(row.session)!, paths = row.places.map(place => place.real);
    const result = await examine(chat, row.kind === "files" ? { kind: "files", paths } : { kind: row.kind, path: paths[0]! }, () => {},
      row.places.map(place => place.secrets));
    // A place that did not answer in time, or no free child process, can be better later, while the yes holds.
    if (!result.ok && unseen(result.code)) return later.set(id, clock() + diskAgain), follow(), "waiting";
    const answer = tasks.batch(tx => {
      judge(tx.now);
      const now = requests.get(id);
      if (!now || !isStarting(now)) return now?.state === "open" ? "waiting" : "over";
      const end = (notice: TransferNotice) => { move(now, { state: "ended", at: tx.now, notice }); return "over" as const; };
      if (!result.ok) return end("changed");
      const { found } = result;
      if (found.print !== now.print || found.places.some((place, at) => place.real !== paths[at])) return end("changed");
      // An approved folder that stopped working. A yes for a place outside covers that place only.
      if (found.places.some((place, at) => place.outside && !now.places[at]!.outside)) return end("rules");
      // He refused one of its files by another name since then. judge() knows only the path of the folder. His yes to this folder stands.
      if (now.state === "clear" && requests.refused(now.session, now.places, inFolder(found, now.kind))) return end("rules");
      // The list changed while the disk was looked at, so another folder may cover it now, or another check.
      if (!free()) return "waiting";
      if (found.used.some(entry => folders.get(entry.id)?.version !== entry.version) || !sameList(chat, people.chat(now.session)!, found)) return "again";
      // It can have become a question meanwhile, with a check that was on.
      if (now.places.some((place, at) => place.secrets && !found.places[at]!.secrets)) return "again";
      // A check that came on since the question was on for these files, so it does not end the transfer later.
      if (!move(now, { state: "used", at: tx.now, places: withChecks(people.chat(now.session)!, now.places) })) return "over";
      // Names below a sent folder are written only now, so that a question that came to nothing leaves no long list.
      if (now.kind === "folder") record.list({ machine: machine(), id }, sentRows(found.rows), null, found.left);
      port.make({ id, from: now.session, to: now.to, files: found.files, rows: found.rows, left: found.left, git: found.git, print: found.print, under: now.under, asked: now.asked !== null, root: now.kind === "folder" ? paths[0]! : null });
      folders.touch(found.used.map(entry => entry.id), tx.now);
      return "started";
    });
    follow();
    changed();
    return answer !== "again" ? answer : tries > 1 ? start(id, tries - 1) : "waiting";
  }
  // Whether the switch of the secret check would come out the same with the list of now.
  const sameList = (then: Chat, now: Chat, { places: named }: Found) =>
    then.role === now.role && named.every(place => place.secrets || !checked(now, place.real));

  // Cut after the cleaning, because one hidden character becomes several, and never within its number.
  const shortReason = (reason: string) => {
    const all = [...shownPath(redact(reason).replace(/\s+/g, " "))];
    return all.length <= askLimits.reason ? all.join("") : all.slice(0, askLimits.reason - 1).join("").replace(/\\u?\{?[0-9a-f]*$/, "") + "…";
  };
  // Everything that the chat wrote, so that another wish with the same opId is seen. It is no print of a file.
  const wishPrint = ({ what, to, reason, message }: Wish) => createHash("sha256").update(JSON.stringify([what, to, reason, message ?? null])).digest("hex");
  // Wishes that are looked at now, by chat and opId.
  const going = new Map<string, { print: string; answer: Promise<Asked> }>();
  // Chats that were just told that not all of a group could be asked, and until when they get no other look. In memory, as the looks of a minute are.
  const quiet = new Map<string, number>();
  // How a request stands that was made before.
  function stateOf(row: StoredRequest): Exclude<AskState, "looking"> {
    if (row.state !== "used") return row.state === "open" ? "asked" : isStarting(row) ? "waiting" : "over";
    const line = record.one({ machine: machine(), id: row.id });
    return !line || endedTransfer.includes(line.state) ? "over" : "started";
  }
  // The wish of a chat. session comes from its proven connection. Whether the chat asked with this opId before is known before
  // anything else is judged, and before any look at the disk.
  async function ask(session: string, input: Wish): Promise<Asked> {
    const { opId } = input, what = askShape.safeParse(input.what);
    if (opId === undefined || !what.success || !people.chat(session)) return counted(session, input, null);
    const op = { id: opId, print: wishPrint({ ...input, what: what.data }) }, key = JSON.stringify([session, opId]), now = going.get(key);
    const before = now ? null : requests.byOp(session, opId), print = now?.print ?? before?.print;
    if (print !== undefined && print !== op.print) {
      record.refusedCall(session, clock());
      return no("op_conflict");
    }
    if (now) return now.answer;
    if (before) return { ok: true, id: before.row.id, state: stateOf(before.row) };
    const answer = counted(session, input, op).finally(() => { going.delete(key); });
    going.set(key, { print: op.print, answer });
    return answer;
  }
  async function counted(session: string, input: Wish, op: AskedAs | null): Promise<Asked> {
    let lined = false;
    const answer = await asking(session, input, op, () => { lined = true; });
    // A refused call has no line of its own, only a place in the count of its hour (M54).
    if (!answer.ok && !lined && !closed && db.isOpen) record.refusedCall(session, clock());
    if (!closed && (news || record.version() !== toldOf)) { news = false; changed(); }
    return answer;
  }
  async function asking(session: string, input: Wish, op: AskedAs | null, lined: () => void): Promise<Asked> {
    const what = askShape.safeParse(input.what), reason = input.reason?.trim() || null;
    if (!what.success || (reason?.length ?? 0) > askLimits.reason) return no("invalid");
    // The chat that holds a role is fixed now, also when the role moves before the answer.
    const id = input.to.kind === "agent" ? input.to.id : people.holder(input.to.role);
    const early = (): Refused | null => {
      if (!people.chat(session)) return no("session");
      if (people.held(session)) return no("held");
      if (id === null || !people.reader(id)) return no("receiver");
      if (people.limit(session, id) === null || people.isKept?.(session)) return no("route");
      if (people.held(id)) return no("held");
      if (!limit.isFull()) return null;
      stopped(session, people.reader(id)!, what.data.kind, clock());
      return { ...no("transfer_limit"), words: transferLimitWords(limit.most()) };
    };
    const stop = early();
    if (stop) return stop;
    // More places outside than this chat may still learn about, from the moment at which the look begins. The operator is asked about
    // all of them, or the chat hears one fixed answer whatever the cause was, and not before a fixed time. asked: he was, or is already.
    // giveBack: takes the counted places back. Null: nothing is counted yet.
    const looked: { group: { began: number; at: number } | null; asked: boolean; giveBack: (() => void) | null } = { group: null, asked: false, giveBack: null };
    const alone = async (): Promise<Asked> => {
      const { began, at } = looked.group!, left = groupTime - (performance.now() - began);
      for (const [chat, until] of quiet) if (until <= at) quiet.delete(chat);
      quiet.set(session, at + groupQuiet);
      if (left > 0) await new Promise<void>(done => { setTimeout(done, left).unref(); });
      return no("too_many_asked");
    };
    const work = async (step: () => void): Promise<Asked> => {
      review();
      const chat = people.chat(session)!, { key, machine: there } = people.reader(id!)!, to = { session: id!, key, machine: there };
      const paths = what.data.kind === "files" ? what.data.paths : [what.data.path];
      // How many of the places are outside by the text of the call.
      const strays = paths.filter(path => !folders.around(chat, path).length).length;
      // The question that is there already. It gets this opId too, or a repeat after the operator answered would be a second transfer.
      const joined = (old: StoredRequest): Asked => op && !requests.addOp(old, op) ? no("busy") : { ok: true, id: old.id, state: old.state === "allowed" ? "waiting" : "asked" };
      // Whether the paths alone, as the chat wrote them, need more room than a question has. Known here, it tells nothing about them.
      const tooLong = () => tooLarge({ id: randomUUID(), session, version: 1, state: "open", under: "B", asked: 0, ends: 0, to, role: chat.role, kind: what.data.kind, print: "", files: 0, bytes: 0, modified: null, leftOut: 0,
        reason: null, add: null, noAdd: null, places: paths.map(path => ({ given: path, real: path, file: "", outside: null, bytes: 0, modified: 0, secrets: true })) });
      // Before the disk is asked. What the disk shows of a place outside is told only to a chat that may still
      // ask about it, so one that may not gets the same answer whatever lies there.
      // linked: a link in an approved folder leads out. Then it is a place outside too, which the text did not show.
      const usual = (linked: boolean): Asked | null => {
        const now = clock(), full = requests.full(session, now);
        const bar = requests.silent(session) ? no("silenced") : requests.refusedText(session, paths) ? no("refused_before") : (linked ? null : tooLong())
          ?? (full ? no(full) : !linked && strays > 0 && requests.outsideLeft(session, now) === 0 ? no("too_many_asked")
          : requests.tooMany(session, now) ? no("too_many_transfers") : null);
        // The same wish once more is the same question, also when no new one may be asked.
        const known = bar && questions().find(old => old.session === session && old.to.session === id && old.to.key === key && old.kind === what.data.kind &&
          old.places.length === paths.length && old.places.every((place, at) => place.given === paths[at]));
        return known ? joined(known) : bar;
      };
      const before = strays || people.limit(session, id!) === "A" ? usual(false)
        : requests.cleared(session) >= askLimits.cleared ? no("too_many_open") : requests.tooMany(session, clock()) ? no("too_many_transfers") : null;
      if (before) return before;
      if ((quiet.get(session) ?? 0) > clock()) return no("busy");
      // Whatever comes of the look tells the chat something about the places outside, so they count from its beginning.
      // Only a question to the operator gives them back.
      const counting = () => {
        // Only the first look of a group counts for the minute, so all groups cost the same.
        if (looked.group !== null) return;
        step();
        if (!strays || looked.giveBack) return;
        const now = clock(), left = requests.outsideLeft(session, now);
        try { looked.giveBack = requests.lookOutside(session, now, Math.min(strays, left)); } catch { throw tooFast; }
        if (strays > left) looked.group = { began: performance.now(), at: now };
      };
      const result = await examine(chat, what.data, counting);
      // One that may not ask gets its usual answer here too.
      const instead = !result.ok && result.code === "leads_out" ? usual(true) : null;
      if (instead) return instead;
      // The code and the fixed words, and which of its own paths it is. No name: the chat may not know what lies there. With a
      // place outside among them not even which one, because that tells of all places before it too.
      if (!result.ok) return { ok: false, code: result.code, words: result.words, ...!strays && result.at !== undefined && { at: result.at } };
      const { found } = result, { places: named, print, size, modified, leftOut, left, git } = found, marks = { ...left.length && { notSent: left.length }, ...git && { git } };
      const sender = input.message ? heard(session, input.message) : null;
      const facts = { askedBy: sender === null ? null : { message: input.message!, sender }, to, role: chat.role, kind: what.data.kind, places: named, print, ...size, modified, leftOut, ...marks, reason: reason && shortReason(reason) };
      const row = (more: Pick<StoredRequest, "state" | "under" | "asked" | "ends"> & Pick<RequestFacts, "add" | "noAdd">): StoredRequest =>
        ({ ...facts, ...more, id: randomUUID(), session, version: 1 });
      const outside = named.some(place => place.outside);
      const asks = () => outside || people.limit(session, id!) === "A";
      const twin = () => questions().find(old => old.session === session && old.to.session === id && old.to.key === key && old.print === print &&
        old.places.length === named.length && old.places.every((place, at) => place.real === named[at]!.real));
      const bars = (now: number): Refused | null => {
        if (asks() && requests.silent(session)) return no("silenced");
        // Also where nobody would be asked: a refusal is not undone by a higher tier, or by a folder that was approved before it.
        // In a folder also by another name of the file.
        if (requests.refused(session, named, inFolder(found, what.data.kind))) return no("refused_before");
        const many = requests.tooMany(session, now) ? no("too_many_transfers") : null;
        if (!asks()) return requests.cleared(session) >= askLimits.cleared ? no("too_many_open") : many;
        if (named.length > askLimits.shown) return no("too_large");
        const full = requests.full(session, now);
        return full ? no(full) : many;
      };
      const same = twin();
      if (same) {
        // By the same paths it learns nothing that the question did not tell. By others it does, and the operator is not asked again.
        const exact = same.places.every((place, at) => place.given === paths[at]);
        if (looked.group !== null && !exact) return no("too_many_asked");
        const answer = joined(same);
        if (answer.ok && exact) { looked.asked = true; looked.giveBack?.(); }
        return answer;
      }
      // They lead into approved folders, so nobody would be asked.
      if (looked.group !== null && !asks()) return no("too_many_asked");
      const bar = bars(clock());
      if (bar) return bar;
      const offered = asks() ? await offerFolder(what.data, found, counting) : { add: null, noAdd: "tier" as const };
      // The look took its time. Nothing goes to the other computer for a chat that may not send now.
      const gone = early() ?? (people.reader(id!)!.key === key ? null : no("busy"));
      if (gone) return gone;
      const room = await port.offer(to, size, session).catch(() => false);
      if (room === "limit") {
        news = limit.stop({ at: clock(), where: "there", machine: there, from: session, to: id!, kind: what.data.kind }) || news;
        return no("transfer_limit_there");
      }
      if (!room) return no("unavailable");
      const made = tasks.batch((tx): Asked => {
        const late = early() ?? bars(tx.now), now = people.chat(session), reader = people.reader(id!);
        if (late) return late;
        if (now!.role !== chat.role || reader!.key !== key) return no("busy");
        const under = people.limit(session, id!)!, question = asks();
        const next = { ...row({ ...offered, under, state: question ? "open" : "clear", asked: question ? tx.now : null, ends: tx.now + askLimits.waits }), places: withChecks(now!, named) };
        const large = question ? tooLarge(next) : null;
        if (large) return large;
        requests.add(next, tx.now, op);
        if (question) looked.giveBack?.();
        const rows = sentRows(found.rows), line = { machine: machine(), id: next.id };
        record.add({ ...line, from: session, to: { chat: to.session, machine: to.machine }, kind: next.kind, state: question ? "asked" : "allowed", by: question ? null : "folder",
          path: next.kind === "files" ? null : named[0]!.real, ...size, digest: listDigest(rows), words: next.reason, ...marks }, tx.now);
        // Named files have different names, so each name leads to its path.
        if (next.kind !== "folder") {
          const real = new Map(found.rows.map((row, at) => [row.parts[0], named[at]!.real]));
          record.list(line, rows, rows.map(row => real.get(row.parts[0])!));
        }
        return { ok: true, id: next.id, state: question ? "asked" : "waiting" };
      });
      if (!made.ok) return made;
      lined();
      review();
      if (made.state === "asked") { looked.asked = true; changed(); return made; }
      const begun = await begin(made.id);
      return begun === "over" ? refusal("changed") : { ...made, state: begun };
    };
    try {
      return await gate(session, async step => {
        let answer: Asked | null = null;
        try { answer = await work(step); } catch (error) { if (looked.group === null) throw error; }
        // Within the gate, so another call of this chat cannot tell earlier that the look is over.
        return answer && (looked.group === null || looked.asked) ? answer : alone();
      });
    } catch (error) {
      if (error === tooFast) return no("busy");
      throw error;
    }
  }

  // After he added a folder or changed for whom it is: it lifts what he refused in it before, for each chat that
  // did not have this folder until now. A folder that a chat had at the refusal lifts nothing, because
  // he said no with it in place. was: the entry before the change.
  function approved(id: string, was: FolderEntry | null) {
    const entry = folders.get(id)!, same = [...folders.all().filter(other => other.id !== id && other.path === entry.path), ...was ? [was] : []];
    // For each chat once: null when the folder is not for it, or else the entries with this path that it had.
    const chats = new Map<string, FolderEntry[] | null>();
    for (const { request, session, place, was: { real }, by } of requests.allRefused()) {
      if (!chats.has(session)) {
        const chat = people.chat(session);
        chats.set(session, chat && lends(entry, chat) ? same.filter(other => lends(other, chat)) : null);
      }
      const had = chats.get(session)!;
      if (!had) { if (by.includes(id)) requests.unlift(request, place, id); continue; }
      if ((!had.length || had.some(other => by.includes(other.id))) && folders.has(entry, real)) requests.lift(request, place, id);
    }
  }
  const usersBar = (users: FolderUsers): Denied | null => users.kind === "every" || users.agents.every(id => people.chat(id)) ? null
    : deny("unknown_target", "Choose only chats that joined on this computer and have a running working session.");
  const gone = deny("unknown_target", "This folder is not in the list of approved folders any more.");
  const stale = deny("stale", "This approved folder changed after you opened it. Look at it and decide again.");
  const seenEntry = (id: string, version: number) => { const entry = folders.get(id); return !entry ? gone : entry.version !== version ? stale : entry; };
  // What arrives could be sent on without the operator.
  function nearReceived(path: string): Denied | null {
    const place = received?.() ?? null;
    return place === null || !touches(path, place, system) ? null : deny("conflict", "This folder is the received folder, or lies in it or around it. What arrives there could then be sent on without you. " +
      "Approve a folder beside it, or choose another received folder first.");
  }
  const words = (found: TransferRefusal) => deny("unavailable", found.words);
  const elsewhere = deny("stale", "This path leads to another place than the one that you saw. Look at it again.");
  const replaced = deny("stale", "Another folder is at this path now than the one that you saw. Look at it again.");
  const unseenName = deny("invalid", "The real path of this folder is too long, or has characters that cannot be seen or that look like a slash. Rename the folder first.");

  // For the actions of the page alone (M31). What looks at the disk runs before the commit, and
  // the rest runs in it. An answer that is a Denied changed nothing.
  const actions = {
    async look(path: string): Promise<Denied | (() => void)> {
      const found = await disk.survey(path);
      if (!found.ok) return words(found);
      const bar = storable(found.real) ? nearReceived(found.real) : unseenName;
      if (bar) return bar;
      return () => {
        look = { id: randomUUID(), typed: path, mark: found.mark, given: shownPath(path), path: found.real, files: found.files, bytes: Number(found.bytes), whole: found.whole,
          closed: found.closed.map(parts => shownPath(parts.join(system === "win32" ? "\\" : "/"))).map(name => name.slice(0, 512)), moreClosed: found.moreClosed, at: clock() };
      };
    },
    // The second step. What was typed has to lead to the shown place still.
    async beforeAdd(lookId: string, path: string): Promise<Denied | null> {
      if (!look || look.id !== lookId || clock() - look.at > lookHolds) return deny("stale", "This look at the folder is too old. Look at the folder again.");
      if (look.path !== path) return elsewhere;
      const found = await disk.look({ kind: "folder", path: look.typed });
      if (!found.ok) return words(found);
      const [{ real, volume, print }] = found.seen as [Seen];
      return real !== path || volume ? elsewhere : `${print.device}:${print.file}` !== look?.mark ? replaced : null;
    },
    add(lookId: string, path: string, users: FolderUsers, now: number): Denied | string {
      if (look?.id !== lookId || look.path !== path) return elsewhere;
      const done = usersBar(users) ?? added(path, users, now);
      return done === knownOff ? known : done;
    },
    setUsers(id: string, version: number, users: FolderUsers, now: number): Denied | null {
      const entry = seenEntry(id, version);
      if ("words" in entry) return entry;
      const bar = usersBar(users) ?? (folders.setUsers(id, users, now) ? null : full);
      if (!bar) approved(id, entry);
      return bar;
    },
    setSecrets(id: string, version: number, on: boolean, now: number): Denied | null {
      const entry = seenEntry(id, version);
      if ("words" in entry && !(on && entry === stale)) return entry;
      folders.setSecrets(id, on, now);
      return null;
    },
    // Looks at one approved folder again.
    async check(id: string): Promise<Denied | null> {
      const entry = folders.get(id);
      if (!entry) return gone;
      await works(entry.path);
      return null;
    },
    remove: (id: string): Denied | null => { looks.delete(id); return folders.remove(id) ? null : gone; },
    async beforeAllow(id: string, add: string | null): Promise<Denied | null> {
      const row = requests.get(id);
      if (add === null || row?.state !== "open") return null;
      if (row.add?.path !== add) return elsewhere;
      const found = await disk.survey(add);
      if (!found.ok) return words(found);
      return found.real !== add || found.volume || broad(add, places, found.volume) ? elsewhere
        : found.closed.length || !found.whole ? deny("conflict", "This folder holds more than when you were asked. Allow only this transfer, or add the folder in the list.") : null;
    },
    // The yes. The folder is for the role that the chat had when it asked, with the check on (M28).
    allow(id: string, version: number, add: string | null, now: number): Denied | { from: string; role: Role } {
      judge(now);
      const row = requests.get(id);
      if (row?.state !== "open") return deny("unknown_target", "This question is not waiting any more.");
      if (row.version !== version) return deny("stale", "This question changed after you opened it. Look at it and decide again.");
      const chat = people.chat(row.session)!, held = [row.session, row.to.session].map(session => people.held(session)).find(Boolean);
      if (held) return held === "frozen" ? deny("frozen", "Everything is frozen. Resume before you allow a transfer.") : deny("held", "One of these agents is paused, has used up its usage or is on a machine that is not trusted now.");
      // It would run out unused. One that ran before goes on, so the limit says nothing about it.
      if (limited({ machine: machine(), id })) return deny("capacity", "The limit of transfers in a row is reached. Let them go on first.");
      if (add !== null) {
        if (row.add?.path !== add) return elsewhere;
        if (chat.role !== row.role) return deny("stale", "The role of this chat changed after it asked. Allow only this transfer, or add the folder in the list.");
        const entry = added(add, { kind: "named", roles: [row.role], agents: [] }, now);
        // It can be on the list already and not have worked when the chat asked. With its check
        // off this yes would say something about the check that is not true.
        if (typeof entry !== "string" && entry !== known) return entry;
      }
      move(row, { state: "allowed", at: now, ends: now + askLimits.holds, notice: "allowed", by: add === null ? "once" : "added" });
      return { from: row.session, role: row.role };
    },
    // Also takes back a yes that nothing has started on.
    refuse(id: string, silence: boolean, now: number): Denied | { from: string } {
      const row = requests.get(id);
      if (row?.state !== "open" && row?.state !== "allowed") return deny("unknown_target", "This question is not waiting any more.");
      move(row, { state: "refused", at: now, notice: silence ? "silenced" : "refused" });
      if (silence) {
        requests.silence(row.session);
        // A yes that he gave to another transfer of this chat stands.
        for (const other of questions()) if (other.session === row.session && other.state === "open") move(other, { state: "refused", at: now, notice: "silenced" });
      }
      return { from: row.session };
    },
    // The record is his to clear, at the machine only (M55).
    clearRecord: (now: number) => record.clear(now),
    review, begin
  };
  const full = deny("capacity", "The list of approved folders is full. Remove one first.");
  const known = deny("conflict", "This folder is in the list for the same users already.");
  const knownOff = deny("conflict", "This folder is in the list for this role already, with its secret check off. Allow only this transfer, or look at that entry first.");
  function added(path: string, users: FolderUsers, now: number): Denied | string {
    // Again in this step, because another received folder can be chosen after the look.
    const bar = nearReceived(path);
    if (bar) return bar;
    const id = folders.add(path, users, now);
    if (id === "known") return known;
    if (id === "known_unchecked") return knownOff;
    if (id === "full") return full;
    looks.set(id, { state: "works", at: now });
    look = null;
    approved(id, null);
    return id;
  }

  // A transfer begins to run or goes on, in the step of whoever moves it. Only the first time counts, in the
  // same step as its line. One that ends without it is counted by moveLine(). limit: it may not begin. unknown: there is no such line, or it cannot run now.
  function run(key: TransferKey, now: number): "running" | "limit" | "unknown" {
    const before = record.wasCounted(key);
    if (before === null || !record.mayMove(key, "running")) return "unknown";
    if (limited(key)) return stoppedNow(key, "here", now), "limit";
    if (!record.move(key, "running", now)) return "unknown";
    if (!before) limit.count();
    return "running";
  }

  // What a chat may know of its own transfers, newest first. null for one that is unknown and for one of others, so the two are
  // the same. The lines of this computer go first, because another computer chooses the ids of its own ones.
  const ofChat = {
    list: (session: string): ChatLine[] => people.chat(session) ? record.lastOfChat(session) : [],
    one: (session: string, id: string): ChatLine | null => !people.chat(session) ? null
      : record.ofChat(session, { machine: machine(), id }, 0, 1)?.line ?? record.lastOfChat(session).find(line => line.id === id) ?? null
  };

  return {
    ask, begin, goOn, review, actions, run, ofChat,
    // Only for reading: the page of the machine gets lines, and a chat its own ones.
    record: { page: record.page, rows: record.rows, cleared: record.cleared, ofChat: record.ofChat, lastOfChat: record.lastOfChat },
    // For running.ts and nothing else: the lines of transfers that go on, and the rules at each piece.
    ways: {
      move: moveLine, add: record.add, list: record.list, claim: record.claim, fileDone: record.fileDone, run, limited, stopped: stoppedNow, refusedOffer: record.refusedOffer, saidAsked: record.saidAsked,
      // Whether a transfer that was started may still go, by the rules of now. It reads no disk. ask: it went without a
      // question, and the operator lowered a tier to A since. A yes names exactly this transfer, so nothing is asked then.
      leaves(id: string): "over" | "refused" | "rules" | "held" | "ask" | null {
        const row = requests.get(id);
        if (row?.state !== "used") return row?.state === "open" || row?.state === "allowed" ? "ask" : row?.state === "refused" ? "refused" : "over";
        const chat = people.chat(row.session), to = people.reader(row.to.session);
        if (!chat || !to || to.key !== row.to.key || to.machine !== row.to.machine) return "over";
        const tier = people.limit(row.session, row.to.session);
        // Files that go without the secret check stop when a folder of now asks for it.
        if (tier === null || row.places.some(place => !place.outside && !folders.around(chat, place.real).length || !place.secrets && checked(chat, place.real))) return "rules";
        if (row.asked === null && strictest(row.under, tier) === "A") return "ask";
        return [row.session, row.to.session].some(session => people.held(session)) ? "held" : null;
      },
      // The same transfer becomes a question, in the step that stops it. False when no question can be asked.
      ask(id: string, now: number): boolean {
        const row = requests.get(id), chat = row && people.chat(row.session);
        if (row?.state !== "used" || !chat || requests.silent(row.session) || requests.refused(row.session, row.places) || requests.full(row.session, now) || !fits(row)) return false;
        return move(row, { state: "open", at: now, under: "A", ends: now + askLimits.waits, places: withChecks(chat, row.places) });
      },
      // The transfer ended while it waited for a new yes. So nobody is asked any more, and a yes that is there starts nothing.
      over(id: string, now: number, notice: "over" | "late") {
        const row = requests.get(id);
        if (row?.state === "open" || row?.state === "allowed") requests.move(row, { state: "ended", at: now, notice });
      },
      // After the step of ask() or over(), so that the question ends in time and the chat hears of it.
      asked: follow
    },
    // For the two routes of the page at the machine, and for nothing else.
    pages: recordPages(record, names),
    // In how many transfers that are not over each chat takes part: as the one that asks and writes, and as the one that reads. As long
    // it stays on the list. The record is not asked, because it keeps lines of what is over.
    holding(): Map<string, number> {
      const all = new Map(requests.live().map(row => [`${machine()} ${row.id}`, [row.session, row.to.session]])), counts = new Map<string, number>();
      for (const row of port.chats?.() ?? []) all.set(`${row.machine} ${row.id}`, row.chats);
      for (const chats of all.values()) for (const id of new Set(chats)) counts.set(id, (counts.get(id) ?? 0) + 1);
      return counts;
    },
    // For the view, so the page knows when to read them again.
    recordVersion: record.version,
    // For the received folder: what a transfer that came whole is compared with.
    accepted: record.accepted,
    // For the view. It reads no disk.
    view: (): { approvedFolders: ApprovedFolder[]; folderLook: FolderLook | null; transferQuestions: TransferQuestion[] } => {
      const { typed: _, mark: __, ...shown } = look ?? { typed: "", mark: "" };
      return { approvedFolders: folders.all().map(entry => ({ ...entry, state: looks.get(entry.id)?.state ?? null, lookedAt: looks.get(entry.id)?.at ?? null })),
        folderLook: look ? shown as FolderLook : null, transferQuestions: questions().map(row => shownQuestion(row)) };
    },
    // At the start of the service: ends what ended meanwhile, and looks at each approved folder once.
    async open() {
      review();
      for (const path of new Set(folders.all().map(entry => entry.path))) if (!closed) await works(path);
    },
    close() { closed = true; if (timer !== undefined) timers!.clear(timer); timer = undefined; }
  };
}
export type Desk = ReturnType<typeof createDesk>;
export type TransferWays = Desk["ways"];
export type FolderControls = Desk["actions"];
