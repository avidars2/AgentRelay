// What chats asked to send and what came of it, as it is stored. One row is a transfer that
// has not started: it waits for the operator (open), he said yes once (allowed), or the rules
// let it go without him (clear). used, refused and ended are over. Only he refuses, and what
// the rules or the time stop is ended. The limits against flooding
// count these rows, so a restart clears none of them (M30). desk.ts decides.
import type { DatabaseSync } from "node:sqlite";
import type { Role, Tier, TransferQuestion } from "../../../dashboard/src/contracts.js";
import type { AddBar, OutsideReason, TransferKind, TransferNotice } from "../../../dashboard/src/shared/transfer.js";
import { askLimits, shownPath } from "../../../dashboard/src/shared/transfer.js";
import { touches, type System } from "./places.js";

// To whom it goes. key: that of its working session here. It is made from the pinned key of
// its machine, so another key there is another reader.
export type Reader = { session: string; key: string; machine: string };
// file: the number that the disk has for it, for a second name of the same file.
// secrets: whether its secret check was on when he was asked, or at the wish when nobody was. The start never checks less.
// It stays in this table. No chat, page or other computer gets it.
// otherName: of a named file, when it has a name on the disk that is not named with it.
export type Place = { given: string; real: string; file: string; outside: OutsideReason | null; bytes: number; modified: number; secrets: boolean; otherName?: true };
export type RequestFacts = {
  to: Reader; role: Role; kind: TransferKind; places: Place[];
  // The fingerprint of M14. It names each file in its state, and not where they lie.
  print: string;
  files: number; bytes: number; modified: number | null; leftOut: number; notSent?: number; git?: true; reason: string | null;
  add: { path: string; files: number } | null; noAdd: AddBar | null;
  // The message that made the chat ask, when it was handed to this chat. Null: only the chat says so.
  askedBy?: TransferQuestion["askedBy"];
};
// The opId with which a chat asked for a transfer, and the print of that wish. No page and no other computer gets them.
export type AskedAs = { id: string; print: string };
export type RequestState = "open" | "allowed" | "clear" | "used" | "refused" | "ended";
export type StoredRequest = RequestFacts & {
  id: string; session: string; state: RequestState; version: number;
  // The strictest tier that applied since it was asked (M32).
  under: Tier;
  // When it became a question. Null while it never was one.
  asked: number | null;
  ends: number;
};
export const live = ["open", "allowed", "clear"] as const satisfies readonly RequestState[];
const hour = 3_600_000, day = 86_400_000;

