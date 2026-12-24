// How long texts between agents have gone on without the operator. A text is
// one deeper than the deepest one that its sender was handed, so two agents that
// answer each other reach the limit, whether they reply or write anew. Stored,
// so a restart does not start the count again.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { MessageRefused } from "./input.js";

// The start value of AR12. What counts is the stored one.
export const firstChainLimit = 10;
const setting = z.int().min(1).max(1_000);

export class ChainEnded extends MessageRefused {
  constructor(limit: number) {
    super("capacity", `Agents have written ${limit} texts in a row without the operator. ` +
      "No more are taken until the operator acts in the dashboard.");
  }
}

export function openChains(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS dash_text_settings (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), chain INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO dash_text_settings VALUES (1, ${firstChainLimit});
    CREATE TABLE IF NOT EXISTS dash_chain_texts (message INTEGER PRIMARY KEY, depth INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS dash_chain_agents (agent TEXT PRIMARY KEY, depth INTEGER NOT NULL) WITHOUT ROWID;`);
  const limitOf = db.prepare("SELECT chain FROM dash_text_settings");
  const setLimit = db.prepare("UPDATE dash_text_settings SET chain = ?");
  const depthOf = db.prepare("SELECT depth FROM dash_chain_agents WHERE agent = ?");
  const addText = db.prepare("INSERT INTO dash_chain_texts VALUES (?, ?)");
  const hear = db.prepare("INSERT INTO dash_chain_agents SELECT ?, depth FROM dash_chain_texts WHERE message = ? " +
    "ON CONFLICT(agent) DO UPDATE SET depth = max(depth, excluded.depth)");
  const forget = [db.prepare("DELETE FROM dash_chain_agents"), db.prepare("DELETE FROM dash_chain_texts")];
  // Nothing to end, so an action of the operator costs nothing.
  let empty = !db.prepare("SELECT 1 FROM dash_chain_texts LIMIT 1").get();
  const limit = () => Number(limitOf.get()!.chain);

  return {
    limit,
    // Only the operator may decide this. No agent channel reaches it.
    setLimit(value: number) { setLimit.run(setting.parse(value)); },
    // The depth of the next text of this agent. Throws when that is too deep.
    next(sender: string) {
      const depth = Number(depthOf.get(sender)?.depth ?? 0) + 1;
      const most = limit();
      if (depth > most) throw new ChainEnded(most);
      return depth;
    },
    add(message: number, depth: number) {
      addText.run(message, depth);
      empty = false;
    },
    // This agent was handed this text.
    heard(agent: string, message: number) { hear.run(agent, message); },
    // The operator acted. A text that still waits counts as a new start. The
    // texts go last: a crash in between leaves them for the next action.
    reset() {
      if (empty) return;
      for (const table of forget) table.run();
      empty = true;
    }
  };
}
