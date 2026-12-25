// What is stored about waking: the switches, each wake with its outcome, and
// which waiting texts a wake was already asked for. Also the folders where chats said
// that they work. Never a text or a chat id.
import type { DatabaseSync } from "node:sqlite";
import { longestHoldMs } from "../messages/index.js";
import { plain } from "./programs.js";
import type { HistoryEntry, HistoryPage, HistoryQuery, WakeCount, WakeSetting, WakeTotal } from "../../../dashboard/src/contracts.js";

type WakeOutcome = WakeCount["outcome"];
export type CountedRoute = WakeCount["route"];
const hour = 3_600_000;
// first: the start value of AR12. most: the owner's choice, for example for an
// orchestrator that hears from many builders. A wake costs the chat at least one
// turn of two or three model calls, and one wake covers every text that waits.
export const wakeLimits = { first: 30, most: 120 } as const;
// The same for the whole workspace. first: the owner's choice. most: twenty
// agents at their start value, or five at their highest limit.
export const totalLimits = { first: 100, most: 600 } as const;
// Minutes between two looks at the inbox that hand over texts of agents at a limit.
// first: the owner's choice. least: twelve more an hour for one agent. With one
// minute a single loop could take 60 of the 100 wakes of the workspace. most: a
// text waits for two hours at first and for one at least, so a look still finds it.
export const holdLimits = { first: 10, least: 5, most: 60 } as const;
const daysShown = 7;
// A chat works in one folder, or in a few over time.
const foldersKept = 32;

// asked: a wake was asked for this text. looked: the chat has called its inbox
// since. twice: a second wake covered it, and it never gets a third. refused: a
// wake was counted as refused, and it may still get one.
type TextState = "asked" | "looked" | "twice" | "refused";

const ways: Record<CountedRoute, string> = {
  "claude-code": "the Claude Code plugin", codex: "Codex", listen: "its open listen call",
  wait: "its open wait call", inbox: "its own look at the inbox"
};
const outcomes: Record<WakeOutcome, string> = {
  asked: "The chat has not looked at its inbox yet.", read: "The chat looked at its inbox.",
  unread: "The chat did not look at its inbox within an hour.", refused: ""
};
// Kept as the reason of a wake that left. Nothing else gives one of those a reason.
const programFailed = "The Codex program ended with a failure.";
// The calendar day of this computer.
function dayOf(at: number) {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, "0")).join("-");
}

