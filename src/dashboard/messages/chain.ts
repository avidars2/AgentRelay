// How far agents may write to each other without the operator. Two limits, both
// stored with what they count, so a restart does not start the count again:
// - The depth of a chain. A text is one deeper than the deepest one that its
//   sender was handed or that waits for it, so two agents that answer each other
//   reach the limit, whether they read, reply or write anew.
// - How many texts one agent has written to agents, read or not. Its texts to the
//   operator have a count of their own with the same limit, so that an agent
//   that may not write to agents any more can still answer the operator.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Address, EndedChain, WorkspaceView } from "../../../dashboard/src/contracts.js";
import { bounds, MessageRefused, type Posted } from "./input.js";

// The start values of AR12 and the highest ones accepted, high enough for a night
// without the operator. What counts are the stored ones. A depth in a frame of
// another machine goes to 1,000, so it can always pass the limit here.
// chain: depth. perAgent: texts of one agent to agents since the operator took
// part, and as many to the operator. unread: texts of one agent that may wait
// for one reader at a time, and copies of its texts for the orchestrator. wait:
// how many hours after it was written a text that still waits fails.
export const textLimits = {
  chain: { first: 10, most: 500 }, perAgent: { first: 30, most: 2_000 }, unread: { first: 10, most: bounds.waiting },
  wait: { first: 2, most: 48 }
} as const;
export type LimitName = keyof typeof textLimits;
// Rows of the record for the operator. More than a page needs.
const mostEnded = 50;

// A text of an agent that was not taken. Nothing of it was stored.
export class TextRefused extends MessageRefused {
  constructor(readonly refusal: "chain_ended" | "write_limit" | "reader_full" | "copy_full", message: string) {
    super("capacity", message);
  }
}
const untilThen = "The operator has to write to an agent, resume one, or let the agents go on.";

// A depth, and whether only the word of another machine makes it so deep.
export type Depth = { depth: number; reported: boolean };
export const none: Depth = { depth: 0, reported: false };
// Records about depths that another machine reported leave places for others.
const mostReported = 25;

