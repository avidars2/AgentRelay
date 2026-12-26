// The record of transfers (AR7, M52 to M55): what was asked, what came of it, and the lists of
// files. Only this file writes its tables. No frame, route or tool leads here. The one action
// of the page that reaches it clears it.
//
// It is a plain table in the store of the service. Any program of this user can change it, so
// it is a help for the operator and no proof. Nothing of it leaves the computer (M56).
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  endedTransfer, shownPath, type LeftOut, transferNotices, transferRefusals, transferStates, type NameParts, type TransferKind, type TransferNotice,
  type TransferRefusalCode, type TransferRow, type TransferState
} from "../../../dashboard/src/shared/transfer.js";
import { redact } from "../messages/redact.js";

// The sending service makes the id at random. Two computers can have the same one, also on
// purpose, so it means nothing without the machine that sends.
export type TransferKey = { machine: string; id: string };
export type Side = { chat: string; machine: string };
// folder: approved folders held all of it. once and added: the operator said yes, and with
// added he approved the folder too.
export type AllowedBy = "folder" | "once" | "added";
export type EndReason = Exclude<TransferNotice, "allowed"> | TransferRefusalCode;
export type NewLine = TransferKey & {
  from: string; to: Side; kind: TransferKind; state: "asked" | "allowed" | "offered"; by: AllowedBy | null;
  // Full path on this computer of the file or folder itself. Null for several files, where each row has its own.
  path: string | null;
  files: number; bytes: number;
  // Of the list of names and sizes. It stays when the list goes.
  digest: string;
  // What the chat wrote as its reason, cleaned.
  words: string | null;
  // How many entries are left out and named, and whether a repository goes along. Absent: none.
  notSent?: number; git?: true;
};
const hex = z.string().regex(/^[0-9a-f]{64}$/);
// What the other computer says came of it. Kept beside the line, and it moves no state.
const claimShape = z.strictObject({ state: z.enum(transferStates), files: z.int().nonnegative(), bytes: z.int().nonnegative(), digest: hex.nullable() });
export type Claim = z.infer<typeof claimShape>;

export type Line = TransferKey & {
  // The place in the record, for the next page.
  seq: number;
  // Where the numbers and the list come from. other_computer: they are its claim.
  factsFrom: "this_computer" | "other_computer";
  from: Side; to: Side; kind: TransferKind; by: AllowedBy | null; state: TransferState;
  // When it was first in each state, and when it came into this one.
  times: Partial<Record<TransferState, number>>; since: number;
  // When it was counted for the limit. Null: it never ran.
  counted: number | null;
  path: string | null; files: number; bytes: number; digest: string;
  // The rows of the list, and whether they are still here.
  rows: number; listKept: boolean;
  notSent?: number; git?: true;
  // What this computer saw arrive or be sent, with the digest of the contents.
  done: { files: number; bytes: number; digest: string | null } | null;
  reason: EndReason | null;
  wordsOfChat: string | null;
  claimOfOther: (Claim & { at: number }) | null;
};
export type LineRow = { n: number; kind: "file" | "folder"; name: NameParts; bytes: number; path: string | null; digest: string | null };
// For the chat itself: nothing on what allowed it, no digest in any state, because that of a short
// file lets others guess it, and the reason only for the one that wrote it. Until the transfer was offered, the
// chat may not know what lies at the path that it named, so it gets nothing that the disk showed.
export type ChatLine = Pick<Line, "machine" | "id" | "state" | "times" | "since" | "to" | "reason" | "wordsOfChat"> & Partial<
  Pick<Line, "factsFrom" | "from" | "kind" | "path" | "files" | "bytes" | "rows" | "listKept" | "notSent" | "git"> & {
    done: Omit<NonNullable<Line["done"]>, "digest"> | null; claimOfOther: Omit<NonNullable<Line["claimOfOther"]>, "digest"> | null }>;
export type ChatRow = Omit<LineRow, "digest">;

