import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import type { StateProvider } from "../../../dashboard/src/live/contracts/service.js";
import { eventsProtocol, limits, protocolVersion, type ServerFrame } from "../../../dashboard/src/live/contracts/wire.js";
import type { Timers } from "./api.js";
import type { Session } from "./sessions.js";

type Bye = Extract<ServerFrame, { type: "bye" }>["reason"];
const clientFrame = z.strictObject({ type: z.literal("resync") });
const text = (frame: ServerFrame) => JSON.stringify(frame);

// One socket per tab. Each gets a snapshot, then every delta in order. The
// only thing a tab may say is "resync". Actions never travel this way.
export function createEvents(options: {
  state: StateProvider;
  clock: () => number;
  timers: Timers;
  maxClients: number;
  // Bytes one tab may have waiting. Past this it is told "slow" and dropped.
  queueBytes: number;
  clientFrameBytes: number;
  // How long a dismissed tab has to finish closing.
  closeMs: number;
}) {
  const { state, clock, timers } = options;
  const server = new WebSocketServer({
    noServer: true, clientTracking: false, perMessageDeflate: false, maxPayload: options.clientFrameBytes,
    // The gate found the proof next to this name. Never echo the proof.
    handleProtocols: () => eventsProtocol
  });
  // Tabs that receive deltas, with the session that let them in.
  const clients = new Map<WebSocket, Session>();
  // Every socket still open, with its close deadline once it was dismissed.
  const sockets = new Map<WebSocket, { deadline: unknown } | null>();

  function dismiss(socket: WebSocket, code: number, bye?: Bye) {
    if (sockets.get(socket)) return;
    clients.delete(socket);
    if (bye) socket.send(text({ type: "bye", reason: bye }));
    socket.close(code, bye ?? "");
    // A tab that never reads would keep its queue. Cut it off after a moment.
    sockets.set(socket, { deadline: timers.set(() => socket.terminate(), options.closeMs) });
  }

  function push(socket: WebSocket, data: string, bytes: number) {
    // The contract keeps a view inside one frame. Never send a larger one.
    if (bytes > limits.frameBytes) return dismiss(socket, 1011);
    if (socket.bufferedAmount + bytes > options.queueBytes) return dismiss(socket, 1000, "slow");
    socket.send(data);
  }

  function snapshot(socket: WebSocket) {
    let data: string;
    try {
      data = text({ type: "snapshot", protocol: protocolVersion, now: clock(), view: state.snapshot() });
    } catch {
      // A view that cannot be read must cost this tab, never the host.
      return dismiss(socket, 1011);
    }
    push(socket, data, Buffer.byteLength(data));
  }

  // Serialized once, however many tabs are open.
  const stop = state.onDelta(delta => {
    if (!clients.size) return;
    const data = text({ type: "delta", now: clock(), delta });
    const bytes = Buffer.byteLength(data);
    for (const socket of [...clients.keys()]) push(socket, data, bytes);
  });

  function join(socket: WebSocket, session: Session) {
    sockets.set(socket, null);
    // ws reports a protocol error here and then closes the socket itself.
    socket.on("error", () => {});
    socket.on("close", () => {
      timers.clear(sockets.get(socket)?.deadline);
      sockets.delete(socket);
      clients.delete(socket);
    });
    socket.on("message", (data, binary) => {
      if (!clients.has(socket)) return;
      let frame: unknown = null;
      try { frame = JSON.parse(data.toString()); } catch { /* refused below */ }
      if (binary || !clientFrame.safeParse(frame).success) return dismiss(socket, binary ? 1003 : 1008);
      snapshot(socket);
    });
    // Snapshot first and join in the same turn, so no delta can fall between.
    snapshot(socket);
    if (!sockets.get(socket)) clients.set(socket, session);
  }

  return {
    full: () => sockets.size >= options.maxClients,
    // Call only after the gate admitted the request.
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, session: Session) {
      server.handleUpgrade(req, socket, head, client => join(client, session));
    },
    // The session ended. Its tabs must stop receiving at once.
    end(session: Session) {
      for (const [socket, held] of [...clients]) if (held === session) dismiss(socket, 1000, "expired");
    },
    shutdown() {
      stop();
      for (const socket of [...clients.keys()]) dismiss(socket, 1001, "shutdown");
    },
    // Cuts every socket and forgets it, close deadlines included.
    terminate() {
      for (const [socket, leaving] of sockets) {
        timers.clear(leaving?.deadline);
        socket.terminate();
      }
      sockets.clear();
      clients.clear();
    }
  };
}
