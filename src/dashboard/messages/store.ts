import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { Role } from "../../../dashboard/src/contracts.js";
import { redact } from "./redact.js";

// What a delivery can be inside the service. "sent" has left and has no
// outcome yet. "withdrawn" never left and never will: the operator took it back,
// a correction replaced it, or it is an answer that is only recorded.
export type State = "queued" | "sent" | "delivered" | "acknowledged" | "accepted" | "failed"
  | "unsupported" | "unknown" | "withdrawn";

export type MessageRow = {
  seq: number; operation: string; digest: string; sender: string; kind: string; address: string;
  body: string; at: number; task: string | null; reply_to: number | null; ack: number;
  superseded_by: number | null;
  // 1 when the operator confirmed this text although it looks like it holds a secret.
  confirmed: number;
};
export type DeliveryRow = {
  message: number; position: number; agent: string; copy: number; state: State;
  reason: string | null; request: string | null; changed: number;
  // Who held this waiting text before the role changed its primary session.
  moved_from: string | null;
};
// With when its text was written and the role whose primary it is for, if any.
// origin: the other computer of the operator on which he wrote it, or null.
export type Addressed = DeliveryRow & { at: number; sender: string; role: Role | null; origin: string | null };
export type Waiting = Addressed & { body: string; operation: string };
// Who wrote a waiting text, when and whom it is for, without its body.
export type WaitingRoute = Pick<DeliveryRow, "message" | "agent" | "copy"> & { at: number; sender: string; role: Role | null; origin: string | null };
export type Filter = { before: number | null; task: string | null; search: string | null;
  important: boolean; limit: number };

// request is the transport's own replay identity. It is unique, so one
// outcome can never settle two deliveries. No column holds a secret, except the
// body of a text that the operator confirmed. dash_confirmed names those. It is a
// table of its own, so an older version still opens the store and masks them on the page.
// dash_let_go names the messages from a remote browser that the operator let pass a limit on
// wakes. To an older version they are like any other message. Its rows stay on purpose: each is
// for one message, and no number is given twice. If messages are ever deleted, their rows here
// have to go with them.
const schema = `
  CREATE TABLE IF NOT EXISTS dash_messages (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    operation TEXT NOT NULL UNIQUE,
    digest TEXT NOT NULL,
    sender TEXT NOT NULL,
    kind TEXT NOT NULL,
    address TEXT NOT NULL,
    body TEXT NOT NULL,
    at INTEGER NOT NULL,
    task TEXT,
    reply_to INTEGER REFERENCES dash_messages (seq),
    ack INTEGER NOT NULL,
    superseded_by INTEGER REFERENCES dash_messages (seq)
  );
  CREATE TABLE IF NOT EXISTS dash_confirmed (message INTEGER PRIMARY KEY REFERENCES dash_messages (seq));
  CREATE TABLE IF NOT EXISTS dash_let_go (message INTEGER PRIMARY KEY REFERENCES dash_messages (seq));
  CREATE INDEX IF NOT EXISTS dash_messages_own ON dash_messages (seq) WHERE operation >= 'own:' AND operation < 'own;';
  CREATE INDEX IF NOT EXISTS dash_messages_other ON dash_messages (seq) WHERE operation < 'own:' OR operation >= 'own;';
  CREATE INDEX IF NOT EXISTS dash_messages_task ON dash_messages (task, seq) WHERE task IS NOT NULL;
  CREATE TABLE IF NOT EXISTS dash_deliveries (
    message INTEGER NOT NULL REFERENCES dash_messages (seq),
    agent TEXT NOT NULL,
    position INTEGER NOT NULL,
    copy INTEGER NOT NULL,
    state TEXT NOT NULL,
    reason TEXT,
    request TEXT UNIQUE,
    changed INTEGER NOT NULL,
    moved_from TEXT,
    PRIMARY KEY (message, agent)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS dash_deliveries_open ON dash_deliveries (agent, message)
    WHERE state IN ('queued', 'sent');
  CREATE INDEX IF NOT EXISTS dash_deliveries_unread ON dash_deliveries (agent, message)
    WHERE state IN ('delivered', 'unknown');
  CREATE INDEX IF NOT EXISTS dash_deliveries_failed ON dash_deliveries (agent, reason) WHERE state = 'failed';
`;
// Why a text that nobody took in time failed. Stored rows are counted by these
// words, so words that change stay here for the rows that hold them. The last ones
// are from before the operator could set the time.
export const lapsed = "Not sent. It waited longer than a message may wait. Send it again if it still applies.";
export const lapsedOnce = "Not sent. It waited longer than a text may wait. Send it again if it still applies.";
const lapsedBefore = "Not sent. It waited longer than two hours. Send it again if it still applies.";
const problem = "('failed', 'unsupported', 'unknown')";
// Waiting text for a role: addressed to the role, or the orchestrator's copy.
const forRole = `(CASE WHEN copy = 1 THEN ?2 = 'orchestrator' ELSE (SELECT json_extract(address, '$.kind') = 'role'
  AND json_extract(address, '$.role') = ?2 FROM dash_messages WHERE seq = message) END)`;
