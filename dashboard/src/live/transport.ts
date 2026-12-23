import type {
  Connection, HistoryPage, HistoryQuery, Intent, Outcome, WorkspaceSource, WorkspaceView
} from "../contracts";
import {
  csrfHeader, paths, protocolVersion, type ClientFrame, type ServerFrame, type SessionReply
} from "./contracts/wire";

// The view store of ./state. Stated here so this file also builds alone.
export type ViewStore = {
  receive(frame: ServerFrame): "ok" | "resync" | "closed";
  current(): WorkspaceView | null;
  subscribe(listener: (view: WorkspaceView) => void): () => void;
  clear(): void;
};
export type LiveSource = WorkspaceSource & {
  // True once the service confirmed that the session is gone.
  signOut(): Promise<boolean>;
};

export const timing = {
  // Doubles after every failed attempt, up to the maximum.
  backoffMs: 500,
  maxBackoffMs: 30_000,
  // Failed attempts in a row before "reconnecting" becomes "offline".
  offlineAfter: 3,
  snapshotMs: 10_000,
  // Longer than the service takes to give up on an action.
  requestMs: 20_000
} as const;

const text = {
  signedOut: "Not signed in. Use the sign-in link from the dashboard command. " +
    "If that link was already used, start the dashboard again for a new one.",
  reconnecting: "The connection to the workspace service was lost. Reconnecting.",
  offline: "The workspace service is not answering. This view may be old.",
  mismatch: "This page and the workspace service do not match. Reload the page.",
  noAnswer: "The workspace service did not answer. Check what the current view shows, then retry this same action.",
  session: "The operator session is no longer valid. Nothing was changed.",
  notConnected: "Not connected to the workspace service. Nothing was sent.",
  history: "History could not be read from the workspace service."
};

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields | null =>
  typeof value === "object" && value !== null ? value as Fields : null;
const isSession = (body: unknown): body is SessionReply =>
  typeof fields(body)?.csrf === "string" && typeof fields(body)?.expires === "number";
function isOutcome(body: unknown): body is Outcome {
  const outcome = fields(body);
  switch (outcome?.status) {
    case "confirmed":
      return typeof outcome.summary === "string" && typeof outcome.version === "number" &&
        typeof outcome.duplicate === "boolean";
    case "denied": return typeof outcome.code === "string" && typeof outcome.message === "string";
    case "unknown": return typeof outcome.message === "string";
    default: return false;
  }
}
const isPage = (body: unknown): body is HistoryPage => {
  const page = fields(body);
  return Array.isArray(page?.entries) && (page.next === null || typeof page.next === "string");
};
function parseFrame(data: unknown): ServerFrame | null {
  let frame: Fields | null = null;
  try { frame = fields(JSON.parse(String(data))); } catch { /* not a frame */ }
  if (frame?.type === "snapshot") return frame.protocol === protocolVersion && fields(frame.view) ? frame as ServerFrame : null;
  if (frame?.type === "delta") return fields(frame.delta) ? frame as ServerFrame : null;
  return frame?.type === "bye" && typeof frame.reason === "string" ? frame as ServerFrame : null;
}

// The link carries a single-use token after "#". Take it out of the address
// and the history entry before anything else can read or store it.
function takeLaunchToken(): string | null {
  const token = /^#launch=([A-Za-z0-9_-]+)$/.exec(location.hash)?.[1] ?? null;
  if (token) history.replaceState(null, "", location.pathname + location.search);
  return token;
}

