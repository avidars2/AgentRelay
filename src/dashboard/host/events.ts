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
// A tab gets deltas only while it is live. A leaving one was dismissed.
type Client = {
  session: Session;
  phase: "joining" | "live" | "leaving";
  // The pause after a resync while live, the close deadline while leaving.
  timer: unknown;
  // Asked for another snapshot during the pause.
  again: boolean;
};
const text = (frame: ServerFrame) => JSON.stringify(frame);

// One socket per tab. Each gets a snapshot, then every delta in order. The
// only thing a tab may say is "resync". Actions never travel this way.
export function createEvents(options: {
  state: StateProvider;
  clock: () => number;
  timers: Timers;
  maxClients: number;
  // Below maxClients, so one session cannot keep the others out.
  maxSessionClients: number;
  // Bytes one tab may have waiting. Past this it is told "slow" and dropped.
  queueBytes: number;
  clientFrameBytes: number;
  // Shortest time between two snapshots that one tab asks for.
  resyncMs: number;
  // How long a dismissed tab has to finish closing.
  closeMs: number;
}) {
  const { state, clock, timers } = options;
  const server = new WebSocketServer({
    noServer: true, clientTracking: false, perMessageDeflate: false, maxPayload: options.clientFrameBytes,
    // The gate found the proof next to this name. Never echo the proof.
    handleProtocols: () => eventsProtocol
  });
  // Every socket still open.
  const clients = new Map<WebSocket, Client>();
  const live = () => [...clients].filter(([, client]) => client.phase === "live");

  function dismiss(socket: WebSocket, code: number, bye?: Bye) {
    const client = clients.get(socket);
    if (!client || client.phase === "leaving") return;
    client.phase = "leaving";
    timers.clear(client.timer);
    if (bye) socket.send(text({ type: "bye", reason: bye }));
    socket.close(code, bye ?? "");
    // A tab that never reads would keep its queue. Cut it off after a moment.
    client.timer = timers.set(() => socket.terminate(), options.closeMs);
  }

  // The deadline timer can fire late, for example after the computer slept.
  function expired(socket: WebSocket, client: Client) {
    if (client.session.expires > clock()) return false;
    dismiss(socket, 1000, "expired");
    return true;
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
    const open = live().filter(([socket, client]) => !expired(socket, client));
    if (!open.length) return;
    const data = text({ type: "delta", now: clock(), delta });
    const bytes = Buffer.byteLength(data);
    for (const [socket] of open) push(socket, data, bytes);
  });

  // Building a snapshot is the most a tab can ask for. Requests that come
  // during the pause share one snapshot at its end.
  function resync(socket: WebSocket, client: Client) {
    client.again = false;
    snapshot(socket);
    if (client.phase !== "live") return;
    client.timer = timers.set(() => {
      client.timer = undefined;
      if (client.again && !expired(socket, client)) resync(socket, client);
    }, options.resyncMs);
  }

  function join(socket: WebSocket, session: Session) {
    const client: Client = { session, phase: "joining", timer: undefined, again: false };
    clients.set(socket, client);
    // ws reports a protocol error here and then closes the socket itself.
    socket.on("error", () => {});
    socket.on("close", () => {
      timers.clear(client.timer);
      clients.delete(socket);
    });
    socket.on("message", (data, binary) => {
      if (client.phase !== "live" || expired(socket, client)) return;
      let frame: unknown = null;
      try { frame = JSON.parse(data.toString()); } catch { /* refused below */ }
      if (binary || !clientFrame.safeParse(frame).success) return dismiss(socket, binary ? 1003 : 1008);
      if (client.timer === undefined) resync(socket, client);
      else client.again = true;
    });
    // Snapshot first and join in the same turn, so no delta can fall between.
    snapshot(socket);
    if (client.phase === "joining") client.phase = "live";
  }

  return {
    full: (session: Session) => clients.size >= options.maxClients ||
      [...clients.values()].filter(client => client.session === session).length >= options.maxSessionClients,
    // Call only after the gate admitted the request.
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, session: Session) {
      server.handleUpgrade(req, socket, head, client => join(client, session));
    },
    // The session ended. Its tabs must stop receiving at once.
    end(session: Session) {
      for (const [socket, client] of clients) if (client.session === session) dismiss(socket, 1000, "expired");
    },
    shutdown() {
      stop();
      for (const [socket] of live()) dismiss(socket, 1001, "shutdown");
    },
    // Cuts every socket and forgets it, close deadlines included.
    terminate() {
      for (const [socket, client] of clients) {
        timers.clear(client.timer);
        socket.terminate();
      }
      clients.clear();
    }
  };
}