// The first term lets SQLite use the partial index, so settled rows cost nothing.
const isQueued = "state IN ('queued', 'sent') AND state = 'queued'";
const ofRole = `${isQueued} AND agent = ?1 AND ${forRole}`;
// The same rule for one row d of message m: the role, or null for any other text.
const roleOf = `CASE WHEN d.copy = 1 THEN 'orchestrator'
  WHEN json_extract(m.address, '$.kind') = 'role' THEN json_extract(m.address, '$.role') END`;
// The operation of a text that the operator wrote on another computer of his names
// that one. No other operation begins like this.
export const ownOperation = (machine: string, id: string) => `own:${machine}:${id}`;
export const originOf = (operation: string) => /^own:([a-f0-9]{32}):/.exec(operation)?.[1] ?? null;
const origin = "CASE WHEN m.operation LIKE 'own:%' THEN substr(m.operation, 5, 32) END AS origin";
const queued = "d.state IN ('queued', 'sent') AND d.state = 'queued'";

// Also for a transport that reads what became of its texts and is built first.
export const createTables = (db: DatabaseSync) => db.exec(schema);

export function openStore(db: DatabaseSync) {
  createTables(db);
  const prepare = <Row>(sql: string) => {
    const statement = db.prepare(sql);
    return {
      get: (...values: SQLInputValue[]) => statement.get(...values) as Row | undefined,
      all: (...values: SQLInputValue[]) => statement.all(...values) as Row[],
      run: (...values: SQLInputValue[]) => statement.run(...values)
    };
  };
  const row = "m.*, EXISTS (SELECT 1 FROM dash_confirmed c WHERE c.message = m.seq) AS confirmed";
  const confirmText = prepare("INSERT INTO dash_confirmed (message) VALUES (?)");
  // Asked for each waiting text, so this costs no statement. Few texts are in it.
  const confirmed = new Set(prepare<{ message: number }>("SELECT message FROM dash_confirmed").all().map(item => item.message));
  const insertMessage = prepare(`INSERT INTO dash_messages
    (operation, digest, sender, kind, address, body, at, task, reply_to, ack) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertDelivery = prepare(`INSERT INTO dash_deliveries
    (message, agent, position, copy, state, reason, changed) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const byOperation = prepare<MessageRow>(`SELECT ${row} FROM dash_messages m WHERE m.operation = ?`);
  const bySeq = prepare<MessageRow>(`SELECT ${row} FROM dash_messages m WHERE m.seq = ?`);
  const total = prepare<{ total: number }>("SELECT COUNT(*) AS total FROM dash_messages");
  // At most half of them came from other computers of the operator, so that no such
  // computer pushes everything else off the page. Each half reads only the rows that it
  // shows, however many are stored. SQLite would choose another index by itself.
  const newest = prepare<MessageRow>(
    `SELECT * FROM (SELECT ${row} FROM dash_messages m WHERE m.seq IN (
      SELECT seq FROM (SELECT seq FROM dash_messages INDEXED BY dash_messages_own
        WHERE operation >= 'own:' AND operation < 'own;' ORDER BY seq DESC LIMIT ?2)
      UNION ALL SELECT seq FROM (SELECT seq FROM dash_messages INDEXED BY dash_messages_other
        WHERE operation < 'own:' OR operation >= 'own;' ORDER BY seq DESC LIMIT ?1))
      ORDER BY m.seq DESC LIMIT ?1) ORDER BY seq`);
  // The search finds a message only by what a page shows of it, as textOf() in views.ts makes it. Or
  // its hits would spell out letter by letter what is masked there. It is asked in this one
  // statement: rows that are taken out later would leave an empty page with a cursor behind, and
  // that tells of the hit too. Of a text that nobody confirmed the stored one is never asked, not even
  // first: the mark has letters of its own, and "d" would find it only beside a hidden "d".
  db.function("dash_masked", { deterministic: true }, text => redact(String(text)));
  const page = prepare<MessageRow>(`SELECT ${row} FROM dash_messages m
    WHERE (?1 IS NULL OR m.seq < ?1) AND (?2 IS NULL OR m.task = ?2)
      AND (?3 IS NULL OR (CASE WHEN confirmed THEN m.body ELSE dash_masked(m.body) END) LIKE ?3 ESCAPE '\\' OR m.sender LIKE ?3 ESCAPE '\\'
        OR m.kind LIKE ?3 ESCAPE '\\' OR m.task LIKE ?3 ESCAPE '\\')
      AND (?4 = 0 OR EXISTS (SELECT 1 FROM dash_deliveries d
        WHERE d.message = m.seq AND d.state IN ${problem}))
    ORDER BY m.seq DESC LIMIT ?5`);
  const deliveriesIn = prepare<Addressed>(`SELECT d.*, m.at, m.sender, ${roleOf} AS role, ${origin} FROM dash_deliveries d
    JOIN dash_messages m ON m.seq = d.message
    WHERE d.message IN (SELECT value FROM json_each(?)) ORDER BY d.message, d.position`);
  const delivery = prepare<DeliveryRow>("SELECT * FROM dash_deliveries WHERE message = ? AND agent = ?");
  const byRequest = prepare<DeliveryRow>("SELECT * FROM dash_deliveries WHERE request = ?");
  // One rule for the action that lets them go and for the number in the view.
  const isAfar = "d.copy = 0 AND m.sender = 'operator' AND m.operation GLOB 'send:relay:*'";
  const fromAfar = `FROM dash_deliveries d JOIN dash_messages m ON m.seq = d.message LEFT JOIN dash_let_go g ON g.message = d.message
    WHERE ${queued} AND ${isAfar}`;
  const letGo = prepare(`INSERT INTO dash_let_go SELECT DISTINCT d.message ${fromAfar} AND g.message IS NULL`);
  const waitsFromAfar = prepare<{ waiting: number; messages: number; chats: number }>(`SELECT COUNT(DISTINCT d.message) AS waiting,
    COUNT(DISTINCT d.message) FILTER (WHERE g.message IS NULL) AS messages, COUNT(DISTINCT d.agent) FILTER (WHERE g.message IS NULL) AS chats ${fromAfar}`);
  const isLetGo = prepare("SELECT 1 FROM dash_let_go WHERE message = ?");
  // GLOB, because LIKE ignores case, and RELAY:1 is an id of the machine.
  const open = prepare<{ operator: number; own: number; afar: number; agents: number; copies: number; sender: number; senderCopies: number }>(`SELECT
      COUNT(*) FILTER (WHERE d.copy = 0 AND m.sender = 'operator' AND m.operation NOT LIKE 'own:%' AND m.operation NOT GLOB 'send:relay:*') AS operator,
      COUNT(*) FILTER (WHERE d.copy = 0 AND m.sender = 'operator' AND m.operation LIKE 'own:%') AS own,
      COUNT(*) FILTER (WHERE d.copy = 0 AND m.sender = 'operator' AND m.operation GLOB 'send:relay:*') AS afar,
      COUNT(*) FILTER (WHERE d.copy = 0 AND m.sender <> 'operator') AS agents,
      COUNT(*) FILTER (WHERE d.copy = 1) AS copies,
      COUNT(*) FILTER (WHERE d.copy = 0 AND m.sender = ?2) AS sender,
      COUNT(*) FILTER (WHERE d.copy = 1 AND m.sender = ?2) AS senderCopies
    FROM dash_deliveries d JOIN dash_messages m ON m.seq = d.message WHERE d.agent = ?1 AND d.state IN ('queued', 'sent')`);
  const waiting = prepare<Waiting>(`SELECT d.*, m.sender, m.operation, m.body, m.at, ${roleOf} AS role, ${origin} FROM dash_deliveries d
    JOIN dash_messages m ON m.seq = d.message WHERE d.agent = ? AND ${queued} ORDER BY d.message`);
  const waitingRoles = prepare<{ role: Role }>(`SELECT DISTINCT ${roleOf} AS role FROM dash_deliveries d
    JOIN dash_messages m ON m.seq = d.message WHERE ${queued} AND role IS NOT NULL ORDER BY role`);
  const oldest = prepare<{ at: number | null }>(`SELECT MIN(m.at) AS at FROM dash_deliveries d
    JOIN dash_messages m ON m.seq = d.message WHERE ${queued}`);
  const countBefore = prepare<{ total: number }>(`SELECT COUNT(*) AS total FROM dash_deliveries d
    JOIN dash_messages m ON m.seq = d.message WHERE ${queued} AND m.at < ?`);
  const expire = prepare(`UPDATE dash_deliveries AS d SET state = 'failed', reason = ?1, changed = ?2
    WHERE ${queued} AND (SELECT at FROM dash_messages WHERE seq = d.message) < ?3`);
  const waitingRoutes = prepare<WaitingRoute & { afar: number }>(`SELECT d.message, d.agent, d.copy, m.sender, m.at, ${roleOf} AS role, ${origin}, ${isAfar} AS afar FROM dash_deliveries d INDEXED BY dash_deliveries_open
    JOIN dash_messages m ON m.seq = d.message WHERE ${queued} ORDER BY d.message, d.position`);
  // Handed over and not confirmed, by age. A replaced text is not worth reading twice.
  const unread = "FROM dash_deliveries d JOIN dash_messages m ON m.seq = d.message WHERE d.agent = ? " +
    "AND d.state IN ('delivered', 'unknown') AND m.at >= ? AND m.superseded_by IS NULL";
  const unconfirmed = prepare<Omit<WaitingRoute, "at"> & { state: State }>(
    `SELECT d.message, d.agent, d.copy, d.state, m.sender, ${roleOf} AS role, ${origin} ${unread} AND d.message > ? ORDER BY d.message LIMIT ?`);
  const unconfirmedCount = prepare<{ total: number }>(`SELECT COUNT(*) AS total ${unread}`);
  const lapsedTexts = prepare<{ agent: string; total: number }>(`SELECT d.agent, COUNT(*) AS total
    FROM dash_deliveries d JOIN dash_messages m ON m.seq = d.message
    WHERE d.state = 'failed' AND d.reason IN (?, ?, ?) AND m.sender <> 'operator' GROUP BY d.agent`);
  const waitingAgents = prepare<{ agent: string }>(
    `SELECT DISTINCT agent FROM dash_deliveries WHERE ${isQueued} ORDER BY agent`);
  const move = prepare(`UPDATE dash_deliveries SET state = ?, reason = ?, request = ?, changed = ?
    WHERE message = ? AND agent = ?`);
  const explain = prepare(`UPDATE dash_deliveries SET reason = ?1, changed = ?2
    WHERE ${isQueued} AND (?3 IS NULL OR agent = ?3) AND reason IS NOT ?1`);
  const lose = prepare(`UPDATE dash_deliveries SET state = 'unknown', reason = ?, changed = ?
    WHERE state IN ('queued', 'sent') AND state = 'sent'`);
  const supersede = prepare(`UPDATE dash_messages SET superseded_by = ?1 WHERE task = ?2 AND seq < ?1
    AND kind IN ('instruction', 'correction') AND superseded_by IS NULL
    AND (?3 = 'operator' OR sender = ?3 OR (?4 = 1 AND sender <> 'operator'))`);
  const takeBack = prepare(`UPDATE dash_deliveries SET state = 'withdrawn', reason = ?, changed = ?
    WHERE state = 'queued' AND message = ?`);
  const withdraw = prepare(`UPDATE dash_deliveries SET state = 'withdrawn', reason = ?, changed = ?
    WHERE ${isQueued} AND (SELECT superseded_by FROM dash_messages WHERE seq = message) = ?`);
  const handOver = prepare(`UPDATE dash_deliveries SET agent = ?3, moved_from = ?1, reason = NULL, changed = ?4
    WHERE ${ofRole} AND NOT EXISTS (SELECT 1 FROM dash_deliveries other
      WHERE other.message = dash_deliveries.message AND other.agent = ?3)
    AND NOT EXISTS (SELECT 1 FROM dash_messages own WHERE own.seq = dash_deliveries.message AND own.sender = ?3)`);
  const holders = prepare<{ agent: string }>(`SELECT DISTINCT agent FROM dash_deliveries
    WHERE ${isQueued} AND agent <> ?1 AND ${forRole} ORDER BY agent`);
  const dropDouble = prepare(`UPDATE dash_deliveries SET state = 'withdrawn', reason = ?3, changed = ?4
    WHERE ${ofRole}`);

  return {
    // All or nothing. Never open while a text is handed to a transport.
    atomic<T>(work: () => T): T {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    insertMessage(row: Omit<MessageRow, "seq" | "superseded_by" | "confirmed">) {
      return Number(insertMessage.run(row.operation, row.digest, row.sender, row.kind, row.address, row.body,
        row.at, row.task, row.reply_to, row.ack).lastInsertRowid);
    },
    // In the transaction of its text. Call remember() after it, because a rollback
    // gives the number to another text.
    confirmText(message: number) { confirmText.run(message); },
    remember(message: number) { confirmed.add(message); },
    isConfirmed: (message: number) => confirmed.has(message),
    insertDelivery(row: Omit<DeliveryRow, "request" | "moved_from">) {
      insertDelivery.run(row.message, row.agent, row.position, row.copy, row.state, row.reason, row.changed);
    },
    byOperation: (operation: string) => byOperation.get(operation),
    bySeq: (seq: number) => bySeq.get(seq),
    total: () => total.get()!.total,
    newest: (limit: number) => newest.all(limit, Math.floor(limit / 2)),
    page: (filter: Filter) =>
      page.all(filter.before, filter.task, filter.search, filter.important ? 1 : 0, filter.limit),
    deliveriesIn: (messages: number[]) => deliveriesIn.all(JSON.stringify(messages)),
    delivery: (message: number, agent: string) => delivery.get(message, agent),
    byRequest: (request: string) => byRequest.get(request),
    // The texts that wait or are under way for this agent, by who fills the place.
    open: (agent: string, sender: string) => open.get(agent, sender)!,
    waiting: (agent: string) => waiting.all(agent),
    // The roles that any text waits for.
    waitingRoles: () => waitingRoles.all().map(row => row.role),
    // When the oldest waiting text was written, or null.
    oldest: () => oldest.get()!.at,
    // How many waiting texts were written before a time, once for each reader.
    countBefore: (before: number) => countBefore.get(before)!.total,
    // Fails waiting texts written before a time. Returns how many.
    expire: (before: number, reason: string, at: number) => Number(expire.run(reason, at, before).changes),
    // Every waiting text of the workspace, without its body.
    waitingRoutes: () => waitingRoutes.all(),
    // How many texts of agents each agent did not take in time, copies too.
    lapsed: () => lapsedTexts.all(lapsed, lapsedOnce, lapsedBefore),
    unconfirmed: (agent: string, since: number, after: number, limit: number) => unconfirmed.all(agent, since, after, limit),
    unconfirmedCount: (agent: string, since: number) => unconfirmedCount.get(agent, since)!.total,
    waitingAgents: () => waitingAgents.all().map(row => row.agent),
    move(row: Pick<DeliveryRow, "message" | "agent">, state: State, reason: string | null,
      request: string | null, at: number) {
      move.run(state, reason, request, at, row.message, row.agent);
    },
    // Says why queued texts wait, for one agent or for all. Returns how many changed.
    explain: (reason: string, at: number, agent: string | null) => Number(explain.run(reason, at, agent).changes),
    // Every message from a remote browser that waits now. messages and chats leave out those that were let go before.
    fromAfar: () => ({ ...waitsFromAfar.get()! }),
    letGo() { letGo.run(); },
    isLetGo: (message: number) => isLetGo.get(message) !== undefined,
    // A text that left before a restart has no outcome that can still arrive.
    lose: (reason: string, at: number) => Number(lose.run(reason, at).changes),
    // By authority: the operator replaces any text, the orchestrator any text of
    // an agent, and another agent only its own. Equal authority replaces nothing.
    supersede: (correction: number, task: string, sender: string, lead: boolean) =>
      Number(supersede.run(correction, task, sender, Number(lead)).changes),
    // Takes back what still waits of one message. Returns how many rows.
    takeBack: (message: number, reason: string, at: number) => Number(takeBack.run(reason, at, message).changes),
    withdraw: (correction: number, reason: string, at: number) => Number(withdraw.run(reason, at, correction).changes),
    // Everybody but the new primary for whom text of this role still waits.
    holders: (to: string, role: string) => holders.all(to, role).map(row => row.agent),
    // Moves waiting text of a role to its new primary. Returns how many moved.
    handOver: (from: string, role: string, to: string, at: number) =>
      Number(handOver.run(from, role, to, at).changes),
    // What is left was written by the new primary or reaches it already. One is enough.
    dropDouble: (from: string, role: string, reason: string, at: number) =>
      Number(dropDouble.run(from, role, reason, at).changes)
  };
}
export type Store = ReturnType<typeof openStore>;