// Live source over the local service. It signs in with the launch link or
// the existing cookie, keeps one socket open, and tells the truth about the
// connection. The store decides what the frames mean.
export function openTransport(store: ViewStore): LiveSource {
  const watchers = new Set<(connection: Connection) => void>();
  let connection: Connection = { state: "connecting" };
  let launch = takeLaunchToken();
  let session: SessionReply | null = null;
  let socket: WebSocket | null = null;
  // Either the wait before the next attempt or the wait for a snapshot.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let resyncing = false;
  // Rises whenever a pending attempt must give up: restart and close.
  let attempt = 0;
  // Whoever asked for a view before the first one arrived.
  let first: { promise: Promise<WorkspaceView>; resolve(view: WorkspaceView): void; reject(error: Error): void } | null = null;

  function report(next: Connection) {
    connection = next;
    for (const call of [...watchers]) call(next);
  }

  // Null when no usable answer came back in time.
  async function request(path: string, init: RequestInit): Promise<{ status: number; body: unknown } | null> {
    const abort = new AbortController();
    const limit = setTimeout(() => abort.abort(), timing.requestMs);
    try {
      const response = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store", signal: abort.signal });
      return { status: response.status, body: await response.json().catch(() => null) };
    } catch {
      return null;
    } finally {
      clearTimeout(limit);
    }
  }

  // "refused": the service answered and there is no session. "lost": it did
  // not answer, so the same step can be tried again.
  async function signIn(token: string | null): Promise<"ok" | "refused" | "lost"> {
    const answer = await request(paths.session, token
      ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }
      : {});
    if (answer?.status === 200 && isSession(answer.body)) {
      session = answer.body;
      return "ok";
    }
    const refused = !!answer && answer.status >= 400 && answer.status < 500;
    // A link that was already used may have left a good cookie behind.
    if (token && refused) return signIn(null);
    if (refused) session = null;
    return refused ? "refused" : "lost";
  }

  function drop() {
    clearTimeout(timer);
    const old = socket;
    socket = null;
    old?.close();
  }
  function signedOut() {
    attempt++;
    drop();
    session = null;
    store.clear();
    report({ state: "signed_out", reason: text.signedOut });
  }
  function retry() {
    failures++;
    report(failures > timing.offlineAfter
      ? { state: "offline", reason: text.offline } : { state: "reconnecting", reason: text.reconnecting });
    timer = setTimeout(connect, Math.min(timing.maxBackoffMs, timing.backoffMs * 2 ** (failures - 1)));
  }
  function awaitSnapshot() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      drop();
      retry();
    }, timing.snapshotMs);
  }

  function receive(data: unknown) {
    const frame = parseFrame(data);
    if (!frame) {
      drop();
      return report({ state: "error", reason: text.mismatch });
    }
    const result = store.receive(frame);
    if (frame.type === "bye") {
      drop();
      if (frame.reason === "expired") return signedOut();
      // A stopped service will not be back within the first few attempts.
      if (frame.reason === "shutdown") failures = timing.offlineAfter;
      return retry();
    }
    // Online only once the store holds a view from this connection.
    if (frame.type === "snapshot" && result === "ok") {
      clearTimeout(timer);
      resyncing = false;
      failures = 0;
      if (connection.state !== "online") report({ state: "online" });
      const view = store.current();
      if (view) first?.resolve(view);
      if (view) first = null;
    } else if (result === "resync" && !resyncing) {
      // Ask once. Deltas are ignored by the store until the snapshot comes.
      resyncing = true;
      socket?.send(JSON.stringify({ type: "resync" } satisfies ClientFrame));
      awaitSnapshot();
    }
  }

  async function connect() {
    const mine = ++attempt;
    const result = await signIn(launch);
    if (mine !== attempt) return;
    if (result !== "lost") launch = null;
    if (result === "refused") return signedOut();
    if (result === "lost") return retry();
    let opened: WebSocket;
    try {
      opened = new WebSocket(location.origin.replace(/^http/, "ws") + paths.events);
    } catch {
      return retry();
    }
    socket = opened;
    resyncing = false;
    awaitSnapshot();
    opened.onmessage = event => { if (socket === opened) receive(event.data); };
    opened.onclose = () => {
      if (socket !== opened) return;
      drop();
      retry();
    };
  }

  // After the service refused a request. Finds out whether the session is
  // gone or was replaced by a newer sign-in in another tab.
  async function recheck() {
    const mine = attempt;
    if (await signIn(null) === "refused" && mine === attempt) signedOut();
  }

  void connect();
  return {
    snapshot() {
      const view = store.current();
      if (view) return Promise.resolve(view);
      // Asking again from a dead end is the operator's "Try again".
      if (connection.state === "signed_out" || connection.state === "error") {
        failures = 0;
        report({ state: "connecting" });
        void connect();
      }
      if (!first) {
        let resolve!: (view: WorkspaceView) => void;
        let reject!: (error: Error) => void;
        const promise = new Promise<WorkspaceView>((yes, no) => { resolve = yes; reject = no; });
        first = { promise, resolve, reject };
      }
      return first.promise;
    },
    subscribe: listener => store.subscribe(listener),
    watchConnection(call) {
      watchers.add(call);
      call(connection);
      return () => { watchers.delete(call); };
    },
    async submit(intent: Intent): Promise<Outcome> {
      if (!session) return { status: "denied", code: "unavailable", message: text.notConnected };
      const answer = await request(paths.intents, {
        method: "POST", headers: { "content-type": "application/json", [csrfHeader]: session.csrf },
        body: JSON.stringify(intent)
      });
      if (answer && isOutcome(answer.body)) return answer.body;
      if (answer?.status !== 401 && answer?.status !== 403) return { status: "unknown", message: text.noAnswer };
      // The service turned the request away before it read the action.
      void recheck();
      return { status: "denied", code: "expired", message: text.session };
    },
    async history(query: HistoryQuery): Promise<HistoryPage> {
      const search = new URLSearchParams();
      for (const [name, value] of Object.entries(query)) if (value !== undefined) search.set(name, String(value));
      const chosen = search.toString();
      const answer = session && await request(`${paths.history}${chosen && `?${chosen}`}`,
        { headers: { [csrfHeader]: session.csrf } });
      if (answer && answer.status === 200 && isPage(answer.body)) return answer.body;
      if (answer?.status === 401 || answer?.status === 403) void recheck();
      throw Error(text.history);
    },
    async signOut() {
      if (!session) return true;
      const answer = await request(paths.session, { method: "DELETE", headers: { [csrfHeader]: session.csrf } });
      const gone = answer?.status === 200 || answer?.status === 401;
      if (gone) signedOut();
      return gone;
    },
    close() {
      attempt++;
      drop();
      watchers.clear();
      first?.reject(Error("The workspace connection was closed."));
      first = null;
    }
  };
}

// The store module belongs to the state slice. Looked up like the page
// looks up its sources, so a build without it fails here with a reason.
const stores = import.meta.glob<{ createViewStore: () => ViewStore }>("./state.ts", { eager: true });

export function connectWorkspace(): LiveSource {
  const module = stores["./state.ts"];
  if (!module) {
    // Even a broken build must not leave the token in the address.
    takeLaunchToken();
    throw Error("This build has no view store");
  }
  return openTransport(module.createViewStore());
}
