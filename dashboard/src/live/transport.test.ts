import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Connection, Intent, WorkspaceView } from "../contracts";
import { applyDelta, diff, eventsProtocol, paths, proofHeader, protocolVersion, type ServerFrame } from "./contracts/wire";
import { openTransport, proofKey, timing, type LiveSource, type ViewStore } from "./transport";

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
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  constructor(readonly url: string, readonly protocols: string[]) { FakeSocket.opened.push(this); }
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; }
  // What the service does.
  frame(frame: ServerFrame | object) {
    this.onopen?.();
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  drop(code = 1006) { this.onclose?.({ code }); }
}

// Reaches every other channel of the same name, never its sender.
class FakeChannel {
  static open = new Set<FakeChannel>();
  static log: { type: string; proof?: string }[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) { FakeChannel.open.add(this); }
  postMessage(data: { type: string; proof?: string }) {
    if (!FakeChannel.open.has(this)) throw new Error("closed");
    FakeChannel.log.push(data);
    for (const other of [...FakeChannel.open]) {
      if (other === this || other.name !== this.name) continue;
      queueMicrotask(() => { if (FakeChannel.open.has(other)) other.onmessage?.({ data: structuredClone(data) }); });
    }
  }
  close() { FakeChannel.open.delete(this); }
}

type Answer = { status: number; body?: unknown } | "down" | "silent";
type Scripted = Answer | ((sent: Sent) => Answer);
type Sent = { method: string; path: string; headers: Record<string, string>; body: unknown; credentials: unknown };
let answers: Record<string, Scripted>;
// The proofs the service accepts.
let valid: Set<string>;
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
const session = { proof: "proof-1", expires: 9_000 };
const ended = { status: 401, body: { error: "session" } };
const settle = () => vi.advanceTimersByTimeAsync(0);
const socket = (index = -1) => FakeSocket.opened.at(index)!;

