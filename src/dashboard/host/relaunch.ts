import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import { receive, send } from "../../wire.js";
import { taskEndpoint } from "../sessions/ipc.js";
import { listen } from "../sessions/listen.js";

// A new sign-in link for a dashboard that already runs. It has a private
// endpoint of its own, never HTTP and never the endpoint of the agents. Only
// programs of this user can reach it, so it is no wall between those.
const endpointOf = (stateDirectory: string) => taskEndpoint(join(stateDirectory, "launch"));
const request = z.strictObject({ op: z.literal("link") });
const reply = z.strictObject({ link: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{1,5}\/#launch=[\w-]{43}$/) });
const waitMs = 5_000;
const maxClients = 4;

// link makes a new link, which cancels the last unused one.
export async function serveLinks(stateDirectory: string, link: () => string) {
  const endpoint = endpointOf(stateDirectory);
  endpoint.directory(true);
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    if (sockets.size >= maxClients) return socket.destroy();
    sockets.add(socket);
    const late = setTimeout(() => socket.destroy(), waitMs);
    socket.once("close", () => { clearTimeout(late); sockets.delete(socket); });
    let answered = false;
    receive(socket, frame => {
      if (answered) return;
      request.parse(frame);
      answered = true;
      send(socket, { link: link() });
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

// Asks the running dashboard. Show the answer only on the operator's terminal.
export async function askForLink(stateDirectory: string): Promise<string> {
  const endpoint = endpointOf(stateDirectory);
  const none = () => Error("No dashboard is running for this workspace. Start it first.");
  try { endpoint.directory(false); } catch (error) {
    throw (error as NodeJS.ErrnoException).code === "ENOENT" ? none() : error;
  }
  endpoint.channel("client");
  return new Promise((resolve, reject) => {
    const socket = connect(endpoint.address);
    socket.setTimeout(waitMs, () => socket.destroy());
    socket.once("connect", () => send(socket, { op: "link" }));
    socket.once("error", error => reject(["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")
      ? none() : Error("The running dashboard could not be reached.")));
    receive(socket, frame => { resolve(reply.parse(frame).link); socket.end(); }, 256);
    socket.once("close", () => reject(Error("The running dashboard gave no sign-in link.")));
  });
}
