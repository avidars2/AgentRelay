// What the local dashboard service and its browser client exchange.
// Shared by both sides. Keep free of browser, Node and bundler imports.
import type { Agent, Approval, Machine, Message, TaskView, WorkspaceView } from "../../contracts.js";

export const protocolVersion = 1;
export const paths = {
  session: "/api/session",
  events: "/api/events",
  intents: "/api/intents",
  history: "/api/history"
} as const;
export const csrfHeader = "x-agentrelay-csrf";
export const limits = { intentBytes: 16_384, frameBytes: 1_048_576, historyPage: 50 } as const;

export const collections = ["machines", "agents", "tasks", "approvals", "messages"] as const;
type Rows = {
  machines: Machine; agents: Agent; tasks: TaskView; approvals: Approval; messages: Message;
};
type Scalars = Omit<WorkspaceView, keyof Rows>;

// Applies only to the view whose version equals from. Otherwise resync.
export type Delta = {
  from: number;
  to: number;
  set: Partial<Scalars>;
  upsert: { [K in keyof Rows]?: Rows[K][] };
  remove: { [K in keyof Rows]?: string[] };
};
export type ServerFrame =
  | { type: "snapshot"; protocol: typeof protocolVersion; view: WorkspaceView }
  | { type: "delta"; delta: Delta }
  // Sent before a deliberate close so the client can explain it.
  | { type: "bye"; reason: "expired" | "shutdown" | "slow" };
// The client only asks for a fresh snapshot. Actions use POST with anti-forgery.
export type ClientFrame = { type: "resync" };
// Response to POST or GET of paths.session.
export type SessionReply = { csrf: string; expires: number };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function diff(before: WorkspaceView, after: WorkspaceView): Delta {
  const delta: Delta = { from: before.version, to: after.version, set: {}, upsert: {}, remove: {} };
  for (const key of Object.keys(after) as (keyof WorkspaceView)[]) {
    if ((collections as readonly string[]).includes(key)) continue;
    if (!same(before[key], after[key])) Object.assign(delta.set, { [key]: after[key] });
  }
  for (const name of collections) {
    const old = new Map<string, unknown>(before[name].map(row => [row.id, row]));
    const changed = after[name].filter(row => !same(old.get(row.id), row));
    const kept = new Set<string>(after[name].map(row => row.id));
    const gone = [...old.keys()].filter(id => !kept.has(id));
    if (changed.length) Object.assign(delta.upsert, { [name]: changed });
    if (gone.length) delta.remove[name] = gone;
  }
  return delta;
}

// Null means a gap or an out of order frame. Fetch a fresh snapshot once.
// New rows are appended, so producers must add rows at the end.
export function applyDelta(view: WorkspaceView, delta: Delta): WorkspaceView | null {
  if (delta.from !== view.version || delta.to <= delta.from) return null;
  const next: WorkspaceView = { ...view, ...delta.set, version: delta.to };
  for (const name of collections) {
    const gone = new Set(delta.remove[name]);
    const fresh = new Map<string, unknown>(
      (delta.upsert[name] ?? []).map(row => [row.id, row] as const));
    if (!gone.size && !fresh.size) continue;
    const rows: unknown[] = view[name].filter(row => !gone.has(row.id)).map(row => {
      const replacement = fresh.get(row.id) ?? row;
      fresh.delete(row.id);
      return replacement;
    });
    Object.assign(next, { [name]: [...rows, ...fresh.values()] });
  }
  return next;
}
