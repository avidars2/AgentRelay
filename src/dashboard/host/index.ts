import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import type { ActionProvider, StateProvider } from "../../../dashboard/src/live/contracts/service.js";
import type { LocalRemote } from "../../../dashboard/src/live/contracts/remote.js";
import { limits, paths } from "../../../dashboard/src/live/contracts/wire.js";
import { createAccess, type DoorOptions, type RelayDoor } from "./access.js";
import { createApi, send } from "./api.js";
import { loadAssets } from "./assets.js";
import { createEvents } from "./events.js";
import { createGate } from "./gate.js";
import { acquireLock } from "./lock.js";
import type { MayAct, Timers } from "./requests.js";

export type { Timers } from "./requests.js";

// The only address this host ever binds. There is no option to change it.
const loopback = "127.0.0.1";

export const defaults = {
  // How long the printed launch link works.
  launchMs: 300_000,
  // How long an operator stays signed in. Not extended by use.
  sessionMs: 28_800_000,
  maxSessions: 4,
  // One socket per tab. Every session can fill its share at the same time.
  maxClients: 32,
  maxSessionClients: 8,
  // Of the relay: a session for each browser, its tabs, and how far away its end may be. A
  // sign-in lasts 30 days. The day more is for clocks that differ a little.
  relaySessions: 8,
  relaySessionClients: 4,
  relaySessionMs: 2_678_400_000,
  maxConnections: 64,
  queueBytes: 2 * limits.frameBytes,
  clientFrameBytes: 1024,
  // Cookies of every local server reach this one too, whatever their port. A
  // browser keeps about 180 of 4 KiB. They are ignored but must not lock the
  // operator out.
  headerBytes: 786_432,
  resyncMs: 1_000,
  headersMs: 5_000,
  requestMs: 10_000,
  // How often the two limits above are enforced. Node's own default is 30 s.
  checkMs: 1_000,
  keepAliveMs: 5_000,
  actionMs: 15_000,
  // For each transport that carries requests in frames: actions running at the same
  // time, and history pages for one session within historyMs. HTTP has neither.
  maxRunning: 8,
  maxHistory: 20,
  historyMs: 10_000,
  closeMs: 2_000
};

export type HostOptions = {
  state: StateProvider;
  actions: ActionProvider;
  // The built dashboard, normally dashboard/dist.
  assets: string;
  // Private directory of this workspace. Holds the single-host lock.
  stateDirectory: string;
  clock: () => number;
  // 0 or absent picks a free port.
  port?: number;
  timers?: Timers;
  // A clock that nobody can set. Absent: the one of the process.
  steady?: () => number;
  bounds?: Partial<typeof defaults>;
  // The one function that creates the remote transport. Only it can take the door for
  // that, once. The service passes none, so no such door exists there.
  createRemote?: (door: (options: DoorOptions) => RelayDoor) => void;
  // Remote access as the page at this computer manages it. The service passes none, and then
  // the route answers 404.
  localRemote?: LocalRemote;
};

export type Host = {
  // For example http://127.0.0.1:4180.
  origin: string;
  port: number;
  // A new single-use sign-in link. Cancels the previous unused one. Show it
  // to the operator only. Never store or log it.
  launch(): string;
  stop(): Promise<void>;
};

// Whoever signed in at this computer may do everything that the action layer allows.
// Nothing here makes proofs, so an action that brings one is not from the page.
export const atThisComputer: MayAct = (_input, _session, proof) => proof === null;

const systemTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: handle => clearTimeout(handle as NodeJS.Timeout)
};

