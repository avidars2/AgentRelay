import type { Connection, HistoryPage, HistoryQuery, Intent, Outcome, WorkspaceView } from "../contracts";
import type { LiveSource } from "../shared/live";
import type { TransferFilePage, TransferFileQuery, TransferLinePage, TransferLineQuery } from "../shared/transfer-record";
import { ticking } from "./clock";
import {
  eventsProtocol, paths, proofHeader, protocolVersion, type ClientFrame, type ServerFrame, type SessionReply
} from "./contracts/wire";
import { createViewStore, type ViewStore } from "./state";

export type { LiveSource, ViewStore };

export const timing = {
  // Doubles after every failed attempt, up to the maximum.
  backoffMs: 500,
  maxBackoffMs: 30_000,
  // Failed attempts in a row before "reconnecting" becomes "offline".
  offlineAfter: 3,
  snapshotMs: 10_000,
  // How long a new tab waits for a signed-in tab to share the session.
  askMs: 500,
  // Longer than the service takes to give up on an action.
  requestMs: 20_000
} as const;

const text = {
  signedOut: {
    link: "This browser is not signed in to the workspace service.",
    expired: "The operator session has ended, or the workspace service was started again.",
    operator: "You signed out. Every tab of this browser is signed out."
  },
  // Each link works once and only for a few minutes.
  badLink: "That link was already used or is too old.",
  unreached: "The workspace service did not answer. Trying again.",
  reconnecting: "The connection to the workspace service was lost. Reconnecting.",
  offline: "The workspace service is not answering. Trying again from time to time.",
  // The service closes the socket like this instead of sending a frame that
  // is larger than one tab may get, or a view that it cannot build.
  noFrame: "The workspace service could not send its last update, which may be too large. Asking for a fresh view.",
  noView: "The workspace service answers but cannot send a complete view, which may be too large. " +
    "Trying again from time to time.",
  // A browser hides why an upgrade was refused. The session was good a moment
  // before, so what is left is the limit on open tabs.
  noTab: "The workspace service answers but gives this tab no live connection. Too many tabs of this session are " +
    "open. Close one that you do not need, then choose Try now. This tab also tries again from time to time.",
  mismatch: "This page and the workspace service do not match. Reload the page.",
  noAnswer: "The workspace service did not answer. Check what the current view shows, then retry this same action.",
  session: "The operator session is no longer valid. Nothing was changed.",
  uncertain: "This retry was not carried out, because the page is not signed in or not connected. The earlier " +
    "attempt may still have happened. Sign in again, then retry this same action.",
  notConnected: "Not connected to the workspace service. Nothing was sent.",
  history: "History could not be read from the workspace service.",
  transfers: "The record of transfers could not be read from the workspace service."
};

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields | null =>
  typeof value === "object" && value !== null ? value as Fields : null;
