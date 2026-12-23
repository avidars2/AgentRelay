import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Connection, Intent, WorkspaceView } from "../contracts";
import { applyDelta, csrfHeader, diff, paths, protocolVersion, type ServerFrame } from "./contracts/wire";
import { openTransport, timing, type LiveSource, type ViewStore } from "./transport";

// Stands in for the view store of the state slice. Keeps asking for a
// resync on every delta after a gap, the hardest case for the transport.
function storeDouble() {
  let view: WorkspaceView | null = null;
  let gap = false;
  const listeners = new Set<(view: WorkspaceView) => void>();
  const store: ViewStore & { cleared: number } = {
    cleared: 0,
    receive(frame) {
      if (frame.type === "bye") return "closed";
      const next = frame.type === "snapshot" ? frame.view : gap || !view ? null : applyDelta(view, frame.delta, frame.now);
      gap = !next;
      if (!next) return "resync";
      view = next;
      for (const call of [...listeners]) call(next);
      return "ok";
    },
    current: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    clear() {
      view = null;
      store.cleared++;
    }
  };
  return store;
}

class FakeSocket {
  static opened: FakeSocket[] = [];
  sent: string[] = [];
  closed = false;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) { FakeSocket.opened.push(this); }
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; }
  // What the service does.
  frame(frame: ServerFrame | object) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  drop() { this.onclose?.(); }
}

type Answer = { status: number; body?: unknown } | "down" | "silent";
type Sent = { method: string; path: string; headers: Record<string, string>; body: unknown; credentials: unknown };
let answers: Record<string, Answer>;
let requests: Sent[];
let sources: LiveSource[];

const view = (version: number, fields: Partial<WorkspaceView> = {}): WorkspaceView => ({
  id: "w", name: "Studio", version, policyVersion: 1, mode: "live", now: 1_000, frozen: false,
  machines: [], clients: [], agents: [], tasks: [], approvals: [], messages: [],
  omitted: { tasks: 0, messages: 0 }, routes: [], capabilities: {}, ...fields
});
const snapshot = (version: number): ServerFrame => ({ type: "snapshot", protocol: protocolVersion, now: 1_000, view: view(version) });
const delta = (from: number, to: number): ServerFrame =>
  ({ type: "delta", now: 2_000, delta: diff(view(from), view(to, { frozen: to % 2 === 0 })) });
const intent: Intent = { operationId: "op-1", expectedVersion: 1, kind: "freeze", enabled: true, policyVersion: 1 };
const session = { csrf: "csrf-1", expires: 9_000 };
const settle = () => vi.advanceTimersByTimeAsync(0);
const socket = (index = -1) => FakeSocket.opened.at(index)!;

