// What the chats of this computer are to hear of their transfers (AR7). One line for each chat and transfer: a newer one
// takes the place of the older, and nothing takes the place of an end. The inbox call of the chat hands them over, see text/clients.ts.
//
// Written by running.ts in the step that ends a transfer, and by desk.ts for the answers of the operator. Whoever is loud, and who hears
// nothing, is decided in loudOf() alone. The facts are copied, so clearing the record takes no news away. They hold fixed words and
// numbers, the path of what arrived here, and names of the other computer only in holds.data.
//
// For the call that hands them over:
// - untold(chat, limit): the oldest lines that this chat has not heard, how many are left after these, and in missing the ids of
//   those that gave way because more than 50 waited. Only the number of the missing ones can be told.
// - handed(chat, ids, at): call it once the answer has left, with the ids of its lines. They stay untold, and no wake-up is about them any more.
// - told(chat, ids, at): call it once the chat has the answer, with the ids of the lines and of the missing ones that were in it. An answer that
//   was lost leaves them untold, so they come again. A line that was replaced meanwhile has a new id, and is neither handed nor told.
// - loud(chat): how many loud lines this chat has not heard.
// chat has to be the session of the proven connection. Whether something stops this chat is not looked at here.
// For the wakes there is waking(), see news-wake.ts.
import type { DatabaseSync } from "node:sqlite";
import { endForChat, endWordsForChat, isTransferEnd, type TransferEnd } from "../../../dashboard/src/shared/progress.js";
import {
  endedTransfer, holdsWords, instructionFiles, newsLimits, newsWords, shownPath, transferNotices, type NameParts, type TransferNews, type TransferNewsState
} from "../../../dashboard/src/shared/transfer.js";
import { memoryOfNone } from "./none.js";
import { hidden, loose } from "./places.js";

// machine and id: of the transfer. chat: the working session on this computer that asked for it (out) or that gets it (in).
export type NewsEvent = {
  chat: string; machine: string; id: string; direction: "out" | "in"; state: TransferNewsState; reason: TransferEnd | null;
  // Of one that comes in: whether it ever ran here.
  begun?: boolean;
  // Of one that arrived: where, how much, and the names in it.
  path?: string; files?: number; bytes?: number; names?(): Iterable<NameParts>;
};
export type NewsLine = { id: string; facts: TransferNews };