// A tab of its own. By default it was signed in before, as after a reload.
function open(proof: string | null = session.proof) {
  const store = storeDouble();
  const kept = new Map<string, string>(proof ? [[proofKey, proof]] : []);
  const source = openTransport(store, () => ({
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => { kept.set(key, value); },
    removeItem: (key: string) => { kept.delete(key); }
  }) as unknown as Storage);
  sources.push(source);
  const states: Connection["state"][] = [];
  const seen: Connection[] = [];
  source.watchConnection(connection => {
    states.push(connection.state);
    seen.push(connection);
  });
  return { source, store, states, seen, kept };
}
async function online(proof?: string) {
  const opened = open(proof);
  await settle();
  socket().frame(snapshot(1));
  return opened;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.opened = [];
  requests = [];
  sources = [];
  valid = new Set([session.proof]);
  answers = {
    [`GET ${paths.session}`]: sent => valid.has(sent.headers[proofHeader]!) ? { status: 200, body: { expires: 9_000 } } : ended
  };
  FakeChannel.open.clear();
  FakeChannel.log = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  vi.stubGlobal("fetch", (path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const sent: Sent = {
      method, path, headers: { ...init.headers as Record<string, string> },
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined, credentials: init.credentials
    };
    requests.push(sent);
    const scripted = answers[`${method} ${path.split("?")[0]}`] ?? { status: 404 };
    const answer = typeof scripted === "function" ? scripted(sent) : scripted;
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
  const { source, states, seen, kept } = open(null);
  // Gone before the first request leaves.
  expect(location.href).toBe(`${location.origin}/?x=1`);
  const first = source.snapshot();
  await settle();
  expect(requests).toEqual([{
    method: "POST", path: paths.session, headers: { "content-type": "application/json" },
    body: { token: "token-123_AB" }, credentials: "omit"
  }]);
  expect(socket().url).toBe(`${location.origin.replace("http", "ws")}${paths.events}`);
  // The proof goes in the list that a browser lets a page set, never in the URL.
  expect(socket().protocols).toEqual([eventsProtocol, session.proof]);
  expect([...kept]).toEqual([[proofKey, session.proof]]);
  // Signing in with the link, then connecting. Not online yet.
  expect(seen).toEqual([{ state: "connecting", signingIn: true }, { state: "connecting" }]);

  socket().frame(snapshot(4));
  expect(states).toEqual(["connecting", "connecting", "online"]);
  expect((await first).version).toBe(4);
  expect((await source.snapshot()).version).toBe(4);
  const versions: number[] = [];
  source.subscribe(next => versions.push(next.version));
  socket().frame(delta(4, 5));
  expect(versions).toEqual([5]);
  expect(socket().sent).toEqual([]);
});

test("without a link the existing session is reused, also after a used link", async () => {
  await online();
  expect(requests.map(sent => `${sent.method} ${sent.path}`)).toEqual([`GET ${paths.session}`]);
  expect(requests[0]).toMatchObject({ headers: { [proofHeader]: session.proof }, credentials: "omit" });
  expect(socket().protocols).toEqual([eventsProtocol, session.proof]);

  requests = [];
  history.replaceState(null, "", "/#launch=used");
  answers[`POST ${paths.session}`] = { status: 401 };
  const { states } = await online();
  expect(requests.map(sent => `${sent.method} ${sent.path}`)).toEqual([`POST ${paths.session}`, `GET ${paths.session}`]);
  expect(states).toEqual(["connecting", "connecting", "online"]);
});

test("without a session it says signed out and tries again only when asked", async () => {
  const { source, store, states } = open(null);
  const first = source.snapshot();
  await vi.advanceTimersByTimeAsync(timing.askMs - 1);
  expect(states).toEqual(["connecting"]);
  await vi.advanceTimersByTimeAsync(1);
  expect(states).toEqual(["connecting", "signed_out"]);
  expect(FakeSocket.opened).toEqual([]);
  expect(store.cleared).toBe(1);
  await vi.advanceTimersByTimeAsync(timing.maxBackoffMs * 4);
  // Without a proof there is nothing to ask the service.
  expect(requests).toEqual([]);

  open();
  await settle();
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

  answers[`GET ${paths.session}`] = { status: 200, body: { expires: 9_000 } };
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
  const { store, states, kept } = await online();
  valid.clear();
  socket().drop();
  await vi.advanceTimersByTimeAsync(timing.backoffMs + timing.askMs);
  expect(kept.size).toBe(0);
  expect(states).toEqual(["connecting", "online", "reconnecting", "signed_out"]);
  expect(store.current()).toBeNull();
  await vi.advanceTimersByTimeAsync(timing.maxBackoffMs * 4);
  expect(FakeSocket.opened).toHaveLength(1);
});

test("a goodbye from the service decides what happens next", async () => {
  const expired = await online();
  socket().frame({ type: "bye", reason: "expired" });
  expect(expired.states).toEqual(["connecting", "online", "signed_out"]);
  expect(expired.kept.size).toBe(0);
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

test("an intent carries the session proof and the service outcome comes back", async () => {
  const { source } = await online();
  const confirmed = { status: "confirmed", duplicate: false, version: 2, summary: "Dispatch is frozen." };
  answers[`POST ${paths.intents}`] = { status: 200, body: confirmed };
  requests = [];
  expect(await source.submit(intent)).toEqual(confirmed);
  expect(requests).toEqual([{
    method: "POST", path: paths.intents, body: intent, credentials: "omit",
    headers: { "content-type": "application/json", [proofHeader]: session.proof }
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
  answers[`POST ${paths.intents}`] = ended;
  // The session ended without a goodbye, and another tab signed in again.
  valid = new Set(["proof-2"]);
  await online("proof-2");
  expect(await source.submit(intent)).toMatchObject({ status: "denied", code: "expired" });
  await settle();
  socket().frame(snapshot(1));
  answers[`POST ${paths.intents}`] = { status: 200, body: { status: "confirmed", duplicate: false, version: 2, summary: "Done." } };
  await source.submit(intent);
  expect(requests.at(-1)!.headers[proofHeader]).toBe("proof-2");
  expect(states.at(-1)).toBe("online");

  answers[`POST ${paths.intents}`] = ended;
  valid.clear();
  expect(await source.submit(intent)).toMatchObject({ status: "denied", code: "expired" });
  await vi.advanceTimersByTimeAsync(timing.askMs);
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
    headers: { [proofHeader]: session.proof }, credentials: "omit"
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
  expect(requests.at(-1)).toMatchObject({ method: "DELETE", path: paths.session, headers: { [proofHeader]: session.proof } });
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

  // A late refusal must not bring a closed source back to life.
  const last = await online();
  requests = [];
  answers[`POST ${paths.intents}`] = ended;
  const late = last.source.submit(intent);
  last.source.close();
  expect((await late).status).toBe("denied");
  await vi.advanceTimersByTimeAsync(timing.maxBackoffMs);
  expect(requests.map(sent => sent.path)).toEqual([paths.intents]);
});

test("a new tab gets the session from a signed-in tab and never without one", async () => {
  const first = await online();
  FakeChannel.log = [];
  requests = [];
  const second = open(null);
  await settle();
  expect(FakeChannel.log).toEqual([{ type: "ask" }, { type: "proof", proof: session.proof }]);
  expect(requests).toMatchObject([{ method: "GET", path: paths.session, headers: { [proofHeader]: session.proof } }]);
  expect(second.kept.get(proofKey)).toBe(session.proof);
  socket().frame(snapshot(1));
  expect(second.states).toEqual(["connecting", "online"]);
  expect(first.states).toEqual(["connecting", "online"]);
});

test("a tab with an ended session tries the sessions of other tabs, each once", async () => {
  await online();
  valid = new Set(["proof-3"]);
  await online("proof-3");
  requests = [];
  const next = open("proof-0");
  await settle();
  socket().frame(snapshot(1));
  expect(next.states).toEqual(["connecting", "online"]);
  expect(next.kept.get(proofKey)).toBe("proof-3");
  const tried = requests.map(sent => sent.headers[proofHeader]);
  expect(new Set(tried).size).toBe(tried.length);
});

test("sign-out and expiry clear the proof in every tab", async () => {
  const [first, second] = [await online(), await online()];
  valid.add("proof-2");
  const separate = await online("proof-2");
  // Only the tab that heard the goodbye knows. It tells the rest.
  FakeSocket.opened[0]!.frame({ type: "bye", reason: "expired" });
  await settle();
  for (const gone of [first, second]) {
    expect(gone.states.at(-1)).toBe("signed_out");
    expect(gone.kept.size).toBe(0);
    expect(gone.store.current()).toBeNull();
  }
  // An expiry covers the session it names and no other.
  expect(separate.kept.get(proofKey)).toBe("proof-2");
  expect(separate.states.at(-1)).toBe("online");

  valid.add("proof-4");
  const last = await online("proof-4");
  requests = [];
  answers[`DELETE ${paths.session}`] = sent => {
    // The goodbye overtakes the answer, as it does on the real service.
    if (sent.headers[proofHeader] === "proof-4") socket().frame({ type: "bye", reason: "expired" });
    return { status: 200, body: {} };
  };
  expect(await last.source.signOut()).toBe(true);
  await settle();
  for (const gone of [last, separate]) {
    expect(gone.states.at(-1)).toBe("signed_out");
    expect(gone.kept.size).toBe(0);
  }
  // A tab with a session of its own ends that one on the service as well.
  expect(requests.filter(sent => sent.method === "DELETE").map(sent => sent.headers[proofHeader])).toEqual(["proof-4", "proof-2"]);
});

test("a new link opened in a signed-out tab signs it in, and the other tabs follow", async () => {
  const [tab, other] = [await online(), await online()];
  history.replaceState(null, "", "/#/b/tasks");
  valid = new Set(["proof-2"]);
  socket().frame({ type: "bye", reason: "expired" });
  await settle();
  expect([tab.states.at(-1), other.states.at(-1)]).toEqual(["signed_out", "signed_out"]);

  answers[`POST ${paths.session}`] = { status: 200, body: { proof: "proof-2", expires: 9_500 } };
  const before = location.href;
  requests = [];
  history.replaceState(null, "", "/#launch=token-2");
  dispatchEvent(new HashChangeEvent("hashchange", { oldURL: before, newURL: location.href }));
  // The token is gone at once and the operator's place is back.
  expect(location.href).toBe(before);
  await settle();
  expect(requests[0]).toMatchObject({ method: "POST", path: paths.session, body: { token: "token-2" } });
  for (const opened of FakeSocket.opened.slice(-2)) {
    expect(opened.protocols).toEqual([eventsProtocol, "proof-2"]);
    opened.frame(snapshot(2));
  }
  expect([tab.states.at(-1), other.states.at(-1)]).toEqual(["online", "online"]);
  expect([tab.kept.get(proofKey), other.kept.get(proofKey)]).toEqual(["proof-2", "proof-2"]);
});

test("storage that a browser forbids leaves the session in memory", async () => {
  history.replaceState(null, "", "/#launch=token-1");
  answers[`POST ${paths.session}`] = { status: 200, body: session };
  const source = openTransport(storeDouble(), () => { throw new Error("denied"); });
  sources.push(source);
  await settle();
  expect(socket().protocols).toEqual([eventsProtocol, session.proof]);
});

test("a retry of an uncertain action stays uncertain until the service answers for it", async () => {
  const { source, states } = await online();
  answers[`POST ${paths.intents}`] = "down";
  expect((await source.submit(intent)).status).toBe("unknown");

  // The action was done, the answer was lost, and then the session ended.
  answers[`POST ${paths.intents}`] = ended;
  valid.clear();
  const refused = await source.submit(intent);
  expect(refused).toEqual({ status: "unknown", message: expect.stringContaining("may still have happened") });
  await vi.advanceTimersByTimeAsync(timing.askMs);
  expect(states.at(-1)).toBe("signed_out");
  // Signed out, nothing is sent. A first attempt may say so. This one may not.
  requests = [];
  const offline = await source.submit(intent);
  expect(offline).toEqual(refused);
  expect(JSON.stringify([refused, offline])).not.toMatch(/Nothing was/);
  expect(await source.submit({ ...intent, operationId: "op-2" })).toMatchObject({ status: "denied", code: "unavailable" });
  expect(requests).toEqual([]);

  // After a new sign-in the same operation gets its real answer.
  valid.add("proof-2");
  await online("proof-2");
  void source.snapshot().catch(() => {});
  await settle();
  socket().frame(snapshot(2));
  const done = { status: "confirmed", duplicate: true, version: 2, summary: "Dispatch is frozen." };
  answers[`POST ${paths.intents}`] = { status: 200, body: done };
  expect(await source.submit(intent)).toEqual(done);
  expect(requests.at(-1)).toMatchObject({ body: intent, headers: { [proofHeader]: "proof-2" } });
  // Settled. A later refusal of the same operation is an ordinary one.
  answers[`POST ${paths.intents}`] = ended;
  expect((await source.submit(intent)).status).toBe("denied");
});

test("signed out says whether a link is needed, the link was no good, the session ended or the operator left", async () => {
  const cause = (tab: ReturnType<typeof open>) => tab.seen.at(-1);
  const fresh = open(null);
  await vi.advanceTimersByTimeAsync(timing.askMs);
  expect(cause(fresh)).toMatchObject({ state: "signed_out", cause: "link", reason: expect.stringContaining("not signed in") });

  history.replaceState(null, "", "/#launch=used");
  answers[`POST ${paths.session}`] = { status: 401 };
  const used = open(null);
  await vi.advanceTimersByTimeAsync(timing.askMs);
  expect(cause(used)).toMatchObject({ state: "signed_out", cause: "link", reason: expect.stringContaining("already used") });

  // The service was started again and knows no session.
  const old = open("proof-0");
  await vi.advanceTimersByTimeAsync(timing.askMs);
  expect(cause(old)).toMatchObject({ state: "signed_out", cause: "expired" });

  const [tab, other] = [await online(), await online()];
  const [first, second] = FakeSocket.opened.slice(-2);
  answers[`DELETE ${paths.session}`] = () => {
    // The service says goodbye to every tab of the session before it answers.
    first!.frame({ type: "bye", reason: "expired" });
    second!.frame({ type: "bye", reason: "expired" });
    return { status: 200, body: {} };
  };
  expect(await tab.source.signOut()).toBe(true);
  await settle();
  for (const gone of [tab, other]) {
    expect(cause(gone)).toMatchObject({ state: "signed_out", cause: "operator", reason: expect.stringContaining("You signed out") });
  }
});

test("a frame the service cannot send leads to a fresh view, and never reads as a service that is silent", async () => {
  const { source, seen } = await online();
  socket().drop(1011);
  expect(seen.at(-1)).toMatchObject({ state: "reconnecting", reason: expect.stringContaining("too large") });
  expect((await source.snapshot()).version).toBe(1);
  await vi.advanceTimersByTimeAsync(timing.backoffMs);
  socket().frame(snapshot(2));
  expect(seen.at(-1)).toEqual({ state: "online" });
  expect((await source.snapshot()).version).toBe(2);
  // Not even the first view fits now.
  for (let failed = 0; failed < timing.offlineAfter; failed++) {
    socket().drop(1011);
    await vi.advanceTimersByTimeAsync(timing.backoffMs * 2 ** failed);
  }
  socket().drop(1011);
  expect(seen.at(-1)).toMatchObject({ state: "offline", reason: expect.stringContaining("answers but cannot send") });
});

test("reconnect tries at once and leaves a working connection alone", async () => {
  const { source, states } = await online();
  source.reconnect();
  expect(FakeSocket.opened).toHaveLength(1);
  socket().frame({ type: "bye", reason: "shutdown" });
  expect(states.at(-1)).toBe("offline");
  source.reconnect();
  await settle();
  expect(FakeSocket.opened).toHaveLength(2);
  socket().frame(snapshot(1));
  expect(states.slice(2)).toEqual(["offline", "connecting", "online"]);
});

test("a socket that never opens after a good sign-in is a refused tab, and a lost one is not", async () => {
  const { seen } = await online();
  socket().drop();
  expect(seen.at(-1)).toMatchObject({ state: "reconnecting", reason: expect.stringContaining("was lost") });
  expect(seen.at(-1)).not.toHaveProperty("cause");
  await vi.advanceTimersByTimeAsync(timing.backoffMs);
  socket().drop();
  expect(seen.at(-1)).toMatchObject({ state: "reconnecting", cause: "tabs", reason: expect.stringContaining("Too many tabs") });
  // The service itself is gone now. That is another reason.
  answers[`GET ${paths.session}`] = "down";
  await vi.advanceTimersByTimeAsync(timing.backoffMs * 2);
  expect(seen.at(-1)).not.toHaveProperty("cause");
});

test("a sign-out elsewhere drops the old proof at once, also while a new link is exchanged", async () => {
  const tab = await online();
  const other = await online();
  answers[`POST ${paths.session}`] = "silent";
  answers[`DELETE ${paths.session}`] = { status: 200, body: {} };
  const before = location.href;
  history.replaceState(null, "", "/#launch=token-9");
  dispatchEvent(new HashChangeEvent("hashchange", { oldURL: before, newURL: location.href }));
  expect(tab.kept.get(proofKey)).toBe(session.proof);
  await other.source.signOut();
  await settle();
  // Signed out covers this browser. The link is a newer sign-in and goes on.
  expect(tab.kept.size).toBe(0);
  expect(tab.states.at(-1)).toBe("connecting");
});

test("remote access has one path, and the proof of the session goes only into its header", async () => {
  const { source, seen } = await online();
  answers[`GET ${paths.remote}`] = { status: 200, body: { mode: "off" } };
  answers[`POST ${paths.remote}`] = { status: 500, body: { error: "internal" } };
  requests.length = 0;
  const read = await source.remoteAccess!(), asked = await source.remoteAccess!({ do: "revoke" });
  expect([read, asked]).toEqual([{ status: 200, body: { mode: "off" } }, { status: 500, body: { error: "internal" } }]);
  expect(requests).toEqual([
    { method: "GET", path: paths.remote, headers: { [proofHeader]: session.proof }, body: undefined, credentials: "omit" },
    { method: "POST", path: paths.remote, headers: { "content-type": "application/json", [proofHeader]: session.proof }, body: { do: "revoke" }, credentials: "omit" }]);
  // A path cannot be given, also not by a caller that ignores the types.
  await (source.remoteAccess as (...all: unknown[]) => Promise<unknown>)({ do: "on", path: "/api/intents" }, paths.intents);
  expect(requests.at(-1)!.path).toBe(paths.remote);
  // Nothing that comes back or is told has the proof, also when no answer comes or it is refused.
  const console_ = (["log", "info", "warn", "error", "debug"] as const).map(name => vi.spyOn(console, name));
  answers[`GET ${paths.remote}`] = "down";
  expect(await source.remoteAccess!()).toBeNull();
  answers[`GET ${paths.remote}`] = ended;
  valid.clear();
  const refused = await source.remoteAccess!();
  expect(refused).toEqual(ended);
  await settle();
  expect(JSON.stringify([read, asked, refused, seen])).not.toContain(session.proof);
  for (const spy of console_) { expect(spy).not.toHaveBeenCalled(); spy.mockRestore(); }
  // Refused, so the page finds out whether it is still signed in. Without a session nothing is sent.
  await vi.advanceTimersByTimeAsync(timing.askMs);
  expect(seen.at(-1)).toMatchObject({ state: "signed_out" });
  requests.length = 0;
  expect([await source.remoteAccess!({ do: "revoke" }), requests]).toEqual([null, []]);
});