export const recordLimits = { lists: 200, rows: 200_000, page: 50, pageRows: 500 } as const;
// A chat gets only the first names of what was left out, because its answer has to stay below answerBytes. The line has the number of all.
export const chatLeft = { names: 20, bytes: 8_192 } as const;
// Refused calls of one chat are written at most once in this time. Many cost nothing else, so
// a chat in a loop would keep the service busy with the disk.
export const refusedEvery = 5_000;
const hour = 3_600_000;
const next: Record<TransferState, readonly TransferState[]> = {
  asked: ["allowed", "refused", "cancelled"],
  // Back to asked when a tier is lowered before it starts.
  allowed: ["asked", "offered", "refused", "cancelled", "failed"],
  offered: ["running", "refused", "cancelled", "failed"],
  running: ["paused", "checking", "cancelled", "failed"],
  paused: ["running", "cancelled", "failed"],
  // Only here nobody can tell after a crash whether it is complete there.
  checking: ["running", "arrived", "cancelled", "failed", "outcome_unknown"],
  arrived: [], refused: [], cancelled: [], failed: [], outcome_unknown: []
};
const wasOffered = ({ times }: Line) => times.offered !== undefined;
const ended = JSON.stringify(endedTransfer);
const isReason = (code: string): code is EndReason => code !== "allowed" && (Object.hasOwn(transferNotices, code) || Object.hasOwn(transferRefusals, code));