export function openWakeStore(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_wake_agents (
      agent TEXT PRIMARY KEY, enabled INTEGER NOT NULL, per_hour INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_wake_all (singleton INTEGER PRIMARY KEY CHECK(singleton=1), enabled INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS dash_wake_total (singleton INTEGER PRIMARY KEY CHECK(singleton=1), per_hour INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS dash_wake_hold (singleton INTEGER PRIMARY KEY CHECK(singleton=1), minutes INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS dash_wake_extra (agent TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_wake_used (agent TEXT PRIMARY KEY, wake INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_wake_rest (agent TEXT NOT NULL, message TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (agent, message)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_wake_folders (agent TEXT NOT NULL, folder TEXT NOT NULL, PRIMARY KEY (agent, folder)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_wakes (
      seq INTEGER PRIMARY KEY, agent TEXT NOT NULL, at INTEGER NOT NULL, day TEXT NOT NULL, route TEXT NOT NULL,
      outcome TEXT NOT NULL, reason TEXT
    );
    CREATE INDEX IF NOT EXISTS dash_wakes_agent ON dash_wakes (agent, day);
    CREATE INDEX IF NOT EXISTS dash_wakes_at ON dash_wakes (at);
    CREATE TABLE IF NOT EXISTS dash_wake_texts (
      agent TEXT NOT NULL, message TEXT NOT NULL, state TEXT NOT NULL, wake INTEGER NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY (agent, message)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_wake_looks (agent TEXT PRIMARY KEY, wake INTEGER NOT NULL) WITHOUT ROWID;`);
  const settingOf = db.prepare("SELECT enabled, per_hour FROM dash_wake_agents WHERE agent=?");
  const setAgent = db.prepare("INSERT INTO dash_wake_agents VALUES (?,?,?) " +
    "ON CONFLICT(agent) DO UPDATE SET enabled=excluded.enabled, per_hour=excluded.per_hour");
  const allOf = db.prepare("SELECT enabled FROM dash_wake_all");
  const setAll = db.prepare("INSERT INTO dash_wake_all VALUES (1,?) ON CONFLICT(singleton) DO UPDATE SET enabled=excluded.enabled");
  const totalOf = db.prepare("SELECT per_hour FROM dash_wake_total");
  const setTotal = db.prepare("INSERT INTO dash_wake_total VALUES (1,?) ON CONFLICT(singleton) DO UPDATE SET per_hour=excluded.per_hour");
  const holdOf = db.prepare("SELECT minutes FROM dash_wake_hold");
  const setHold = db.prepare("INSERT INTO dash_wake_hold VALUES (1,?) ON CONFLICT(singleton) DO UPDATE SET minutes=excluded.minutes");
  // When a look last handed this agent texts although a limit was reached.
  const extraOf = db.prepare("SELECT at FROM dash_wake_extra WHERE agent=?");
  const setExtra = db.prepare("INSERT INTO dash_wake_extra VALUES (?,?) ON CONFLICT(agent) DO UPDATE SET at=excluded.at");
  // The last wake that paid for a look. A call that was counted itself has its own row, and
  // none before that pays any more either.
  const setUsed = db.prepare("INSERT INTO dash_wake_used VALUES (?,?) ON CONFLICT(agent) DO UPDATE SET wake=excluded.wake");
  const unused = db.prepare("SELECT max(seq) AS seq FROM dash_wakes WHERE agent=?1 AND at>?2 AND outcome<>'refused' " +
    "AND seq>coalesce((SELECT wake FROM dash_wake_used WHERE agent=?1), 0) " +
    "AND seq>coalesce((SELECT max(seq) FROM dash_wakes WHERE agent=?1 AND at>?2 AND outcome='read' AND route IN ('inbox', 'wait')), 0)");
  // Texts that waited at a look that a wake paid for, and had no place in its answer.
  const addRest = db.prepare("INSERT OR IGNORE INTO dash_wake_rest SELECT ?1, value, ?2 FROM json_each(?3) WHERE true");
  const restOf = db.prepare("SELECT message FROM dash_wake_rest WHERE agent=?");
  const forgetRest = db.prepare("DELETE FROM dash_wake_rest WHERE at<?");
  const allFolders = db.prepare("SELECT agent, folder FROM dash_wake_folders");
  const addFolder = db.prepare("INSERT OR IGNORE INTO dash_wake_folders VALUES (?,?)");
  const dropFolder = db.prepare("DELETE FROM dash_wake_folders WHERE agent=? AND folder=?");
  const addWake = db.prepare("INSERT INTO dash_wakes (agent, at, day, route, outcome, reason) VALUES (?,?,?,?,?,?)");
  const cover = db.prepare("INSERT INTO dash_wake_texts SELECT ?1, value, ?2, ?3, ?4 FROM json_each(?5) WHERE true " +
    "ON CONFLICT(agent, message) DO UPDATE SET state=CASE WHEN state='refused' THEN excluded.state ELSE 'twice' END, wake=excluded.wake, at=excluded.at");
  // No text waits longer than this.
  const forget = db.prepare("DELETE FROM dash_wake_texts WHERE at<?");
  const statesOf = db.prepare("SELECT message, state FROM dash_wake_texts WHERE agent=? AND message IN (SELECT value FROM json_each(?))");
  const recent = db.prepare("SELECT at FROM dash_wakes WHERE at>?2 AND agent=?1 AND outcome<>'refused'");
  const everyone = db.prepare("SELECT at FROM dash_wakes WHERE at>? AND outcome<>'refused' ORDER BY at");
  const open = db.prepare("SELECT 1 FROM dash_wakes WHERE at>?2 AND agent=?1 AND outcome='asked' LIMIT 1");
  const lapse = db.prepare("UPDATE dash_wakes SET outcome='unread' WHERE outcome='asked' AND at<=?");
  const read = db.prepare("UPDATE dash_wakes SET outcome='read' WHERE agent=? AND outcome='asked'");
  const looked = db.prepare("UPDATE dash_wake_texts SET state='looked' WHERE agent=? AND state='asked'");
  // The last wake before the chat last looked. Written only when one was open or unread.
  const look = db.prepare("INSERT INTO dash_wake_looks SELECT ?1, max(seq) FROM dash_wakes WHERE agent=?1 HAVING max(seq) IS NOT NULL " +
    "ON CONFLICT(agent) DO UPDATE SET wake=excluded.wake");
  const sinceLook = "outcome='unread' AND route='codex' AND seq>coalesce((SELECT wake FROM dash_wake_looks AS l WHERE l.agent=dash_wakes.agent), 0)";
  const ignored = db.prepare(`SELECT COUNT(*) AS count FROM dash_wakes WHERE agent=? AND ${sinceLook}`);
  const refuseWake = db.prepare("UPDATE dash_wakes SET outcome='refused', reason=? WHERE seq=? AND outcome='asked' " +
    "AND seq>coalesce((SELECT wake FROM dash_wake_used AS u WHERE u.agent=dash_wakes.agent), 0)");
  const failWake = db.prepare("UPDATE dash_wakes SET reason=? WHERE seq=? AND outcome<>'refused'");
  const refuseTexts = db.prepare("UPDATE dash_wake_texts SET state='refused' WHERE wake=?");
  const days = db.prepare(`SELECT day, route, outcome, COUNT(*) AS count,
      SUM(outcome<>'refused' AND reason IS NOT NULL) AS failed FROM dash_wakes WHERE agent=?1 AND day IN (
      SELECT DISTINCT day FROM dash_wakes WHERE agent=?1 ORDER BY day DESC LIMIT ${daysShown}
    ) GROUP BY day, route, outcome ORDER BY day DESC, route, outcome`);
  const page = db.prepare(`SELECT w.*, s.name FROM dash_wakes AS w LEFT JOIN dash_sessions AS s ON s.session=w.agent
    WHERE seq<:before AND (:important=0 OR outcome IN ('refused', 'unread') OR (outcome='asked' AND reason IS NOT NULL))
      AND (:search IS NULL OR dash_matches(:search, 'wake', w.agent, s.name, route, outcome, reason))
    ORDER BY seq DESC LIMIT :limit`);

  // Every rebuild of the view asks for these, and only this service writes them.
  const settings = new Map<string, WakeSetting>();
  let allowed: boolean | null = null;
  let most: number | null = null;
  let hold: number | null = null;
  let folders: { agent: string; folder: string }[] | null = null;
  const counted = new Map<string, WakeCount[]>();
  // When each wake of an agent left, for those within an hour of now.
  const left = new Map<string, number[]>();
  // The same for all agents together, oldest first.
  let leftAll: number[] | null = null;
  const unread = new Map<string, number>();

  // Agents that a wake was asked for and that have not looked since.
  const waited = new Set(db.prepare("SELECT agent FROM dash_wake_texts WHERE state='asked' UNION SELECT agent FROM dash_wakes WHERE outcome='asked' " +
    `UNION SELECT agent FROM dash_wakes WHERE ${sinceLook}`)
    .all().map(row => String(row.agent)));

  function unit<T>(work: () => T): T {
    counted.clear();
    left.clear();
    leftAll = null;
    unread.clear();
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }

  // Also those of agents whose access has ended. They were spent all the same.
  function lastHourOfAll(now: number) {
    leftAll ??= everyone.all(now - hour).map(row => Number(row.at));
    return leftAll.filter(at => at > now - hour);
  }
  function totalSetting() {
    if (!db.isTransaction && most !== null) return most;
    const value = Number(totalOf.get()?.per_hour ?? totalLimits.first);
    if (!db.isTransaction) most = value;
    return value;
  }

  function holdSetting() {
    if (!db.isTransaction && hold !== null) return hold;
    const value = Number(holdOf.get()?.minutes ?? holdLimits.first);
    if (!db.isTransaction) hold = value;
    return value;
  }

  function foldersNow() {
    if (!db.isTransaction && folders) return folders;
    const rows = allFolders.all().map(row => ({ agent: String(row.agent), folder: String(row.folder) }));
    if (!db.isTransaction) folders = rows;
    return rows;
  }

  // Codex wakes that this chat left unread since it last looked.
  function ignoredBy(agent: string) {
    let count = unread.get(agent);
    if (count === undefined) unread.set(agent, count = Number(ignored.get(agent)!.count));
    return count;
  }

  return {
    setting(agent: string): WakeSetting {
      let setting = settings.get(agent);
      if (!setting) {
        const row = settingOf.get(agent);
        setting = row ? { enabled: row.enabled === 1, perHour: Number(row.per_hour) } : { enabled: true, perHour: wakeLimits.first };
        // Not what a transaction may still take back.
        if (!db.isTransaction) settings.set(agent, setting);
      }
      return { ...setting };
    },
    // These run inside the transaction of an operator action.
    set(agent: string, { enabled, perHour }: WakeSetting) { settings.delete(agent); setAgent.run(agent, Number(enabled), perHour); },
    setAll(enabled: boolean) { allowed = null; setAll.run(Number(enabled)); },
    setTotal(perHour: number) { most = null; setTotal.run(perHour); },
    setHold(minutes: number) { hold = null; setHold.run(minutes); },
    hold: holdSetting,
    // Where chats said that they work, also those whose access was revoked. What they
    // left there is still there. Only the operator takes one out.
    folders: foldersNow,
    keepFolder(agent: string, folder: string) {
      const own = foldersNow().filter(item => item.agent === agent);
      // The first ones stay, so nobody can push one out by saying many.
      if (own.length >= foldersKept || own.some(item => plain(item.folder) === plain(folder))) return;
      folders = null;
      addFolder.run(agent, folder);
    },
    dropFolder(folder: string) {
      for (const item of foldersNow()) if (plain(item.folder) === plain(folder)) dropFolder.run(item.agent, item.folder);
      folders = null;
    },
    // When a look may hand over texts at a limit again. In the past: now.
    extraAt(agent: string) {
      const row = extraOf.get(agent);
      return row ? Number(row.at) + holdSetting() * 60_000 : 0;
    },
    all() {
      if (db.isTransaction) return allOf.get()?.enabled !== 0;
      return allowed ??= allOf.get()?.enabled !== 0;
    },

    // Those of these texts that still need a wake, or count as needing one
    // again in one of the states named.
    fresh(agent: string, texts: string[], states: readonly TextState[]) {
      const known = new Map(statesOf.all(agent, JSON.stringify(texts)).map(row => [String(row.message), row.state as TextState]));
      return texts.filter(text => { const state = known.get(text); return !state || states.includes(state); });
    },
    // One wake for all of these texts. Returns its number.
    add(wake: { agent: string; route: CountedRoute; outcome: "asked" | "refused"; reason: string | null; at: number }, texts: string[]) {
      return unit(() => {
        const { agent, route, outcome, reason, at } = wake;
        forget.run(at - longestHoldMs);
        const seq = Number(addWake.run(agent, at, dayOf(at), route, outcome, reason).lastInsertRowid);
        if (outcome === "asked") waited.add(agent);
        cover.run(agent, outcome, seq, at, JSON.stringify(texts));
        return seq;
      });
    },
    // What pays for a look of this agent. wake: the last counted notice or open listen of
    // the last hour, if no call has handed texts over since. rest: texts that waited at a look
    // that a wake paid for. They are paid too.
    paid(agent: string, now: number) {
      const { seq } = unused.get(agent, now - hour)!;
      return { wake: seq === null ? null : Number(seq), rest: new Set(restOf.all(agent).map(row => String(row.message))) };
    },
    // rest: those that this look did not get.
    pay(agent: string, wake: number, rest: string[], at: number) {
      // Used up first, so a crash in between gives nothing for free.
      setUsed.run(agent, wake);
      forgetRest.run(at - longestHoldMs);
      if (rest.length) addRest.run(agent, at, JSON.stringify(rest));
    },
    // One wait or inbox call that hands texts over. It spends one wake, uses up those
    // before it, and proves nothing about whether they were read. A text on its way asks for it, so what is known already is
    // corrected here and not read again. extra: only because the last one at a limit
    // is long enough ago. That is stored first, so a crash allows no second one.
    handed(agent: string, at: number, route: "wait" | "inbox", extra = false) {
      if (extra) setExtra.run(agent, at);
      addWake.run(agent, at, dayOf(at), route, "read", null);
      left.get(agent)?.push(at);
      leftAll?.push(at);
      counted.delete(agent);
    },
    // A wake that never left after all. False when it paid for a look or was read meanwhile.
    refuse(seq: number, reason: string) {
      return unit(() => {
        const taken = refuseWake.run(reason, seq).changes > 0;
        if (taken) refuseTexts.run(seq);
        return taken;
      });
    },
    // The Codex program of a wake ran and ended with a failure. Changes nothing that is counted.
    fail(seq: number) { unit(() => { failWake.run(programFailed, seq); }); },
    // The chat called its inbox. False when that changes nothing about its wakes.
    read(agent: string) {
      if (!waited.has(agent)) return false;
      const skipped = ignoredBy(agent) > 0;
      const news = unit(() => {
        looked.run(agent);
        look.run(agent);
        return read.run(agent).changes > 0;
      });
      waited.delete(agent);
      return news || skipped;
    },
    ignored: ignoredBy,
    // Wakes that nobody answered within an hour.
    lapse(now: number) { if (lapse.run(now - hour).changes) { counted.clear(); unread.clear(); } },

    // Wakes that left in the last hour. A refused one spent nothing.
    lastHour(agent: string, now: number) {
      let times = left.get(agent);
      if (!times) left.set(agent, times = recent.all(agent, now - hour).map(row => Number(row.at)));
      return times.filter(at => at > now - hour).length;
    },
    isOpen: (agent: string, now: number) => open.get(agent, now - hour) !== undefined,
    // When the next wake leaves the last hour, over all agents.
    nextEnd(now: number) {
      const [at] = lastHourOfAll(now);
      return at === undefined ? null : at + hour;
    },
    // The limit of the workspace and what is spent of it. Counted like the limit
    // of an agent, from the same rows.
    total(now: number): WakeTotal {
      const times = lastHourOfAll(now);
      const perHour = totalSetting();
      const over = times.length - perHour;
      return { perHour, most: totalLimits.most, lastHour: times.length, roomAt: over < 0 ? null : times[over]! + hour };
    },
    days(agent: string) {
      let rows = counted.get(agent);
      if (!rows) counted.set(agent, rows = days.all(agent).map(({ failed, ...row }) => ({ ...row, ...failed && { failed } })) as WakeCount[]);
      return rows.map(row => ({ ...row }));
    },

    // For the history. The cursor is the number of the last row shown.
    history({ search, taskId, importantOnly, cursor, limit = 20 }: HistoryQuery): HistoryPage {
      if (taskId) return { entries: [], next: null };
      const size = Math.min(50, Math.max(1, Math.trunc(limit) || 1));
      const rows = page.all({ before: cursor === undefined ? Number.MAX_SAFE_INTEGER : Number(cursor), important: Number(!!importantOnly),
        search: search?.toUpperCase().normalize("NFC") ?? null, limit: size + 1 });
      const shown = rows.slice(0, size);
      return {
        entries: shown.map((row): HistoryEntry => {
          const [route, outcome] = [row.route as CountedRoute, row.outcome as WakeOutcome];
          return {
            id: `wake-${row.seq}`, at: Number(row.at), actor: "service", category: "authority", action: `wake ${outcome}`,
            summary: `${row.name ?? "An agent"}: ${outcome === "refused" ? `No wake-up through ${ways[route]}. ${row.reason}`
              : route === "wait" ? "Handed the messages that waited to its open wait call. This counts as a wake-up."
              : route === "inbox" ? "Looked at its inbox by itself and got messages that nobody had woken it for. This counts as a wake-up."
              : `Asked for a turn through ${ways[route]}. ${row.reason ? `${row.reason} ` : ""}${row.reason && outcome === "asked" ? "The chat was probably not woken." : outcomes[outcome]}`}`,
            taskId: null, revision: null, taskVersion: null, evidence: null, deliveries: null,
            important: outcome === "refused" || outcome === "unread" || (outcome === "asked" && row.reason !== null)
          };
        }),
        next: rows.length > size ? String(shown.at(-1)!.seq) : null
      };
    }
  };
}
