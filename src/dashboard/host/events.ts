import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { eventsProtocol } from "../../../dashboard/src/live/contracts/wire.js";
import type { Door } from "./access.js";
import type { Channel, Ending } from "./channels.js";
import type { Session } from "./sessions.js";

const codes: Record<Ending, number> =
  { expired: 1000, slow: 1000, silent: 1000, shutdown: 1001, binary: 1003, invalid: 1008, failed: 1011 };
const told: readonly Ending[] = ["expired", "slow", "shutdown"];

const channelOf = (socket: WebSocket): Channel => ({
  get waiting() { return socket.bufferedAmount; },
  send: text => socket.send(text),
  close: why => socket.close(codes[why], told.includes(why) ? why : ""),
  cut: () => socket.terminate()
});

// The event socket of the local page, one per tab. The only thing a tab may
// say is "resync". Actions never travel this way.
export function createEvents({ door, clientFrameBytes }: { door: Door; clientFrameBytes: number }) {
  const server = new WebSocketServer({
    noServer: true, clientTracking: false, perMessageDeflate: false, maxPayload: clientFrameBytes,
    // The gate found the proof next to this name. Never echo the proof.
    handleProtocols: () => eventsProtocol
  });
  return {
    full: door.full,
    // Call only after the gate admitted the request.
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, session: Session) {
      server.handleUpgrade(req, socket, head, client => {
        // ws reports a protocol error here and then closes the socket itself.
        client.on("error", () => {});
        const connection = door.open(channelOf(client), session);
        if (!connection) return client.terminate();
        client.on("close", connection.closed);
        client.on("message", (data, binary) => connection.receive(binary ? null : data.toString()));
        connection.start();
      });
    }
  };
}
