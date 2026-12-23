import type { DatabaseSync, StatementSync } from "node:sqlite";
import { Denied } from "./protocol.js";

export class Reservations {
  private readonly selectOwnerStmt: StatementSync;
  private readonly insertStmt: StatementSync;
  private readonly deleteByTaskStmt: StatementSync;
  private readonly selectByTaskStmt: StatementSync;

  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS task_reservations (
        resource TEXT PRIMARY KEY NOT NULL,
        task_id TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_task_reservations_task_id
        ON task_reservations (task_id);
    `);
    this.selectOwnerStmt = this.db.prepare(
      "SELECT task_id FROM task_reservations WHERE resource = ?",
    );
    this.insertStmt = this.db.prepare(
      "INSERT OR IGNORE INTO task_reservations (resource, task_id) VALUES (?, ?)",
    );
    this.deleteByTaskStmt = this.db.prepare(
      "DELETE FROM task_reservations WHERE task_id = ?",
    );
    this.selectByTaskStmt = this.db.prepare(
      "SELECT resource FROM task_reservations WHERE task_id = ? ORDER BY resource ASC",
    );
  }

  reserve(taskId: string, resources: readonly string[]): void {
    this.assertInTransaction();
    if (resources.length === 0) {
      return;
    }
    const keys = [...new Set(resources)].sort();
    const toInsert: string[] = [];
    for (const key of keys) {
      const row = this.selectOwnerStmt.get(key);
      if (row === undefined) {
        toInsert.push(key);
      } else if (row["task_id"] !== taskId) {
        throw new Denied("resource_busy");
      }
    }
    for (const key of toInsert) {
      const { changes } = this.insertStmt.run(key, taskId);
      if (Number(changes) !== 1) {
        throw new Denied("resource_busy");
      }
    }
  }

  release(taskId: string): void {
    this.assertInTransaction();
    this.deleteByTaskStmt.run(taskId);
  }

  held(taskId: string): string[] {
    const rows = this.selectByTaskStmt.all(taskId);
    const resources: string[] = [];
    for (const row of rows) {
      const resource = row["resource"];
      if (typeof resource === "string") {
        resources.push(resource);
      }
    }
    return resources;
  }

  private assertInTransaction(): void {
    if (!this.db.isTransaction) {
      throw new Error("Reservations mutation requires an active transaction");
    }
  }
}
