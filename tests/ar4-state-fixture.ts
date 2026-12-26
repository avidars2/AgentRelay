// A real task service on a disposable store, with small doubles for the
// modules that the state provider only reads: devices, messages and clients.
import "./quick-store.js";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { createStateProvider, type Connected, type StateOptions } from "../src/dashboard/state/index.js";
import { TaskService } from "../src/task-service.js";
import type {
  Capability, HistoryEntry, HistoryPage, HistoryQuery, IntentKind, Machine, Message, WorkspaceView
} from "../dashboard/src/contracts.js";
import { applyDelta, type Delta } from "../dashboard/src/live/contracts/wire.js";
import { disposable } from "./helpers.js";

export const keys = {
  issuer: "a".repeat(32), builder: "b".repeat(32), second: "c".repeat(32),
  reviewer: "d".repeat(32), stranger: "e".repeat(32)
};
export const start = 1_700_000_000_000;
export const grantMs = 7_200_000;

function changes() {
  const listeners = new Set<() => void>();
  return {
    listeners,
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    changed() { for (const listener of [...listeners]) listener(); }
  };
}

export const machine = (id: string, connected: boolean): Machine => ({
  id, name: id, platform: null, host: id === "studio", discovered: true, trust: "paired", connected,
  route: null, lastContact: null, fingerprint: null, presentedFingerprint: null, identityWarning: null
});

export const message = (id: string, at: number, text = "Please look at the build."): Message => ({
  id, sender: "operator", kind: "instruction", to: { kind: "role", role: "builder" }, text, at,
  taskId: null, replyTo: null, ackRequested: false, deliveries: []
});

const told = (item: Message): HistoryEntry => ({
  id: item.id, at: item.at, actor: item.sender, category: "message", action: item.kind,
  summary: item.text, taskId: item.taskId, revision: null, taskVersion: null, evidence: null,
  deliveries: item.deliveries, important: false
});

