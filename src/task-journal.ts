import type { DatabaseSync } from "node:sqlite";
import { Denied } from "./protocol.js";
import { createTask, transition, type Task } from "./task-lifecycle.js";

type Command = Parameters<typeof transition>[2];

// SQLite folds ASCII only. Upper case depends on no neighbouring letter, so
// a part of a text always folds to the same part of the folded text.
const fold = (text: string) => text.toUpperCase().normalize("NFC");

// The service owns the connection. Its authorization and receipt writes
// share a transaction with the journal via record().
export class TaskJournal {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS task_history (
      task_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      action TEXT NOT NULL,
      snapshot TEXT NOT NULL,
      PRIMARY KEY (task_id, version)
    )`);
    // For entries() below. The text to find must be folded already.
    db.function("dash_matches", { varargs: true, deterministic: true }, (find, ...texts) =>
      Number(texts.some(text => typeof text === "string" && fold(text).includes(String(find)))));
  }

  private append(id: string, action: string, task: Task) {
    this.db.prepare(
      "INSERT INTO task_history (task_id, version, action, snapshot) VALUES (?, ?, ?, ?)"
    ).run(id, task.version, action, JSON.stringify(task));
    return task;
  }

  record(id: string, action: string, snapshot: Task) {
    if (!this.db.isTransaction) throw Error("Journal write outside transaction");
    return this.append(id, action, snapshot);
  }

  page(after: number, limit: number) {
    return this.db.prepare(
      "SELECT rowid AS cursor,task_id FROM task_history " +
      "WHERE version=1 AND rowid>? ORDER BY rowid LIMIT ?"
    ).all(after, limit);
  }

  // AR4.14 dashboard reads start. No writes.
  // The most recently changed finished tasks and the unfinished ones that
  // time out first, so an overdue task is never the one left out. Up to each
  // limit, oldest created first, and how many tasks exist in all. evidence is the
  // last note that was not a result report, so a hold keeps its reason.
  latest(open: number, closed: number) {
    const rows = this.db.prepare(`
      WITH newest AS (
        SELECT task_id, max(version) AS version, min(rowid) AS created
        FROM task_history GROUP BY task_id
      ), state AS (
        SELECT n.task_id, n.version, n.created,
          json_extract(h.snapshot, '$.changedAt') AS changed,
          coalesce(json_extract(h.snapshot, '$.timeoutMs'), 0) AS timeout,
          json_extract(h.snapshot, '$.phase')
            IN ('completed', 'cancelled', 'failed', 'superseded') AS closed
        FROM newest AS n JOIN task_history AS h USING (task_id, version)
      ), ranked AS (
        SELECT *, count(*) OVER () AS total, row_number() OVER (
          PARTITION BY closed
          ORDER BY iif(closed, -changed, changed + timeout), iif(closed, -created, created)) AS place
        FROM state
      )
      SELECT r.task_id AS id, r.total AS total, h.snapshot AS snapshot, (
        SELECT json_extract(e.snapshot, '$.evidence') FROM task_history AS e
        WHERE e.task_id=r.task_id AND e.action<>'report'
          AND json_extract(e.snapshot, '$.evidence') IS NOT NULL
        ORDER BY e.version DESC LIMIT 1) AS evidence
      FROM ranked AS r JOIN task_history AS h USING (task_id, version)
      WHERE r.place <= CASE r.closed WHEN 1 THEN ? ELSE ? END
      ORDER BY r.created`).all(closed, open);
    return {
      total: Number(rows[0]?.total ?? 0),
      rows: rows.map(row => ({
        id: String(row.id), snapshot: JSON.parse(String(row.snapshot)) as Task,
        evidence: typeof row.evidence === "string" ? row.evidence : null
      }))
    };
  }

  // Since when each of these tasks waits for the operator in the way it does
  // now. Later versions that still wait for the same thing do not count. The
  // request starts anew with another revision, after a hold, and after an
  // approval that was valid when it was recorded (its mark is the policy then).
  waitingSince(ids: readonly string[]) {
    const stage = (row: string) => `CASE WHEN json_extract(${row}.snapshot, '$.phase') IN ('created', 'delivered')
      THEN 'assignment' ELSE json_extract(${row}.snapshot, '$.phase') END`;
    return new Map(this.db.prepare(`
      WITH newest AS (
        SELECT task_id, max(version) AS version FROM task_history
        WHERE task_id IN (SELECT value FROM json_each(?)) GROUP BY task_id
      ), latest AS (
        SELECT n.task_id, n.version, ${stage("h")} AS stage, json_extract(h.snapshot, '$.revision') AS revision
        FROM newest AS n JOIN task_history AS h USING (task_id, version)
      ), begun AS (
        SELECT l.task_id, min(l.version, 1 + coalesce((
          SELECT p.version FROM task_history AS p
          WHERE p.task_id=l.task_id AND (${stage("p")}<>l.stage
            OR json_extract(p.snapshot, '$.revision')<>l.revision
            OR json_extract(p.snapshot, '$.hold') IS NOT NULL
            OR json_extract(p.snapshot, iif(l.stage='assignment', '$.assignmentApproved', '$.approval'))
              =json_extract(p.snapshot, '$.policy'))
          ORDER BY p.version DESC LIMIT 1), 0)) AS version
        FROM latest AS l
      )
      SELECT b.task_id AS id, json_extract(h.snapshot, '$.changedAt') AS since
      FROM begun AS b JOIN task_history AS h USING (task_id, version)`).all(JSON.stringify(ids))
      .map(row => [String(row.id), Number(row.since)]));
  }

  // One page of recorded changes, newest first, below the row cursor `before`.
  // A filter looks at no more than `scan` rows. rest is the cursor for what
  // it did not reach, zero when it reached the start. search ignores case.
  // prior is the revision one version earlier.
  entries(filter: {
    before: number | null; limit: number; scan: number; taskId: string | null;
    actions: readonly string[] | null; search: string | null;
  }) {
    let top = filter.before ?? Number.MAX_SAFE_INTEGER, floor = 0;
    if (filter.taskId !== null || filter.actions || filter.search !== null) {
      top = filter.before ?? Number(this.db.prepare("SELECT max(rowid) AS last FROM task_history").get()?.last ?? 0) + 1;
      floor = Math.max(0, top - filter.scan);
    }
    const rows = this.db.prepare(`
      SELECT h.rowid AS cursor, h.task_id AS id, h.action AS action, h.snapshot AS snapshot, (
        SELECT json_extract(p.snapshot, '$.revision') FROM task_history AS p
        WHERE p.task_id=h.task_id AND p.version=h.version-1) AS prior
      FROM task_history AS h
      WHERE h.rowid < :top AND h.rowid >= :floor
        AND (:task IS NULL OR h.task_id = :task)
        AND (:actions IS NULL OR h.action IN (SELECT value FROM json_each(:actions)))
        AND (:search IS NULL OR dash_matches(:search, h.task_id, h.action,
          json_extract(h.snapshot, '$.title'), json_extract(h.snapshot, '$.actor'),
          json_extract(h.snapshot, '$.evidence')))
      ORDER BY h.rowid DESC LIMIT :limit`).all({
      top, floor, task: filter.taskId, limit: filter.limit,
      search: filter.search === null ? null : fold(filter.search),
      actions: filter.actions && JSON.stringify(filter.actions)
    }).map(row => ({
      cursor: Number(row.cursor), id: String(row.id), action: String(row.action),
      snapshot: JSON.parse(String(row.snapshot)) as Task,
      prior: row.prior === null ? null : Number(row.prior)
    }));
    return { rows, rest: floor > 1 ? floor : 0 };
  }
  // AR4.14 dashboard reads end.

  activeCount() {
    const row = this.db.prepare(`
      SELECT count(*) AS total FROM task_history
      WHERE (task_id, version) IN (
        SELECT task_id, max(version) FROM task_history GROUP BY task_id
      ) AND json_extract(snapshot, '$.activeRevision') IS NOT NULL
    `).get();
    return Number(row?.total);
  }

  // How many open tasks each of these sessions owns, and how many of them run.
  openOf(owners: readonly string[]) {
    return new Map(this.db.prepare(`
      SELECT json_extract(snapshot, '$.owner') AS owner, count(*) AS open, sum(json_extract(snapshot, '$.phase')='running') AS running
      FROM task_history WHERE (task_id, version) IN (
        SELECT task_id, max(version) FROM task_history GROUP BY task_id
      ) AND json_extract(snapshot, '$.owner') IN (SELECT value FROM json_each(?))
        AND json_extract(snapshot, '$.phase') NOT IN ('completed', 'cancelled', 'failed', 'superseded')
      GROUP BY owner`).all(JSON.stringify(owners))
      .map(row => [String(row.owner), { tasks: Number(row.open), running: Number(row.running) }]));
  }

  // Every open task that this session owns or directs, oldest first.
  openFor(session: string) {
    return this.db.prepare(`
      SELECT task_id AS id, snapshot FROM task_history WHERE (task_id, version) IN (
        SELECT task_id, max(version) FROM task_history GROUP BY task_id
      ) AND json_extract(snapshot, '$.phase') NOT IN ('completed', 'cancelled', 'failed', 'superseded')
        AND ?1 IN (json_extract(snapshot, '$.owner'), json_extract(snapshot, '$.origin'))
      ORDER BY rowid`).all(session)
      .map(row => [String(row.id), JSON.parse(String(row.snapshot)) as Task] as const);
  }

  // The tasks that may ask before they are sent, accepted or started.
  unstarted() {
    return this.db.prepare(`
      SELECT task_id AS id, snapshot FROM task_history WHERE (task_id, version) IN (
        SELECT task_id, max(version) FROM task_history GROUP BY task_id
      ) AND json_extract(snapshot, '$.phase') IN ('created', 'delivered', 'accepted')
      ORDER BY rowid`).all()
      .map(row => [String(row.id), JSON.parse(String(row.snapshot)) as Task] as const);
  }

  // What create needs to know, in one statement: whether the name is used
  // and how many tasks are not closed.
  admission(id: string) {
    const row = this.db.prepare(`
      SELECT EXISTS(SELECT 1 FROM task_history WHERE task_id=?) AS taken, count(*) AS open
      FROM task_history WHERE (task_id, version) IN (
        SELECT task_id, max(version) FROM task_history GROUP BY task_id
      ) AND json_extract(snapshot, '$.phase') NOT IN
        ('completed', 'cancelled', 'failed', 'superseded')
    `).get(id);
    return { taken: row?.taken !== 0, open: Number(row?.open) };
  }

  history(id: string, version: number): Task {
    const row = this.db.prepare(
      "SELECT snapshot FROM task_history WHERE task_id=? AND version=?"
    ).get(id, version);
    if (typeof row?.snapshot !== "string") throw new Denied("unknown_version");
    return JSON.parse(row.snapshot);
  }

  create(id: string, now: number) {
    if (!id.trim()) throw new Denied("missing_task");
    return this.append(id, "create", createTask(now));
  }

  current(id: string): Task {
    const row = this.db.prepare(
      "SELECT snapshot FROM task_history WHERE task_id = ? ORDER BY version DESC LIMIT 1"
    ).get(id);
    if (!row || typeof row.snapshot !== "string") throw new Denied("unknown_task");
    return JSON.parse(row.snapshot);
  }

  // Only the exclusive service owner may call this on startup, before
  // admitting clients. Opening another reader must never interrupt work.
  recoverRunning(now: number) {
    const running = this.db.prepare(`SELECT task_id, version FROM task_history
      WHERE (task_id, version) IN (
        SELECT task_id, max(version) FROM task_history GROUP BY task_id
      ) AND json_extract(snapshot, '$.phase') = 'running'`).all();
    for (const row of running) {
      this.apply(String(row.task_id), Number(row.version), { kind: "interrupt" }, now);
    }
    return running.length;
  }

  apply(id: string, version: number, command: Command, now: number) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const updated = transition(this.current(id), version, command, now);
      this.append(id, command.kind, updated);
      this.db.exec("COMMIT");
      return updated;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
