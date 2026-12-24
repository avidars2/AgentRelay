import { once } from "node:events";
import { lstatSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Server } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import type { Endpoint } from "./ipc.js";

const probeMs = 2_000;

// Whether somebody listens there. Only a refused connection proves that nobody
// does. Anything else, silence included, counts as somebody.
function answers(address: string) {
  return new Promise<boolean>(done => {
    const socket = connect(address);
    const end = (alive: boolean) => {
      socket.destroy();
      done(alive);
    };
    socket.setTimeout(probeMs, () => end(true));
    socket.once("connect", () => end(true));
    socket.once("error", error => end((error as NodeJS.ErrnoException).code !== "ECONNREFUSED"));
  });
}

// A service that was killed leaves its Unix socket file. True when that file
// is one and nobody listens behind it.
async function isStale(address: string) {
  if (!lstatSync(address, { throwIfNoEntry: false })?.isSocket() || await answers(address)) return false;
  // A service that starts right now has the file a moment before it listens.
  await wait(50);
  return !await answers(address);
}

async function open(server: Server, address: string) {
  server.listen(address);
  await once(server, "listening");
}

// Listens on a private endpoint, also after the last service was killed. Call
// it after endpoint.directory(). A live service keeps its address, and the
// second one fails with EADDRINUSE. A Windows pipe ends with its process.
export async function listen(server: Server, { address }: Pick<Endpoint, "address">, platform = process.platform) {
  try {
    return await open(server, address);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || platform === "win32" || !await isStale(address)) throw error;
  }
  // While the file exists nobody can listen there, and only the holder of this
  // one removes it. So it cannot be the socket of a service that just started.
  const takeover = address + ".takeover";
  try {
    writeFileSync(takeover, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw Error(`Another service is starting for this workspace. Try again. If none is running, delete ${takeover}`);
  }
  try {
    if (await isStale(address)) rmSync(address);
    return await open(server, address);
  } finally {
    rmSync(takeover);
  }
}
