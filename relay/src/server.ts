// The relay as its own app: an HTTP server around the core, with the answers of
// docs/ar11/channel.md. Each connection gets one answer or becomes a WebSocket. What comes in
// a request appears in no answer and in no log.
import { randomBytes } from "node:crypto";
import { createServer, STATUS_CODES, type IncomingMessage } from "node:http";
import type { AddressInfo, Socket as NetSocket } from "node:net";
import { performance } from "node:perf_hooks";
import { challengePath, claimHeader } from "../../dashboard/src/live/contracts/channel.js";
import { checkOptions, createRelayCore } from "./core.js";
import { httpLimits, type HttpLimits } from "./limits.js";
import { loadPage, pageHeaders, type PageFile } from "./page.js";
import type { LogEntry, Refused } from "./rooms.js";
import { createWebSockets } from "./websocket.js";

export type RelayOptions = {
  // The relay's name: its host in lower case, with :port only if that is not 443.
  name: string;
  // 1 to 16 workspace ids, 43 characters each.
  rooms: readonly string[];
  // The folder of the built page, or the origin of a page that another host serves.
  page: { folder: string } | { origin: string };
  // A proxy in front ends TLS and says in X-Forwarded-Proto how the request came.
  behindProxy: boolean;
  // Events and counts. Nothing in them comes from a request.
  log(entry: LogEntry): void;
  // Only for tests on this computer: http and ws in place of https and wss. The core refuses it
  // for any name but those of this computer.
  plain?: boolean;
};
export type Relay = ReturnType<typeof createRelay>;

type Reply = { status: number; headers?: readonly (readonly [string, string])[]; body?: Buffer };

const text = Buffer.from("ok");
const kindOf: Partial<Record<number, Refused>> = {
  308: "plainHttp", 400: "badRequest", 404: "path", 405: "method", 408: "badRequest", 421: "otherName", 431: "badRequest"
};
const statusOfFault: Record<string, number> = {
  HPE_HEADER_OVERFLOW: 431, ERR_HTTP_REQUEST_TIMEOUT: 408
};

// The values of each header, one for each of its lines, as they came. Read in one pass, because
// a stranger chooses how many there are.
type Lines = (name: string) => readonly string[];
function linesOf({ rawHeaders }: IncomingMessage): Lines {
  const found = new Map<string, string[]>();
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const name = rawHeaders[i]!.toLowerCase();
    const values = found.get(name);
    if (values) values.push(rawHeaders[i + 1]!);
    else found.set(name, [rawHeaders[i + 1]!]);
  }
  return name => found.get(name) ?? [];
}