export function openRecord(db: DatabaseSync, here: () => string) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_transfer_record (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, machine TEXT NOT NULL, id TEXT NOT NULL,
    from_chat TEXT NOT NULL, to_chat TEXT NOT NULL, to_machine TEXT NOT NULL, kind TEXT NOT NULL, allowed_by TEXT,
    state TEXT NOT NULL, times TEXT NOT NULL, since INTEGER NOT NULL, counted INTEGER,
    path TEXT, files INTEGER NOT NULL, bytes INTEGER NOT NULL, digest TEXT NOT NULL, list_rows INTEGER NOT NULL DEFAULT 0, list_kept INTEGER NOT NULL DEFAULT 0,
    done_files INTEGER, done_bytes INTEGER, done_digest TEXT, reason TEXT, chat_words TEXT, other_claim TEXT, UNIQUE (machine, id)
  );
  CREATE INDEX IF NOT EXISTS dash_transfer_record_from ON dash_transfer_record (from_chat);
  CREATE INDEX IF NOT EXISTS dash_transfer_record_to ON dash_transfer_record (to_chat);
  CREATE INDEX IF NOT EXISTS dash_transfer_record_lists ON dash_transfer_record (seq) WHERE list_kept=1;
  CREATE INDEX IF NOT EXISTS dash_transfer_record_ran ON dash_transfer_record (counted) WHERE counted IS NOT NULL;
  CREATE TABLE IF NOT EXISTS dash_transfer_record_files (
    line INTEGER NOT NULL, n INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, bytes INTEGER NOT NULL, path TEXT, digest TEXT, PRIMARY KEY (line, n)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS dash_transfer_record_marks (line INTEGER PRIMARY KEY, not_sent INTEGER NOT NULL, git INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS dash_transfer_record_left (line INTEGER NOT NULL, n INTEGER NOT NULL, name TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY (line, n)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS dash_transfer_record_refused (
    who TEXT NOT NULL, what TEXT NOT NULL, hour INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (who, what, hour)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS dash_transfer_record_counted (at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS dash_transfer_record_cleared (at INTEGER NOT NULL, lines INTEGER NOT NULL)`);
  // An older version could store a sum that cannot be read back, and then nothing here worked any more. It counts as the largest one.
  db.exec(`UPDATE dash_transfer_record_files SET bytes=${Number.MAX_SAFE_INTEGER} WHERE bytes>${Number.MAX_SAFE_INTEGER} AND line IN (SELECT seq FROM dash_transfer_record WHERE bytes>${Number.MAX_SAFE_INTEGER});
    UPDATE dash_transfer_record SET bytes=${Number.MAX_SAFE_INTEGER} WHERE bytes>${Number.MAX_SAFE_INTEGER}`);
  const inStep = () => { if (!db.isTransaction) throw Error("Record write outside transaction"); };
  const find = ({ machine, id }: TransferKey) => db.prepare("SELECT * FROM dash_transfer_record WHERE machine=? AND id=?").get(machine, id);
  const number = (value: unknown) => value === null ? null : Number(value);
  const shown = (value: unknown) => value === null ? null : shownPath(String(value));
  const marksOf = (seq: unknown) => {
    const row = db.prepare("SELECT not_sent, git FROM dash_transfer_record_marks WHERE line=?").get(Number(seq));
    return { ...row?.not_sent && { notSent: Number(row.not_sent) }, ...row?.git && { git: true as const } };
  };
  // most: below 0 is all.
  const leftOf = (seq: number, most = -1): LeftOut[] => db.prepare("SELECT name, reason FROM dash_transfer_record_left WHERE line=? ORDER BY n LIMIT ?").all(seq, most)
    .map(row => ({ parts: (JSON.parse(String(row.name)) as NameParts).map(shownPath), reason: row.reason as LeftOut["reason"] }));
  function leftForChat(seq: number): LeftOut[] {
    let bytes = 0;
    // One that is too long is skipped, so it does not hide the others.
    return leftOf(seq, chatLeft.names).filter(one => {
      const size = Buffer.byteLength(JSON.stringify(one)) + 1, fits = bytes + size <= chatLeft.bytes;
      if (fits) bytes += size;
      return fits;
    });
  }
  const line = (row: Record<string, unknown>): Line => ({
    ...marksOf(row.seq),
    seq: Number(row.seq), machine: String(row.machine), id: String(row.id), factsFrom: row.machine === here() ? "this_computer" : "other_computer",
    from: { chat: String(row.from_chat), machine: String(row.machine) }, to: { chat: String(row.to_chat), machine: String(row.to_machine) },
    kind: row.kind as TransferKind, by: row.allowed_by as AllowedBy | null, state: row.state as TransferState,
    times: JSON.parse(String(row.times)) as Line["times"], since: Number(row.since), counted: number(row.counted),
    path: shown(row.path), files: Number(row.files), bytes: Number(row.bytes), digest: String(row.digest), rows: Number(row.list_rows), listKept: row.list_kept !== 0,
    done: row.done_files === null ? null : { files: Number(row.done_files), bytes: Number(row.done_bytes), digest: row.done_digest as string | null },
    reason: row.reason as EndReason | null, wordsOfChat: row.chat_words as string | null,
    claimOfOther: row.other_claim === null ? null : JSON.parse(String(row.other_claim)) as Line["claimOfOther"]
  });
  const sizeOf = (limit: number, most: number) => Math.min(most, Math.max(1, Math.trunc(limit) || 1));
  const listOf = (seq: number, from: number, limit: number): LineRow[] =>
    db.prepare("SELECT * FROM dash_transfer_record_files WHERE line=? AND n>=? ORDER BY n LIMIT ?").all(seq, from, sizeOf(limit, recordLimits.pageRows))
      .map(row => ({ n: Number(row.n), kind: row.kind as LineRow["kind"], name: (JSON.parse(String(row.name)) as NameParts).map(shownPath), bytes: Number(row.bytes),
        path: shown(row.path), digest: row.digest as string | null }));
  // A chat of this computer and nobody else. The other side has its own record, and a session
  // number of another computer proves nothing here.
  const mine = "((machine=:here AND from_chat=:chat) OR (to_machine=:here AND to_chat=:chat))";

  // Lists that wait or run stay longest, then those that ran, then questions that came to
  // nothing. So a chat that asks and asks pushes out no list of a real transfer. The names of what
  // was left out are rows like those of the files.
  function trim() {
    let lists = 0, rows = 0;
    for (const row of db.prepare(`SELECT seq, list_rows + (SELECT count(*) FROM dash_transfer_record_left WHERE line=seq) AS names FROM dash_transfer_record WHERE list_kept=1
      ORDER BY state IN (SELECT value FROM json_each(?)), counted IS NULL, seq DESC`).all(ended)) {
      rows += Number(row.names);
      if (++lists <= recordLimits.lists && rows <= recordLimits.rows) continue;
      for (const table of ["files", "left"]) db.prepare(`DELETE FROM dash_transfer_record_${table} WHERE line=?`).run(row.seq!);
      db.prepare("UPDATE dash_transfer_record SET list_kept=0 WHERE seq=?").run(row.seq!);
    }
  }
  const refusedOne = (who: string, what: "call" | "offer", at: number) => {
    db.prepare("INSERT INTO dash_transfer_record_refused VALUES (?,?,?,1) ON CONFLICT DO UPDATE SET count=count+1").run(who, what, Math.floor(at / hour));
  };
  // Refused calls that are not written yet, for each chat and hour. The end of the service forgets
  // them. What is lost is a few of a number that no limit reads.
  const waiting = new Map<string, { last: number; hours: Record<number, number> }>();
  const refusedIn = (who: string, what: "call" | "offer", at: number) =>
    (what === "call" ? waiting.get(who)?.hours[Math.floor(at / hour)] ?? 0 : 0) +
    Number(db.prepare("SELECT count FROM dash_transfer_record_refused WHERE who=? AND what=? AND hour=?").get(who, what, Math.floor(at / hour))?.count ?? 0);

  return {
    // False when this machine used the id before. Nothing is changed then.
    add({ machine, id, from, to, kind, state, by, path, files, bytes, digest, words, notSent = 0, git }: NewLine, at: number): boolean {
      inStep();
      if (machine === to.machine) throw Error("No transfer within one computer");
      if ((state === "allowed") !== (by !== null) || (state === "offered") === (machine === here())) throw Error("No start for a line of the record");
      const added = Number(db.prepare(`INSERT OR IGNORE INTO dash_transfer_record
        (machine,id,from_chat,to_chat,to_machine,kind,allowed_by,state,times,since,path,files,bytes,digest,chat_words) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(machine, id, from, to.chat, to.machine, kind, by, state, JSON.stringify({ [state]: at }), at, path, files, bytes, hex.parse(digest), words && redact(words)).changes) === 1;
      if (added && (notSent || git)) db.prepare("INSERT INTO dash_transfer_record_marks VALUES (?,?,?)").run(find({ machine, id })!.seq!, notSent, git ? 1 : 0);
      return added;
    },
    // False when there is no such line, or this state does not follow on the one it has. Only the
    // first time that it runs is counted, in this same write (B8).
    move(key: TransferKey, state: TransferState, at: number, more: { by?: AllowedBy; reason?: EndReason; done?: NonNullable<Line["done"]> } = {}): boolean {
      inStep();
      const row = find(key), was = row?.state as TransferState | undefined;
      if (!row || !next[was!].includes(state)) return false;
      if ((state === "allowed") !== (more.by !== undefined) || more.reason !== undefined && !isReason(more.reason)) throw Error("No step for a line of the record");
      const times = { [state]: at, ...JSON.parse(String(row.times)) as object }, { done } = more;
      db.prepare(`UPDATE dash_transfer_record SET state=?, times=?, since=?, allowed_by=CASE ? WHEN 'asked' THEN NULL ELSE coalesce(?,allowed_by) END,
        counted=CASE WHEN ?='running' THEN coalesce(counted,?) ELSE counted END, reason=?,
        done_files=coalesce(?,done_files), done_bytes=coalesce(?,done_bytes), done_digest=coalesce(?,done_digest) WHERE seq=?`)
        .run(state, JSON.stringify(times), at, state, more.by ?? null, state, at, more.reason ?? null,
          done?.files ?? null, done?.bytes ?? null, done?.digest == null ? null : hex.parse(done.digest), row.seq!);
      return true;
    },
    // The list as it was decided, in the order in which it is sent. paths: of named files, one for each row.
    // left: what is not sent. Its names stay as long as the list.
    list(key: TransferKey, rows: readonly TransferRow[], paths: readonly string[] | null = null, left: readonly LeftOut[] = []) {
      inStep();
      const row = find(key);
      if (!row) return;
      for (const table of ["files", "left"]) db.prepare(`DELETE FROM dash_transfer_record_${table} WHERE line=?`).run(row.seq!);
      const name = db.prepare("INSERT INTO dash_transfer_record_left VALUES (?,?,?,?)");
      left.forEach(({ parts, reason }, n) => name.run(row.seq!, n, JSON.stringify(parts), reason));
      const put = db.prepare("INSERT INTO dash_transfer_record_files VALUES (?,?,?,?,?,?,NULL)");
      rows.forEach((item, n) => put.run(row.seq!, n, item.kind, JSON.stringify(item.parts), item.kind === "file" ? item.bytes : 0, paths?.[n] ?? null));
      db.prepare("UPDATE dash_transfer_record SET list_rows=?, list_kept=1 WHERE seq=?").run(rows.length, row.seq!);
      trim();
    },
    // The digest of the contents of one file. Nothing happens when the list is gone.
    fileDone(key: TransferKey, n: number, digest: string) {
      inStep();
      db.prepare("UPDATE dash_transfer_record_files SET digest=? WHERE n=? AND line=(SELECT seq FROM dash_transfer_record WHERE machine=? AND id=?)").run(hex.parse(digest), n, key.machine, key.id);
    },
    // Only the last claim is kept.
    claim(key: TransferKey, claim: Claim, at: number) {
      inStep();
      db.prepare("UPDATE dash_transfer_record SET other_claim=? WHERE machine=? AND id=?").run(JSON.stringify({ ...claimShape.parse(claim), at }), key.machine, key.id);
    },

    // Refused calls and refused offers, counted for each hour of the clock and not written one by
    // one. A chat that this service does not know counts under no name, so nobody can fill the
    // table with made-up ones. An offer counts for its machine, because the chat there is a claim.
    // It never throws: the chat gets its refusal also when the store cannot be written.
    refusedCall(chat: string, at: number) {
      try {
        const who = db.prepare("SELECT 1 FROM task_grants WHERE session=?").get(chat) ? chat : "", now = Math.floor(at / hour);
        const mine = waiting.get(who) ?? { last: -Infinity, hours: {} };
        waiting.set(who, mine);
        mine.hours[now] = (mine.hours[now] ?? 0) + 1;
        if (Math.abs(at - mine.last) < refusedEvery) return;
        // Also when it fails, so that a store in trouble is not asked at each call.
        mine.last = at;
        db.prepare(`INSERT INTO dash_transfer_record_refused SELECT ?, 'call', key, value FROM json_each(?) WHERE true
          ON CONFLICT DO UPDATE SET count=count+excluded.count`).run(who, JSON.stringify(mine.hours));
        mine.hours = {};
      } catch { /* It is counted with the next one. */ }
    },
    refusedOffer(machine: string, at: number) { refusedOne(machine, "offer", at); },
    refusedCalls: (chat: string, at: number) => refusedIn(chat, "call", at),
    refusedOffers: (machine: string, at: number) => refusedIn(machine, "offer", at),
    // Transfers that ran after this time, also those that were cleared. Slice 5 puts the limit on it.
    countedAfter: (time: number) => Number(db.prepare(`SELECT (SELECT count(*) FROM dash_transfer_record WHERE counted>?1)
      + (SELECT count(*) FROM dash_transfer_record_counted WHERE at>?1) AS n`).get(time)!.n),

    // Only for the operator at the machine (M55). What waits or runs stays, and so does all that a limit counts.
    clear(at: number): number {
      inStep();
      const over = "state IN (SELECT value FROM json_each(?))";
      db.prepare(`INSERT INTO dash_transfer_record_counted SELECT counted FROM dash_transfer_record WHERE counted IS NOT NULL AND ${over}`).run(ended);
      for (const table of ["files", "left", "marks"]) db.prepare(`DELETE FROM dash_transfer_record_${table} WHERE line IN (SELECT seq FROM dash_transfer_record WHERE ${over})`).run(ended);
      const lines = Number(db.prepare(`DELETE FROM dash_transfer_record WHERE ${over}`).run(ended).changes);
      db.prepare("DELETE FROM dash_transfer_record_refused WHERE hour<?").run(Math.floor(at / hour) - 1);
      db.prepare("INSERT INTO dash_transfer_record_cleared VALUES (?,?)").run(at, lines);
      return lines;
    },

    // For the page at the machine, newest first. Slice 6 brings it there.
    page(before: number | null = null, limit: number = recordLimits.page): Line[] {
      return db.prepare("SELECT * FROM dash_transfer_record WHERE seq<? ORDER BY seq DESC LIMIT ?").all(before ?? Number.MAX_SAFE_INTEGER, sizeOf(limit, recordLimits.page)).map(line);
    },
    rows(key: TransferKey, from = 0, limit: number = recordLimits.pageRows): LineRow[] {
      const row = find(key);
      return row ? listOf(Number(row.seq), from, limit) : [];
    },
    // What was left out of it. At most as many as one folder may have. Slice 6 brings it to the page.
    left(key: TransferKey): LeftOut[] {
      const row = find(key);
      return row ? leftOf(Number(row.seq)) : [];
    },
    cleared: (limit: number = recordLimits.page) => db.prepare("SELECT at, lines FROM dash_transfer_record_cleared ORDER BY rowid DESC LIMIT ?").all(sizeOf(limit, recordLimits.page))
      .map(row => ({ at: Number(row.at), lines: Number(row.lines) })),

    // What a chat may know (M53). chat has to come from its connection and never from what it sent.
    // Null: there is none, or it is not its own. The answer is the same, so it tells nothing.
    // left: the first names of what was left out, with the first rows only. See chatLeft.
    ofChat(chat: string, key: TransferKey, from = 0, limit: number = recordLimits.pageRows): { line: ChatLine; rows: ChatRow[]; left?: LeftOut[] } | null {
      const row = db.prepare(`SELECT * FROM dash_transfer_record WHERE machine=:machine AND id=:id AND ${mine}`).get({ machine: key.machine, id: key.id, here: here(), chat });
      if (!row) return null;
      const all = line(row), left = wasOffered(all) && all.notSent && from <= 0 ? leftForChat(all.seq) : [];
      return { line: forChat(chat, all), rows: wasOffered(all) ? listOf(Number(row.seq), from, limit).map(({ digest: _, ...rest }) => rest) : [], ...left.length && { left } };
    },
    lastOfChat: (chat: string, limit: number = recordLimits.page): ChatLine[] =>
      db.prepare(`SELECT * FROM dash_transfer_record WHERE ${mine} ORDER BY seq DESC LIMIT :limit`).all({ here: here(), chat, limit: sizeOf(limit, recordLimits.page) }).map(row => forChat(chat, line(row)))
  };
  // Fields are named one by one, so a new one of the record does not reach a chat by itself.
  function forChat(chat: string, all: Line): ChatLine {
    const { machine, id, state, times, since, to, reason, factsFrom, from, kind, path, files, bytes, rows, listKept, notSent, git, done, claimOfOther: claim } = all;
    const always = { machine, id, state, times, since, to, reason, wordsOfChat: from.chat === chat && from.machine === here() ? all.wordsOfChat : null };
    return wasOffered(all) ? { ...always, factsFrom, from, kind, path, files, bytes, rows, listKept, ...notSent && { notSent }, ...git && { git }, done: done && { files: done.files, bytes: done.bytes },
      claimOfOther: claim && { state: claim.state, files: claim.files, bytes: claim.bytes, at: claim.at } } : always;
  }
}
export type TransferRecord = ReturnType<typeof openRecord>;
