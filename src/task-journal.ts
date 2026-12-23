import type { DatabaseSync } from "node:sqlite";
import { Denied } from "./protocol.js";
import { createTask, transition, type Task } from "./task-lifecycle.js";

type Command = Parameters<typeof transition>[2];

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

  // AR4.14 dashboard reads start. One statement each, no writes.
  // The most recently changed unfinished and finished tasks up to each limit,
  // oldest created first, and how many tasks exist in all. evidence is the
  // last note that was not a result report, so a hold keeps its reason.
  latest(open: number, closed: number) {
    const rows = this.db.prepare(`
      WITH newest AS (
        SELECT task_id, max(version) AS version, min(rowid) AS created
        FROM task_history GROUP BY task_id
      ), state AS (
        SELECT n.task_id, n.version, n.created,
          json_extract(h.snapshot, '$.changedAt') AS changed,
          json_extract(h.snapshot, '$.phase')
            IN ('completed', 'cancelled', 'failed', 'superseded') AS closed
        FROM newest AS n JOIN task_history AS h USING (task_id, version)
      ), ranked AS (
        SELECT *, count(*) OVER () AS total, row_number() OVER (
          PARTITION BY closed ORDER BY changed DESC, created DESC) AS place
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

  // One page of recorded changes, newest first, below the row cursor `before`.
  // search must be lower case. prior is the revision one version earlier.
  entries(filter: {
    before: number | null; limit: number; taskId: string | null;
    actions: readonly string[] | null; search: string | null;
  }) {
    return this.db.prepare(`
      SELECT h.rowid AS cursor, h.task_id AS id, h.action AS action, h.snapshot AS snapshot, (
        SELECT json_extract(p.snapshot, '$.revision') FROM task_history AS p
        WHERE p.task_id=h.task_id AND p.version=h.version-1) AS prior
      FROM task_history AS h
      WHERE (:before IS NULL OR h.rowid < :before)
        AND (:task IS NULL OR h.task_id = :task)
        AND (:actions IS NULL OR h.action IN (SELECT value FROM json_each(:actions)))
        AND (:search IS NULL OR instr(lower(h.task_id), :search) OR instr(lower(h.action), :search)
          OR instr(lower(coalesce(json_extract(h.snapshot, '$.title'), '')), :search)
          OR instr(lower(coalesce(json_extract(h.snapshot, '$.actor'), '')), :search)
          OR instr(lower(coalesce(json_extract(h.snapshot, '$.evidence'), '')), :search))
      ORDER BY h.rowid DESC LIMIT :limit`).all({
      before: filter.before, task: filter.taskId, search: filter.search, limit: filter.limit,
      actions: filter.actions && JSON.stringify(filter.actions)
    }).map(row => ({
      cursor: Number(row.cursor), id: String(row.id), action: String(row.action),
      snapshot: JSON.parse(String(row.snapshot)) as Task,
      prior: row.prior === null ? null : Number(row.prior)
    }));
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