export function createRelay(options: RelayOptions, limits: HttpLimits = httpLimits) {
  const { name, rooms, behindProxy, page, log } = options;
  const secure = options.plain !== true;
  const own = `${secure ? "https" : "http"}://${name}`;
  // The core looks at the origin of a page elsewhere. This one shows that http is for this computer.
  checkOptions({ name, rooms, origin: own });
  const origin = "origin" in page ? page.origin : own;
  const files = "folder" in page ? loadPage(page.folder, { name, rooms, secure }) : new Map<string, PageFile>();
  const headersOfPage = pageHeaders({ name, rooms, secure });
  const steady = () => performance.now();
  const core = createRelayCore({
    name, rooms, origin, log, steady, random: randomBytes,
    timers: { set: (run, ms) => setTimeout(run, ms), clear: handle => clearTimeout(handle as NodeJS.Timeout | undefined) }
  });
  const accept = createWebSockets({ limits, steady, tooManyPings: () => core.refused("tooFast") });

  // Every open connection, and what it is: without an answer yet, with an answer on its way, or
  // a WebSocket. The oldest comes first.
  const open = new Set<NetSocket>();
  const waiting = new Set<NetSocket>();
  const leaving = new Set<NetSocket>();
  const webSockets = new Set<NetSocket>();
  const answered = new WeakSet<NetSocket>();

  const server = createServer({
    maxHeaderSize: limits.headerBytes,
    headersTimeout: limits.headersMs, requestTimeout: limits.requestMs, connectionsCheckingInterval: limits.checkMs,
    // Never used, because every answer ends its connection.
    keepAliveTimeout: limits.headersMs,
    // A flag of the process could switch the lax parser on.
    insecureHTTPParser: false,
    // The relay itself answers a request without a Host.
    requireHostHeader: false,
    shouldUpgradeCallback: req => {
      const [protocol, second] = linesOf(req)("upgrade");
      return second === undefined && protocol?.toLowerCase() === "websocket";
    }
  });
  // No header is left out unseen. headerBytes bounds them all together.
  server.maxHeadersCount = 0;
  server.maxConnections = limits.sockets;
  // Without a listener the first error ends the process, for example when there are no more files.
  server.on("error", () => {});
  server.on("drop", () => core.refused("connections"));
  server.on("connection", socket => {
    socket.on("error", () => {});
    open.add(socket);
    waiting.add(socket);
    socket.once("close", () => {
      for (const kind of [open, waiting, leaving, webSockets]) kind.delete(socket);
    });
    if (waiting.size + leaving.size <= limits.ordinary) return;
    // Silent connections do not push out an answer that is on its way. Answers that nobody reads
    // do not take all places either, or whoever has just come would be cut before it can speak.
    const from = leaving.size > limits.answers ? leaving : waiting;
    const [oldest] = from;
    from.delete(oldest!);
    oldest!.destroy();
    core.refused("connections");
  });
  // Node would answer the second and third by itself.
  for (const event of ["request", "checkContinue", "checkExpectation"]) {
    server.on(event, (req: IncomingMessage) => handle(req, req.socket, null));
  }
  server.on("connect", (req, socket) => handle(req, socket as NetSocket, null));
  server.on("upgrade", (req, socket, head) => handle(req, socket as NetSocket, head));
  server.on("clientError", (error: NodeJS.ErrnoException, socket) => {
    if (answered.has(socket as NetSocket)) return;
    if (!socket.writable) return void socket.destroy();
    answer(socket as NetSocket, { status: statusOfFault[error.code ?? ""] ?? 400 });
  });

  // All answers leave here, written to the socket itself. Then the connection ends.
  function answer(socket: NetSocket, { status, headers = [], body }: Reply) {
    answered.add(socket);
    if (socket.destroyed) return void socket.destroy();
    if (waiting.delete(socket)) leaving.add(socket);
    const kind = kindOf[status];
    if (kind) core.refused(kind);
    const own = body ? headers : [["Content-Length", "0"], ["Cache-Control", "no-store"], ...headers];
    const head = [`HTTP/1.1 ${status} ${STATUS_CODES[status]}`, ...own.map(([key, value]) => `${key}: ${value}`), "Connection: close", "", ""];
    socket.cork();
    socket.write(head.join("\r\n"), "latin1");
    // Not copied, so that many connections share the bytes of one file.
    if (body) socket.write(body);
    socket.uncork();
    socket.destroySoon();
    const timer = setTimeout(() => socket.destroy(), limits.answerMs);
    socket.once("close", () => clearTimeout(timer));
  }

  function handle(req: IncomingMessage, socket: NetSocket, head: Buffer | null) {
    // One more request on a connection that has its answer.
    if (answered.has(socket)) return;
    let reply: Reply | null;
    try {
      reply = decide(req, socket, head);
    } catch {
      // What was thrown may hold the request, so nobody gets it.
      reply = { status: 503 };
    }
    if (reply) answer(socket, reply);
  }

  // Null when the connection is a WebSocket now, or is gone.
  function decide(req: IncomingMessage, socket: NetSocket, head: Buffer | null): Reply | null {
    const lines = linesOf(req);
    const target = req.url ?? "";
    const get = req.method === "GET";
    const [host, second] = lines("host");
    const oneHost = host !== undefined && second === undefined;
    if (oneHost && target === "/health" && get && !head) return file("text/plain", text);
    // A target that does not begin with a slash names a host itself.
    if (!oneHost || host !== name || !target.startsWith("/")) return { status: 421 };
    const found = files.get(target);
    const known = target === "/health" || target === challengePath || found !== undefined;
    if (behindProxy && !cameSecurely(lines)) return { status: 308, headers: [["Location", `https://${name}${known ? target : "/"}`]] };
    if (head) return upgrade(req, lines, socket, head, target, get);
    if (!known) return { status: 404 };
    if (!get) return { status: 405, headers: [["Allow", "GET"]] };
    if (found) return { status: 200, headers: [["Content-Type", found.type], ["Content-Length", `${found.body.length}`], ["Cache-Control", found.cache], ...headersOfPage], body: found.body };
    const challenge = core.challenge();
    return challenge ? file("application/octet-stream", Buffer.from(challenge)) : { status: 503 };
  }
  const file = (type: string, body: Buffer): Reply => ({
    status: 200, body,
    headers: [["Content-Type", type], ["Content-Length", `${body.length}`], ["Cache-Control", "no-store"], ["X-Content-Type-Options", "nosniff"]]
  });
  function cameSecurely(lines: Lines) {
    const [scheme, second] = lines("x-forwarded-proto");
    return second === undefined && (scheme === "https" || scheme === "wss");
  }

  function upgrade(req: IncomingMessage, lines: Lines, socket: NetSocket, head: Buffer, target: string, get: boolean): Reply | null {
    if (target !== "/") return { status: 404 };
    if (!get) return { status: 405, headers: [["Allow", "GET"]] };
    // The library refuses these too, but only after a claim or a knock was used up.
    const [key = "", secondKey] = lines("sec-websocket-key");
    const [version, secondVersion] = lines("sec-websocket-version");
    const right = req.httpVersion === "1.1" && secondKey === undefined && /^[+/0-9A-Za-z]{22}==$/.test(key) && secondVersion === undefined && version === "13";
    // The bytes of a body would be read as frames.
    const body = lines("content-length").length + lines("transfer-encoding").length > 0;
    if (!right || body) return { status: 400 };
    if (webSockets.size >= limits.webSockets) {
      core.refused("connections");
      return { status: 503 };
    }
    const refusal = core.upgrade({
      protocols: lines("sec-websocket-protocol"), claims: lines(claimHeader), origins: lines("origin"),
      accept(protocol, receiver) {
        const taken = accept(protocol, req, socket, head, receiver);
        if (taken) {
          answered.add(socket);
          waiting.delete(socket);
          webSockets.add(socket);
        }
        return taken;
      }
    });
    if (refusal) return { status: refusal.status, headers: Object.entries(refusal.headers) };
    if (!answered.has(socket)) socket.destroy();
    return null;
  }

  let stopping: Promise<void> | null = null;
  // Tells a listen() that has no answer yet.
  let giveUp = () => {};
  return {
    // Port 0 takes a free one. It fails when the relay has stopped or is stopped meanwhile.
    listen: (port: number, host: string) => new Promise<number>((done, failed) => {
      giveUp = () => failed(new Error("The relay has stopped."));
      if (stopping) return giveUp();
      server.once("error", failed);
      server.listen({ port, host }, () => {
        server.off("error", failed);
        done((server.address() as AddressInfo).port);
      });
    }),
    // Takes no more connections and cuts all that are open. Nothing is waited for but their end.
    stop: () => stopping ??= new Promise<void>(done => {
      server.close(() => done());
      core.stop();
      for (const socket of open) socket.destroy();
      giveUp();
    }),
    // Numbers for tests and measurements.
    counts: () => ({ ...core.counts(), connections: open.size, ordinary: waiting.size + leaving.size, webSockets: webSockets.size })
  };
}