export function world(t: TestContext, extra: Pick<StateOptions, "sessionFacts" | "history"> = {}) {
  const path = join(disposable(t), "tasks.sqlite");
  let now = start;
  const clock = () => now;
  const tally = { sql: 0 };
  const devices = { ...changes(), rows: [machine("studio", true)], lists: 0,
    list() { this.lists++; return this.rows; } };
  const messages = {
    ...changes(), rows: [] as Message[], silent: new Set<string>(), pages: 0,
    list(limit: number) { return this.rows.slice(-limit); },
    capability(agentId: string): Capability {
      return this.silent.has(agentId) ? { available: false, reason: "This client cannot receive messages." }
        : { available: true };
    },
    // Newest first. The cursor names the last entry shown, like the preview.
    history(query: HistoryQuery): HistoryPage {
      this.pages++;
      const all = this.rows.map(told).reverse();
      const from = query.cursor === undefined ? 0 : all.findIndex(entry => entry.id === query.cursor) + 1;
      const found = all.slice(from).filter(entry =>
        (!query.taskId || entry.taskId === query.taskId) && (!query.importantOnly || entry.important) &&
        (!query.search || entry.summary.toLowerCase().includes(query.search.toLowerCase())));
      const entries = found.slice(0, query.limit ?? 20);
      return { entries, next: found.length > entries.length ? entries.at(-1)!.id : null };
    }
  };
  const clients = { ...changes(), rows: [] as Connected[], list() { return this.rows; } };
  const capabilities: Partial<Record<IntentKind, Capability>> = {
    freeze: { available: true }, device: { available: false, reason: "No device service is running." }
  };
  // Never more than one deadline timer may wait at a time.
  const timers = {
    waiting: new Map<number, { run: () => void; ms: number }>(), sets: 0,
    set(run: () => void, ms: number) {
      this.waiting.set(++this.sets, { run, ms });
      assert.equal(this.waiting.size, 1);
      return this.sets;
    },
    clear(handle: unknown) { this.waiting.delete(handle as number); },
    only() {
      assert.equal(this.waiting.size, 1);
      return [...this.waiting.values()][0]!;
    },
    fire() {
      const timer = this.only();
      this.waiting.clear();
      timer.run();
    }
  };

  function open() {
    const db = new DatabaseSync(path);
    // Counts as tests/task-cost.test.ts does: every statement run and exec.
    const prepare = db.prepare.bind(db);
    t.mock.method(db, "prepare", (sql: string) => {
      const statement = prepare(sql);
      for (const method of ["get", "all", "run"] as const) {
        const original = statement[method].bind(statement) as (...args: unknown[]) => unknown;
        t.mock.method(statement, method, (...args: unknown[]) => {
          tally.sql++;
          return original(...args);
        });
      }
      return statement;
    });
    const exec = db.exec.bind(db);
    t.mock.method(db, "exec", (sql: string) => {
      tally.sql++;
      return exec(sql);
    });
    const service = new TaskService(db, clock);
    const state = createStateProvider({
      workspace: { id: "ar3", name: "Studio" }, tasks: service, devices, messages, clients,
      capabilities: () => capabilities, clock, timers, ...extra
    });
    return { db, service, state };
  }
  let live = open();
  t.after(() => {
    live.state.close();
    live.db.close();
  });

  let operations = 0;
  const opId = () => "op" + ++operations;
  const operator = (input: object) => live.service.operator(input);
  const request = (key: string, input: object) => live.service.request(key, input);

  const self = {
    keys, clock, devices, messages, clients, capabilities, timers, operator, request,
    get state() { return live.state; },
    get service() { return live.service; },
    advance(ms: number) { now += ms; },
    connect(key: string, machineId: string | null = null) {
      clients.rows.push({ fingerprint: key, machine: machineId, connectedAt: now });
    },
    grant(key: string, role: string, extra: object = {}) {
      return String(operator({ op: "grant", fingerprint: key, role, ttlMs: grantMs, ...extra }).session);
    },
    create(id: string, work = "edit", extra: object = {}) {
      return request(keys.issuer, {
        op: "create", opId: opId(), id, work, instruction: "Shape the canyon", ...extra
      });
    },
    // An empty key is the local operator.
    act(key: string, op: string, id: string, version: number, extra: object = {}) {
      const command = { op, id, version, opId: opId(), ...extra };
      return key ? request(key, command) : operator(command);
    },
    accepted(id: string, work = "edit", extra: object = {}) {
      self.create(id, work, extra);
      self.act(keys.issuer, "deliver", id, 1);
      self.act(keys.builder, "accept", id, 2);
    },
    // Writes one journal row as the service would, for records that no
    // command of this revision can produce yet.
    record(id: string, version: number, action: string, snapshot: object) {
      live.db.prepare("INSERT INTO task_history (task_id, version, action, snapshot) VALUES (?, ?, ?, ?)")
        .run(id, version, action, JSON.stringify(snapshot));
    },
    // Statements that one call runs, transaction boundaries included.
    sql(run: () => void) {
      tally.sql = 0;
      run();
      return tally.sql;
    },
    // A tab: it takes a snapshot, then applies every delta in arrival order.
    tab() {
      const tab = { view: live.state.snapshot(), deltas: [] as Delta[], resyncs: 0, stop: () => {} };
      tab.stop = live.state.onDelta(delta => {
        tab.deltas.push(delta);
        const next = applyDelta(tab.view, delta, now);
        if (!next) tab.resyncs++;
        tab.view = next ?? live.state.snapshot();
      });
      return tab;
    },
    // Stops the service and starts it again on the same store.
    restart() {
      live.state.close();
      live.db.close();
      live = open();
      return live.service.recover();
    }
  };
  return self;
}

// The three sessions of most tests. The reviewer is granted but not connected.
export function studio(t: TestContext, extra: Parameters<typeof world>[1] = {}) {
  const w = world(t, extra);
  const origin = w.grant(keys.issuer, "orchestrator");
  const builder = w.grant(keys.builder, "builder");
  const reviewer = w.grant(keys.reviewer, "reviewer");
  w.connect(keys.issuer, "studio");
  w.connect(keys.builder, "mobile");
  return { ...w, get state() { return w.state; }, get service() { return w.service; }, origin, builder, reviewer };
}

export const find = <T extends { id: string }>(rows: T[], id: string): T => {
  const row = rows.find(item => item.id === id);
  assert.ok(row, `${id} is missing`);
  return row;
};
export const taskOf = (view: WorkspaceView, id: string) => find(view.tasks, id);
