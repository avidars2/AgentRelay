import { vi } from "vitest";
import type { HistoryEntry, HistoryPage, Intent, Outcome, WorkspaceView } from "../contracts";
import { diff, eventsProtocol, paths, proofHeader, protocolVersion, type ServerFrame } from "./contracts/wire";

// The service says goodbye to every tab of a session and answers the sign-out.
// Which of these arrives first in which tab is open. "others first" is what a
// browser with several tabs mostly shows.
export type Goodbyes = "in order" | "others first" | "answer first";
// The limits of the real host that a tab can meet.
const maxTabs = 8;
const snapshotEveryMs = 1_000;
type Reply = { status: number; body?: unknown };
export type Request = { method: string; path: string; body: unknown; proof: string | null };

// The local service as the browser sees it: the four paths of wire.ts, over
// doubles for fetch, WebSocket and BroadcastChannel. Nothing leaves the test.
export function fakeHost(first: WorkspaceView) {
  let view = first;
  let down = false;
  let next = 0;
  const links = new Set<string>();
  const sessions = new Set<string>();
  const sockets = new Set<Socket>();
  const channels = new Set<Channel>();
  const requests: Request[] = [];
  const receipts = new Map<string, Outcome>();
  let history: HistoryEntry[] = [];
  let losing = false;
  let refusing = false;
  let goodbyes: Goodbyes = "in order";
  let act: (intent: Intent) => Outcome = () => ({ status: "denied", code: "unavailable", message: "Not in this test." });

  class Socket {
    readonly proof: string;
    readonly received: unknown[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    private sentAt = -Infinity;
    constructor(readonly url: string, protocols: string[]) {
      this.proof = protocols[1]!;
      const good = !down && new URL(url).pathname === paths.events && protocols[0] === eventsProtocol && sessions.has(this.proof);
      setTimeout(() => {
        // A browser shows a refused upgrade only as a close without an open.
        if (!good || [...sockets].filter(other => other.proof === this.proof).length >= maxTabs) return this.drop(1006);
        sockets.add(this);
        this.onopen?.();
        this.snapshot();
      });
    }
    send(data: string) {
      this.received.push(JSON.parse(data));
      setTimeout(() => { if (sockets.has(this)) this.snapshot(); }, Math.max(0, this.sentAt + snapshotEveryMs - Date.now()));
    }
    close() { sockets.delete(this); }
    push(frame: ServerFrame) { this.onmessage?.({ data: JSON.stringify(frame) }); }
    snapshot() {
      this.sentAt = Date.now();
      this.push({ type: "snapshot", protocol: protocolVersion, now: view.now, view });
    }
    drop(code: number) {
      sockets.delete(this);
      this.onclose?.({ code });
    }
  }
  class Channel {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor(readonly name: string) { channels.add(this); }
    postMessage(data: unknown) {
      for (const other of channels) {
        if (other !== this && other.name === this.name) setTimeout(() => { if (channels.has(other)) other.onmessage?.({ data }); });
      }
    }
    close() { channels.delete(this); }
  }

  function bye(reason: "expired" | "shutdown", of: (socket: Socket) => boolean = () => true) {
    const leave = (socket: Socket) => {
      if (!sockets.has(socket)) return;
      socket.push({ type: "bye", reason });
      socket.drop(1000);
    };
    const [first, ...others] = [...sockets].filter(of);
    if (goodbyes === "in order") for (const socket of [...sockets].filter(of)) leave(socket);
    else {
      // The first tab is the one that signs out in these tests.
      for (const socket of others) setTimeout(() => leave(socket), goodbyes === "answer first" ? 40 : 0);
      if (first) setTimeout(() => leave(first), 60);
    }
  }
  function answer(sent: Request, query: URLSearchParams): Reply {
    const token = (sent.body as { token?: string } | undefined)?.token;
    if (sent.path === paths.session && sent.method === "POST") {
      // A link works once.
      if (!token || !links.delete(token)) return { status: 401, body: { error: "launch" } };
      const proof = `proof-${++next}`;
      sessions.add(proof);
      return { status: 200, body: { proof, expires: view.now + 1_000 } };
    }
    if (!sent.proof || !sessions.has(sent.proof)) return { status: 401, body: { error: "session" } };
    if (sent.path === paths.session && sent.method === "DELETE") {
      sessions.delete(sent.proof);
      bye("expired", socket => socket.proof === sent.proof);
      return { status: 200, body: {} };
    }
    if (sent.path === paths.session) return { status: 200, body: { expires: view.now + 1_000 } };
    if (sent.path === paths.history) {
      const search = query.get("search")?.toLowerCase() ?? "";
      const from = Number(query.get("cursor") ?? 0);
      const limit = Number(query.get("limit") ?? 20);
      const found = history.filter(entry => entry.summary.toLowerCase().includes(search));
      return { status: 200, body: { entries: found.slice(from, from + limit),
        next: from + limit < found.length ? String(from + limit) : null } satisfies HistoryPage };
    }
    if (sent.path !== paths.intents) return { status: 404, body: { error: "path" } };
    const intent = sent.body as Intent;
    const known = receipts.get(intent.operationId);
    const outcome = known?.status === "confirmed" ? { ...known, duplicate: true } : known ?? act(intent);
    receipts.set(intent.operationId, outcome);
    return { status: 200, body: outcome };
  }

  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("BroadcastChannel", Channel);
  vi.stubGlobal("fetch", async (address: string, init: RequestInit = {}) => {
    const url = new URL(address, location.origin);
    const sent: Request = {
      method: init.method ?? "GET", path: url.pathname, proof: (init.headers as Record<string, string>)?.[proofHeader] ?? null,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined
    };
    requests.push(sent);
    if (refusing && sent.method === "DELETE") throw new TypeError("Failed to fetch");
    if (down) throw new TypeError("Failed to fetch");
    const reply = answer(sent, url.searchParams);
    // Time for another tab to hear its goodbye and pass it on.
    if (sent.method === "DELETE" && goodbyes === "others first") await new Promise(done => setTimeout(done, 30));
    if (losing && sent.path === paths.intents) {
      losing = false;
      throw new TypeError("Failed to fetch");
    }
    return { status: reply.status, json: async () => reply.body };
  });

  return {
    requests, sockets,
    // The address part that the terminal prints.
    link() {
      const token = `token-${++next}`;
      links.add(token);
      return `#launch=${token}`;
    },
    // A session that some tab of this browser already holds.
    session() {
      const proof = `proof-${++next}`;
      sessions.add(proof);
      return proof;
    },
    view: () => view,
    // Sends only what changed, as the service does.
    change(fields: Partial<WorkspaceView>) {
      const before = view;
      view = { ...view, version: view.version + 1, ...fields };
      const delta = diff(before, view);
      for (const socket of sockets) socket.push({ type: "delta", now: view.now, delta });
    },
    // A change whose frame never arrives.
    miss(fields: Partial<WorkspaceView>) { view = { ...view, version: view.version + 1, ...fields }; },
    record(entries: HistoryEntry[]) { history = entries; },
    onIntent(next: typeof act) { act = next; },
    goodbyes(next: Goodbyes) { goodbyes = next; },
    // A sign-out that never reaches the service.
    loseSignOut() { refusing = true; },
    // The next action is carried out and its answer is lost.
    loseReply() { losing = true; },
    expire() {
      sessions.clear();
      bye("expired");
    },
    stop() {
      bye("shutdown");
      down = true;
    },
    start() { down = false; },
    cut(code = 1006) { for (const socket of [...sockets]) socket.drop(code); }
  };
}