// Serves the dashboard and its live API to the local operator. Talks only to
// the two providers, through access. Owns the listener, access and the lock,
// and gives them all back in stop().
export async function createHost(options: HostOptions): Promise<Host> {
  const { state, clock } = options;
  const bounds = { ...defaults, ...options.bounds };
  const timers = options.timers ?? systemTimers;
  const port = options.port ?? 0;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw Error("The dashboard port must be between 0 and 65535.");
  }
  // Browsers leave the default port out of Host and Origin.
  if (port === 80) throw Error("The dashboard cannot use port 80. Choose another port.");
  const assets = loadAssets(options.assets);
  const release = acquireLock(options.stateDirectory);

  const server = createServer({
    headersTimeout: bounds.headersMs,
    requestTimeout: bounds.requestMs,
    connectionsCheckingInterval: bounds.checkMs,
    keepAliveTimeout: bounds.keepAliveMs,
    maxHeaderSize: bounds.headerBytes
  });
  server.maxConnections = bounds.maxConnections;
  let made: ReturnType<typeof createAccess> | undefined;
  try {
    server.listen(port, loopback);
    await once(server, "listening");
    const bound = server.address();
    if (!bound || typeof bound === "string" || bound.address !== loopback) {
      throw Error("The dashboard may only listen on loopback.");
    }
    // Subscribes to the state provider, which may fail.
    made = createAccess({ state, actions: options.actions, clock, timers, bounds,
      steady: options.steady ?? (() => performance.now()) });
    options.createRemote?.(made.relay);
  } catch (error) {
    made?.stop();
    made?.cut();
    server.close();
    server.closeAllConnections();
    release();
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") throw Error(`Port ${port} is already in use.`);
    throw error;
  }
  const access = made;

  const origin = `http://${loopback}:${(server.address() as { port: number }).port}`;
  const authority = new URL(origin).host;
  let stopped: Promise<void> | undefined;
  // No actions in frames and no heartbeat: on loopback the HTTP routes carry the
  // actions, and an idle service sends nothing.
  const door = access.local(atThisComputer);
  const events = createEvents({ door, clientFrameBytes: bounds.clientFrameBytes });
  const gate = createGate(origin, access);
  const api = createApi({ gate, exchange: access.exchange, door, localRemote: options.localRemote });

  const headers = {
    "content-security-policy": [
      "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'", "font-src 'self'",
      // Some browsers do not let 'self' cover the WebSocket scheme.
      `connect-src 'self' ws://${authority}`, "manifest-src 'self'",
      "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"
    ].join("; "),
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin"
  };

  async function respond(req: IncomingMessage, res: ServerResponse) {
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    const target = req.url ?? "";
    const mark = target.indexOf("?");
    const path = mark < 0 ? target : target.slice(0, mark);
    if (!gate.host(req)) return send(res, 421, { error: "host" });
    if (path.startsWith("/api/")) return api(req, res, path, mark < 0 ? "" : target.slice(mark + 1));
    if (req.method !== "GET" && req.method !== "HEAD") {
      return send(res, 405, { error: "method" }, { allow: "GET, HEAD" });
    }
    // Exact entries of the table only. The path is never resolved or decoded.
    const asset = assets.get(path);
    if (!asset) return send(res, 404, { error: "not_found" });
    res.writeHead(200, {
      "content-type": asset.type, "content-length": asset.body.length, "cache-control": asset.cache
    });
    res.end(req.method === "HEAD" ? undefined : asset.body);
  }
  server.on("request", (req, res) => {
    respond(req, res).catch(() => {
      // Say nothing about the cause. It may hold operator data.
      if (res.headersSent || res.destroyed) res.destroy();
      else send(res, 500, { error: "internal" });
    });
  });

  function refuse(socket: Duplex, status: number) {
    socket.on("finish", () => socket.destroy());
    socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }
  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => {});
    if (!gate.host(req)) return refuse(socket, 421);
    if (req.url !== paths.events) return refuse(socket, 404);
    const pass = gate.admit(req, { write: true, proof: "protocol" });
    if ("status" in pass) return refuse(socket, pass.status);
    if (events.full(pass.session!)) return refuse(socket, 503);
    events.upgrade(req, socket, head, pass.session!);
  });

  async function stop() {
    const closed = once(server, "close");
    server.close();
    access.stop();
    server.closeIdleConnections();
    // Tabs and requests get a moment to finish. Then everything is cut.
    const force = timers.set(() => {
      access.cut();
      server.closeAllConnections();
    }, bounds.closeMs);
    await closed;
    // The server has no socket any more. Another transport may still say goodbye.
    access.cut("local");
    await access.drained();
    timers.clear(force);
    access.cut();
    release();
  }

  return {
    origin,
    port: Number(new URL(origin).port),
    launch: () => `${origin}/#launch=${access.mint()}`,
    stop: () => stopped ??= stop()
  };
}