const isEnd = (state: TransferNewsState) => (endedTransfer as readonly string[]).includes(state);
// Loud: a wake-up may go out for it. Quiet: it comes with the next look at the inbox. Null: this chat hears nothing.
function loudOf({ direction, state, begun }: NewsEvent): boolean | null {
  if (direction === "out") return state !== "allowed";
  return state === "arrived" || (isEnd(state) && begun ? false : null);
}
// Only words of this program. A reason is a code, and one that nobody knows says nothing.
function wordsOf({ direction, state, reason }: NewsEvent): string {
  if (state === "allowed") return transferNotices.allowed;
  if (state === "asked") return newsWords.asked;
  if (state === "arrived") return direction === "out" ? newsWords.arrived_there : newsWords.arrived_here;
  const code = reason !== null && isTransferEnd(reason) ? reason : null, why = code === null ? null : code === "stopped" ? newsWords.stopped : endWordsForChat(endForChat(code));
  if (state === "refused") return why ?? transferNotices.refused;
  if (why === null) return newsWords[state];
  // These say already that the transfer is over. After "outcome unknown" the first sentence says what is unknown.
  const whole = why === newsWords.stopped || (Object.values(transferNotices) as string[]).includes(why);
  return whole && state !== "outcome_unknown" ? why : `${newsWords[state]} ${why}`;
}
function holdsOf(names: Iterable<NameParts>): Pick<TransferNews, "holds"> {
  const seen = new Set<string>(), dots = new Set<string>();
  for (const parts of names) for (const part of parts) if (hidden(part)) dots.add(part); else seen.add(loose(part));
  const found = instructionFiles.filter(name => seen.has(loose(name)));
  if (!found.length && !dots.size) return {};
  // Not cut in the middle of a character that shownPath() has written as its number.
  const cut = (name: string[]) => name.length <= newsLimits.dotLength ? name.join("") : name.slice(0, newsLimits.dotLength).join("").replace(/\\u?\{?[0-9a-f]*$/, "");
  const data = [...dots].slice(0, newsLimits.dots).map(name => cut([...shownPath(name)]));
  return { holds: { words: holdsWords(found, dots.size > 0), data, more: dots.size - data.length } };
}
// Fields are named one by one, so a new one of an event does not reach a chat by itself. The asking chat never hears of a path.
function factsOf(event: NewsEvent, at: number): TransferNews {
  const { id, direction, state, path, files, bytes, names } = event, here = direction === "in" && state === "arrived";
  return { transfer: id, direction, state, at, words: wordsOf(event), ...here && path !== undefined && { path: shownPath(path) },
    ...state === "arrived" && files !== undefined && bytes !== undefined && { files, bytes }, ...here && names && holdsOf(names()) };
}

// Without a line no commit and no look at the inbox asks for one. add() alone begins a row, and turns this off before it writes.
const knownOf = memoryOfNone("SELECT COUNT(*) AS rows FROM dash_transfer_news");

const idOf = (seq: unknown) => `t-${String(seq)}`;
const seqsOf = (ids: readonly string[]) => JSON.stringify(ids.flatMap(id => /^t-\d{1,15}$/.test(id) ? [Number(id.slice(2))] : []));

export function openNews(db: DatabaseSync) {
  // seq is never used twice, so a wake-up that was asked for one line never counts for the next one. facts: null when the line gave way.
  db.exec(`CREATE TABLE IF NOT EXISTS dash_transfer_news (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL, machine TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL,
      kind TEXT NOT NULL, loud INTEGER NOT NULL, handed INTEGER, told INTEGER, facts TEXT, UNIQUE (chat, machine, id)
    );
    CREATE INDEX IF NOT EXISTS dash_transfer_news_at ON dash_transfer_news (at);
    CREATE INDEX IF NOT EXISTS dash_transfer_news_untold ON dash_transfer_news (chat, seq) WHERE told IS NULL`);
  const known = knownOf(db), listeners = new Set<() => void>(), waits = "told IS NULL AND facts IS NOT NULL";
  let failing = false, announced = false;
  // After the step that wrote it, and once for all that it wrote.
  function announce() {
    if (announced) return;
    announced = true;
    queueMicrotask(() => { announced = false; for (const listener of [...listeners]) listener(); });
  }
  function write({ chat, machine, id, state }: NewsEvent, loud: boolean, at: number, facts: TransferNews) {
    db.prepare("INSERT OR REPLACE INTO dash_transfer_news (chat, machine, id, at, kind, loud, facts) VALUES (?,?,?,?,?,?,?)").run(chat, machine, id, at, state, Number(loud), JSON.stringify(facts));
    // The quiet ones give way first, the oldest one before the others. The row stays, so an end stays one and the chat hears how many are missing.
    db.prepare(`UPDATE dash_transfer_news SET facts=NULL WHERE seq IN (SELECT seq FROM dash_transfer_news WHERE chat=?1 AND ${waits} ORDER BY loud DESC, seq DESC LIMIT -1 OFFSET ?2)`).run(chat, newsLimits.untold);
  }

  return {
    // False when the line could not be stored. It never throws for that, because the end of a transfer in the same step counts for more than
    // the news of it. Only when the database gave up the whole step the error goes on, since nothing of the step is stored then.
    add(event: NewsEvent, at: number): boolean {
      const loud = loudOf(event), inStep = db.isTransaction;
      if (loud === null) return true;
      let saved = false;
      try {
        const before = known.none ? undefined : db.prepare("SELECT kind FROM dash_transfer_news WHERE chat=? AND machine=? AND id=?").get(event.chat, event.machine, event.id)?.kind as TransferNewsState | undefined;
        // A yes that is told again after a crash is the same one.
        if (before && (isEnd(before) || before === "allowed" && event.state === "allowed")) return true;
        // Its access was revoked, so nobody could ever read it.
        if (!db.prepare("SELECT 1 FROM task_grants WHERE session=?").get(event.chat)) return true;
        const facts = factsOf(event, at);
        known.none = false;
        db.exec("SAVEPOINT dash_transfer_news");
        saved = true;
        write(event, loud, at, facts);
        db.exec("RELEASE dash_transfer_news");
        failing = false;
        if (loud) announce();
        return true;
      } catch (error) {
        if (inStep && !db.isTransaction) throw error;
        if (inStep) { if (saved) db.exec("ROLLBACK TO dash_transfer_news; RELEASE dash_transfer_news"); }
        // Outside a step the savepoint is the whole transaction. A RELEASE would commit it, and fail again while another program reads the store.
        // Whoever waits for the end of an open transaction would then ask for ever.
        else if (db.isTransaction) try { db.exec("ROLLBACK"); } catch { /* It has ended by itself. */ }
        // One line for the operator until it works again. Only the code of the error, because its words can name a file.
        const { code } = Object(error) as { code?: unknown };
        if (!failing) console.error(`AgentRelay could not store the news of a transfer for its chat (${typeof code === "string" && /^\w{1,40}$/.test(code) ? code : "unknown"}).`);
        failing = true;
        return false;
      }
    },
    untold(chat: string, limit: number): { lines: NewsLine[]; left: number; missing: string[] } {
      if (known.none) return { lines: [], left: 0, missing: [] };
      const all = db.prepare("SELECT seq, facts FROM dash_transfer_news WHERE chat=? AND told IS NULL ORDER BY seq").all(chat), lines = all.filter(row => row.facts !== null), most = Math.max(0, Math.trunc(limit));
      return { lines: lines.slice(0, most).map(row => ({ id: idOf(row.seq), facts: JSON.parse(String(row.facts)) as TransferNews })), left: Math.max(0, lines.length - most),
        missing: all.filter(row => row.facts === null).map(row => idOf(row.seq)) };
    },
    handed(chat: string, ids: readonly string[], at: number) {
      if (!known.none && ids.length) db.prepare("UPDATE dash_transfer_news SET handed=? WHERE chat=? AND handed IS NULL AND seq IN (SELECT value FROM json_each(?))").run(at, chat, seqsOf(ids));
    },
    told(chat: string, ids: readonly string[], at: number) {
      if (!known.none && ids.length) db.prepare("UPDATE dash_transfer_news SET told=? WHERE chat=? AND told IS NULL AND seq IN (SELECT value FROM json_each(?))").run(at, chat, seqsOf(ids));
    },
    loud: (chat: string): number => known.none ? 0 : Number(db.prepare(`SELECT COUNT(*) AS n FROM dash_transfer_news WHERE chat=? AND ${waits} AND loud=1`).get(chat)!.n),
    // The loud lines that nobody has heard and that came after this time, oldest first, for one chat or for all. lost: also those that were
    // in an answer already, which the chat may not have got.
    waking: (since: number, chat: string | null = null, lost = false): { chat: string; id: string; at: number }[] => known.none ? []
      : db.prepare(`SELECT chat, seq, at FROM dash_transfer_news WHERE ${waits} AND loud=1 AND at>?1 AND (?2 IS NULL OR chat=?2) AND (?3 OR handed IS NULL) ORDER BY seq`).all(since, chat, Number(lost)).map(row => ({ chat: String(row.chat), id: idOf(row.seq), at: Number(row.at) })),
    // Called after each commit. Lines of a chat whose access was revoked go, and those that are too old. One whose working session only
    // reached its end keeps them, because the operator can extend it. Nothing is written when nothing goes, and an error waits for the next call.
    sweep(now: number) {
      if (known.none || db.isTransaction) return;
      const old = "at<?1 OR chat IN (SELECT chat FROM (SELECT DISTINCT chat FROM dash_transfer_news) WHERE chat NOT IN (SELECT session FROM task_grants))";
      try {
        if (db.prepare(`SELECT 1 FROM dash_transfer_news WHERE ${old} LIMIT 1`).get(now - newsLimits.kept)) db.prepare(`DELETE FROM dash_transfer_news WHERE ${old}`).run(now - newsLimits.kept);
      } catch { /* See above. */ }
    },
    // A line was stored. Called after its step.
    onChange(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
  };
}
export type News = ReturnType<typeof openNews>;