function open() {
  const store = storeDouble();
  const source = openTransport(store);
  sources.push(source);
  const states: Connection["state"][] = [];
  source.watchConnection(connection => states.push(connection.state));
  return { source, store, states };
}
async function online() {
  const opened = open();
  await settle();
  socket().frame(snapshot(1));
  return opened;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.opened = [];
  requests = [];
  sources = [];
  answers = { [`GET ${paths.session}`]: { status: 200, body: session } };
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", (path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    requests.push({
      method, path, headers: { ...init.headers as Record<string, string> },
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined, credentials: init.credentials
    });
    const answer = answers[`${method} ${path.split("?")[0]}`] ?? { status: 404 };
    if (answer === "down") return Promise.reject(new TypeError("Failed to fetch"));
    if (answer === "silent") {
      return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    }
    return Promise.resolve({ status: answer.status, json: async () => answer.body ?? { error: "refused" } });
  });
});
afterEach(() => {
  for (const source of sources) source.close();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("the launch link is exchanged, removed from the address and online waits for the snapshot", async () => {
  history.replaceState(null, "", "/?x=1#launch=token-123_AB");
  answers[`POST ${paths.session}`] = { status: 200, body: session };
  const { source, states } = open();
  // Gone before the first request leaves.
  expect(location.href).toBe(`${location.origin}/?x=1`);
  const first = source.snapshot();
  await settle();
  expect(requests).toEqual([{
    method: "POST", path: paths.session, headers: { "content-type": "application/json" },
    body: { token: "token-123_AB" }, credentials: "same-origin"
  }]);
  expect(socket().url).toBe(`${location.origin.replace("http", "ws")}${paths.events}`);
  expect(states).toEqual(["connecting"]);

  socket().frame(snapshot(4));
  expect(states).toEqual(["connecting", "online"]);
  expect((await first).version).toBe(4);
  expect((await source.snapshot()).version).toBe(4);
  const seen: number[] = [];
  source.subscribe(next => seen.push(next.version));
  socket().frame(delta(4, 5));
  expect(seen).toEqual([5]);
  expect(socket().sent).toEqual([]);
});

test("without a link the existing session is reused, also after a used link", async () => {
  await online();
  expect(requests.map(sent => `${sent.method} ${sent.path}`)).toEqual([`GET ${paths.session}`]);

  requests = [];
  history.replaceState(null, "", "/#launch=used");
  answers[`POST ${paths.session}`] = { status: 401 };
  const { states } = await online();
  expect(requests.map(sent => `${sent.method} ${sent.path}`)).toEqual([`POST ${paths.session}`, `GET ${paths.session}`]);
  expect(states).toEqual(["connecting", "online"]);
});

test("without a session it says signed out and tries again only when asked", async () => {
  answers[`GET ${paths.session}`] = { status: 401 };
  const { source, store, states } = open();
  const first = source.snapshot();
  await settle();
  expect(states).toEqual(["connecting", "signed_out"]);
  expect(FakeSocket.opened).toEqual([]);
  expect(store.cleared).toBe(1);
  await vi.advanceTimersByTimeAsync(timing.maxBackoffMs * 4);
  expect(requests).toHaveLength(1);

  answers[`GET ${paths.session}`] = { status: 200, body: session };
  expect(source.snapshot()).toBe(first);
  await settle();
  socket().frame(snapshot(2));
  expect(states).toEqual(["connecting", "signed_out", "connecting", "online"]);
  expect((await first).version).toBe(2);
});

test("a gap asks for one resync and recovers with the next snapshot", async () => {
  const { source, states } = await online();
  socket().frame(delta(1, 2));
  socket().frame(delta(3, 4));
  socket().frame(delta(4, 5));
  socket().frame(delta(5, 6));
  expect(socket().sent).toEqual([JSON.stringify({ type: "resync" })]);
  expect((await source.snapshot()).version).toBe(2);
  socket().frame(snapshot(6));
  expect((await source.snapshot()).version).toBe(6);
  socket().frame(delta(8, 9));
  expect(socket().sent).toHaveLength(2);
  expect(states).toEqual(["connecting", "online"]);
});

test("a resync that is never answered ends in a fresh connection", async () => {
  const { states } = await online();
  socket().frame(delta(3, 4));
  await vi.advanceTimersByTimeAsync(timing.snapshotMs);
  expect(socket(0).closed).toBe(true);
  expect(states.at(-1)).toBe("reconnecting");
  await vi.advanceTimersByTimeAsync(timing.backoffMs);
  expect(FakeSocket.opened).toHaveLength(2);
  socket().frame(snapshot(4));
  expect(states).toEqual(["connecting", "online", "reconnecting", "online"]);
});

test("a lost connection is retried with bounded backoff and reported honestly", async () => {
  const { source, states } = await online();
  answers[`GET ${paths.session}`] = "down";
  socket().drop();
  expect(states).toEqual(["connecting", "online", "reconnecting"]);
  // The last view stays readable while disconnected.
  expect((await source.snapshot()).version).toBe(1);

  const waits: number[] = [];
  for (let failed = 1; failed <= 9; failed++) {
    const before = requests.length;
    const wait = Math.min(timing.maxBackoffMs, timing.backoffMs * 2 ** (failed - 1));
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(requests).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toHaveLength(before + 1);
    waits.push(wait);
  }
  expect(waits).toEqual([500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  expect(states.slice(2)).toEqual([...Array(timing.offlineAfter).fill("reconnecting"), ...Array(7).fill("offline")]);
  expect(FakeSocket.opened).toHaveLength(1);

  answers[`GET ${paths.session}`] = { status: 200, body: session };
  await vi.advanceTimersByTimeAsync(timing.maxBackoffMs);
  expect(states.at(-1)).toBe("offline");
  socket().frame(snapshot(7));
  expect(states.at(-1)).toBe("online");
  expect((await source.snapshot()).version).toBe(7);
  // Back to the short wait after a success.
  socket().drop();
  await vi.advanceTimersByTimeAsync(timing.backoffMs);
  expect(FakeSocket.opened).toHaveLength(3);
});

test("a session that ended while away is reported as signed out", async () => {
  const { store, states } = await online();
  answers[`GET ${paths.session}`] = { status: 401 };
  socket().drop();
  await vi.advanceTimersByTimeAsync(timing.backoffMs);
  expect(states).toEqual(["connecting", "online", "reconnecting", "signed_out"]);
  expect(store.current()).toBeNull();
  await vi.advanceTimersByTimeAsync(timing.maxBackoffMs * 4);
  expect(FakeSocket.opened).toHaveLength(1);
});

test("a goodbye from the service decides what happens next", async () => {
  const expired = await online();
  socket().frame({ type: "bye", reason: "expired" });
  expect(expired.states).toEqual(["connecting", "online", "signed_out"]);
  expect(socket().closed).toBe(true);
  socket().drop();
  await vi.advanceTimersByTimeAsync(timing.maxBackoffMs * 4);
  expect(FakeSocket.opened).toHaveLength(1);

  const stopped = await online();
  socket().frame({ type: "bye", reason: "shutdown" });
  expect(stopped.states).toEqual(["connecting", "online", "offline"]);
  expect((await stopped.source.snapshot()).version).toBe(1);
  await vi.advanceTimersByTimeAsync(timing.backoffMs * 2 ** timing.offlineAfter);
  expect(FakeSocket.opened).toHaveLength(3);
  stopped.source.close();

  const slow = await online();
  socket().frame({ type: "bye", reason: "slow" });
  expect(slow.states).toEqual(["connecting", "online", "reconnecting"]);
  await vi.advanceTimersByTimeAsync(timing.backoffMs);
  socket().frame(snapshot(3));
  expect(slow.states.at(-1)).toBe("online");
  expect((await slow.source.snapshot()).version).toBe(3);
});

test("frames this page does not understand stop it with an error", async () => {
  for (const bad of [{ ...snapshot(1), protocol: protocolVersion + 1 }, { type: "intent" }, { type: "delta" }, "nonsense", null]) {
    const { states } = await online();
    if (typeof bad === "string") socket().onmessage?.({ data: bad });
    else socket().frame(bad as object);
    expect(states.at(-1)).toBe("error");
    expect(socket().closed).toBe(true);
    const opened = FakeSocket.opened.length;
    await vi.advanceTimersByTimeAsync(timing.maxBackoffMs * 2);
    expect(FakeSocket.opened).toHaveLength(opened);
  }
});

test("an intent carries the anti-forgery token and the service outcome comes back", async () => {
  const { source } = await online();
  const confirmed = { status: "confirmed", duplicate: false, version: 2, summary: "Dispatch is frozen." };
  answers[`POST ${paths.intents}`] = { status: 200, body: confirmed };
  requests = [];
  expect(await source.submit(intent)).toEqual(confirmed);
  expect(requests).toEqual([{
    method: "POST", path: paths.intents, body: intent, credentials: "same-origin",
    headers: { "content-type": "application/json", [csrfHeader]: session.csrf }
  }]);
  const denied = { status: "denied", code: "invalid", message: "The action is larger than the service accepts." };
  answers[`POST ${paths.intents}`] = { status: 413, body: denied };
  expect(await source.submit(intent)).toEqual(denied);
  answers[`POST ${paths.intents}`] = { status: 504, body: { status: "unknown", message: "The service took too long to answer." } };
  expect(await source.submit(intent)).toEqual({ status: "unknown", message: "The service took too long to answer." });
});

test("no answer to an intent is unknown, so the same operation can be retried", async () => {
  const { source } = await online();
  const unknown = { status: "unknown", message: expect.stringContaining("retry this same action") };
  for (const answer of ["down", { status: 500, body: { error: "internal" } }, { status: 200, body: { status: "confirmed" } },
    { status: 200, body: "ok" }, { status: 200, body: { status: "denied", code: 7 } }, { status: 404 }] as Answer[]) {
    answers[`POST ${paths.intents}`] = answer;
    expect(await source.submit(intent)).toEqual(unknown);
  }
  answers[`POST ${paths.intents}`] = "silent";
  const waiting = source.submit(intent);
  await vi.advanceTimersByTimeAsync(timing.requestMs);
  expect(await waiting).toEqual(unknown);

  requests = [];
  answers[`POST ${paths.intents}`] = { status: 200, body: { status: "confirmed", duplicate: true, version: 2, summary: "Done." } };
  expect((await source.submit(intent)).status).toBe("confirmed");
  expect(requests[0]!.body).toEqual(intent);
});

test("an intent the service turns away at the door is denied and the session is checked", async () => {
  const { source, states } = await online();
  answers[`POST ${paths.intents}`] = { status: 403, body: { error: "csrf" } };
  answers[`GET ${paths.session}`] = { status: 200, body: { csrf: "csrf-2", expires: 9_500 } };
  expect(await source.submit(intent)).toMatchObject({ status: "denied", code: "expired" });
  await settle();
  // Another tab signed in again. The next action uses the new token.
  answers[`POST ${paths.intents}`] = { status: 200, body: { status: "confirmed", duplicate: false, version: 2, summary: "Done." } };
  await source.submit(intent);
  expect(requests.at(-1)!.headers[csrfHeader]).toBe("csrf-2");
  expect(states.at(-1)).toBe("online");

  answers[`POST ${paths.intents}`] = { status: 401, body: { error: "session" } };
  answers[`GET ${paths.session}`] = { status: 401 };
  expect(await source.submit(intent)).toMatchObject({ status: "denied", code: "expired" });
  await settle();
  expect(states.at(-1)).toBe("signed_out");
  const before = requests.length;
  expect(await source.submit(intent)).toMatchObject({ status: "denied", code: "unavailable" });
  expect(requests).toHaveLength(before);
});

test("history sends the bounded query and fails loudly", async () => {
  const { source } = await online();
  const page = { entries: [], next: "cursor-2" };
  answers[`GET ${paths.history}`] = { status: 200, body: page };
  expect(await source.history({ search: "build failed", taskId: undefined, importantOnly: true, limit: 8 })).toEqual(page);
  expect(requests.at(-1)).toMatchObject({
    method: "GET", path: `${paths.history}?search=build+failed&importantOnly=true&limit=8`,
    headers: { [csrfHeader]: session.csrf }, credentials: "same-origin"
  });
  expect(await source.history({})).toEqual(page);
  expect(requests.at(-1)!.path).toBe(paths.history);
  for (const answer of ["down", { status: 400, body: { error: "query" } }, { status: 200, body: { entries: "none" } }] as Answer[]) {
    answers[`GET ${paths.history}`] = answer;
    await expect(source.history({})).rejects.toThrow("History could not be read");
  }
});

test("signing out is confirmed by the service and closing stops everything", async () => {
  const { source, store, states } = await online();
  answers[`DELETE ${paths.session}`] = "down";
  expect(await source.signOut()).toBe(false);
  expect(states.at(-1)).toBe("online");
  answers[`DELETE ${paths.session}`] = { status: 200, body: {} };
  expect(await source.signOut()).toBe(true);
  expect(requests.at(-1)).toMatchObject({ method: "DELETE", path: paths.session, headers: { [csrfHeader]: session.csrf } });
  expect(states.at(-1)).toBe("signed_out");
  expect(store.current()).toBeNull();
  expect(socket().closed).toBe(true);

  const next = await online();
  socket().drop();
  const count = requests.length;
  const pending = open();
  const never = pending.source.snapshot();
  next.source.close();
  pending.source.close();
  await expect(never).rejects.toThrow("closed");
  await vi.advanceTimersByTimeAsync(timing.maxBackoffMs * 4);
  expect(requests).toHaveLength(count + 1);
  expect(socket().closed).toBe(true);
  expect(next.states.at(-1)).toBe("reconnecting");
});
