import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { applicationData } from "./paths.js";
import { authenticate, challenge, receive, send } from "./wire.js";
import { TaskService } from "./task-service.js";
import { failure } from "./protocol.js";
import { Refusal } from "./dashboard/actions/refusal.js";
import { createWorkingSessions } from "./dashboard/sessions/index.js";
import { taskEndpoint, type Endpoint } from "./dashboard/sessions/ipc.js";

export const taskDirectory = join(applicationData(), "ar3");

export type ServeOptions = {
  clock?: () => number;
  endpoint?: Endpoint;
  // The id of this computer, once device trust knows it. Asked per connection.
  machine?: () => string | null;
  trusted?: (machineId: string) => boolean;
};

const opOf = (input: unknown) => input && typeof input === "object" && "op" in input ? input.op : undefined;
const reads: unknown[] = ["status", "list", "read"];

// Local operator input is separate from the authenticated client channel.
// Acquire exclusive socket ownership before opening or recovering the DB.
export async function serveTasks(directory: string, options: ServeOptions = {}) {
  const { clock = Date.now, endpoint = taskEndpoint(directory), machine = () => null, trusted = () => false } = options;
  endpoint.directory(true);
  const peers = new Map<Socket, string>();
  const server = createServer();
  server.listen(endpoint.address);
  await once(server, "listening");
  let db: DatabaseSync | undefined;
  try {
    endpoint.channel("service");
    db = new DatabaseSync(join(directory, "tasks.sqlite"), { timeout: 3000 });
    const sessions = createWorkingSessions({ db, clock, trusted });
    const tasks = new TaskService(db, clock, sessions.mayTakeWork);
    const recovered = tasks.recover();

    function request(key: string, input: unknown) {
      if (opOf(input) === "usage") return sessions.reportUsage(key, input);
      const result = tasks.request(key, input);
      if (!reads.includes(opOf(input)) && !result.duplicate) sessions.changed();
      return result;
    }

    server.on("connection", socket => {
      if (peers.size >= 16) return socket.destroy();
      peers.set(socket, "");
      const nonce = challenge();
      const timer = setTimeout(() => socket.destroy(), 5000);
      let disconnect = () => {};
      socket.once("close", () => {
        clearTimeout(timer);
        peers.delete(socket);
        disconnect();
      });
      send(socket, nonce);
      receive(socket, input => {
        const key = peers.get(socket);
        if (!key) {
          const fingerprint = authenticate(input, nonce, "AR3");
          if (sessions.isConnected(fingerprint)) return socket.destroy();
          disconnect = sessions.connect({ fingerprint, machine: machine(), end: () => socket.destroy() });
          peers.set(socket, fingerprint);
          clearTimeout(timer);
          send(socket, { workspace: "ar3", fingerprint });
          return;
        }
        try {
          send(socket, request(key, input));
        } catch (error) {
          send(socket, failure(error));
        }
      }, 8192);
    });

    return {
      recovered,
      // For the dashboard, which shares this one handle and these rules.
      db, tasks, sessions,
      operator(input: unknown) {
        const op = opOf(input);
        try {
          let result: Record<string, unknown>;
          if (op === "grant") {
            const request = input as { fingerprint?: unknown };
            const { fingerprint } = request;
            if (typeof fingerprint !== "string" || !sessions.isConnected(fingerprint)) return { error: "not_connected" };
            result = tasks.batch(tx => sessions.grant(tx, { ...request, fingerprint }));
          } else result = tasks.operator(input);
          if (!reads.includes(op)) {
            sessions.dropRevoked();
            sessions.changed();
          }
          return result;
        } catch (error) {
          return error instanceof Refusal ? { error: error.code } : failure(error);
        }
      },
      async close() {
        for (const socket of peers.keys()) socket.destroy();
        await new Promise<void>(resolve => server.close(() => resolve()));
        db?.close();
      }
    };
  } catch (error) {
    db?.close();
    server.close();
    throw error;
  }
}
