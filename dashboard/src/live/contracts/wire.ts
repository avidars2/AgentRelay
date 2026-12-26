// What the local dashboard service and its browser client exchange.
// Shared by both sides. Keep free of browser, Node and bundler imports.
import type {
  Agent, Approval, Client, HistoryPage, Machine, Message, Outcome, TaskView, WorkspaceView
} from "../../contracts.js";

export const protocolVersion = 1;
export const paths = {
  session: "/api/session",
  events: "/api/events",
  intents: "/api/intents",
  history: "/api/history",
  // Only on the page at the machine, see remote.ts beside this file.
  remote: "/api/remote"
} as const;
export const proofHeader = "x-agentrelay-proof";
export const limits = { intentBytes: 16_384,
  // The action role_prompt alone. Room for 10,000 characters that JSON writes as six
  // bytes each, and beside them for as much as intentBytes left beside 2,000 of them.
  rolePromptBytes: 64_384, frameBytes: 1_048_576, historyPage: 50,
  // Most rows kept in a view. create is refused with capacity at openTasks.
  // Long text can still pass frameBytes. The service then keeps fewer closed
  // tasks and messages, and counts them in omitted.
  openTasks: 200, closedTasks: 50, messages: 100 } as const;

export const collections = ["machines", "clients", "agents", "tasks", "approvals", "messages"] as const;
type Rows = {
  machines: Machine; clients: Client; agents: Agent; tasks: TaskView; approvals: Approval; messages: Message;
};
type Scalars = Omit<WorkspaceView, keyof Rows>;

// Applies only to the view whose version equals from. Otherwise resync.
export type Delta = {
  from: number;
  to: number;
  set: Partial<Scalars>;
  upsert: { [K in keyof Rows]?: Rows[K][] };
  remove: { [K in keyof Rows]?: string[] };
  // Complete id order, only when removing and appending cannot produce it.
  order: { [K in keyof Rows]?: string[] };
};
// now is the service clock at sending. Between frames a client adds its own
// elapsed time, so a session can be seen to expire without any traffic.
export type ServerFrame =
  | { type: "snapshot"; protocol: typeof protocolVersion; now: number; view: WorkspaceView }
  | { type: "delta"; now: number; delta: Delta }
  // Sent before a deliberate close so the client can explain it.
  | { type: "bye"; reason: "expired" | "shutdown" | "slow" };
// The client only asks for a fresh snapshot. Actions use POST with the proof.
export type ClientFrame = { type: "resync" };
// For a transport without HTTP. The event socket of the local page refuses all of these.
// body is the text that POST of paths.intents takes, and query what paths.history
// has after "?", so both ways pass the same checks. Only the size differs: body has at most
// intentBytes here, also for a role prompt. id joins the reply to its request. The
// operationId in body begins with the transport, see ActionOrigin.
export type RequestFrame =
  | { type: "intent"; id: number; body: string }
  | { type: "history"; id: number; query: string };
// The status and the body that the HTTP route answers with. 429: too many actions of this
// channel still run, and this one was not started.
export type ReplyFrame = { type: "reply"; id: number; status: number; body: Outcome | HistoryPage | { error: string } };
// Only on a channel with a heartbeat. The client answers each one with the same frame.
export type BeatFrame = { type: "beat" };
// Response to POST of paths.session, the only one that ever carries the proof.
// GET answers without it. The page sends it in proofHeader on every call and
// after eventsProtocol in the subprotocol list of the upgrade.
export type SessionReply = { proof: string; expires: number };
export const eventsProtocol = "agentrelay.events";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function diff(before: WorkspaceView, after: WorkspaceView): Delta {
  const delta: Delta = { from: before.version, to: after.version, set: {}, upsert: {}, remove: {}, order: {} };
  for (const key of Object.keys(after) as (keyof WorkspaceView)[]) {
    if (key === "now" || (collections as readonly string[]).includes(key)) continue;
    if (!same(before[key], after[key])) Object.assign(delta.set, { [key]: after[key] });
  }
  for (const name of collections) {
    const old = new Map<string, unknown>(before[name].map(row => [row.id, row]));
    const changed = after[name].filter(row => !same(old.get(row.id), row));
    const kept = new Set<string>(after[name].map(row => row.id));
    const gone = [...old.keys()].filter(id => !kept.has(id));
    if (changed.length) Object.assign(delta.upsert, { [name]: changed });
    if (gone.length) delta.remove[name] = gone;
    const target = after[name].map(row => row.id);
    const natural = [...before[name].map(row => row.id).filter(id => kept.has(id)),
      ...target.filter(id => !old.has(id))];
    if (!same(natural, target)) delta.order[name] = target;
  }
  return delta;
}

// Null means a gap or an out of order frame. Fetch a fresh snapshot once.
export function applyDelta(view: WorkspaceView, delta: Delta, now: number): WorkspaceView | null {
  if (delta.from !== view.version || delta.to <= delta.from) return null;
  const next: WorkspaceView = { ...view, ...delta.set, version: delta.to, now };
  for (const name of collections) {
    const gone = new Set(delta.remove[name]);
    const fresh = new Map<string, { id: string }>(
      (delta.upsert[name] ?? []).map(row => [row.id, row] as const));
    const order = delta.order[name];
    if (!gone.size && !fresh.size && !order) continue;
    const kept: { id: string }[] = view[name].filter(row => !gone.has(row.id)).map(row => {
      const replacement = fresh.get(row.id) ?? row;
      fresh.delete(row.id);
      return replacement;
    });
    const rows = [...kept, ...fresh.values()];
    if (order) {
      const place = new Map(order.map((id, index) => [id, index]));
      rows.sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0));
    }
    Object.assign(next, { [name]: rows });
  }
  return next;
}
