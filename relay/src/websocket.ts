// Joins the core to `ws`: answers an upgrade and gives the core its socket. The library
// decides nothing that the document names. Each fault that it finds goes to the core.
import type { IncomingMessage } from "node:http";
import type { Socket as NetSocket } from "node:net";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { subprotocols } from "../../dashboard/src/live/contracts/channel.js";
import { createStore } from "./claim.js";
import type { HttpLimits } from "./limits.js";
import type { Receiver, Socket } from "./socket.js";
import { relayLimits } from "./wire.js";

// The library calls close() by itself in two cases: the other side has closed, or a frame was
// wrong. In the second it would send a code of its own, such as 1009, and only then emits
// "error". So its calls wait until this turn is over. By then the core has closed the socket
// with the document's code, and a second close does nothing.
class LibrarySocket extends WebSocket {
  private timer: NodeJS.Timeout | undefined;

  closeWith(code: number, reason?: string) { super.close(code, reason); }
  override close(code?: number, reason?: string | Buffer) {
    queueMicrotask(() => {
      if (this.readyState === WebSocket.CLOSED) return;
      super.close(code, reason);
      // Whoever has said goodbye has no reason to keep the connection open.
      this.timer ??= setTimeout(() => this.terminate(), relayLimits.closeMs);
    });
  }
  over() { clearTimeout(this.timer); }
}

export function createWebSockets({ limits, steady, tooManyPings }: { limits: HttpLimits; steady(): number; tooManyPings(): void }) {
  const serverFor = (largest: number) => {
    const options = {
      noServer: true, WebSocket: LibrarySocket, clientTracking: false,
      // Both ends of the channel close when an extension was agreed.
      perMessageDeflate: false,
      // One byte more than the core allows, so that the core refuses.
      maxPayload: largest + 1,
      maxFragments: limits.fragments, maxBufferedChunks: limits.chunks,
      autoPong: true, maxPendingAutoPongs: limits.pingsAtOnce,
      // The core has shorter times of its own.
      closeTimeout: relayLimits.goodbyeMs + relayLimits.closeMs
    };
    const server = new WebSocketServer(options);
    server.on("error", () => {});
    // With a listener the library never writes a refusal of its own, which would be HTML.
    server.on("wsClientError", (_error, socket) => { socket.destroy(); });
    return server;
  };
  const browsers = serverFor(relayLimits.fromBrowser);
  const services = serverFor(relayLimits.fromService);

  // Answers with 101 in this turn, or gives null because the socket has closed. Without a
  // verifyClient the library calls back before it returns, and a test holds it to that.
  return (protocol: string, req: IncomingMessage, socket: NetSocket, head: Buffer, receiver: Receiver): Socket | null => {
    let made: Socket | null = null;
    const server = protocol === subprotocols.room ? services : browsers;
    server.handleUpgrade(req, socket, head, line => { made = join(line, receiver); });
    return made;
  };

  function join(line: LibrarySocket, receiver: Receiver): Socket {
    const pings = createStore(limits.pingsAtOnce, limits.pingsPerSecond, steady());
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      receiver.closed();
    };
    const cut = () => {
      line.terminate();
      end();
    };
    const ping = () => {
      if (over || pings.take(1, steady())) return;
      tooManyPings();
      cut();
    };
    line.on("message", (data: RawData, binary: boolean) => { receiver.message(data as Buffer, binary); });
    line.on("ping", ping);
    line.on("pong", ping);
    // An empty text is wrong for every receiver, so the core answers it with the document's code.
    line.on("error", () => receiver.message(new Uint8Array(0), false));
    line.on("close", () => {
      line.over();
      end();
    });
    return {
      send(bytes, left) { line.send(bytes, error => { if (!error) left(); }); },
      pause: () => line.pause(),
      resume: () => line.resume(),
      close: (code, reason) => line.closeWith(code, reason),
      cut
    };
  }
}
