import { vi } from "vitest";
import type { HistoryEntry, HistoryPage, Intent, Outcome, WorkspaceView } from "../contracts";
import { diff, eventsProtocol, paths, proofHeader, protocolVersion, type ServerFrame } from "./contracts/wire";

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
  let act: (intent: Intent) => Outcome = () => ({ status: "denied", code: "unavailable", message: "Not in this test." });

  class Socket {
    readonly proof: string;
    readonly received: unknown[] = [];
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    constructor(readonly url: string, protocols: string[]) {
      this.proof = protocols[1]!;
      const good = !down && new URL(url).pathname === paths.events && protocols[0] === eventsProtocol && sessions.has(this.proof);
      setTimeout(() => {
        if (!good) return this.drop(1006);
        sockets.add(this);
        this.snapshot();
      });
    }
    send(data: string) {
      this.received.push(JSON.parse(data));
      if (this.received.at(-1) && sockets.has(this)) setTimeout(() => this.snapshot());
    }
    close() { sockets.delete(this); }
    push(frame: ServerFrame) { this.onmessage?.({ data: JSON.stringify(frame) }); }
    snapshot() { this.push({ type: "snapshot", protocol: protocolVersion, now: view.now, view }); }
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
    for (const socket of [...sockets].filter(of)) {
      socket.push({ type: "bye", reason });
      socket.drop(1000);
    }
  }
  function answer(sent: Request, query: URLSearchParams): Reply {
    const token = (sent.body as { token?: string } | undefined)?.token;
    if (sent.path === paths.session && sent.method === "POST") {
      // A link works once.
      if (!token || !links.delete(token)) return { status: 401, body: { error: "token" } };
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
    if (down) throw new TypeError("Failed to fetch");
    const reply = answer(sent, url.searchParams);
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
