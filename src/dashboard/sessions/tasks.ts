import type { DatabaseSync } from "node:sqlite";
import { Denied } from "../../protocol.js";
import { running } from "../../task-authority.js";
import { TaskService } from "../../task-service.js";
import type { createWorkingSessions } from "./index.js";

const opOf = (input: unknown) => input && typeof input === "object" && "op" in input ? input.op : undefined;
const reads: unknown[] = ["status", "list", "read"];

// The task service of a workspace with working sessions. It replaces both
// entry points, so no channel can reach the tasks around these rules.
export class SessionTasks extends TaskService {
  constructor(private readonly store: DatabaseSync,
    private readonly sessions: ReturnType<typeof createWorkingSessions>) {
    super(store, sessions.clock, sessions.mayTakeWork);
  }

  // A paused orchestrator hands out nothing new. The base class asks the same
  // for accept, start and acknowledge. A retry still gets its receipt.
  private checkHandout(key: string, input: object) {
    const grant = this.store.prepare(`SELECT session FROM task_grants WHERE fingerprint=? AND ${running()}`)
      .get(key, this.sessions.clock());
    // Without an active session the base class gives its own refusal.
    if (!grant || this.sessions.mayStartWork(String(grant.session))) return;
    const opId = "opId" in input && typeof input.opId === "string" ? input.opId : "";
    if (!this.store.prepare("SELECT 1 FROM task_receipts WHERE actor=? AND op_id=?").get(grant.session!, opId)) {
      throw new Denied("paused");
    }
  }

  override request(key: string, input: unknown): Record<string, unknown> {
    const op = opOf(input);
    if (op === "usage") return this.sessions.reportUsage(key, input);
    if (op === "create" || op === "deliver") this.checkHandout(key, input as object);
    const result = super.request(key, input);
    if (!reads.includes(op) && !result.duplicate) this.sessions.changed();
    return result;
  }

  override operator(input: unknown): Record<string, unknown> {
    const op = opOf(input);
    let result: Record<string, unknown>;
    if (op === "grant") {
      const request = input as { fingerprint?: unknown };
      const { fingerprint } = request;
      if (typeof fingerprint !== "string" || !this.sessions.isConnected(fingerprint)) throw new Denied("not_connected");
      result = this.batch(tx => this.sessions.grant(tx, { ...request, fingerprint }));
    } else {
      result = super.operator(input);
    }
    if (!reads.includes(op)) {
      this.sessions.dropRevoked();
      this.sessions.changed();
    }
    return result;
  }
}
