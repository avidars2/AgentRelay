import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import type { DenialCode, Outcome } from "../dashboard/src/contracts.js";
import { createActionProvider, Refusal, type ActionOptions } from "../src/dashboard/actions/index.js";
import { TaskService } from "../src/task-service.js";
import { disposable } from "./helpers.js";

export const keys = {
  lead: "a".repeat(32), builder: "b".repeat(32), spare: "c".repeat(32),
  reviewer: "d".repeat(32), second: "e".repeat(32)
};
export const evidence = "checked-local-log";
export const task = (extra: object = {}) => ({
  title: "Fix the lighting", instruction: "Use the merged change", work: "edit", repository: null,
  milestone: null, priority: null, requires: [], resources: [], ...extra
});
type Collaborators = Partial<Pick<ActionOptions, "messages" | "devices" | "sessions" | "remoteView" | "remoteMinutes" | "timeoutMs">>;

export function confirmed(outcome: Outcome) {
  assert.equal(outcome.status, "confirmed", JSON.stringify(outcome));
  return outcome as Extract<Outcome, { status: "confirmed" }>;
}

export function refused(outcome: Outcome, code: DenialCode) {
  assert.equal(outcome.status, "denied", JSON.stringify(outcome));
  const denial = outcome as Extract<Outcome, { status: "denied" }>;
  assert.equal(denial.code, code, denial.message);
  assert.ok(denial.message.length > 10);
  return denial;
}

// A real store on disk, the real task service and one session per role.
export function workspace(t: TestContext, collaborators: Collaborators = {}) {
  const path = join(disposable(t), "tasks.sqlite");
  let db = new DatabaseSync(path);
  let now = 1_000;
  const view = { version: 1, invalidated: 0 };
  const options = () => ({
    db, tasks, viewVersion: () => view.version, ...collaborators,
    invalidate() { view.invalidated++; view.version++; }
  });
  const mayTakeWork = (session: string) => collaborators.sessions?.mayTakeWork(session) ?? true;
  let tasks = new TaskService(db, () => now, mayTakeWork);
  let actions = createActionProvider(options());
  t.after(() => db.close());

  const operator = (input: unknown) => tasks.operator(input);
  const grant = (fingerprint: string, role: string, extra = {}) =>
    String(operator({ op: "grant", fingerprint, role, ttlMs: 7_200_000, ...extra }).session);
  const lead = grant(keys.lead, "orchestrator");
  const builder = grant(keys.builder, "builder");
  const spare = grant(keys.spare, "builder");
  const reviewer = grant(keys.reviewer, "reviewer");
  let counter = 0;
  const policy = () => Number(operator({ op: "status" }).version);
  const submit = (body: object, operationId = `op-${++counter}`) =>
    actions.submit({ operationId, expectedVersion: view.version, ...body });
  const read = (id: string): Record<string, unknown> => {
    const seen = operator({ op: "read", id });
    return { ...seen.job as object, pending: seen.pending, held: seen.held };
  };
  const version = (id: string) => Number(read(id).version);
  // An agent acts through its authenticated key, as on the task socket.
  const agent = (key: string, op: string, id: string, extra = {}) =>
    tasks.request(key, { op, id, version: version(id), opId: `agent-${++counter}`, ...extra });

  async function create(extra: object = {}) {
    confirmed(await submit({ kind: "create", task: task(extra) }));
    return String(actions.audit(null, 1)[0]!.target);
  }
  // On a task intent the current version is filled in unless one is given.
  const act = (kind: string, id: string, extra: object = {}) =>
    submit({ kind, taskId: id, taskVersion: version(id), ...extra });
  async function accepted(extra: object = {}) {
    const id = await create(extra);
    confirmed(await act("deliver", id));
    agent(keys.builder, "accept", id);
    return id;
  }
  async function running(extra: object = {}) {
    const id = await accepted(extra);
    agent(keys.builder, "start", id);
    return id;
  }

  return {
    view, lead, builder, spare, reviewer, operator, grant, policy, submit, read, version, agent,
    create, act, accepted, running,
    request: (key: string, input: unknown) => tasks.request(key, input),
    sessions: () => operator({ op: "status" }).sessions as
      { session: string; role: string; tier: string; expires: number; primary: boolean }[],
    get actions() { return actions; },
    get db() { return db; },
    advance(ms: number) { now += ms; },
    // Everything that an action may change, to prove that a refusal changed nothing.
    stored() {
      const all = (table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all();
      return JSON.stringify(["task_history", "task_receipts", "task_grants", "task_primaries",
        "task_routes", "task_policy", "task_reservations", "dash_actions"].map(all));
    },
    restart() {
      db.close();
      db = new DatabaseSync(path);
      tasks = new TaskService(db, () => now, mayTakeWork);
      actions = createActionProvider(options());
    }
  };
}

// Stands in for #38. It grants through the console of the action and keeps
// pause in memory. fault makes it misbehave in one named way.
export function sessionDouble(db: () => DatabaseSync, clients: Record<string, string>) {
  const paused = new Set<string>();
  const control = { paused, machines: {} as Record<string, string[]>,
    fault: null as "crash" | "higher tier" | "too long" | "ignores pause" | "no end" | null };
  const sessions: NonNullable<ActionOptions["sessions"]> = {
    start(tx, { clientId, role, tier, durationMs }) {
      const fingerprint = clients[clientId];
      if (!fingerprint) throw new Refusal("unknown_target", "That client is not waiting any more.");
      const session = String(tx.run({ op: "grant", fingerprint, role, ttlMs: Math.min(durationMs ?? 7_200_000, 7_200_000),
        tier: control.fault === "higher tier" ? "C" : tier }).session);
      if (control.fault === "no end") db().prepare("UPDATE task_grants SET expires=NULL WHERE session=?").run(session);
      if (control.fault === "crash") throw Error("lost the client");
      return session;
    },
    extend(tx, agentId, durationMs) {
      const extra = control.fault === "too long" ? 60_000 : 0;
      db().prepare("UPDATE task_grants SET expires=? WHERE session=?").run(control.fault === "no end" ? null : tx.now + (durationMs ?? 0) + extra, agentId);
      if (control.fault === "higher tier") tx.run({ op: "tier", session: agentId, tier: "C" });
    },
    pause(_tx, agentId, on) {
      if (on && control.fault !== "ignores pause") paused.add(agentId);
      else paused.delete(agentId);
    },
    mayTakeWork: agentId => !paused.has(agentId),
    onMachine: (_tx, machineId) => control.machines[machineId] ?? []
  };
  return { sessions, control };
}
