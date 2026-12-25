import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import { receive, send } from "../../wire.js";
import { taskEndpoint, type Host } from "../sessions/ipc.js";
import { listen } from "../sessions/listen.js";

// Asks a dashboard that already runs for a new sign-in link. The service shows
// it in its own terminal. Any program of this user can ask, so the answer only
// says whether one was shown. Nothing that signs in ever crosses this endpoint.
const endpointOf = (stateDirectory: string, host?: Host) => taskEndpoint(join(stateDirectory, "launch"), host);
const request = z.strictObject({ op: z.literal("new_link") });
const reply = z.strictObject({ shown: z.boolean() });
const waitMs = 5_000;
export const linkRequests = {
  maxClients: 4,
  // A new link cancels the last unused one. Within this time nobody can take
  // away a link that was asked for, or fill the terminal.
  everyMs: 30_000
} as const;

export async function serveLinkRequests(stateDirectory: string, { show, clock }: { show: () => void; clock: () => number }) {
  const endpoint = endpointOf(stateDirectory);
  endpoint.directory(true);
  // Oldest first.
  const sockets = new Set<Socket>();
  let last = -Infinity;
  const server = createServer(socket => {
    sockets.add(socket);
    // A silent client makes room. A real one asks at once.
    if (sockets.size > linkRequests.maxClients) [...sockets][0]!.destroy();
    const late = setTimeout(() => socket.destroy(), waitMs);
    socket.once("close", () => { clearTimeout(late); sockets.delete(socket); });
    let answered = false;
    receive(socket, frame => {
      if (answered) return;
      request.parse(frame);
      answered = true;
      const now = clock();
      const shown = now - last >= linkRequests.everyMs;
      if (shown) {
        last = now;
        show();
      }
      send(socket, { shown });
      socket.end();
    }, 256);
  });
  await listen(server, endpoint);
  async function close() {
    const closed = once(server, "close");
    server.close();
    for (const socket of sockets) socket.destroy();
    await closed;
  }
  try { endpoint.channel("service"); } catch (error) { await close(); throw error; }
  return { close };
}

// False when a link was shown a moment ago and stays the one to use.
// host: only for tests.
export async function requestLink(stateDirectory: string, host?: Host): Promise<boolean> {
  const endpoint = endpointOf(stateDirectory, host);
  const none = () => Error("No dashboard is running for this workspace. Start it first.");
  try {
    endpoint.directory(false);
    if (endpoint.present) await endpoint.present();
  } catch (error) {
    throw (error as NodeJS.ErrnoException).code === "ENOENT" ? none() : error;
  }
  endpoint.channel("client");
  return new Promise((resolve, reject) => {
    const socket = connect(endpoint.address);
    socket.setTimeout(waitMs, () => socket.destroy());
    socket.once("connect", () => send(socket, { op: "new_link" }));
    socket.once("error", error => reject(["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")
      ? none() : Error("The running dashboard could not be reached.")));
    receive(socket, frame => { resolve(reply.parse(frame).shown); socket.end(); }, 256);
    socket.once("close", () => reject(Error("The running dashboard did not answer.")));
  });
}
