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

  activeCount() {
    const row = this.db.prepare(`
      SELECT count(*) AS total FROM task_history
      WHERE (task_id, version) IN (
        SELECT task_id, max(version) FROM task_history GROUP BY task_id
      ) AND json_extract(snapshot, '$.activeRevision') IS NOT NULL
    `).get();
    return Number(row?.total);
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
