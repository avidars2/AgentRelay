import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { applicationData } from "./paths.js";
import { authenticate, challenge, receive, send } from "./wire.js";
import { failure } from "./protocol.js";
import { Refusal } from "./dashboard/actions/refusal.js";
import { createWorkingSessions, type Timers } from "./dashboard/sessions/index.js";
import { taskEndpoint, type Endpoint } from "./dashboard/sessions/ipc.js";
import { listen } from "./dashboard/sessions/listen.js";
import { SessionTasks } from "./dashboard/sessions/tasks.js";

export const taskDirectory = join(applicationData(), "ar3");

export type ServeOptions = {
  clock?: () => number;
  timers?: Timers;
  endpoint?: Endpoint;
  // The id of this computer, once device trust knows it. Asked per connection.
  machine?: () => string | null;
  trusted?: (machineId: string) => boolean;
  // Takes the text frames of a client that is a managed text session. It never
  // sees a command. Absent: such a frame is refused like any unknown command.
  text?: { receive(client: TextClient, frame: unknown): void; left(client: TextClient): void };
};
export type TextClient = { fingerprint: string; send(frame: object): boolean; end(): void };

const tierCReason = "A tier C session lasts at most 2 hours when it is started here. Use the dashboard for a longer one.";
// Answers that a client has not read yet.
const unreadBytes = 1_048_576;
// What a connection may send before it has proven its key.
const unprovenBytes = 8_192;
// One frame of a client after that. The longest answer of a text session, 3200 characters
// that JSON writes as six bytes each, must fit.
const frameBytes = 24_576;
const isText = (input: unknown) => !!input && typeof input === "object" && "op" in input && input.op === "text";

// Local operator input is separate from the authenticated client channel.
// Acquire exclusive socket ownership before opening or recovering the DB.
export async function serveTasks(directory: string, options: ServeOptions = {}) {
  const { clock = Date.now, endpoint = taskEndpoint(directory), machine = () => null, trusted = () => false, text } = options;
  endpoint.directory(true);
  const peers = new Map<Socket, string>();
  const server = createServer();
  await listen(server, endpoint);
  let db: DatabaseSync | undefined;
  let sessions: ReturnType<typeof createWorkingSessions> | undefined;
  try {
    endpoint.channel("service");
    db = new DatabaseSync(join(directory, "tasks.sqlite"), { timeout: 3000 });
    const live = sessions = createWorkingSessions({ db, clock, timers: options.timers, trusted });
    const tasks = new SessionTasks(db, live);
    const recovered = tasks.recover();

    server.on("connection", socket => {
      if (peers.size >= 16) return socket.destroy();
      peers.set(socket, "");
      const nonce = challenge();
      const timer = setTimeout(() => socket.destroy(), 5000);
      let disconnect = () => {};
      let client: TextClient | undefined;
      socket.once("close", () => {
        clearTimeout(timer);
        peers.delete(socket);
        if (client) text?.left(client);
        disconnect();
      });
      send(socket, nonce);
      let unproven = 0;
      const early = (data: Buffer) => { if ((unproven += data.length) > unprovenBytes) socket.destroy(); };
      // Before receive(), so a chunk that is too much is not read any more.
      socket.on("data", early);
      receive(socket, input => {
        const key = peers.get(socket);
        if (!key) {
          const fingerprint = authenticate(input, nonce, "AR3");
          // Throws when this key is connected already, which ends this socket.
          disconnect = live.connect({ fingerprint, machine: machine(), end: () => socket.destroy() });
          peers.set(socket, fingerprint);
          client = { fingerprint, end: () => socket.destroy(), send(frame) {
            if (socket.writableLength > unreadBytes) socket.destroy();
            if (socket.destroyed) return false;
            send(socket, frame);
            return true;
          } };
          clearTimeout(timer);
          socket.off("data", early);
          send(socket, { workspace: "ar3", fingerprint });
          return;
        }
        // Throws for a frame that no text session sends, which ends this socket.
        if (text && isText(input)) return text.receive(client!, input);
        try {
          send(socket, tasks.request(key, input));
        } catch (error) {
          send(socket, failure(error));
        }
        if (socket.writableLength > unreadBytes) socket.destroy();
      }, frameBytes);
    });

    return {
      recovered,
      // For the dashboard, which shares this one handle and these rules.
      db, tasks, sessions: live,
      operator(input: unknown): Record<string, unknown> {
        try {
          return tasks.operator(input);
        } catch (error) {
          if (error instanceof Refusal) return { error: error.code };
          const result = failure(error);
          return result.error === "tier_c_limit" ? { ...result, reason: tierCReason } : result;
        }
      },
      async close() {
        // Listeners of a closing connection may still read the store.
        const closed = [...peers.keys()].map(socket => once(socket, "close"));
        for (const socket of peers.keys()) socket.destroy();
        await Promise.all([new Promise<void>(resolve => server.close(() => resolve())), ...closed]);
        live.close();
        db?.close();
      }
    };
  } catch (error) {
    // Its timer must not outlive the store.
    sessions?.close();
    db?.close();
    server.close();
    throw error;
  }
}