// covering: for one chat, whether an approved folder is for it now and holds a path. It reads the list of folders once.
export function openRequests(db: DatabaseSync, system: System, covering: (session: string) => (folder: string, path: string) => boolean) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_transfer_requests (
    id TEXT PRIMARY KEY, session TEXT NOT NULL, state TEXT NOT NULL, version INTEGER NOT NULL, under TEXT NOT NULL,
    made INTEGER NOT NULL, asked INTEGER, ends INTEGER NOT NULL, over INTEGER, notice TEXT, told INTEGER NOT NULL DEFAULT 0, facts TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS dash_transfer_by_state ON dash_transfer_requests (state, session);
  CREATE TABLE IF NOT EXISTS dash_transfer_lifted (request TEXT NOT NULL, place INTEGER NOT NULL, folder TEXT NOT NULL, PRIMARY KEY (request, place, folder)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS dash_transfer_ops (session TEXT NOT NULL, op TEXT NOT NULL, print TEXT NOT NULL, request TEXT NOT NULL, PRIMARY KEY (session, op)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS dash_transfer_ops_of ON dash_transfer_ops (request);
  CREATE TABLE IF NOT EXISTS dash_transfer_silence (session TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS dash_transfer_failed_looks (session TEXT NOT NULL, at INTEGER NOT NULL)`);
  const request = (row: Record<string, unknown>): StoredRequest => ({
    ...JSON.parse(String(row.facts)) as RequestFacts, id: String(row.id), session: String(row.session), state: row.state as RequestState,
    version: Number(row.version), under: row.under as Tier, asked: row.asked as number | null, ends: Number(row.ends)
  });
  const rows = (where: string, ...values: (string | number)[]) =>
    db.prepare(`SELECT * FROM dash_transfer_requests WHERE ${where} ORDER BY made, rowid`).all(...values).map(request);
  const count = (where: string, ...values: (string | number)[]) =>
    Number(db.prepare(`SELECT count(*) AS n FROM dash_transfer_requests WHERE ${where}`).get(...values)!.n);
  const waiting = "state IN ('open','allowed') AND asked IS NOT NULL";

  // A refused place stops to count while a folder that the operator approved after it holds it for this chat. Which folder
  // that is was stored when he approved it, so nothing that happens later by itself lifts a refusal.
  // This runs after each commit of the service, so there is one query for all places. session: null for every chat.
  function refusals(session: string | null) {
    const lifted = new Map<string, string[]>(), of = "state='refused' AND (?1 IS NULL OR session=?1)";
    for (const { request, place, folder } of db.prepare(`SELECT request, place, folder FROM dash_transfer_lifted WHERE request IN (SELECT id FROM dash_transfer_requests WHERE ${of})`).all(session)) {
      const key = `${request} ${place}`, known = lifted.get(key);
      if (known) known.push(String(folder)); else lifted.set(key, [String(folder)]);
    }
    return db.prepare(`SELECT * FROM dash_transfer_requests WHERE ${of}`).all(session).map(request)
      .flatMap(({ id, session, places }) => places.map((was, place) => ({ request: id, session, place, was, by: lifted.get(`${id} ${place}`) ?? [] })));
  }

  // Most of the time there is nothing here, and this is asked after each commit of the service.
  // Only this file writes these rows. It stays false after a step that was undone, which costs a look.
  let empty = count("true") === 0;
  return {
    get empty() { return empty; },
    get: (id: string) => empty ? null : rows("id=?", id)[0] ?? null,
    // The request that this chat made or joined with this opId. It is found as long as the row is kept, which is a day or more.
    // A table of its own, because a chat may ask this often, also while it is paused, and there can be thousands of requests with long lists.
    byOp(session: string, opId: string): { row: StoredRequest; print: string } | null {
      const op = empty ? undefined : db.prepare("SELECT request, print FROM dash_transfer_ops WHERE session=? AND op=?").get(session, opId);
      const row = op && rows("id=? AND session=?", String(op.request), session)[0];
      return row ? { row, print: String(op.print) } : null;
    },
    // Another opId for the same request. Its version stays, because the operator sees nothing of it. False: it has too many already.
    addOp({ id, session }: Pick<StoredRequest, "id" | "session">, op: AskedAs): boolean {
      return Number(db.prepare(`INSERT INTO dash_transfer_ops SELECT ?1, ?2, ?3, ?4 WHERE (SELECT count(*) FROM dash_transfer_ops WHERE request=?4) < ${askLimits.opIds}`)
        .run(session, op.id, op.print, id).changes) === 1;
    },
    live: () => empty ? [] : rows("state IN ('open','allowed','clear')"),
    add({ id, session, state, version, under, asked, ends, ...facts }: StoredRequest, at: number, op: AskedAs | null = null) {
      empty = false;
      db.prepare("INSERT INTO dash_transfer_requests (id,session,state,version,under,made,asked,ends,facts) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(id, session, state, version, under, at, asked, ends, JSON.stringify(facts));
      // In the database step of the caller, so there is never one without the other.
      if (op) db.prepare("INSERT INTO dash_transfer_ops VALUES (?,?,?,?)").run(session, op.id, op.print, id);
    },
    // Only from the state that was judged. False when somebody was faster.
    move(from: StoredRequest, to: { state: RequestState; at: number; under?: Tier; ends?: number; notice?: TransferNotice | null; places?: Place[] }): boolean {
      const over = !(live as readonly string[]).includes(to.state), places = to.places ? JSON.stringify(to.places) : null;
      return Number(db.prepare(`UPDATE dash_transfer_requests SET state=?, version=version+1, under=?, ends=?, over=?, notice=coalesce(?,notice), told=CASE WHEN ? IS NULL THEN told ELSE 0 END,
        asked=CASE WHEN ?='open' THEN coalesce(asked,?) ELSE asked END,
        facts=CASE WHEN ? IS NULL THEN facts ELSE json_set(facts,'$.places',json(?)) END WHERE id=? AND state=? AND version=?`)
        .run(to.state, to.under ?? from.under, to.ends ?? from.ends, over ? to.at : null, to.notice ?? null, to.notice ?? null,
          to.state, to.at, places, places, from.id, from.state, from.version).changes) === 1;
    },
    // Null when one more question of this chat may be asked.
    full(session: string, now: number): "too_many_open" | "too_many_asked" | null {
      if (count(`${waiting} AND session=?`, session) >= askLimits.open || count(waiting) >= askLimits.openInAll) return "too_many_open";
      return count("session=? AND asked>?", session, now - hour) >= askLimits.hourly ? "too_many_asked" : null;
    },
    // Whether this chat made as many new ones in the last hour as it may, with a question or without.
    tooMany: (session: string, now: number) => count("session=? AND made>?", session, now - hour) >= askLimits.newInAnHour,
    cleared: (session: string) => count("state='clear' AND session=?", session),
    // Whether the operator refused one of these places to this chat, or one in it or around it,
    // or the same file under another name. It holds as long as the working session, also when
    // the tier is raised, and until he approves a folder that holds the place. The same file stays refused where that
    // folder does not hold it: it can have been moved away before he looked at the folder.
    // inside: the files that a named folder holds. They are compared only by their numbers, because the path of the folder
    // says the rest. The files of a refused folder are not known by number.
    refused(session: string, places: readonly Pick<Place, "real" | "file">[], inside: readonly Pick<Place, "real" | "file">[] = []) {
      const covers = covering(session), all = refusals(session), paths = new Map<string, string[]>();
      if (all.length) for (const { real, file } of inside) { const known = paths.get(file); if (known) known.push(real); else paths.set(file, [real]); }
      return all.some(({ was, by }) => {
        const lifts = (path: string) => by.some(folder => covers(folder, path));
        return paths.get(was.file)?.some(path => !lifts(path)) || places.some(now => was.file === now.file && !lifts(now.real) || touches(was.real, now.real, system) && !lifts(was.real));
      });
    },
    // The same for paths as the chat wrote them, before the disk is asked.
    refusedText(session: string, paths: readonly string[]) {
      const covers = covering(session);
      return refusals(session).some(({ was, by }) => paths.some(path => touches(was.real, path, system) || touches(was.given, path, system)) && !by.some(folder => covers(folder, was.real)));
    },
    // Each refused place of each chat, with the folders that lift it. The refused request itself never changes.
    allRefused: () => empty ? [] : refusals(null),
    lift(request: string, place: number, folder: string) { db.prepare("INSERT OR IGNORE INTO dash_transfer_lifted VALUES (?,?,?)").run(request, place, folder); },
    unlift(request: string, place: number, folder: string) { db.prepare("DELETE FROM dash_transfer_lifted WHERE request=? AND place=? AND folder=?").run(request, place, folder); },
    // Places outside the approved folders that a chat had looked at without a question to the operator. Any answer tells it something
    // about them, so there is a limit for each hour, one row for each place. They are counted when the look begins, so no end of a call goes free.
    // The answer takes them back, for the call that did become a question.
    lookOutside(session: string, at: number, places: number): () => void {
      db.prepare("DELETE FROM dash_transfer_failed_looks WHERE at<=?").run(at - hour);
      const made = db.prepare("INSERT INTO dash_transfer_failed_looks SELECT ?, ? FROM json_each(?) RETURNING rowid AS n").all(session, at, JSON.stringify(Array(places).fill(0))).map(row => Number(row.n));
      return () => { db.prepare("DELETE FROM dash_transfer_failed_looks WHERE session=? AND at=? AND rowid IN (SELECT value FROM json_each(?))").run(session, at, JSON.stringify(made)); };
    },
    // How many more of them this chat may have looked at in this hour.
    outsideLeft: (session: string, now: number) =>
      Math.max(0, askLimits.failedLooks - Number(db.prepare("SELECT count(*) AS n FROM dash_transfer_failed_looks WHERE session=? AND at>?").get(session, now - hour)!.n)),
    silence(session: string) { db.prepare("INSERT OR IGNORE INTO dash_transfer_silence VALUES (?)").run(session); },
    silent: (session: string) => db.prepare("SELECT 1 FROM dash_transfer_silence WHERE session=?").get(session) !== undefined,
    // What chats have not been told yet. Stored, so a crash after an answer loses none.
    notices: () => db.prepare("SELECT id, session, notice FROM dash_transfer_requests WHERE notice IS NOT NULL AND told=0 ORDER BY made, rowid").all()
      .map(row => ({ id: String(row.id), session: String(row.session), notice: row.notice as TransferNotice })),
    told(id: string) { db.prepare("UPDATE dash_transfer_requests SET told=1 WHERE id=?").run(id); },
    // A row that is over is kept while its session is, because a refusal and the hourly limit read it.
    // going: transfers that are not over yet. The rules at each piece need their rows.
    sweep(now: number, going: readonly string[] = []) {
      db.prepare(`DELETE FROM dash_transfer_requests WHERE id NOT IN (SELECT value FROM json_each(?)) AND over IS NOT NULL AND over<? AND (state IN ('used','ended')
        OR session NOT IN (SELECT session FROM task_grants))`).run(JSON.stringify(going), now - day);
      db.prepare("DELETE FROM dash_transfer_ops WHERE request NOT IN (SELECT id FROM dash_transfer_requests)").run();
      db.prepare("DELETE FROM dash_transfer_lifted WHERE request NOT IN (SELECT id FROM dash_transfer_requests)").run();
      db.prepare("DELETE FROM dash_transfer_silence WHERE session NOT IN (SELECT session FROM task_grants)").run();
    }
  };
}
export type Requests = ReturnType<typeof openRequests>;

// A question as the page shows it. Everything is a fact of the service but the reason.
export function shownQuestion(row: StoredRequest, most: number = askLimits.shown): TransferQuestion {
  const outside = row.places.filter(place => place.outside), places = [...outside, ...row.places.filter(place => !place.outside)];
  return {
    id: row.id, version: row.version, state: row.state === "allowed" ? "allowed" : "asked", kind: row.kind,
    places: places.slice(0, most).map(({ given, real, outside, bytes, modified, otherName }) => ({ path: shownPath(real),
      given: given === real ? null : shownPath(given), outside, bytes, modifiedAt: modified, ...otherName && { otherName } })),
    more: Math.max(0, places.length - most), outside: outside.length, tierA: row.under === "A",
    files: row.files, bytes: row.bytes, modifiedAt: row.modified, leftOut: row.leftOut, ...row.notSent && { notSent: row.notSent }, ...row.git && { git: row.git },
    from: row.session, role: row.role, to: row.to.session, machine: row.to.machine, reason: row.reason,
    add: row.add, noAdd: row.noAdd, askedAt: row.asked!, ends: row.ends, askedBy: row.askedBy ?? null
  };
}
export const questionBytes = (rows: readonly StoredRequest[]) => Buffer.byteLength(JSON.stringify(rows.map(row => shownQuestion(row))));