const isSession = (body: unknown): body is SessionReply =>
  typeof fields(body)?.proof === "string" && typeof fields(body)?.expires === "number";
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
const isLinePage = (body: unknown): body is TransferLinePage => {
  const page = fields(body);
  return Array.isArray(page?.lines) && Array.isArray(page.cleared) && (page.next === null || typeof page.next === "number");
};
const isFilePage = (body: unknown): body is TransferFilePage => {
  const page = fields(body);
  return Array.isArray(page?.rows) && (page.line === null || fields(page.line) !== null) && (page.left === undefined || Array.isArray(page.left)) && (page.next === null || typeof page.next === "number");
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
function takeLaunchToken(before = ""): string | null {
  const token = /^#launch=([A-Za-z0-9_-]+)$/.exec(location.hash)?.[1] ?? null;
  if (token) history.replaceState(null, "", location.pathname + location.search + before);
  return token;
}

// The proof of the session. Both the storage and the channel belong to this
// exact origin, port included, unlike a cookie. The storage is this tab's own.
export const proofKey = "agentrelay-proof";
const channelName = "agentrelay-session";
type TabMessage =
  // A tab without a session asks. Every signed-in tab answers.
  | { type: "ask" }
  | { type: "proof"; proof: string }
  // A link was used in one tab. Signed-out tabs may ask again.
  | { type: "signed_in" }
  // This one session is over, or the operator signed this browser out.
  | { type: "expired" | "signed_out"; proof: string };
// How the service closes a socket after a frame that it cannot send.
const cannotSend = 1011;
type SignedOut = keyof typeof text.signedOut;
// A browser may forbid storage. Then the proof lives in memory only.
const proofIn = (storage: () => Storage) => ({
  get() { try { return storage().getItem(proofKey); } catch { return null; } },
  set(proof: string | null) {
    try {
      if (proof) storage().setItem(proofKey, proof);
      else storage().removeItem(proofKey);
    } catch { /* memory only */ }
  }
});

// Live source over the local service. It signs in with the launch link or
// the proof of an earlier sign-in, keeps one socket open, and tells the
// truth about the connection. The store decides what the frames mean.
export function openTransport(store: ViewStore, storage: () => Storage = () => sessionStorage): LiveSource {
  const stored = proofIn(storage);
  const watchers = new Set<(connection: Connection) => void>();
  let launch = takeLaunchToken();
  const connecting = (): Connection => launch ? { state: "connecting", signingIn: true } : { state: "connecting" };
  let connection = connecting();
  // Null while signed out.
  let proof = stored.get();
  let socket: WebSocket | null = null;
  // Either the wait before the next attempt or the wait for a snapshot.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let resyncing = false;
  // The service refused the last link.
  let badLink = false;
  // The operator asked to sign out, so the goodbye of the service is no expiry.
  let leaving = false;
  // Rises whenever a pending attempt must give up: restart and close.
  let attempt = 0;
  // Actions whose outcome is not known. Only the service's own answer to
  // the same operation settles one.
  const uncertain = new Set<string>();
  const channel = new BroadcastChannel(channelName);
  let closed = false;
  const tell = (message: TabMessage) => { if (!closed) channel.postMessage(message); };
  // Waiting for another tab to share its proof.
  const askers = new Set<(proof: string | null) => void>();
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
      const response = await fetch(path, { ...init, credentials: "omit", cache: "no-store", signal: abort.signal });
      return { status: response.status, body: await response.json().catch(() => null) };
    } catch {
      return null;
    } finally {
      clearTimeout(limit);
    }
  }

  function keep(next: string | null) {
    proof = next;
    stored.set(next);
  }

  // The first proof another tab holds that was not tried before. Null when
  // no tab answers in time.
  function ask(tried: Set<string>): Promise<string | null> {
    return new Promise(resolve => {
      const answer = (offered: string | null) => {
        if (offered && tried.has(offered)) return;
        clearTimeout(limit);
        askers.delete(answer);
        resolve(offered);
      };
      const limit = setTimeout(() => answer(null), timing.askMs);
      askers.add(answer);
      tell({ type: "ask" });
    });
  }

  // "refused": the service answered and there is no session. "lost": it did
  // not answer, so the same step can be tried again. "stale": something else
  // decided meanwhile, so this answer must not count.
  type SignIn = "ok" | "refused" | "lost" | "stale";
  // 408 means the request got stuck, for example while the computer slept.
  const verdict = (answer: { status: number } | null) =>
    answer && answer.status >= 400 && answer.status < 500 && answer.status !== 408 ? "refused" : "lost";

  async function exchange(token: string, mine: number): Promise<SignIn> {
    const answer = await request(paths.session,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
    if (mine !== attempt) return "stale";
    if (answer?.status !== 200 || !isSession(answer.body)) return verdict(answer);
    keep(answer.body.proof);
    tell({ type: "signed_in" });
    return "ok";
  }

  // Checks the proof of this tab, then those of other tabs.
  async function resume(mine: number): Promise<SignIn> {
    const tried = new Set<string>();
    for (;;) {
      if (!proof) {
        const offered = await ask(tried);
        if (mine !== attempt) return "stale";
        if (!offered) return "refused";
        keep(offered);
      }
      const checked: string = proof!;
      const answer = await request(paths.session, { headers: { [proofHeader]: checked } });
      if (mine !== attempt) return "stale";
      if (answer?.status === 200) return "ok";
      if (verdict(answer) === "lost") return "lost";
      tried.add(checked);
      forget();
    }
  }

  // Every tab that holds this proof drops it too.
  function forget() {
    if (proof) tell({ type: "expired", proof });
    keep(null);
  }

  function drop() {
    clearTimeout(timer);
    const old = socket;
    socket = null;
    old?.close();
  }
  function signedOut(cause: SignedOut) {
    attempt++;
    drop();
    forget();
    store.clear();
    report({ state: "signed_out", cause, reason: cause === "link" && badLink ? text.badLink : text.signedOut[cause] });
  }
  // cause says what an answering service would not give.
  function retry(cause?: "tabs" | "view") {
    failures++;
    const late = failures > timing.offlineAfter;
    const reason = cause === "tabs" ? text.noTab : cause === "view" ? late ? text.noView : text.noFrame
      : late ? text.offline : store.current() ? text.reconnecting : text.unreached;
    report({ state: late ? "offline" : "reconnecting", reason, ...(cause ? { cause } : {}) });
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
      if (frame.reason === "expired") return signedOut(leaving ? "operator" : "expired");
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
    const linked = launch !== null;
    const held = proof !== null;
    let result = launch ? await exchange(launch, mine) : "refused";
    if (result === "stale") return;
    if (result !== "lost") launch = null;
    badLink = linked && result === "refused";
    // Without a link, or with a used one, an earlier sign-in may still hold.
    if (result === "refused") result = await resume(mine);
    if (result === "stale") return;
    if (result === "refused") return signedOut(held && !badLink ? "expired" : "link");
    if (result === "lost") return retry();
    if (connection.state === "connecting" && connection.signingIn) report(connecting());
    let opened: WebSocket;
    try {
      opened = new WebSocket(location.origin.replace(/^http/, "ws") + paths.events, [eventsProtocol, proof!]);
    } catch {
      return retry();
    }
    socket = opened;
    resyncing = false;
    awaitSnapshot();
    let accepted = false;
    opened.onopen = () => { accepted = true; };
    opened.onmessage = event => {
      accepted = true;
      if (socket === opened) receive(event.data);
    };
    opened.onclose = event => {
      if (socket !== opened) return;
      drop();
      retry(event.code === cannotSend ? "view" : accepted ? undefined : "tabs");
    };
  }

  function restart() {
    if (closed) return;
    drop();
    failures = 0;
    report(connecting());
    void connect();
  }
  async function endSession() {
    if (!proof) return true;
    const answer = await request(paths.session, { method: "DELETE", headers: { [proofHeader]: proof } });
    return answer?.status === 200 || answer?.status === 401;
  }

  channel.onmessage = ({ data }: MessageEvent<TabMessage>) => {
    if (data.type === "ask") {
      if (proof) tell({ type: "proof", proof });
    } else if (data.type === "proof") {
      for (const answer of [...askers]) answer(data.proof);
    } else if (data.type === "signed_in") {
      if (connection.state === "signed_out") restart();
    } else if (proof && (data.proof === proof || data.type === "signed_out")) {
      // Signing out covers this whole browser. A tab with a session of its
      // own ends that one too. An expiry covers only the session it names.
      if (data.proof !== proof) void endSession();
      // Already told. Drop it without telling the others again.
      keep(null);
      // A link being exchanged right now is a newer sign-in.
      // While this tab signs out, another one can hear the goodbye first and
      // pass it on as an expiry.
      if (!launch) signedOut(leaving || data.type === "signed_out" ? "operator" : "expired");
    } else if (data.type === "signed_out" && connection.state === "signed_out" && connection.cause === "expired") {
      // The goodbye of the service came first and looked like an expiry.
      report({ state: "signed_out", cause: "operator", reason: text.signedOut.operator });
    }
  };
  // A new link can be opened in a tab that already shows the dashboard.
  // Only the part after "#" changes then, so the page does not reload.
  function followLink(event: HashChangeEvent) {
    const token = takeLaunchToken(new URL(event.oldURL).hash);
    if (!token) return;
    launch = token;
    restart();
  }
  addEventListener("hashchange", followLink);

  // What became of this one attempt.
  async function attemptIntent(intent: Intent): Promise<Outcome> {
    // Refused at the door, so this attempt changed nothing. An earlier
    // attempt at the same operation may have. Then it stays unknown.
    const refused = (code: "unavailable" | "expired", message: string): Outcome => uncertain.has(intent.operationId)
      ? { status: "unknown", message: text.uncertain } : { status: "denied", code, message };
    if (!proof) return refused("unavailable", text.notConnected);
    const answer = await request(paths.intents, {
      method: "POST", headers: { "content-type": "application/json", [proofHeader]: proof },
      body: JSON.stringify(intent)
    });
    if (answer && isOutcome(answer.body)) return answer.body;
    if (answer?.status !== 401 && answer?.status !== 403) return { status: "unknown", message: text.noAnswer };
    recheck();
    return refused("expired", text.session);
  }

  // After the service refused a request. A fresh connection finds out
  // whether the session is gone or another tab has a newer one.
  function recheck() {
    if (connection.state === "online") restart();
  }

  // A page of something that is not in the view. what: the words when it could not be read.
  async function read<T>(path: string, query: object, fits: (body: unknown) => body is T, what: string): Promise<T> {
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) if (value !== undefined) search.set(name, String(value));
    const chosen = search.toString();
    const answer = proof ? await request(`${path}${chosen && `?${chosen}`}`, { headers: { [proofHeader]: proof } }) : null;
    if (answer && answer.status === 200 && fits(answer.body)) return answer.body;
    if (answer?.status === 401 || answer?.status === 403) recheck();
    throw Error(what);
  }

  void connect();
  return {
    snapshot() {
      const view = store.current();
      if (view) return Promise.resolve(view);
      // Asking again from a dead end is the operator's "Try again".
      if (connection.state === "signed_out" || connection.state === "error") restart();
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
      const outcome = await attemptIntent(intent);
      if (outcome.status === "unknown") uncertain.add(intent.operationId);
      else uncertain.delete(intent.operationId);
      return outcome;
    },
    history: (query: HistoryQuery): Promise<HistoryPage> => read(paths.history, query, isPage, text.history),
    transferRecord: ({ before, limit }: TransferLineQuery): Promise<TransferLinePage> => read(paths.transfers, { before, limit }, isLinePage, text.transfers),
    transferFiles: ({ machine, id, from }: TransferFileQuery): Promise<TransferFilePage> => read(paths.transferFiles, { machine, id, from }, isFilePage, text.transfers),
    async signOut() {
      const held = proof;
      leaving = true;
      const gone = await endSession();
      leaving = false;
      // The service says goodbye to the open sockets first, so this tab may
      // already have dropped the proof. The other tabs still need to know.
      if (gone && held) tell({ type: "signed_out", proof: held });
      // A goodbye passed on by another tab can have named another cause.
      const mistaken = connection.state === "signed_out" && connection.cause !== "operator";
      if (gone && held && (proof === held || mistaken)) signedOut("operator");
      return gone;
    },
    reconnect() {
      if (connection.state !== "online" && connection.state !== "connecting") restart();
    },
    close() {
      closed = true;
      attempt++;
      drop();
      removeEventListener("hashchange", followLink);
      channel.close();
      for (const answer of [...askers]) answer(null);
      watchers.clear();
      first?.reject(Error("The workspace connection was closed."));
      first = null;
    }
  };
}

export function connectWorkspace(): LiveSource {
  const store = ticking(createViewStore());
  const source = openTransport(store);
  return { ...source, close() { source.close(); store.stop(); } };
}
