import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { homedir } from "node:os";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { checkDirectory } from "./paths.js";
import { authenticate, challenge, receive, send } from "./wire.js";
import { TaskService } from "./task-service.js";
import { failure } from "./protocol.js";

export const taskDirectory = join(homedir(), "Library/Application Support/AgentRelay/ar3");
export const taskSocket = join(taskDirectory, "tasks.sock");

// Local operator input is separate from the authenticated client channel.
// Acquire exclusive socket ownership before opening or recovering the DB.
export async function serveTasks(directory: string) {
  checkDirectory(directory, true);
  const path = join(directory, "tasks.sock");
  if (Buffer.byteLength(path) > 103) throw Error("Socket path too long");
  const peers = new Map<Socket, string>();
  const server = createServer();
  server.listen(path);
  await once(server, "listening");
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(join(directory, "tasks.sqlite"), { timeout: 3000 });
    const tasks = new TaskService(db);
    const recovered = tasks.recover();
    const online = (key: string) => [...peers.values()].includes(key);

    server.on("connection", socket => {
      if (peers.size >= 16) return socket.destroy();
      peers.set(socket, "");
      const nonce = challenge();
      const timer = setTimeout(() => socket.destroy(), 5000);
      socket.once("close", () => {
        clearTimeout(timer);
        peers.delete(socket);
      });
      send(socket, nonce);
      receive(socket, input => {
        const key = peers.get(socket);
        if (!key) {
          const fingerprint = authenticate(input, nonce, "AR3");
          if (online(fingerprint)) return socket.destroy();
          peers.set(socket, fingerprint);
          clearTimeout(timer);
          send(socket, { workspace: "ar3", fingerprint });
          return;
        }
        try {
          send(socket, tasks.request(key, input));
        } catch (error) {
          send(socket, failure(error));
        }
      }, 8192);
    });

    return {
      recovered,
      operator(input: unknown) {
        if (input && typeof input === "object" && "op" in input &&
            input.op === "grant" && (!("fingerprint" in input) ||
            typeof input.fingerprint !== "string" || !online(input.fingerprint))) {
          return { error: "not_connected" };
        }
        try {
          return tasks.operator(input);
        } catch (error) {
          return failure(error);
        }
      },
      async close() {
        for (const socket of peers.keys()) socket.destroy();
        db?.close();
        await new Promise<void>(resolve => server.close(() => resolve()));
      }
    };
  } catch (error) {
    db?.close();
    server.close();
    throw error;
  }
}