export function openChains(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_text_limits (name TEXT PRIMARY KEY, value INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_chain_texts (message INTEGER PRIMARY KEY, depth INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS dash_chain_agents (agent TEXT PRIMARY KEY, depth INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_chain_written (agent TEXT PRIMARY KEY, texts INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_chain_answers (agent TEXT PRIMARY KEY, texts INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_copies_full (
      sender TEXT PRIMARY KEY, at INTEGER NOT NULL, address TEXT NOT NULL, reply_to TEXT
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS dash_chain_ended (
      at INTEGER NOT NULL, sender TEXT NOT NULL, address TEXT NOT NULL, reply_to TEXT, name TEXT NOT NULL,
      PRIMARY KEY (sender, address, name)
    ) WITHOUT ROWID;`);
  // Added by #64. A store of an earlier version does not have it.
  for (const table of ["texts", "agents", "ended"]) {
    if (db.prepare(`SELECT 1 FROM pragma_table_info('dash_chain_${table}') WHERE name = 'reported'`).get()) continue;
    db.exec(`ALTER TABLE dash_chain_${table} ADD COLUMN reported INTEGER NOT NULL DEFAULT 0`);
  }
  const addLimit = db.prepare("INSERT OR IGNORE INTO dash_text_limits VALUES (?, ?)");
  for (const [name, { first }] of Object.entries(textLimits)) addLimit.run(name, first);
  const limitOf = db.prepare("SELECT value FROM dash_text_limits WHERE name = ?");
  const limitsShown = db.prepare(`SELECT chain.value AS "limit", each.value AS perAgent FROM dash_text_limits chain, dash_text_limits each
    WHERE chain.name = 'chain' AND each.name = 'perAgent'`);
  const setLimit = db.prepare("UPDATE dash_text_limits SET value = ? WHERE name = ?");
  const limit = (name: LimitName) => Number(limitOf.get(name)!.value);
  // A text counts for its reader once it waits, not only once it was handed
  // over: a chat can learn that it waits without reading it. One whose handover
  // was cut off counts too. The first terms let SQLite use the partial indexes.
  // Of two that are equally deep, the one that this machine counted itself.
  const reached = db.prepare(`WITH deepest AS (SELECT depth, reported FROM (
      SELECT depth, reported FROM dash_chain_agents WHERE agent = ?1
      UNION ALL
      SELECT depth, reported FROM dash_chain_texts WHERE message IN (
        SELECT message FROM dash_deliveries WHERE agent = ?1 AND state IN ('queued', 'sent')
        UNION ALL
        SELECT message FROM dash_deliveries WHERE agent = ?1 AND state IN ('delivered', 'unknown') AND state = 'unknown'
      )) ORDER BY depth DESC, reported LIMIT 1)
    SELECT COALESCE((SELECT depth FROM deepest), 0) AS depth, COALESCE((SELECT reported FROM deepest), 0) AS reported,
    COALESCE((SELECT texts FROM dash_chain_written WHERE agent = ?1), 0) AS texts,
    (SELECT value FROM dash_text_limits WHERE name = 'chain') AS chain,
    (SELECT value FROM dash_text_limits WHERE name = 'perAgent') AS perAgent`);
  const heardBy = db.prepare("SELECT depth, reported FROM dash_chain_agents WHERE agent IN (SELECT value FROM json_each(?)) " +
    "ORDER BY depth DESC, reported LIMIT 1");
  const depthOf = db.prepare("SELECT depth FROM dash_chain_texts WHERE message = ?");
  const addText = db.prepare("INSERT INTO dash_chain_texts (message, depth, reported) VALUES (?, ?, ?)");
  const count = db.prepare("INSERT INTO dash_chain_written VALUES (?, 1) ON CONFLICT(agent) DO UPDATE SET texts = texts + 1");
  const answersOf = db.prepare(`SELECT COALESCE((SELECT texts FROM dash_chain_answers WHERE agent = ?), 0) AS texts,
    (SELECT value FROM dash_text_limits WHERE name = 'perAgent') AS perAgent`);
  const countAnswer = db.prepare("INSERT INTO dash_chain_answers VALUES (?, 1) ON CONFLICT(agent) DO UPDATE SET texts = texts + 1");
  const addFull = db.prepare("INSERT OR IGNORE INTO dash_copies_full VALUES (?, ?, ?, ?)");
  const forgetFull = db.prepare("DELETE FROM dash_copies_full WHERE sender = ?");
  const full = db.prepare("SELECT * FROM dash_copies_full ORDER BY at, sender");
  const hear = db.prepare("INSERT INTO dash_chain_agents (agent, depth, reported) SELECT ?, depth, reported FROM dash_chain_texts WHERE message = ? " +
    "ON CONFLICT(agent) DO UPDATE SET depth = max(depth, excluded.depth), reported = CASE WHEN excluded.depth > depth THEN excluded.reported " +
    "WHEN excluded.depth = depth THEN min(reported, excluded.reported) ELSE reported END");
  const addEnded = db.prepare(`INSERT OR IGNORE INTO dash_chain_ended (at, sender, address, reply_to, name, reported) SELECT ?1, ?2, ?3, ?4, ?5, ?6
    WHERE (SELECT COUNT(*) FROM dash_chain_ended) < ${mostEnded}
      AND (?6 = 0 OR (SELECT COUNT(*) FROM dash_chain_ended WHERE reported = 1) < ${mostReported})`);
  const ended = db.prepare("SELECT * FROM dash_chain_ended ORDER BY at, sender, address, name");
  const forgetEnded = db.prepare("DELETE FROM dash_chain_ended WHERE name = ?");
  // What a crash in between leaves is gone after the next reset. The counts go
  // last, because they say below that there is something to reset.
  const forget = ["ended", "agents", "texts", "written", "answers"].map(table => db.prepare(`DELETE FROM dash_chain_${table}`));
  // Nothing was written since, so an action of the operator costs nothing.
  let empty = !db.prepare("SELECT 1 FROM dash_chain_written UNION ALL SELECT 1 FROM dash_chain_answers LIMIT 1").get();
  const stoppedRow = (row: Record<string, unknown>): EndedChain => ({ at: Number(row.at), sender: String(row.sender),
    to: JSON.parse(String(row.address)) as Address, replyTo: row.reply_to === null ? null : String(row.reply_to) });

  return {
    limit,
    // Only the operator may decide this. No agent channel reaches it. Whoever a
    // lower limit had stopped may go on, so that is no news any more.
    setLimit(name: LimitName, value: number) {
      const before = limit(name);
      setLimit.run(z.int().min(1).max(textLimits[name].most).parse(value), name);
      if (value > before) forgetEnded.run(name);
    },
    // The depth of the next text of this agent. A refusal, with a record for the
    // operator, when that is too deep or it has written too many. news: the
    // record is new. heard: a depth that it reached elsewhere, at least.
    // reported: the same, but only another machine says so.
    next({ sender, to, replyTo }: Posted, at: number, heard = none, reported = 0): Depth | { refused: TextRefused; news: boolean } {
      const here = reached.get(sender) as Record<"depth" | "reported" | "texts" | "chain" | "perAgent", number>;
      const { texts, chain, perAgent } = here;
      const counted = Math.max(heard.reported ? 0 : heard.depth, here.reported ? 0 : here.depth);
      const depth = Math.max(here.depth, heard.depth, reported);
      const claimed = depth > counted;
      const name = depth >= chain ? "chain" : texts >= perAgent ? "perAgent" : null;
      if (!name) return { depth: depth + 1, reported: claimed };
      return { news: addEnded.run(at, sender, JSON.stringify(to), replyTo, name, Number(claimed && name === "chain")).changes > 0,
        refused: name === "chain"
          ? new TextRefused("chain_ended", `Agents have written ${chain} texts in a row without the operator. ${untilThen}`)
          : new TextRefused("write_limit", `This agent has written ${perAgent} texts to agents without the operator. ${untilThen}`) };
    },
    // The deepest text that any of these agents was handed.
    heardBy(agents: string[]): Depth {
      const row = heardBy.get(JSON.stringify(agents));
      return { depth: Number(row?.depth ?? 0), reported: row?.reported === 1 };
    },
    // The depth of a stored text. 0 when the operator took part since.
    depthOf: (message: number) => Number(depthOf.get(message)?.depth ?? 0),
    // The same for a text whose only reader is the operator. Null: it may go.
    nextAnswer({ sender, to, replyTo }: Posted, at: number): { refused: TextRefused; news: boolean } | null {
      const { texts, perAgent } = answersOf.get(sender) as Record<"texts" | "perAgent", number>;
      if (texts < perAgent) return null;
      return { news: addEnded.run(at, sender, JSON.stringify(to), replyTo, "perAgent", 0).changes > 0,
        refused: new TextRefused("write_limit", `This agent has written ${perAgent} texts to the operator without an answer. ${untilThen}`) };
    },
    // Inside the transaction that stores that text.
    addAnswer(sender: string) {
      countAnswer.run(sender);
      empty = false;
    },
    // A text was refused because the orchestrator has no place for its copy. True
    // when that is news. It is over once a copy of this sender was stored.
    copyRefused: ({ sender, to, replyTo }: Posted, at: number) => addFull.run(sender, at, JSON.stringify(to), replyTo).changes > 0,
    copyStored(sender: string) { forgetFull.run(sender); },
    copiesFull: () => full.all().map(stoppedRow),
    // Inside the transaction that stores the text.
    add(message: number, sender: string, { depth, reported }: Depth) {
      addText.run(message, depth, Number(reported));
      count.run(sender);
      empty = false;
    },
    // This agent was handed this text.
    heard(agent: string, message: number) { hear.run(agent, message); },
    // For the view: the limits, and whom one has stopped since the last reset.
    report: (): Omit<NonNullable<WorkspaceView["chains"]>, "copiesFull"> => ({
      ...limitsShown.get() as { limit: number; perAgent: number }, mostLimit: textLimits.chain.most, mostPerAgent: textLimits.perAgent.most,
      ended: ended.all().map(row => ({ ...stoppedRow(row), limit: row.name as NonNullable<EndedChain["limit"]>,
        ...row.reported === 1 && { reported: true as const } }))
    }),
    // Every chain and count starts again. A text that still waits counts as a new
    // start. False when there was nothing to reset. Outside a transaction.
    reset() {
      if (empty) return false;
      for (const table of forget) table.run();
      empty = true;
      return true;
    }
  };
}
